// The agents' tools: what the usage card shows, its Check again, and auto-resume.
import {
	arr,
	bool,
	type Ctx,
	defineFacet,
	type EpochMs,
	forbidden,
	int,
	invalid,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	sessionOf,
	str,
	union,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, conversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	ROLE_FIX,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type Account,
	ArmedResume,
	armedKey,
	type Limit,
	ProviderCooldown,
	ProviderUsageKind,
	type Usage,
} from "./contract.ts";
import { stoppedConversations } from "./conversations.ts";
import { evenUsedOf, HIGH, limitsForModel, remainingOf, staleSampleOf, usedOf } from "./limits.ts";
import { canScheduleResume, classifyLimitFailure } from "./limits-detect.ts";

type Here = SessionObjects["here"];

const Text = union([str(), nul()]);

const LIMIT = {
	limit: str(),
	usedPercent: num(),
	remainingPercent: num(),
	high: bool(),
	evenPacePercent: union([num(), nul()]),
	resetsAt: Text,
};
const ROW = {
	provider: ProviderId,
	name: str(),
	sampledAt: Text,
	stale: bool(),
	plan: Text,
	resetCredits: union([obj({ count: num(), nextExpiresAt: Text }), nul()]),
	note: Text,
	link: Text,
};
const Row = obj({ ...ROW, limits: arr(obj(LIMIT)) });
const Answer = obj({ checkedAt: str(), providers: arr(Row) });

const FIELDS =
	"`checkedAt` is the latest check, not necessarily a success. Each provider's `sampledAt` is its last successful " +
	"reading (`null`: none); `stale` means the last check failed and the figures are from that earlier reading. " +
	"Each provider's `limits`: `usedPercent`, `remainingPercent` (the allowance left), `high` (85 or more used), " +
	"`evenPacePercent` (what even spending would have used now: less than `usedPercent` means it runs out before " +
	"`resetsAt`; `null`: unknown). `note`: why there are no limits, or why these are the last ones read; `link`: the " +
	"provider's own usage page; `resetCredits`: banked resets a person may use there.";

const CurrentUsage = obj({
	checkedAt: str(),
	model: union([ModelChoice, nul()]),
	current: union([obj({ ...ROW, limits: arr(obj({ ...LIMIT, applicable: bool() })) }), nul()]),
	providers: arr(Row),
});

/** The conversation a tool acts on: the calling one unless it names another. */
const Target = { session: opt(SessionId), conversation: opt(ConversationKey) };

const Stopped = obj({
	conversation: ConversationKey,
	failedAt: num(),
	kind: oneOf("usage_limit", "rate_limit"),
	resetAt: union([num(), nul()]),
	resetSource: oneOf("error", "usage", "none"),
	canSchedule: bool(),
	detail: str(),
	model: union([ModelChoice, nul()]),
	isSubagent: bool(),
	armed: union([ArmedResume, nul()]),
});

export default defineFacet((_host, self) => {
	thingTools(self, ProviderUsageKind, {
		description:
			"Provider usage: how much of this Pi's model providers' subscription limits is left; auto-resume of " +
			"conversations a limit stopped.",
		tools: ({ here, agent }) => [
			getUsage(here),
			limits(here),
			refresh(here),
			recoveryStatus(here, agent),
			setAutoResumeDefault(here),
			armAutoResume(here, agent),
			cancelAutoResume(here),
			resumeNow(here),
			resumeAll(here),
			cancelAllAutoResume(here),
		],
	});
});

