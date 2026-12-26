// The limit rules over failures as providers word them, and auto-resume on a real Pi: sessions whose model, the scripted
// one of `test/limited`, runs into a limit.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, type PagePerson, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { LimitedProvider, scripted } from "../../../test/limited/contract.ts";
import { type Account, type ProviderCooldown, ProviderUsageKind } from "../contract.ts";
import { limitsForModel } from "../limits.ts";
import { AUTO_RESUME_PROMPT, canScheduleResume, classifyLimitFailure, normalizeLimitDetail } from "../limits-detect.ts";
import { providerUsagePlugin } from "../plugin.ts";
import { answerUsage } from "./stand-ins.ts";

const PLUGIN = join(import.meta.dirname, "..");
const LIMITED = join(PLUGIN, "../../test/limited");
const HOUR = 3_600_000;
const FAILED = new Date(2026, 11, 25, 12, 0, 0).getTime() as EpochMs;
const after = (ms: number) => (FAILED + ms) as EpochMs;

const provider = "work" as ProviderId;
/** A reading of the provider whose limits have `used` percent spent, resetting `hours` after the failure. */
const reading = (...limits: readonly [used: number, hours: number][]): Account => ({
	provider,
	kind: "test.kind" as Account["kind"],
	name: "Work",
	sampledAt: FAILED,
	plan: null,
	limits: limits.map(([usedPercent, hours], at) => ({
		id: `${at}`,
		kind: "session",
		label: "Session",
		usedPercent,
		resetsAt: after(hours * HOUR),
		minutes: null,
	})),
	resetCredits: null,
	note: null,
	link: null,
});
const read = (detail: string, accounts: readonly Account[] = []) => {
	const found = classifyLimitFailure({ detail, failedAt: FAILED, provider, accounts });
	return found === null ? null : [found.kind, found.resetAt, found.resetSource];
};

