// Auto-resume: what is set to resume, the server's loop that sends the continuation once a limit resets, and, when that
// is the default, the arming of every conversation a limit stops.
import {
	bool,
	type Caller,
	type Context,
	type Ctx,
	contribute,
	EpochMs,
	epochNow,
	type FacetHost,
	forbidden,
	type IdOf,
	idOf,
	invalid,
	map,
	method,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	SelectionList,
	type SelectionRowKey,
	type Self,
	SessionId,
	sessionOf,
	sleep,
	str,
	type ThingId,
	ThingsList,
	touchedWithin,
	until,
	untilAborted,
	uuidv7,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	callerKey,
	effectsOpen,
	ServerRuntime,
	SessionAccess,
	serveSelections,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ArmedResume, armedKey, ProviderCooldown, ProviderUsageKind } from "./contract.ts";
import { type StoppedConversation, stoppedConversations } from "./conversations.ts";
import {
	AUTO_RESUME_PROMPT,
	canScheduleResume,
	classifyLimitFailure,
	isLongWait,
	type LimitFailure,
	MAX_OVERDUE_ARM_MS,
	mayBeLimit,
	REFUSED_BACKOFF_MS,
} from "./limits-detect.ts";
import { UsageReadings } from "./own.server.ts";
import { providerUsagePlugin } from "./plugin.ts";

const MINUTE = 60_000;
/** How long after a continuation that could not be sent it is tried again. */
const RETRY_MS = 30_000;
/** How long a chosen model may take to reach the conversation. */
const SWITCH_WITHIN = 15_000;
/** Longer than any limit lasts, and the day after it that a resume may still be set. */
const RECENT = 32 * 24 * 60 * MINUTE;
/** How long after a continuation a new limit failure counts as that continuation being refused. */
const REFUSED_AFTER_RESUME_MS = 120_000;
/** How long a probe continuation is watched before resuming the rest of its provider's group. */
const PROBE_SETTLE_MS = 2_000;
/** Delay between continuations released after a probe stays healthy. */
const STAGGER_MS = 1_000;
const UNKNOWN_PROVIDER = "unknown";

type UsageThingId = IdOf<typeof ProviderUsageKind>;

const Armed = providerUsagePlugin.thingValue(ProviderUsageKind, "armed", {
	version: 2,
	schema: map(ArmedResume),
	empty: {},
	migrate: (old) => {
		if (typeof old !== "object" || old === null) return {};
		const next: Record<string, ArmedResume> = {};
		for (const [key, entry] of Object.entries(old as Record<string, ArmedResume>)) {
			next[key] = {
				...entry,
				longWait: entry.longWait ?? isLongWait(entry.resetAt, entry.failedAt),
			};
		}
		return next;
	},
});
const AutoResumeDefault = providerUsagePlugin.thingValue(ProviderUsageKind, "auto-resume-default", {
	version: 2,
	schema: bool(),
	empty: true,
	migrate: (old) => (typeof old === "boolean" ? old : true),
});
/** The `failedAt` of the failure last cancelled, by `armedKey`: the default never arms that one again. */
const Dismissed = providerUsagePlugin.thingValue(ProviderUsageKind, "dismissed", {
	version: 1,
	schema: map(EpochMs),
	empty: {},
});
const Cooldowns = providerUsagePlugin.thingValue(ProviderUsageKind, "cooldowns", {
	version: 1,
	schema: map(ProviderCooldown),
	empty: {},
});

export const recoveryValues = [Armed, AutoResumeDefault, Dismissed, Cooldowns];

const Recovery = providerUsagePlugin.local("recovery", {
	version: 1,
	params: { thing: str<UsageThingId>() },
	members: { forget: method(obj({ session: SessionId })) },
});

/** Not only the failed ones: a subagent's failure leaves its session's attention as the main conversation has it. */
const Sessions = providerUsagePlugin.selection("sessions", {
	kinds: [SessionWorkspace],
	depth: "everything",
	where: touchedWithin(RECENT),
	sort: [],
});