function getUsage(here: Here) {
	return defineTool({
		name: "get-usage",
		description:
			"How much of your own subscription allowance is left. `model` is the model this conversation runs on; " +
			"`current` is that model's provider, whose limits marked `applicable` are the ones your work spends " +
			"(`null`: its usage can't be read, or it has no limits); `providers` is every provider with limits, " +
			'`current` among them. To keep a budget such as "work until 80% is left", stop when any `applicable` ' +
			"limit of `current` has a `remainingPercent` of 80 or less. Checks run every 5 minutes; " +
			`\`refresh: true\` checks again now (one under 10 seconds old is answered as it is). ${FIELDS}`,
		parameters: obj({ refresh: opt(bool()) }),
		structuredOutputSchema: CurrentUsage,
		replay: "safe",
		execute: async ({ refresh }, api, context) => {
			const { model, thinkingLevel } = await api.agent(context);
			const usage = await chord((ctx) => read(here, refresh === true, ctx), context);
			const now = Date.now();
			// The harness configures a conversation's model by the model provider's id and the model's id there.
			const choice =
				model === undefined
					? null
					: {
							provider: model.provider as ProviderId,
							model: model.modelId as ModelId,
							thinking: (thinkingLevel ?? "off") as Static<typeof ModelChoice>["thinking"],
						};
			const account = usage.accounts.find(({ provider }) => provider === choice?.provider);
			const applicable = account === undefined ? [] : limitsForModel(account, choice?.model);
			return answered({
				...answerOf(usage, now),
				model: choice,
				current:
					account === undefined
						? null
						: {
								...rowOf(account, now),
								limits: account.limits.map((limit) => ({
									...limitOf(limit, now),
									applicable: applicable.includes(limit),
								})),
							},
			});
		},
	});
}

function limits(here: Here) {
	return defineTool({
		name: "limits",
		description: `Reads how much is used of the limits of the model providers in this Pi that have any, checked every 5 minutes while in use. ${FIELDS}`,
		parameters: obj({}),
		structuredOutputSchema: Answer,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(answerOf(await chord((ctx) => read(here, false, ctx), context), Date.now())),
	});
}

function refresh(here: Here) {
	return defineTool({
		name: "refresh",
		description: `Checks every provider's limits now (a check under 10 seconds old is answered as it is) and answers them. ${FIELDS}`,
		parameters: obj({}),
		structuredOutputSchema: Answer,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(answerOf(await chord((ctx) => read(here, true, ctx), context), Date.now())),
	});
}

function recoveryStatus(here: Here, agent: SessionObjects["agent"]) {
	return defineTool({
		name: "recovery-status",
		description:
			"Reads auto-resume: `autoResumeDefault` (whether every conversation a usage or rate limit stops is set to " +
			"resume by itself; on by default), `cooldowns` (active shared provider cooldowns), `currentConversation` " +
			"(yours, with `armed` if it is set to resume), `armed` (every conversation set to resume, with whether it " +
			"waits more than six hours, is a subagent, how many refused continuations it had and whether it is " +
			"blocked for a person) and `stopped` (each conversation of your session that a limit has stopped now: " +
			"the failure's `detail` and `model`, when it resets and whether that is from the failure's words or from " +
			"the usage reading, `canSchedule` (`arm-auto-resume` takes that reset) and `armed`). Times are " +
			"milliseconds since 1970.",
		parameters: obj({}),
		structuredOutputSchema: obj({
			autoResumeDefault: bool(),
			cooldowns: arr(ProviderCooldown),
			currentConversation: obj({
				session: SessionId,
				conversation: ConversationKey,
				armed: union([ArmedResume, nul()]),
			}),
			armed: arr(ArmedResume),
			stopped: arr(Stopped),
		}),
		replay: "safe",
		execute: async (_args, api, context) =>
			answered(
				await chord(async (ctx) => {
					const given = await usageThing(here, "read", ctx);
					const autoResumeDefault = await until(given.autoResumeDefault!, () => true, ctx);
					const armed = await until(given.armed!, () => true, ctx);
					const cooldowns = await until(given.cooldowns!, () => true, ctx);
					const session = sessionOf(here.info.value.workspace);
					const conversation = conversationKey(api.conversationId);
					const { accounts } = await read(here, false, ctx);
					const now = Date.now();
					const stopped = (await stoppedConversations(agent, ctx)).flatMap(({ model, detail, ...each }) => {
						const entry = armed[armedKey(session, each.conversation)];
						const matched = entry?.failedAt === each.failedAt ? entry : null;
						const failure = classifyLimitFailure({
							detail,
							failedAt: each.failedAt,
							provider: model?.provider ?? null,
							model: model?.model ?? null,
							accounts,
							cooldowns,
						});
						if (failure === null && matched === null) return [];
						const kind = failure === null ? "usage_limit" : failure.kind;
						const resetAt = failure === null ? matched!.resetAt : failure.resetAt;
						const resetSource = failure === null ? "usage" : failure.resetSource;
						return {
							...each,
							kind,
							resetAt,
							resetSource,
							canSchedule: canScheduleResume(resetAt, each.failedAt, now),
							detail: failure === null ? (detail?.trim() ?? "") : failure.detail,
							model,
							armed: matched,
						};
					});
					return {
						autoResumeDefault,
						cooldowns: Object.values(cooldowns).filter((each) => each.resetAt > now),
						currentConversation: {
							session,
							conversation,
							armed: armed[armedKey(session, conversation)] ?? null,
						},
						armed: Object.values(armed),
						stopped,
					};
				}, context),
			),
	});
}

