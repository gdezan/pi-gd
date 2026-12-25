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
import { ArmedResume, armedKey, ProviderUsageKind } from "./contract.ts";
import { type StoppedConversation, stoppedConversations } from "./conversations.ts";
import {
	AUTO_RESUME_PROMPT,
	canScheduleResume,
	classifyLimitFailure,
	type LimitFailure,
	MAX_OVERDUE_ARM_MS,
	mayBeLimit,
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

type UsageThingId = IdOf<typeof ProviderUsageKind>;

const Armed = providerUsagePlugin.thingValue(ProviderUsageKind, "armed", {
	version: 1,
	schema: map(ArmedResume),
	empty: {},
});
const AutoResumeDefault = providerUsagePlugin.thingValue(ProviderUsageKind, "auto-resume-default", {
	version: 1,
	schema: bool(),
	empty: false,
});
/** The `failedAt` of the failure last cancelled, by `armedKey`: the default never arms that one again. */
const Dismissed = providerUsagePlugin.thingValue(ProviderUsageKind, "dismissed", {
	version: 1,
	schema: map(EpochMs),
	empty: {},
});

export const recoveryValues = [Armed, AutoResumeDefault, Dismissed];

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
	};
}

async function arm(state: ReturnType<typeof stateOf>, entry: ArmedResume, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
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
async function dismiss(
	state: ReturnType<typeof stateOf>,
	key: string,
	failedAt: EpochMs,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	await state.dismissed.update((all) => {
		all[key] = failedAt;
		return all;
	}, ctx);
}

async function forgetArmed(state: ReturnType<typeof stateOf>, key: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	await state.armed.update((all) => {
		delete all[key];
		return all;
	}, ctx);
}

/**
 * The limit a stopped conversation ran into: as its failure says it, else as the provider's usage reads now; `null`
 * where nothing shows the failure to be one.
 */
async function failureOf(
	{ detail, failedAt, model }: StoppedConversation,
	root: Ctx<PiRoamPrincipal>,
): Promise<LimitFailure | null> {
	const failure = { detail, failedAt, provider: model?.provider ?? null, model: model?.model ?? null };
	const stated = classifyLimitFailure({ ...failure, accounts: [] });
	if (stated?.resetSource === "error" || !mayBeLimit(detail)) return stated;
	const readings = await root.get(UsageReadings, {});
	await readings.refresh({}, root);
	const { accounts } = await until(readings.usage, ({ checkedAt }) => checkedAt > 0, root);
	return classifyLimitFailure({ ...failure, accounts });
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
	const inSession = <T>(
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
	) =>
		runtime.value.host.root(async (root) => {
			const access = await root.get(SessionAccess, { session, callerKey: callerKey(ctx.principal!) });
			const answer = await until(access.answer, () => true, root);
			const allowed = caller.kind === "agent" ? caller.session === session : answer?.ticks.includes("send");
			if (answer === null || !allowed)
				throw forbidden("provider-usage: you may not resume this session, or set that");
			const { agentThing, ticks } = answer;
			const agent = await root.get(AgentKind.contract, {
				workspace: session,
				thing: agentThing as IdOf<typeof AgentKind>,
			});
			return use({ agentThing, agent, ticks }, root);
		}, ctx);
	return {
		autoResumeDefault: () => state.auto.value,
		armed: () => state.armed.value,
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
				if (stopped === undefined || (await failureOf(stopped, root)) === null)
					throw invalid("args", "provider-usage: no usage or rate limit stopped that conversation at `failedAt`");
				return {
					session,
					conversation,
					agentThing,
					provider: stopped.model?.provider ?? null,
					failedAt,
					resetAt,
					armedAt: epochNow(),
					armedBy: caller.kind === "agent" ? "agent" : "person",
				} as const;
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
				if (place?.archived === false) {
					const agent = await root.get(AgentKind.contract, {
						workspace: entry.session,
						thing: entry.agentThing,
					});
					// Only the failure it was armed for: whatever happened since, someone already took it from there.
					const waiting = (await stoppedConversations(agent, root)).some(
						(each) => each.conversation === entry.conversation && each.failedAt === entry.failedAt,
					);
					if (waiting && unchanged())
						await sendContinuation(
							entry.session,
							entry.conversation,
							`limit-resume:${entry.conversation}:${entry.failedAt}:${entry.resetAt}`,
							root,
						);
				}
				if (unchanged()) await forgetArmed(state, key, root);
			}, context);

		const schedule = new CheckSchedule();
		const retryAt = new Map<string, number>();
		const dueOf = ([key, entry]: [string, ArmedResume]) => Math.max(entry.resetAt, retryAt.get(key) ?? 0);
		const resumeDue = async (context: Context) => {
			for (const each of Object.entries(state.armed.value.value)) {
				if (!open.value || dueOf(each) > Date.now()) continue;
				const [key, entry] = each;
				try {
					await resume(entry, context);
					retryAt.delete(key);
				} catch (error) {
					if (context.abortSignal?.aborted === true) throw error;
					reportError("provider-usage: resuming a conversation", error, context);
					retryAt.set(key, Date.now() + RETRY_MS);
				}
			}
			const next = Math.min(...Object.entries(state.armed.value.value).map(dueOf));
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
				let unresolved = false;
				for (const stopped of await stoppedConversations(agent, root)) {
					const { conversation, failedAt, detail, model } = stopped;
					const key = armedKey(session, conversation);
					if (state.armed.value.value[key]?.failedAt === failedAt || state.dismissed.value.value[key] === failedAt)
						continue;
					const resetAt = (await failureOf(stopped, root))?.resetAt ?? null;
					if (resetAt !== null && canScheduleResume(resetAt, failedAt, Date.now()))
						await arm(
							state,
							{
								session,
								conversation,
								agentThing,
								provider: model?.provider ?? null,
								failedAt,
								resetAt,
								armedAt: epochNow(),
								armedBy: "auto",
							},
							root,
						);
					else if (resetAt === null && mayBeLimit(detail) && Date.now() - failedAt <= MAX_OVERDUE_ARM_MS)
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