function stateOf(self: Self<PiRoamPrincipal>, thing: UsageThingId) {
	return {
		armed: Armed.at(self, thing),
		auto: AutoResumeDefault.at(self, thing),
		dismissed: Dismissed.at(self, thing),
		cooldowns: Cooldowns.at(self, thing),
	};
}

type RecoveryState = ReturnType<typeof stateOf>;

type RecentResume = {
	readonly sentAt: number;
	/** Refused continuations already recorded on the entry that was resumed. */
	readonly attempts: number;
	readonly provider: ProviderId | null;
};

const recentResumes = new Map<string, RecentResume>();

function recentResumeOf(key: string, failedAt: EpochMs): RecentResume | undefined {
	const recent = recentResumes.get(key);
	return recent !== undefined && failedAt >= recent.sentAt && failedAt - recent.sentAt < REFUSED_AFTER_RESUME_MS
		? recent
		: undefined;
}

function attemptsAfterResume(key: string, failedAt: EpochMs): number {
	const recent = recentResumeOf(key, failedAt);
	return recent === undefined ? 0 : recent.attempts + 1;
}

function pruneRecentResumes(now: number): void {
	for (const [key, recent] of recentResumes)
		if (now - recent.sentAt >= REFUSED_AFTER_RESUME_MS) recentResumes.delete(key);
}

function hasPendingBackoff(provider: string, armed: Record<string, ArmedResume>, now: number): boolean {
	return Object.values(armed).some(
		(entry) =>
			entry.provider === provider && (entry.attempts ?? 0) > 0 && entry.blocked !== true && entry.resetAt > now,
	);
}

async function pruneCooldowns(state: RecoveryState, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const now = Date.now();
	pruneRecentResumes(now);
	const expired = Object.values(state.cooldowns.value.value)
		.filter(
			(cooldown) => cooldown.resetAt <= now && !hasPendingBackoff(cooldown.provider, state.armed.value.value, now),
		)
		.map((cooldown) => cooldown.provider);
	if (expired.length === 0) return;
	await state.cooldowns.update((all) => {
		const next = { ...all };
		for (const provider of expired) {
			const cooldown = next[provider];
			if (
				cooldown !== undefined &&
				cooldown.resetAt <= now &&
				!hasPendingBackoff(provider, state.armed.value.value, now)
			)
				delete next[provider];
		}
		return next;
	}, ctx);
}

async function rememberFailureCooldown(
	state: RecoveryState,
	failure: LimitFailure,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const { provider, resetAt } = failure;
	if (provider === null || resetAt === null || resetAt <= Date.now()) return;
	await state.cooldowns.update((all) => {
		const existing = all[provider];
		const next = { ...all };
		next[provider] = {
			provider,
			resetAt: Math.max(existing?.resetAt ?? 0, resetAt) as EpochMs,
			detectedAt: epochNow(),
			source: failure.resetSource === "error" ? "error" : "usage",
			attempts: existing?.attempts ?? 0,
		};
		return next;
	}, ctx);
}

async function pushCooldown(
	state: RecoveryState,
	provider: ProviderId,
	resetAt: EpochMs,
	attempts: number,
	source: "error" | "usage",
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	await state.cooldowns.update((all) => {
		const existing = all[provider];
		const next = { ...all };
		next[provider] = {
			provider,
			resetAt: Math.max(existing?.resetAt ?? 0, resetAt) as EpochMs,
			detectedAt: epochNow(),
			source,
			attempts: Math.max(existing?.attempts ?? 0, attempts),
		};
		return next;
	}, ctx);
}