function setAutoResumeDefault(here: Here) {
	return defineTool({
		name: "set-auto-resume-default",
		description:
			"Turns auto-resume on or off for the whole Pi (on by default): when on, a conversation that a usage or rate " +
			'limit stops is sent "Continue where you left off." once the limit resets. Also arms the ones stopped ' +
			"now. Turning it off cancels nothing already set.",
		parameters: obj({ enabled: bool() }),
		structuredOutputSchema: obj({ autoResumeDefault: bool() }),
		replay: "safe",
		execute: async ({ enabled }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const given = await usageThing(here, "edit", ctx);
					await given.setAutoResumeDefault({ enabled }, ctx);
					return { autoResumeDefault: await until(given.autoResumeDefault!, () => true, ctx) };
				}, context),
			),
	});
}

function armAutoResume(here: Here, agent: SessionObjects["agent"]) {
	return defineTool({
		name: "arm-auto-resume",
		description:
			'Sets a conversation of your session that a limit stopped to resume: at `resetAt` it is sent "Continue ' +
			'where you left off.", unless it has gone on by itself. `resetAt` and `failedAt` are ISO 8601 times; left ' +
			"out, `failedAt` is that of the conversation's failed run, and `session` and `conversation` are yours. " +
			"Answers what was set (`null`: the reset had passed and it was sent at once).",
		parameters: obj({ resetAt: str(), failedAt: opt(str()), ...Target }),
		structuredOutputSchema: obj({ armed: union([ArmedResume, nul()]) }),
		execute: async (args, api, context) =>
			answered(
				await chord(async (ctx) => {
					const given = await usageThing(here, "edit", ctx);
					const session = args.session ?? sessionOf(here.info.value.workspace);
					const conversation = args.conversation ?? conversationKey(api.conversationId);
					// Another session's agent thing isn't held here: the server refuses it below.
					const failedAt =
						args.failedAt !== undefined
							? timeOf(args.failedAt)
							: session === sessionOf(here.info.value.workspace)
								? (await stoppedConversations(agent, ctx)).find((each) => each.conversation === conversation)
										?.failedAt
								: undefined;
					if (failedAt === undefined)
						throw invalid("args", "provider-usage: that conversation has no failed run: pass `failedAt`");
					await given.arm({ session, conversation, failedAt, resetAt: timeOf(args.resetAt) }, ctx);
					const armed = await until(given.armed!, () => true, ctx);
					return { armed: armed[armedKey(session, conversation)] ?? null };
				}, context),
			),
	});
}

function cancelAutoResume(here: Here) {
	return defineTool({
		name: "cancel-auto-resume",
		description:
			"Cancels a conversation's auto-resume, and keeps the default from setting it again for the same failure. " +
			"`session` and `conversation` are yours when left out. Answers whether something was set.",
		parameters: obj(Target),
		structuredOutputSchema: obj({ cancelled: bool() }),
		execute: async (args, api, context) =>
			answered(
				await chord(async (ctx) => {
					const given = await usageThing(here, "edit", ctx);
					const session = args.session ?? sessionOf(here.info.value.workspace);
					const conversation = args.conversation ?? conversationKey(api.conversationId);
					const armed = await until(given.armed!, () => true, ctx);
					const cancelled = armed[armedKey(session, conversation)] !== undefined;
					await given.disarm({ session, conversation }, ctx);
					return { cancelled };
				}, context),
			),
	});
}