describe("limit failures", () => {
	it("reads the reset from each provider's words", () => {
		assert.deepEqual(read("You have hit your ChatGPT usage limit (plus plan). Try again in ~5 min."), [
			"usage_limit",
			after(6 * 60_000),
			"error",
		]);
		assert.deepEqual(read('429 {"type":"error","error":{"type":"rate_limit_error"}} retry-after: 60'), [
			"rate_limit",
			after(60_000),
			"error",
		]);
		assert.deepEqual(read('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","retryDelay":"32s"}}'), [
			"rate_limit",
			after(32_000),
			"error",
		]);
		assert.deepEqual(read("Monthly Google AI Ultra allowance reached, resets in 3 days"), [
			"usage_limit",
			after(72 * HOUR),
			"error",
		]);
		assert.deepEqual(read("Individual quota reached. It resets on 2 Jan 2027, 14:05."), [
			"usage_limit",
			new Date(2027, 0, 2, 14, 6).getTime(),
			"error",
		]);
		const resets = new Date(FAILED + HOUR).toISOString();
		assert.deepEqual(read(`{"error":{"type":"usage_limit_reached","resets_at":"${resets}"}}`), [
			"usage_limit",
			after(HOUR),
			"error",
		]);
		assert.deepEqual(read(`{"message":"{\\"type\\":\\"usage_limit_reached\\",\\"resets_at\\":\\"${resets}\\"}"}`), [
			"usage_limit",
			after(HOUR),
			"error",
		]);
	});

	it("takes the reset from the usage reading where the failure names none", () => {
		const spent = [reading([100, 2], [99, 5], [40, 9])];
		assert.deepEqual(read("429 Too Many Requests", spent), ["usage_limit", after(5 * HOUR), "usage"]);
		assert.deepEqual(read("You've hit your limit", spent), ["usage_limit", after(5 * HOUR), "usage"]);
		assert.deepEqual(read("You've hit your limit"), ["usage_limit", null, "none"]);
		assert.equal(read("429 Too Many Requests", [reading([40, 2])]), null, "a passing refusal");
	});

	it("counts only the spent limits of the model that failed", () => {
		const pools = [reading([100, 2], [10, 5])].map((account) => ({
			...account,
			limits: account.limits.map((limit, at) => ({
				...limit,
				id: ["gemini-5h", "3p-5h"][at]!,
				label: ["Gemini 5h", "Claude+GPT 5h"][at]!,
			})),
		}));
		const of = (model: string) =>
			classifyLimitFailure({ detail: "429 Too Many Requests", failedAt: FAILED, provider, model, accounts: pools });
		assert.equal(of("gemini-3-pro")?.resetAt, after(2 * HOUR));
		assert.equal(of("claude-sonnet-4-6"), null, "Gemini's spent pool stops no Claude model");

		const geminiOnly = [{ ...pools[0]!, limits: [pools[0]!.limits[0]!] }];
		assert.deepEqual(limitsForModel(geminiOnly[0]!, "claude-sonnet-4-6"), []);
		assert.equal(
			classifyLimitFailure({
				detail: "429 Too Many Requests",
				failedAt: FAILED,
				provider,
				model: "claude-sonnet-4-6",
				accounts: geminiOnly,
			}),
			null,
			"a partial report with only Gemini's pool never stops a Claude model",
		);
	});

	it("leaves out what waiting doesn't mend", () => {
		const spent = [reading([100, 2])];
		for (const detail of [
			"429 insufficient_quota: You exceeded your current quota",
			"Your credit balance is too low to access the Anthropic API.",
			"429 gemini-pro is not available on the Google AI Ultra plan. rate limit",
			"Connection error.",
		])
			assert.equal(read(detail, spent), null, detail);
	});

	it("never sets a reset that would retry in a loop", () => {
		assert.equal(canScheduleResume(after(1), FAILED), true);
		assert.equal(canScheduleResume(FAILED, FAILED), false);
		assert.equal(canScheduleResume(after(-HOUR), FAILED), false);
		assert.equal(canScheduleResume(null, FAILED), false);
		assert.equal(canScheduleResume(after(HOUR), FAILED, after(25 * HOUR)), true);
		assert.equal(canScheduleResume(after(HOUR), FAILED, after(25 * HOUR + 1)), false);
	});

	it("normalizes request ids and uses a shared cooldown for a bare 429", () => {
		const first = '429 {"type":"error","error":{"type":"rate_limit_error","request_id":"req_abc123"}}';
		const second = '429 {"type":"error","error":{"type":"rate_limit_error","request_id":"req_def456"}}';
		assert.equal(normalizeLimitDetail(first), normalizeLimitDetail(second));
		const cooldowns: Record<string, ProviderCooldown> = {
			[provider]: { provider, resetAt: after(2 * HOUR), detectedAt: FAILED, source: "error", attempts: 0 },
		};
		const found = classifyLimitFailure({
			detail: second,
			failedAt: FAILED,
			provider,
			accounts: [],
			cooldowns,
		});
		assert.deepEqual(found && [found.kind, found.resetAt, found.resetSource], [
			"usage_limit",
			after(2 * HOUR),
			"usage",
		]);
		assert.equal(classifyLimitFailure({ detail: second, failedAt: FAILED, provider, accounts: [] }), null);
		assert.equal(
			classifyLimitFailure({
				detail: second,
				failedAt: after(2 * HOUR),
				provider,
				accounts: [],
				cooldowns,
			}),
			null,
			"a cooldown that already passed does not classify it",
		);
	});
});

const SONNET = "claude-sonnet-4-6";
const HAIKU = "claude-haiku-4-5";