async function backoffProvider(
	state: RecoveryState,
	groupProvider: string,
	provider: ProviderId | null,
	skipKeys: ReadonlySet<string>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const now = Date.now();
	let maxReset = 0;
	let maxAttempts = 0;
	await state.armed.update((all) => {
		const next = { ...all };
		for (const [key, entry] of Object.entries(all)) {
			if ((entry.provider ?? UNKNOWN_PROVIDER) !== groupProvider || skipKeys.has(key)) continue;
			const attempts = (entry.attempts ?? 0) + 1;
			const backoff = REFUSED_BACKOFF_MS[attempts - 1];
			maxAttempts = Math.max(maxAttempts, attempts);
			if (backoff === undefined) {
				const resetAt = Math.max(
					entry.resetAt,
					now + REFUSED_BACKOFF_MS[REFUSED_BACKOFF_MS.length - 1]!,
				) as EpochMs;
				next[key] = { ...entry, attempts, blocked: true, resetAt };
				maxReset = Math.max(maxReset, resetAt);
			} else {
				const resetAt = Math.max(entry.resetAt, now + backoff) as EpochMs;
				next[key] = { ...entry, attempts, resetAt };
				maxReset = Math.max(maxReset, resetAt);
			}
		}
		return next;
	}, ctx);
	if (provider === null) return;
	if (maxAttempts === 0) {
		maxAttempts = 1;
		maxReset = now + REFUSED_BACKOFF_MS[0]!;
	}
	const backoff = REFUSED_BACKOFF_MS[Math.min(maxAttempts, REFUSED_BACKOFF_MS.length) - 1]!;
	await pushCooldown(state, provider, Math.max(maxReset, now + backoff) as EpochMs, maxAttempts, "usage", ctx);
}

async function arm(state: RecoveryState, entry: ArmedResume, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const key = armedKey(entry.session, entry.conversation);
	await state.dismissed.update((all) => {
		delete all[key];
		return all;
	}, ctx);
	await state.armed.update((all) => {
		all[key] = entry;
		return all;
	}, ctx);
}

/** Keeps the default from arming the failure at `failedAt`. */
async function dismiss(state: RecoveryState, key: string, failedAt: EpochMs, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	await state.dismissed.update((all) => {
		all[key] = failedAt;
		return all;
	}, ctx);
}

async function forgetArmed(state: RecoveryState, key: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	await state.armed.update((all) => {
		delete all[key];
		return all;
	}, ctx);
}

function makeEntry(input: {
	readonly session: SessionId;
	readonly agentThing: ThingId;
	readonly stopped: StoppedConversation;
	readonly resetAt: EpochMs;
	readonly armedBy: ArmedResume["armedBy"];
	readonly attempts: number;
	readonly blocked: boolean;
}): ArmedResume {
	const { session, agentThing, stopped, resetAt, armedBy, attempts, blocked } = input;
	return {
		session,
		conversation: stopped.conversation,
		agentThing,
		provider: stopped.model?.provider ?? null,
		model: stopped.model?.model ?? null,
		failedAt: stopped.failedAt,
		resetAt,
		armedAt: epochNow(),
		armedBy,
		isSubagent: stopped.isSubagent,
		longWait: isLongWait(resetAt, stopped.failedAt),
		attempts,
		blocked,
	};
}

/**
 * The limit a stopped conversation ran into: as its failure says it, else as the provider's usage reads now; `null`
 * where nothing shows the failure to be one.
 */
async function failureOf(
	{ detail, failedAt, model }: StoppedConversation,
	state: RecoveryState,
	root: Ctx<PiRoamPrincipal>,
): Promise<LimitFailure | null> {
	const failure = { detail, failedAt, provider: model?.provider ?? null, model: model?.model ?? null };
	const stated = classifyLimitFailure({
		...failure,
		accounts: [],
		cooldowns: state.cooldowns.value.value,
	});
	const remember = async (found: LimitFailure | null) => {
		if (found !== null) await rememberFailureCooldown(state, found, root);
		return found;
	};
	if (stated?.resetSource === "error" || !mayBeLimit(detail)) return remember(stated);
	const readings = await root.get(UsageReadings, {});
	await readings.refresh({}, root);
	const { accounts } = await until(readings.usage, ({ checkedAt }) => checkedAt > 0, root);
	return remember(classifyLimitFailure({ ...failure, accounts, cooldowns: state.cooldowns.value.value }));
}

async function sendContinuation(
	session: SessionId,
	conversation: ConversationKey,
	requestId: string,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const control = await root.get(SessionControl, { session });
	await control.send(
		{
			conversation,
			text: AUTO_RESUME_PROMPT,
			author: { kind: "plugin", plugin: providerUsagePlugin.name, name: "Provider usage" },
			requestId,
			whenBusy: "followUp",
		},
		root,
	);
}