function resumeNow(here: Here) {
	return defineTool({
		name: "resume-now",
		description:
			"Continues a conversation of your session that a failed model request stopped, such as a subagent at its " +
			'limit: sends it "Continue where you left off." now, and cancels its auto-resume. With `model`, it goes on ' +
			"with that model. `session` and `conversation` are yours when left out; `recovery-status` lists the " +
			"stopped ones.",
		parameters: obj({ ...Target, model: opt(ModelChoice) }),
		structuredOutputSchema: obj({ resumed: bool() }),
		execute: async ({ model, ...args }, api, context) =>
			answered(
				await chord(async (ctx) => {
					const given = await usageThing(here, "edit", ctx);
					await given.resumeNow!(
						{
							session: args.session ?? sessionOf(here.info.value.workspace),
							conversation: args.conversation ?? conversationKey(api.conversationId),
							...(model === undefined ? {} : { model }),
						},
						ctx,
					);
					return { resumed: true };
				}, context),
			),
	});
}

function resumeAll(here: Here) {
	return defineTool({
		name: "resume-all",
		description:
			"Continues every armed conversation you can reach now (optionally only one `provider`'s), cancelling " +
			"their auto-resume; with `model`, they go on with that model. Answers how many were resumed and how " +
			"many were skipped because you may not resume or configure their session.",
		parameters: obj({ provider: opt(ProviderId), model: opt(ModelChoice) }),
		structuredOutputSchema: obj({ resumed: int(), skipped: int() }),
		execute: async ({ provider, model }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const given = await usageThing(here, "edit", ctx);
					return await given.resumeAll!(
						{
							...(provider === undefined ? {} : { provider }),
							...(model === undefined ? {} : { model }),
						},
						ctx,
					);
				}, context),
			),
	});
}

function cancelAllAutoResume(here: Here) {
	return defineTool({
		name: "cancel-all-auto-resume",
		description:
			"Cancels auto-resume for every armed conversation you can reach (optionally only one `provider`'s). " +
			"Answers how many were cancelled.",
		parameters: obj({ provider: opt(ProviderId) }),
		structuredOutputSchema: obj({ cancelled: int() }),
		execute: async ({ provider }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const given = await usageThing(here, "edit", ctx);
					return await given.disarmAll!(provider === undefined ? {} : { provider }, ctx);
				}, context),
			),
	});
}

function timeOf(text: string): EpochMs {
	const at = Date.parse(text);
	if (Number.isNaN(at)) throw invalid("args", `provider-usage: ${text} is not an ISO 8601 time`);
	return at as EpochMs;
}

/** The Pi's provider usage thing, held by the session's agents with tick `tick`. */
async function usageThing<const T extends "read" | "edit">(here: Here, tick: T, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, ProviderUsageKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined)
		throw forbidden(
			`provider-usage: you may not ${tick === "read" ? "read the providers' usage" : "change auto-resume"} (${ROLE_FIX})`,
		);
	return given;
}

async function read(here: Here, again: boolean, ctx: Ctx<PiRoamPrincipal>): Promise<Usage> {
	const given = await usageThing(here, "read", ctx);
	await until(given.usage!, ({ checkedAt }) => checkedAt > 0, ctx);
	if (again) await given.refresh!({}, ctx);
	return given.usage!.value;
}

const answerOf = ({ accounts, checkedAt }: Usage, now: number): Static<typeof Answer> => ({
	checkedAt: iso(checkedAt)!,
	providers: accounts.map((account) => rowOf(account, now)),
});

const rowOf = (account: Account, now: number) => {
	const { provider, name, sampledAt, plan, limits, resetCredits, note, link } = account;
	return {
		provider,
		name,
		sampledAt: iso(sampledAt),
		stale: staleSampleOf(account) !== null,
		plan,
		limits: limits.map((limit) => limitOf(limit, now)),
		resetCredits:
			resetCredits === null ? null : { count: resetCredits.count, nextExpiresAt: iso(resetCredits.nextExpiresAt) },
		note,
		link,
	};
};

const limitOf = (limit: Limit, now: number) => ({
	limit: limit.label,
	usedPercent: usedOf(limit),
	remainingPercent: remainingOf(limit),
	high: usedOf(limit) >= HIGH,
	evenPacePercent: evenUsedOf(limit, now),
	resetsAt: iso(limit.resetsAt),
});

const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());
