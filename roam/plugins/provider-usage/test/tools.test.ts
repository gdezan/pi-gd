// The agents' tools through a real session worker, as a script calls them, over logins living in Pi.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { answerUsage, signIn, TEST_LOGINS } from "./stand-ins.ts";

const PLUGIN = join(import.meta.dirname, "..");
let answers: ReturnType<typeof answerUsage>;
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	answers = answerUsage();
	t = await testServer({ plugins: [PLUGIN, TEST_LOGINS, TEST_MODEL_PROVIDER] }, context);
	await signIn(t, await owner(t, context), context);
	h = await testHarness(t, { plugins: [PLUGIN] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		answers.restore();
	}
});

/** What `code` returns, run by the agent. */
async function script<T>(code: string): Promise<T> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go.", context)).status, "done");
	const { text } = h.results().at(-1)!;
	const at = text.search(/[[{]/);
	assert.notEqual(at, -1, text);
	return JSON.parse(text.slice(at)) as T;
}

type Answer = {
	checkedAt: string;
	providers: {
		name: string;
		sampledAt: string | null;
		stale: boolean;
		plan: string | null;
		limits: {
			limit: string;
			usedPercent: number;
			remainingPercent: number;
			high: boolean;
			evenPacePercent: number | null;
		}[];
		resetCredits: { count: number } | null;
		note: string | null;
	}[];
};
const LIMITS = "return tools.gdezan.provider_usage.usage.limits({})";
const REFRESH = "return tools.gdezan.provider_usage.usage.refresh({})";
const named = ({ providers }: Answer, name: string) => providers.find((each) => each.name === name)!;
const used = (answer: Answer, name: string) =>
	named(answer, name).limits.map(({ limit, usedPercent }) => [limit, usedPercent]);

it("reads each provider's limits with its own sign-in, and keeps the last ones while a check fails", async (test) => {
	const first = await script<Answer>(LIMITS);
	assert.deepEqual(used(first, "Anthropic"), [
		["Session", 42],
		["Weekly", 61],
		["Fable", 88],
	]);
	assert.deepEqual(
		named(first, "Anthropic").limits.map(({ remainingPercent }) => remainingPercent),
		[58, 39, 12],
	);
	assert.deepEqual(
		named(first, "Anthropic").limits.map(({ high }) => high),
		[false, false, true],
	);
	assert.equal(named(first, "Anthropic").resetCredits?.count, 1);
	assert.deepEqual(used(first, "OpenCode Go"), [
		["Session", 5],
		["Weekly", 22],
		["Monthly", 47],
	]);
	const paces = named(first, "OpenCode Go").limits.map(({ evenPacePercent }) => evenPacePercent);
	assert.ok(
		paces.every((pace) => pace !== null && pace > 0 && pace < 100),
		`every limit has a pace: ${paces}`,
	);
	assert.deepEqual(used(first, "Work key"), []);
	assert.equal(named(first, "Work key").sampledAt, null);
	assert.equal(named(first, "Work key").stale, false);
	assert.match(named(first, "Work key").note ?? "", /API key/);
	assert.equal(named(first, "Radius"), undefined, "a provider without limits is left out");
	assert.deepEqual([...new Set(answers.asked)].sort(), [
		"Bearer claude-token /api/oauth/usage",
		"Bearer go-key /zen/go/v1/usage",
	]);

	const { now } = Date;
	test.mock.method(Date, "now", () => now() + 30_000);
	answers.claude.session = 70;
	const second = await script<Answer>(REFRESH);
	assert.deepEqual(used(second, "Anthropic")[0], ["Session", 70]);
	const { sampledAt } = named(second, "Anthropic");
	assert.ok(sampledAt && sampledAt > first.checkedAt && sampledAt <= second.checkedAt);
	assert.equal(named(second, "Anthropic").stale, false);

	test.mock.method(Date, "now", () => now() + 60_000);
	answers.claude.status = 429;
	const failed = await script<Answer>(REFRESH);
	assert.deepEqual(used(failed, "Anthropic")[0], ["Session", 70], "the last limits stay");
	assert.ok(failed.checkedAt > second.checkedAt);
	assert.equal(named(failed, "Anthropic").sampledAt, sampledAt);
	assert.equal(named(failed, "Anthropic").stale, true);
	assert.equal(named(failed, "OpenCode Go").stale, false);
	assert.ok(named(failed, "OpenCode Go").sampledAt! > second.checkedAt);
	assert.match(named(failed, "Anthropic").note ?? "", /limited for now/);
});

it("reads Antigravity's limits from agy, and says when agy asks for a sign-in or is missing", async (test) => {
	const first = await script<Answer>(LIMITS);
	assert.deepEqual(used(first, "Antigravity"), [
		["Gemini 5h", 5],
		["Gemini wk", 3],
		["Claude+GPT 5h", 0],
		["Claude+GPT wk", 76],
	]);
	const [fiveHours] = named(first, "Antigravity").limits;
	assert.ok(fiveHours!.evenPacePercent! > 0, "the window's length gives it a pace");

	const { now } = Date;
	test.mock.method(Date, "now", () => now() + 30_000);
	answers.agy("signedOut");
	const signedOut = named(await script<Answer>(REFRESH), "Antigravity");
	assert.equal(signedOut.note, "Antigravity credentials are not configured; run `agy` to sign in");
	assert.equal(signedOut.limits.length, 4, "the last limits stay");

	test.mock.method(Date, "now", () => now() + 60_000);
	answers.agy("missing");
	const missing = named(await script<Answer>(REFRESH), "Antigravity");
	assert.equal(missing.note, "Antigravity is not configured; install the `agy` CLI and sign in");
});

const USAGE = "const usage = tools.gdezan.provider_usage.usage;";

it("says what is left, with the model the conversation runs on, and checks again when asked", async (test) => {
	type Current = Answer & { model: { provider: string; model: string; thinking: string }; current: unknown };
	const first = await script<Current>(`${USAGE} return usage.get_usage({})`);
	assert.equal(first.model.model, "faux-1");
	assert.equal(first.model.thinking, "off");
	assert.equal(first.current, null, "the test model has no usage to read");
	assert.equal(named(first, "Anthropic").limits[0]!.remainingPercent, 58);

	const { now } = Date;
	test.mock.method(Date, "now", () => now() + 30_000);
	answers.claude.session = 70;
	assert.equal(
		named(await script<Current>(`${USAGE} return usage.get_usage({})`), "Anthropic").limits[0]!.usedPercent,
		42,
	);
	const again = await script<Current>(`${USAGE} return usage.get_usage({ refresh: true })`);
	assert.equal(named(again, "Anthropic").limits[0]!.remainingPercent, 30);
	test.mock.method(Date, "now", () => now() + 60_000);
	answers.claude.status = 429;
	const failed = await script<Current>(`${USAGE} return usage.get_usage({ refresh: true })`);
	assert.equal(named(failed, "Anthropic").stale, true);
	assert.equal(named(failed, "Anthropic").sampledAt, named(again, "Anthropic").sampledAt);
});

it("sets the default, and refuses what names no stopped conversation of its own", async () => {
	const failedAt = new Date(Date.now() - 60_000).toISOString();
	const resetAt = new Date(Date.now() + 3_600_000).toISOString();
	type Status = { autoResumeDefault: boolean; armed: unknown[]; stopped: unknown[] };
	const ran = await script<{
		before: Status;
		off: unknown;
		on: unknown;
		turnedOn: Status;
		cancelled: unknown;
		refusals: string[];
	}>(`${USAGE}
		const before = await usage.recovery_status({});
		const off = await usage.set_auto_resume_default({ enabled: false });
		const on = await usage.set_auto_resume_default({ enabled: true });
		const turnedOn = await usage.recovery_status({});
		const cancelled = await usage.cancel_auto_resume({});
		const refusal = (call) => call.then(() => "none", String);
		const refusals = [
			await refusal(usage.arm_auto_resume({ failedAt: "${resetAt}", resetAt: "${failedAt}" })),
			await refusal(usage.arm_auto_resume({ resetAt: "${resetAt}" })),
			await refusal(usage.arm_auto_resume({ failedAt: "${failedAt}", resetAt: "${resetAt}" })),
			await refusal(
				usage.arm_auto_resume({ session: "another", failedAt: "${failedAt}", resetAt: "${resetAt}" }),
			),
			await refusal(usage.resume_now({})),
		];
		return { before, off, on, turnedOn, cancelled, refusals };
	`);
	assert.deepEqual([ran.before.autoResumeDefault, ran.before.armed, ran.before.stopped], [true, [], []]);
	assert.deepEqual(ran.off, { autoResumeDefault: false });
	assert.deepEqual(ran.on, { autoResumeDefault: true });
	assert.equal(ran.turnedOn.autoResumeDefault, true);
	assert.deepEqual(ran.cancelled, { cancelled: false });
	const expected = [
		/after the failure/,
		/no failed run/,
		/no usage or rate limit/,
		/may not resume this session/,
		/no failed model request/,
	];
	assert.equal(ran.refusals.length, expected.length);
	for (const [at, refusal] of ran.refusals.entries()) assert.match(refusal, expected[at]!);
});

it("lets an agent that is only a Viewer read auto-resume, not change it", async () => {
	const person = await owner(t, context);
	await (await t.client(person, context)).root(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: h.workspace }), "share")!;
		await share.setRole({ party: { kind: "agent", session: h.session }, role: "viewer" }, ctx);
	}, context);
	const failedAt = new Date(Date.now() - 60_000).toISOString();
	const resetAt = new Date(Date.now() + 3_600_000).toISOString();
	const [status, ...refusals] = await script<[{ autoResumeDefault: boolean }, ...string[]]>(`${USAGE}
		const refusal = (call) => call.then(() => "none", String);
		return [
			await usage.recovery_status({}),
			await refusal(usage.set_auto_resume_default({ enabled: true })),
			await refusal(usage.arm_auto_resume({ failedAt: "${failedAt}", resetAt: "${resetAt}" })),
			await refusal(usage.cancel_auto_resume({})),
			await refusal(usage.resume_now({})),
		];
	`);
	assert.equal(status.autoResumeDefault, true);
	assert.equal(refusals.length, 4);
	for (const refusal of refusals) assert.match(refusal, /may not change auto-resume/);
});