/** Chooses `model` for the conversation and waits until its session says it has it. */
async function switchModel(
	agent: Reference<typeof AgentKind.contract>,
	conversation: ConversationKey,
	model: ModelChoice,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	await withTicks(agent, "configure")!.setModel({ conversation, model }, root);
	try {
		await until(
			agent.conversations!,
			({ rows }) =>
				rows.some(
					(row) =>
						row.conversation === conversation &&
						row.model?.provider === model.provider &&
						row.model.model === model.model,
				),
			withAbortSignal(AbortSignal.timeout(SWITCH_WITHIN), root),
		);
	} catch (error) {
		if (root.abortSignal?.aborted === true) throw error;
		throw new Error("provider-usage: the conversation's model did not change, so nothing was sent");
	}
}

/** The auto-resume members of the provider usage thing, for one caller. */
export function recoveryMembers({
	thing,
	caller,
	self,
}: {
	readonly thing: UsageThingId;
	readonly caller: Caller;
	readonly self: Self<PiRoamPrincipal>;
}) {
	const state = stateOf(self, thing);
	const runtime = self.registry(ServerRuntime);
	/** Runs `use` on the session's agent thing, for a person with Send in the session or for the session's own agents. */
	const withSessionAccess = <T>(
		session: SessionId,
		ctx: Ctx<PiRoamPrincipal>,
		configure: boolean,
		use: (
			held: {
				readonly agentThing: ThingId;
				readonly agent: Reference<typeof AgentKind.contract>;
				readonly ticks: readonly string[];
			},
			root: Ctx<PiRoamPrincipal>,
		) => Promise<T>,
	) =>
		runtime.value.host.root(async (root) => {
			const access = await root.get(SessionAccess, { session, callerKey: callerKey(ctx.principal!) });
			const answer = await until(access.answer, () => true, root);
			const allowed =
				answer !== null && (caller.kind === "agent" ? caller.session === session : answer.ticks.includes("send"));
			if (!allowed) return { ok: false as const, denied: "resume" as const };
			if (configure && caller.kind !== "agent" && !answer!.ticks.includes("configure"))
				return { ok: false as const, denied: "model" as const };
			const { agentThing, ticks } = answer!;
			const agent = await root.get(AgentKind.contract, {
				workspace: session,
				thing: agentThing as IdOf<typeof AgentKind>,
			});
			return { ok: true as const, value: await use({ agentThing, agent, ticks }, root) };
		}, ctx);

	const inSession = async <T>(
		session: SessionId,
		ctx: Ctx<PiRoamPrincipal>,
		use: (
			held: {
				readonly agentThing: ThingId;
				readonly agent: Reference<typeof AgentKind.contract>;
				readonly ticks: readonly string[];
			},
			root: Ctx<PiRoamPrincipal>,
		) => Promise<T>,
	) => {
		const result = await withSessionAccess(session, ctx, false, use);
		if (!result.ok) throw forbidden("provider-usage: you may not resume this session, or set that");
		return result.value;
	};
	return {
		autoResumeDefault: () => state.auto.value,
		armed: () => state.armed.value,
		cooldowns: () => state.cooldowns.value,
		setAutoResumeDefault: ({ enabled }: { readonly enabled: boolean }, ctx: Ctx<PiRoamPrincipal>) =>
			state.auto.update(() => enabled, ctx),
		arm: async (
			{
				session,
				conversation,
				failedAt,
				resetAt,
			}: Pick<ArmedResume, "session" | "conversation" | "failedAt" | "resetAt">,
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			if (!canScheduleResume(resetAt, failedAt, Date.now()))
				throw invalid("args", "provider-usage: the reset must be after the failure and no more than 24 hours ago");
			const entry = await inSession(session, ctx, async ({ agentThing, agent }, root) => {
				const stopped = (await stoppedConversations(agent, root)).find(
					(each) => each.conversation === conversation && each.failedAt === failedAt,
				);
				if (stopped === undefined || (await failureOf(stopped, state, root)) === null)
					throw invalid("args", "provider-usage: no usage or rate limit stopped that conversation at `failedAt`");
				const key = armedKey(session, conversation);
				const attempts = attemptsAfterResume(key, failedAt);
				return makeEntry({
					session,
					agentThing,
					stopped,
					resetAt,
					armedBy: caller.kind === "agent" ? "agent" : "person",
					attempts,
					blocked: attempts > REFUSED_BACKOFF_MS.length,
				});
			});
			await arm(state, entry, ctx);
			return null;
		},
		disarm: async (
			{
				session,
				conversation,
				failedAt,
			}: Pick<ArmedResume, "session" | "conversation"> & { readonly failedAt?: EpochMs },
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			await inSession(session, ctx, async (_held, root) => {
				const key = armedKey(session, conversation);
				const armed = state.armed.value.value[key];
				const failure = failedAt ?? armed?.failedAt;
				if (failure === undefined) return;
				await dismiss(state, key, failure, root);
				if (armed?.failedAt === failure) await forgetArmed(state, key, root);
			});
			return null;
		},
		resumeNow: async (
			{
				session,
				conversation,
				model,
			}: Pick<ArmedResume, "session" | "conversation"> & { readonly model?: ModelChoice },
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			await inSession(session, ctx, async ({ agent, ticks }, root) => {
				if (model !== undefined && caller.kind !== "agent" && !ticks.includes("configure"))
					throw forbidden("provider-usage: you may not change this session's model");
				const stopped = (await stoppedConversations(agent, root)).find(
					(each) => each.conversation === conversation,
				);
				if (stopped === undefined)
					throw invalid("args", "provider-usage: no failed model request stopped that conversation");
				if (model !== undefined) await switchModel(agent, conversation, model, root);
				const key = armedKey(session, conversation);
				await dismiss(state, key, stopped.failedAt, root);
				await forgetArmed(state, key, root);
				await sendContinuation(session, conversation, `limit-resume-now:${uuidv7()}`, root);
			});
			return null;
		},
		resumeAll: async (
			{ provider, model }: { readonly provider?: ProviderId; readonly model?: ModelChoice },
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			const matching = Object.values(state.armed.value.value).filter(
				(entry) => provider === undefined || entry.provider === provider,
			);
			let resumed = 0;
			let skipped = 0;
			for (const entry of matching) {
				const result = await withSessionAccess(entry.session, ctx, model !== undefined, async ({ agent }, root) => {
					const stopped = (await stoppedConversations(agent, root)).find(
						(each) => each.conversation === entry.conversation && each.failedAt === entry.failedAt,
					);
					if (stopped === undefined) return false;
					if (model !== undefined) await switchModel(agent, entry.conversation, model, root);
					const key = armedKey(entry.session, entry.conversation);
					await dismiss(state, key, entry.failedAt, root);
					await forgetArmed(state, key, root);
					await sendContinuation(entry.session, entry.conversation, `limit-resume-all:${uuidv7()}`, root);
					return true;
				});
				if (result.ok && result.value) resumed += 1;
				else skipped += 1;
			}
			return { resumed, skipped };
		},
		disarmAll: async ({ provider }: { readonly provider?: ProviderId }, ctx: Ctx<PiRoamPrincipal>) => {
			const matching = Object.values(state.armed.value.value).filter(
				(entry) => provider === undefined || entry.provider === provider,
			);
			let cancelled = 0;
			for (const entry of matching) {
				const result = await withSessionAccess(entry.session, ctx, false, async (_held, root) => {
					const key = armedKey(entry.session, entry.conversation);
					const current = state.armed.value.value[key];
					if (current === undefined || current.failedAt !== entry.failedAt) return false;
					await dismiss(state, key, entry.failedAt, root);
					await forgetArmed(state, key, root);
					return true;
				});
				if (result.ok && result.value) cancelled += 1;
			}
			return { cancelled };
		},
	};
}