describe("auto-resume", () => {
	let answers: ReturnType<typeof answerUsage>;
	let t: TestServer;
	let person: PagePerson;
	let pi: WorkspaceId;
	let session: SessionId;
	let model: ModelChoice;

	const by = () => ({ kind: "person" as const, person: person.person });

	/** A new session whose conversations run on the scripted model. */
	const newSession = (name: string) =>
		t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const made = { workspace: pi, name, input: { model }, by: by() };
			return sessionOf((await makeWorkspace(things, SessionWorkspace, made, ctx)).workspace);
		}, context);

	beforeEach(async () => {
		answers = answerUsage();
		t = await testServer({ plugins: [PLUGIN, LIMITED] }, context);
		person = await owner(t, context);
		await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			pi = await things.pi({}, ctx);
			const input = { type: "anthropic", token: "claude-token" };
			const made = await makeThing(things, LimitedProvider, { workspace: pi, name: "Claude", input, by: by() }, ctx);
			model = { provider: made.thing as ProviderId, model: ids.model(SONNET), thinking: "off" };
		}, context);
		session = await newSession("Tide gaps");
	});
	afterEach(async () => {
		try {
			await t?.close(context);
		} finally {
			answers.restore();
		}
	});

	const as = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
		(await t.client(person, context)).root(run, context);

	async function agentOf(at: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const things = await ctx.get(ThingsList, { workspace: at, kind: AgentKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx));
		return ctx.get(AgentKind.contract, { workspace: at, thing: idOf(AgentKind, rows[0]!)! });
	}

	async function mainOf(at: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const agent = await agentOf(at, ctx);
		return (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	}

	const say = (text: string, at = session) =>
		as(async (ctx) => {
			const conversation = await ctx.get(AgentConversation, { session: at, conversation: await mainOf(at, ctx) });
			await withTicks(conversation, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});

	const rows = (at = session) =>
		as(async (ctx) => {
			const agent = await agentOf(at, ctx);
			return (await until(agent.conversations!, () => true, ctx)).rows;
		});

	type Failure = { conversation: ConversationKey; failedAt: EpochMs; resetAt: EpochMs };

	/** The session's conversation a failed model request stopped after `since`, once reported. */
	const stopped = (since = 0, at = session) =>
		as(async (ctx): Promise<Failure> => {
			const agent = await agentOf(at, ctx);
			const listed = await until(
				agent.conversations!,
				(list) => list.rows.some((row) => row.run.kind === "failed" && row.lastActivityAt > since),
				within("the failed run", ctx),
			);
			const row = listed.rows.find((each) => each.run.kind === "failed" && each.lastActivityAt > since)!;
			const detail = row.run.kind === "failed" ? row.run.detail! : "";
			const resetAt = Date.parse(/"resets_at":"([^"]+)"/.exec(detail)?.[1] ?? "") as EpochMs;
			return { conversation: row.conversation, failedAt: row.lastActivityAt, resetAt };
		});

	/** A conversation's messages (the main one's unless named) as `role: text`, once `test` passes them. */
	const transcript = (
		what: string,
		test: (lines: readonly string[]) => boolean,
		of: { at?: SessionId; conversation?: ConversationKey } = {},
	) =>
		as(async (ctx) => {
			const at = of.at ?? session;
			const key = of.conversation ?? (await mainOf(at, ctx));
			const conversation = await ctx.get(AgentConversation, { session: at, conversation: key });
			const linesOf = (view: unknown) =>
				((view as ConversationView | null)?.entries ?? []).flatMap((entry) =>
					(entry.model ?? []).map((message) => {
						const { content } = message as { content?: string | { type: string; text?: string }[] };
						const text = typeof content === "string" ? content : content?.map((part) => part.text ?? "").join("");
						return `${message.role}: ${text}`;
					}),
				);
			const view = await until(
				withTicks(conversation, "read")!.view,
				(now) => test(linesOf(now)),
				within(what, ctx),
			);
			return linesOf(view);
		});

	const isContinuation = (line: string) => line.startsWith("user:") && line.includes(AUTO_RESUME_PROMPT);
	const continued = (lines: readonly string[]) => lines.filter(isContinuation).length;
	const answered = (lines: readonly string[]) => {
		const at = lines.findIndex(isContinuation);
		return at >= 0 && lines.slice(at).includes("assistant: Noted.");
	};
	const anything = (lines: readonly string[]) => lines.length > 0;

	async function holdUsage(ctx: Ctx<PiRoamPrincipal>) {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: ProviderUsageKind.name, from: "" });
		const { rows: listed } = await until(things.list, (list) => list.rows.length > 0, within("provider usage", ctx));
		const thing = idOf(ProviderUsageKind, listed[0]!)!;
		return withTicks(await ctx.get(ProviderUsageKind.contract, { workspace: pi, thing }), "read", "edit")!;
	}
	/** Runs `run` on the provider usage thing, as the owner holds it. */
	const usage = <T>(run: (held: Awaited<ReturnType<typeof holdUsage>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		as(async (ctx) => run(await holdUsage(ctx), ctx));

	type ArmedList = Record<
		string,
		{
			session: string;
			conversation: string;
			armedBy: string;
			failedAt: number;
			resetAt: number;
			provider?: string | null;
			model?: string | null;
			isSubagent?: boolean;
			longWait?: boolean;
			attempts?: number;
			blocked?: boolean;
		}
	>;
	const armed = (what: string, test: (entries: ArmedList) => boolean) =>
		usage(async (held, ctx) => Object.values(await until(held.armed, test, within(what, ctx))));
	const none = () => armed("nothing set to resume", (all) => Object.keys(all).length === 0);
	const some = (count = 1) => armed(`${count} set to resume`, (all) => Object.keys(all).length === count);

	const setDefault = (enabled: boolean) => usage((held, ctx) => held.setAutoResumeDefault({ enabled }, ctx));
	const arm = (failure: Failure) => usage((held, ctx) => held.arm({ session, ...failure }, ctx));
	const past = (at: number) => sleep(at - Date.now() + 1500);

	it("sends the continuation once, at the reset, to a conversation set to resume; a replay adds none", async () => {
		await setDefault(false);
		await say(`Go. ${scripted({ resetsIn: 4000 })}`);
		const failure = await stopped();
		assert.deepEqual(await none(), [], "with automatic arming off, nothing is set");
		await assert.rejects(arm({ ...failure, failedAt: (failure.failedAt - 1) as EpochMs }), /no usage or rate limit/);
		await arm(failure);
		const [entry] = await some();
		assert.deepEqual([entry!.armedBy, entry!.resetAt], ["person", failure.resetAt]);
		assert.equal(continued(await transcript("the resumed answer", answered)), 1);
		assert.ok(Date.now() >= failure.resetAt, "not before the reset");
		assert.deepEqual(await none(), []);

		await t.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session });
			await control.send(
				{
					conversation: failure.conversation,
					text: AUTO_RESUME_PROMPT,
					author: { kind: "plugin", plugin: providerUsagePlugin.name, name: "Provider usage" },
					requestId: `limit-resume:${failure.conversation}:${failure.failedAt}:${failure.resetAt}`,
					whenBusy: "followUp",
				},
				ctx,
			);
		}, context);
		await sleep(1000);
		assert.equal(continued(await transcript("the transcript", anything)), 1);
	});

	it("never sends for a later failure what was set for an earlier one, and continues at once when asked", async () => {
		await setDefault(false);
		await say(`Go. ${scripted({ resetsIn: 5000 })}`);
		const first = await stopped();
		await arm(first);
		await say(`Again. ${scripted({ fail: "The model's process ended." })}`);
		const second = await stopped(first.failedAt);
		await assert.rejects(arm({ ...second, resetAt: first.resetAt }), /no usage or rate limit/);
		await past(first.resetAt);
		assert.deepEqual(await none(), []);
		assert.equal(continued(await transcript("the transcript", anything)), 0);

		const to = { ...model, model: ids.model(HAIKU) };
		const resume = () =>
			usage((held, ctx) => held.resumeNow({ session, conversation: second.conversation, model: to }, ctx));
		await resume();
		assert.equal(continued(await transcript("the resumed answer", answered)), 1);
		assert.equal((await rows())[0]!.model?.model, HAIKU);
		await assert.rejects(resume(), /no failed model request/);
	});

	it("keeps the default, what is set and what was cancelled through a restart", async () => {
		await setDefault(true);
		const other = await newSession("Harbour dues");
		await say(`Go. ${scripted({ resetsIn: 15_000 })}`);
		await say(`Go. ${scripted({ resetsIn: 15_000 })}`, other);
		const set = await some(2);
		assert.deepEqual(
			set.map((entry) => entry.armedBy),
			["auto", "auto"],
		);
		const cancelled = set.find((entry) => entry.session === other)!;
		await usage((held, ctx) =>
			held.disarm({ session: other, conversation: cancelled.conversation as ConversationKey }, ctx),
		);
		const [kept] = await some(1);

		t = await t.restart(context);
		person = await owner(t, context);
		assert.equal(await usage((held, ctx) => until(held.autoResumeDefault, () => true, ctx)), true);
		assert.deepEqual(await some(1), [kept]);
		assert.equal(continued(await transcript("the resumed answer", answered)), 1);
		await past(cancelled.resetAt);
		assert.deepEqual(await none(), [], "the cancelled failure stays cancelled");
		assert.equal(continued(await transcript("the other transcript", anything, { at: other })), 0);
	});

	const spawn = (task: string, wait: boolean) =>
		scripted({
			code: `await tools.pi__subagents__tools__spawn(${JSON.stringify({ name: "scout", task, wait })}); return {}`,
		});
	const subagentStopped = (at: SessionId = session) =>
		as(async (ctx) => {
			const agent = await agentOf(at, ctx);
			const main = await mainOf(at, ctx);
			const listed = await until(
				agent.conversations!,
				(list) => list.rows.some((row) => row.conversation !== main && row.run.kind === "failed"),
				within("the stopped subagent", ctx),
			);
			const sub = listed.rows.find((row) => row.conversation !== main)!;
			return { main, conversation: sub.conversation, failedAt: sub.lastActivityAt as EpochMs };
		});

	it("sets and resumes a subagent that hit a limit while the main conversation went on", async () => {
		await setDefault(true);
		await say(`Delegate. ${spawn(`Look. ${scripted({ resetsIn: 6000 })}`, false)}`);
		const { main, conversation } = await subagentStopped();
		const [entry] = await some();
		assert.deepEqual([entry!.conversation, entry!.armedBy], [conversation, "auto"]);
		assert.notEqual((await rows()).find((row) => row.conversation === main)!.run.kind, "failed");
		const lines = await transcript("the resumed subagent", answered, { conversation });
		assert.equal(continued(lines), 1);
		assert.deepEqual(await none(), []);
		assert.equal(continued(await transcript("the main transcript", anything)), 0);
	});

	it("gives an agent what the drawer shows of a stopped subagent, and lets it act on it", async () => {
		await setDefault(false);
		await say(`Delegate. ${spawn(`Look. ${scripted({ resetsIn: 3_600_000 })}`, true)}`);
		const { conversation } = await subagentStopped();
		await transcript("the delegating answer", (lines) => lines.includes("assistant: Done."));
		const code = `
			const usage = tools.gdezan.provider_usage.usage;
			const before = await usage.recovery_status({});
			const [sub] = before.stopped;
			const resetAt = new Date(sub.resetAt).toISOString();
			const armed = await usage.arm_auto_resume({ conversation: sub.conversation, resetAt });
			const after = await usage.recovery_status({});
			const cancelled = await usage.cancel_auto_resume({ conversation: sub.conversation });
			const get = await usage.get_usage({});
			const resumed = await usage.resume_now({
				conversation: sub.conversation,
				model: { ...get.model, model: "${HAIKU}" },
			});
			return { before, armed, after, cancelled, get, resumed };
		`;
		await say(`Look after it. ${scripted({ code })}`);
		const lines = await transcript(
			"the agent's answer",
			(all) => all.filter((line) => line === "assistant: Done.").length === 2,
		);
		const result = lines.findLast((line) => line.startsWith("toolResult:"))!;
		type Stopped = {
			conversation: string;
			kind: string;
			resetAt: number;
			resetSource: string;
			canSchedule: boolean;
			detail: string;
			model: { model: string };
			armed: { armedBy: string } | null;
		};
		const ran = JSON.parse(result.slice(result.indexOf("{"))) as {
			before: { stopped: Stopped[] };
			armed: { armed: { conversation: string; armedBy: string } };
			after: { stopped: Stopped[] };
			cancelled: unknown;
			get: { current: { limits: { limit: string; remainingPercent: number; applicable: boolean }[] } };
			resumed: unknown;
		};
		assert.equal(ran.before.stopped.length, 1);
		const [sub] = ran.before.stopped;
		assert.deepEqual(
			[sub!.conversation, sub!.kind, sub!.resetSource, sub!.canSchedule, sub!.model.model, sub!.armed],
			[conversation, "usage_limit", "error", true, SONNET, null],
		);
		assert.match(sub!.detail, /usage_limit_reached/);
		assert.deepEqual([ran.armed.armed.conversation, ran.armed.armed.armedBy], [conversation, "agent"]);
		assert.equal(ran.after.stopped[0]!.armed?.armedBy, "agent");
		assert.deepEqual([ran.cancelled, ran.resumed], [{ cancelled: true }, { resumed: true }]);
		assert.deepEqual(
			ran.get.current.limits.map(({ remainingPercent, applicable }) => [remainingPercent, applicable]),
			[
				[58, true],
				[39, true],
				[12, false],
			],
			"Fable's limit is not Sonnet's",
		);
		assert.equal(continued(await transcript("the resumed subagent", answered, { conversation })), 1);
		assert.equal((await rows()).find((row) => row.conversation === conversation)!.model?.model, HAIKU);
		assert.deepEqual(await none(), []);
	});

	it("reports a newer limit failure as unarmed in recovery_status when an earlier failure was armed", async () => {
		await setDefault(false);
		await say(`Delegate. ${spawn(`First. ${scripted({ resetsIn: 3_600_000 })}`, true)}`);
		const first = await subagentStopped();
		await transcript("the first delegating answer", (lines) => lines.includes("assistant: Done."));
		const firstRow = (await rows()).find((row) => row.conversation === first.conversation)!;
		await arm({
			conversation: first.conversation,
			failedAt: firstRow.lastActivityAt,
			resetAt: (firstRow.lastActivityAt + 3_600_000) as EpochMs,
		});
		await say(
			`Retry subagent. ${scripted({
				code: `await tools.pi__subagents__tools__send(${JSON.stringify({
					to: "scout",
					message: `Second. ${scripted({ resetsIn: 7_200_000 })}`,
					wait: true,
				})}); return await tools.gdezan.provider_usage.usage.recovery_status({});`,
			})}`,
		);
		const lines = await transcript(
			"the second status check",
			(all) => all.filter((line) => line === "assistant: Done.").length === 2,
		);
		const result = lines.findLast((line) => line.startsWith("toolResult:"))!;
		const status = JSON.parse(result.slice(result.indexOf("{"))) as {
			stopped: { conversation: string; failedAt: number; armed: unknown }[];
		};
		const sub = status.stopped.find((each) => each.conversation === first.conversation)!;
		assert.ok(sub.failedAt > firstRow.lastActivityAt, "the subagent hit a newer failure");
		assert.equal(sub.armed, null, "an arm for the earlier failure does not mark the newer failure armed");
	});

	it("reports an unarmed limit failure with no reset in recovery_status without throwing", async () => {
		await say(`Delegate. ${spawn(`No reset. ${scripted({ fail: "You've hit your usage limit." })}`, true)}`);
		const stoppedSub = await subagentStopped();
		await transcript("the delegating answer", (lines) => lines.includes("assistant: Done."));
		await say(
			`Check status. ${scripted({
				code: "return await tools.gdezan.provider_usage.usage.recovery_status({});",
			})}`,
		);
		const lines = await transcript(
			"the status answer",
			(all) => all.filter((line) => line === "assistant: Done.").length === 2,
		);
		const result = lines.findLast((line) => line.startsWith("toolResult:"))!;
		const status = JSON.parse(result.slice(result.indexOf("{"))) as {
			stopped: {
				conversation: string;
				resetAt: number | null;
				resetSource: string;
				canSchedule: boolean;
				armed: unknown;
			}[];
		};
		const sub = status.stopped.find((each) => each.conversation === stoppedSub.conversation)!;
		assert.deepEqual([sub.resetAt, sub.resetSource, sub.canSchedule, sub.armed], [null, "none", false, null]);
	});

	it("sets a bare refusal to resume once a later usage reading says when it ends", async (test) => {
		await setDefault(true);
		await say(`Go. ${scripted({ fail: "Quota exceeded for this model." })}`);
		const failure = await stopped();
		await sleep(1000);
		assert.deepEqual(await none(), [], "no reset is known yet");

		answers.claude.session = 100;
		const { now } = Date;
		const later = test.mock.method(Date, "now", () => now() + 30_000);
		await usage((held, ctx) => held.refresh({}, ctx));
		later.mock.restore();
		const [entry] = await some();
		assert.deepEqual([entry!.armedBy, entry!.failedAt], ["auto", failure.failedAt]);
		assert.ok(entry!.resetAt > Date.now() + 2 * HOUR, "the session limit's reset");
	});

	it("arms stopped conversations by default and marks waits over six hours", async () => {
		await say(`Go. ${scripted({ resetsIn: 12 * HOUR })}`);
		const failure = await stopped();
		const [entry] = await some();
		assert.deepEqual(
			[entry!.armedBy, entry!.model, entry!.isSubagent, entry!.longWait, entry!.attempts, entry!.blocked],
			["auto", SONNET, false, true, 0, false],
		);
		assert.equal(entry!.resetAt, failure.resetAt);
	});

	it("shares a provider cooldown so another conversation's bare 429 arms at once", async () => {
		const other = await newSession("Harbour dues");
		const providerId = model.provider as ProviderId;
		await say(`Go. ${scripted({ resetsIn: 2 * HOUR })}`);
		const first = await stopped();
		const [firstEntry] = await some();
		assert.equal(firstEntry!.resetAt, first.resetAt);
		const cooldown = await usage(async (held, ctx) => {
			const all = await until(
				held.cooldowns,
				(map) => map[providerId] !== undefined,
				within("the shared cooldown", ctx),
			);
			return all[providerId]!;
		});
		assert.equal(cooldown.resetAt, first.resetAt);
		assert.equal(cooldown.source, "error");

		await say(
			`Again. ${scripted({
				fail: '429 {"type":"error","error":{"type":"rate_limit_error","request_id":"req_other"}}',
			})}`,
			other,
		);
		const entries = await some(2);
		const second = entries.find((entry) => entry.session === other)!;
		assert.equal(second!.armedBy, "auto");
		assert.equal(second!.resetAt, cooldown.resetAt);
	});

	it("disarms and resumes all armed conversations by provider", async () => {
		const other = await newSession("Harbour dues");
		const providerId = model.provider as ProviderId;
		await say(`Go. ${scripted({ resetsIn: 3_600_000 })}`);
		await say(`Go. ${scripted({ resetsIn: 3_600_000 })}`, other);
		const first = await stopped();
		const second = await stopped(0, other);
		await some(2);

		const cancelled = await usage((held, ctx) => held.disarmAll({ provider: providerId }, ctx));
		assert.deepEqual(cancelled, { cancelled: 2 });
		await none();

		await usage(async (held, ctx) => {
			await held.arm({ session, ...first }, ctx);
			await held.arm({ session: other, ...second }, ctx);
		});
		await some(2);
		const resumed = await usage((held, ctx) => held.resumeAll({ provider: providerId }, ctx));
		assert.deepEqual(resumed, { resumed: 2, skipped: 0 });
		await none();
		assert.equal(continued(await transcript("the first resumed answer", answered)), 1);
		assert.equal(continued(await transcript("the second resumed answer", answered, { at: other })), 1);
	});

	it("lets an agent read cooldowns and resume or cancel all conversations it can reach", async () => {
		const other = await newSession("Harbour dues");
		const providerId = model.provider as ProviderId;
		await say(`Go. ${scripted({ resetsIn: 3_600_000 })}`, other);
		await stopped(0, other);
		await say(`Delegate. ${spawn(`Look. ${scripted({ resetsIn: 3_600_000 })}`, true)}`);
		const { conversation } = await subagentStopped();
		await transcript("the delegating answer", (lines) => lines.includes("assistant: Done."));
		const code = `
			const usage = tools.gdezan.provider_usage.usage;
			const status = await usage.recovery_status({});
			const cancelled = await usage.cancel_all_auto_resume({});
			const sub = status.stopped.find((each) => each.conversation === "${conversation}");
			const rearmed = await usage.arm_auto_resume({
				conversation: sub.conversation,
				resetAt: new Date(sub.resetAt).toISOString(),
			});
			const resumed = await usage.resume_all({});
			return { status, cancelled, rearmed, resumed };
		`;
		await say(`Manage. ${scripted({ code })}`);
		const lines = await transcript(
			"the management answer",
			(all) => all.filter((line) => line === "assistant: Done.").length === 2,
		);
		const result = lines.findLast((line) => line.startsWith("toolResult:"))!;
		const ran = JSON.parse(result.slice(result.indexOf("{"))) as {
			status: {
				autoResumeDefault: boolean;
				cooldowns: { provider: string; resetAt: number; attempts: number }[];
				armed: {
					conversation: string;
					armedBy: string;
					model?: string | null;
					isSubagent?: boolean;
					longWait?: boolean;
					attempts?: number;
					blocked?: boolean;
				}[];
			};
			cancelled: { cancelled: number };
			rearmed: { armed: { conversation: string; armedBy: string } };
			resumed: { resumed: number; skipped: number };
		};
		assert.equal(ran.status.autoResumeDefault, true);
		assert.ok(
			ran.status.cooldowns.some((each) => each.provider === providerId && each.resetAt > Date.now()),
			"recovery_status lists the active cooldown",
		);
		const own = ran.status.armed.find((entry) => entry.conversation === conversation)!;
		assert.deepEqual(
			[own.isSubagent, own.longWait, own.attempts, own.blocked, own.model],
			[true, false, 0, false, SONNET],
		);
		assert.deepEqual(ran.cancelled, { cancelled: 1 });
		assert.deepEqual([ran.rearmed.armed.conversation, ran.rearmed.armed.armedBy], [conversation, "agent"]);
		assert.deepEqual(ran.resumed, { resumed: 1, skipped: 1 });
		const remaining = await some(1);
		assert.equal(remaining[0]!.session, other);
		assert.equal(continued(await transcript("the resumed subagent", answered, { conversation })), 1);
		assert.equal(continued(await transcript("the other transcript", anything, { at: other })), 0);
	});

	it("resumes a subagent before a main conversation and staggers them after a healthy probe", async () => {
		await say(`Main. ${scripted({ resetsIn: 3_600_000 })}`);
		const mainFailure = await stopped();
		const other = await newSession("Harbour dues");
		await say(`Delegate. ${spawn(`Look. ${scripted({ resetsIn: 3_600_000 })}`, false)}`, other);
		const { conversation: subConversation, failedAt: subFailedAt } = await subagentStopped(other);
		const resetAt = (Date.now() + 3_000) as EpochMs;
		await usage(async (held, ctx) => {
			await held.arm(
				{ session, conversation: mainFailure.conversation, failedAt: mainFailure.failedAt, resetAt },
				ctx,
			);
			await held.arm({ session: other, conversation: subConversation, failedAt: subFailedAt, resetAt }, ctx);
		});
		const entries = await some(2);
		assert.ok(entries.every((entry) => entry.resetAt === resetAt));

		const subAt = await transcript("the subagent continuation", (lines) => continued(lines) === 1, {
			at: other,
			conversation: subConversation,
		}).then(() => Date.now());
		assert.ok(subAt >= resetAt, "not before the reset");
		assert.equal(
			continued(await transcript("the main transcript", anything)),
			0,
			"the main conversation waits for the probe to settle",
		);
		const mainAt = await transcript("the main continuation", (lines) => continued(lines) === 1).then(() =>
			Date.now(),
		);
		assert.ok(mainAt - subAt >= 2_000, `the main conversation is staggered (${mainAt - subAt}ms)`);
		assert.equal(
			continued(await transcript("the subagent answer", answered, { at: other, conversation: subConversation })),
			1,
		);
		assert.equal(continued(await transcript("the main answer", answered)), 1);
	});
});