/** Runs auto-resume on the server for as long as it runs. */
export function serveRecovery(host: FacetHost<PiRoamPrincipal>): void {
	serveSelections(host, [Sessions]);
	host.serve(Recovery, ({ thing }, self) => {
		const state = stateOf(self, thing);
		const runtime = self.registry(ServerRuntime);
		const open = effectsOpen(self, ProviderUsageKind.name);
		const sessions = self.get(SelectionList, {
			screen: providerUsagePlugin.id("recovery"),
			selection: Sessions.name,
			workspace: PI_WORKSPACE,
		});

		/** Sends `entry`'s continuation if its conversation still waits for it, then forgets it. */
		const resume = (entry: ArmedResume, context: Context) =>
			runtime.value.host.root(async (root) => {
				const key = armedKey(entry.session, entry.conversation);
				const unchanged = () => {
					const now = state.armed.value.value[key];
					return now?.failedAt === entry.failedAt && now.resetAt === entry.resetAt;
				};
				const things = await root.get(Things, {});
				const [place] = await things.archivedOf({ workspaces: [entry.session] }, root);
				let sentAt: number | null = null;
				if (place?.archived === false) {
					const agent = await root.get(AgentKind.contract, {
						workspace: entry.session,
						thing: entry.agentThing,
					});
					// Only the failure it was armed for: whatever happened since, someone already took it from there.
					const waiting = (await stoppedConversations(agent, root)).some(
						(each) => each.conversation === entry.conversation && each.failedAt === entry.failedAt,
					);
					if (waiting && unchanged()) {
						sentAt = Date.now();
						await sendContinuation(
							entry.session,
							entry.conversation,
							`limit-resume:${entry.conversation}:${entry.failedAt}:${entry.resetAt}`,
							root,
						);
						recentResumes.set(key, {
							sentAt,
							attempts: entry.attempts ?? 0,
							provider: entry.provider,
						});
					}
				}
				if (unchanged()) await forgetArmed(state, key, root);
				return sentAt;
			}, context);

		/** Whether `entry`'s conversation hit a new limit failure after its continuation at `sentAt`. */
		const hitLimitSince = (entry: ArmedResume, sentAt: number, context: Context) =>
			runtime.value.host.root(async (root) => {
				const agent = await root.get(AgentKind.contract, {
					workspace: entry.session,
					thing: entry.agentThing,
				});
				const stopped = (await stoppedConversations(agent, root)).find(
					(each) => each.conversation === entry.conversation && each.failedAt > sentAt,
				);
				return stopped !== undefined && mayBeLimit(stopped.detail);
			}, context);

		const schedule = new CheckSchedule();
		const retryAt = new Map<string, number>();
		const dueOf = (key: string, entry: ArmedResume) => Math.max(entry.resetAt, retryAt.get(key) ?? 0);

		const tryResume = async (key: string, entry: ArmedResume, context: Context) => {
			try {
				const sentAt = await resume(entry, context);
				retryAt.delete(key);
				return sentAt;
			} catch (error) {
				if (context.abortSignal?.aborted === true) throw error;
				reportError("provider-usage: resuming a conversation", error, context);
				retryAt.set(key, Date.now() + RETRY_MS);
				return null;
			}
		};

		const processGroup = async (
			groupProvider: string,
			group: ReadonlyArray<readonly [string, ArmedResume]>,
			context: Context,
		) => {
			const ordered = [...group].sort(([keyA, a], [keyB, b]) => {
				if ((a.isSubagent === true) !== (b.isSubagent === true)) return a.isSubagent === true ? -1 : 1;
				if (a.failedAt !== b.failedAt) return a.failedAt - b.failedAt;
				return keyA.localeCompare(keyB);
			});
			const [firstKey, first] = ordered[0]!;
			const firstSentAt = await tryResume(firstKey, first, context);
			if (firstSentAt === null || ordered.length === 1) return;

			await sleep(PROBE_SETTLE_MS, context);
			if (await hitLimitSince(first, firstSentAt, context)) {
				// The probe's own new failure is armed by armStopped; the rest of its provider waits.
				await runtime.value.host.root(
					(root) => backoffProvider(state, groupProvider, first.provider, new Set([firstKey]), root),
					context,
				);
				return;
			}

			const sent = new Map<string, { readonly entry: ArmedResume; readonly sentAt: number }>([
				[firstKey, { entry: first, sentAt: firstSentAt }],
			]);
			for (const [key, entry] of ordered.slice(1)) {
				await sleep(STAGGER_MS, context);
				let tripped = false;
				for (const each of sent.values()) {
					if (await hitLimitSince(each.entry, each.sentAt, context)) {
						tripped = true;
						break;
					}
				}
				if (tripped) {
					await runtime.value.host.root(
						(root) => backoffProvider(state, groupProvider, first.provider, new Set(sent.keys()), root),
						context,
					);
					return;
				}
				const sentAt = await tryResume(key, entry, context);
				if (sentAt !== null) sent.set(key, { entry, sentAt });
			}
		};

		const resumeDue = async (context: Context) => {
			if (open.value) {
				await runtime.value.host.root((root) => pruneCooldowns(state, root), context);
				const now = Date.now();
				const groups = new Map<string, Array<[string, ArmedResume]>>();
				for (const [key, entry] of Object.entries(state.armed.value.value)) {
					if (entry.blocked === true || dueOf(key, entry) > now) continue;
					const groupProvider = entry.provider ?? UNKNOWN_PROVIDER;
					const group = groups.get(groupProvider);
					if (group === undefined) groups.set(groupProvider, [[key, entry]]);
					else group.push([key, entry]);
				}
				await Promise.all(
					[...groups.entries()].map(([groupProvider, group]) => processGroup(groupProvider, group, context)),
				);
			}
			const next = Math.min(
				...Object.entries(state.armed.value.value)
					.filter(([, entry]) => entry.blocked !== true)
					.map(([key, entry]) => dueOf(key, entry)),
			);
			// Never more than a minute ahead: a timer stands still while the computer sleeps, and counts 24 days at most.
			schedule.dueAt(Math.min(open.value ? next : Number.POSITIVE_INFINITY, Date.now() + MINUTE));
		};
		self.onLive(async (context) => {
			const armed = await state.armed.value.watch(context);
			armed.start(async () => schedule.dueAt(0));
			schedule.dueAt(0);
			await schedule.run(resumeDue, context);
		});

		/**
		 * Arms every conversation of `session` that a limit stopped and nobody cancelled. Answers whether one is left
		 * whose reset a later usage reading could still tell.
		 */
		const armStopped = (session: SessionId, context: Context) =>
			runtime.value.host.root(async (root) => {
				const things = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
				const { rows } = await until(things.list, (list) => list.rows.length > 0, root);
				const agentThing = idOf(AgentKind, rows[0]!)!;
				const agent = await root.get(AgentKind.contract, { workspace: session, thing: agentThing });
				await pruneCooldowns(state, root);
				let unresolved = false;
				for (const stopped of await stoppedConversations(agent, root)) {
					const { conversation, failedAt, detail, model } = stopped;
					const key = armedKey(session, conversation);
					if (state.armed.value.value[key]?.failedAt === failedAt || state.dismissed.value.value[key] === failedAt)
						continue;
					const failure = await failureOf(stopped, state, root);
					const detectedResetAt = failure?.resetAt ?? null;
					if (failure === null && !mayBeLimit(detail)) continue;
					const recent = recentResumeOf(key, failedAt);
					const attempts = recent === undefined ? 0 : recent.attempts + 1;
					const provider = model?.provider ?? null;
					if (recent !== undefined && attempts <= REFUSED_BACKOFF_MS.length) {
						const resetAt = Math.max(
							detectedResetAt ?? 0,
							Date.now() + REFUSED_BACKOFF_MS[attempts - 1]!,
						) as EpochMs;
						if (provider !== null)
							await pushCooldown(
								state,
								provider,
								resetAt,
								attempts,
								failure?.resetSource === "error" ? "error" : "usage",
								root,
							);
						await arm(
							state,
							makeEntry({
								session,
								agentThing,
								stopped,
								resetAt,
								armedBy: "auto",
								attempts,
								blocked: false,
							}),
							root,
						);
					} else if (recent !== undefined) {
						const resetAt = (detectedResetAt ??
							Date.now() + REFUSED_BACKOFF_MS[REFUSED_BACKOFF_MS.length - 1]!) as EpochMs;
						await arm(
							state,
							makeEntry({
								session,
								agentThing,
								stopped,
								resetAt,
								armedBy: "auto",
								attempts,
								blocked: true,
							}),
							root,
						);
					} else if (detectedResetAt !== null && canScheduleResume(detectedResetAt, failedAt, Date.now()))
						await arm(
							state,
							makeEntry({
								session,
								agentThing,
								stopped,
								resetAt: detectedResetAt,
								armedBy: "auto",
								attempts: 0,
								blocked: false,
							}),
							root,
						);
					else if (detectedResetAt === null && mayBeLimit(detail) && Date.now() - failedAt <= MAX_OVERDUE_ARM_MS)
						unresolved = true;
				}
				return unresolved;
			}, context);

		/** The sessions with a limit whose reset is not yet known, and whether there is one. */
		const unresolved = new Set<SessionId>();
		const waiting = self.writable(false);
		/** Answers whether the session could be read; one that couldn't is looked at again at its row's next change. */
		const lookAt = async (session: SessionId, context: Context) => {
			try {
				if (await armStopped(session, context)) unresolved.add(session);
				else unresolved.delete(session);
				waiting.set(unresolved.size > 0);
				return true;
			} catch (error) {
				if (context.abortSignal?.aborted === true) throw error;
				reportError("provider-usage: arming a stopped conversation", error, context);
				return false;
			}
		};

		// The readings are held, and so checked every 5 minutes, only while a reset is missing.
		self.onLive(async (context) => {
			let read = 0;
			for (;;) {
				await until(waiting, Boolean, context);
				await runtime.value.host.root(async (root) => {
					const readings = await root.get(UsageReadings, {});
					read = (await until(readings.usage, ({ checkedAt }) => checkedAt > read, root)).checkedAt;
				}, context);
				for (const session of unresolved) await lookAt(session, context);
			}
		});

		/** Each session's row as last looked at: a failure changes its time or its summary. */
		const seen = new Map<SelectionRowKey, string>();
		self.on(
			self.derive([state.auto.value, sessions.list!], ([on, list]) => (on ? list : null)),
			async ({ value }, context) => {
				if (value === null) {
					unresolved.clear();
					waiting.set(false);
				}
				const rows = value?.rows ?? [];
				const listed = new Set(rows.map(({ row }) => row));
				for (const row of seen.keys()) if (!listed.has(row)) seen.delete(row);
				if (value?.moreAfter) await sessions.more!(context);
				for (const { row, touchedAt, summary } of rows) {
					const now = JSON.stringify([touchedAt, summary]);
					// A Selection of a workspace kind lists lines: each row's key is its workspace's id.
					if (seen.get(row) !== now && (await lookAt(sessionOf(row as WorkspaceId), context))) seen.set(row, now);
				}
			},
		);

		return {
			forget: async ({ session }, ctx) => {
				const without = <T>(all: Record<string, T>) => {
					for (const key of Object.keys(all)) if (key.startsWith(`${session}:`)) delete all[key];
					return all;
				};
				await state.armed.update(without, ctx);
				await state.dismissed.update(without, ctx);
				return null;
			},
		};
	});

	contribute(host, providerUsagePlugin.id("recovery-run"), (self) => {
		const runtime = self.registry(ServerRuntime);
		/** Calls `use` with the recovery of the seeded thing, once there is one, held while `use` runs. */
		const holding = (
			use: (recovery: Reference<typeof Recovery>, ctx: Ctx<PiRoamPrincipal>) => Promise<void>,
			context: Context,
		) =>
			runtime.value.host.root(async (root) => {
				const things = await root.get(ThingsList, {
					workspace: PI_WORKSPACE,
					kind: ProviderUsageKind.name,
					from: "",
				});
				const { rows } = await until(things.list, (list) => list.rows.length > 0, root);
				await use(await root.get(Recovery, { thing: idOf(ProviderUsageKind, rows[0]!)! }), root);
			}, context);
		self.onLive((context) => holding(() => untilAborted(context), context));
		self.contribute(SessionRemoved, (session, context) =>
			holding(async (recovery, ctx) => {
				await recovery.forget({ session }, ctx);
			}, context),
		);
	});
}
