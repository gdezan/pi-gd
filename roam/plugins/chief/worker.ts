// Chief on a session's worker: the agents' tools, and what a Chief's or a thread's main agent is told before each
// request, read from the project's board.
import {
	type Context,
	contribute,
	defineFacet,
	type JsonValue,
	type PersonId,
	type Reference,
	reportError,
	type SessionId,
	until,
	type Workspace,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineDoc,
	defineExtension,
	GenerationTask,
	type HookApi,
	hook,
	type Message,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	HarnessPlugins,
	inEffectAt,
	type KnownSettings,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { SessionOrchestration } from "../orchestrate/contract.ts";
import { allWellHooks, EndQuietly } from "./all-well.ts";
import { type ChiefBoardData, ChiefKind } from "./contract.ts";
import { ChiefDispatch, ChiefSwitched } from "./entry.ts";
import {
	buildChiefContext,
	buildChildContext,
	buildChildInstructions,
	CHIEF_INSTRUCTIONS,
	type ProviderLimit,
	taskOf,
} from "./instructions.ts";
import { chiefPlugin } from "./plugin.ts";
import { chiefTools } from "./tools.ts";
import { type ArmedResume, type ProviderCooldown, ProviderUsageKind } from "./usage-contract.ts";

const CHIEF = "chief";
const CHILD = "chief-child";
/** The board as it is now, apart from the rules: only it is sent again when a task moves. */
const CONTEXT = "chief-context";
const SECTIONS = [CHIEF, CHILD, CONTEXT] as const;
const FIRST_ENTRIES = 10;
const TAKE_MS = 10_000;

/** What the transcript last said of the mode. */
const ToldDoc = defineDoc<{ on: boolean }>({
	kind: chiefPlugin.id("told"),
	version: 1,
	scope: "session",
	initial: () => ({ on: false }),
	checkpointWhen: () => true,
});

/** The tasks from the queue whose start the transcript has told of. */
const DispatchedDoc = defineDoc<{ taskIds: string[] }>({
	kind: chiefPlugin.id("dispatched"),
	version: 1,
	scope: "session",
	initial: () => ({ taskIds: [] }),
	checkpointWhen: () => true,
});

type ProviderLimitState = {
	readonly armed: Readonly<Record<string, ArmedResume>>;
	readonly cooldowns: Readonly<Record<string, ProviderCooldown>>;
};

function limitStateOf(ref: Reference<typeof ProviderUsageKind.contract> | undefined): ProviderLimitState | undefined {
	if (ref === undefined) return undefined;
	try {
		if (ref.state.value.kind !== "live") return undefined;
		const read = withTicks(ref, "read");
		if (read === undefined) return undefined;
		const armed = read.armed?.value;
		const cooldowns = read.cooldowns?.value;
		if (armed === undefined && cooldowns === undefined) return undefined;
		return {
			armed: (armed ?? {}) as Readonly<Record<string, ArmedResume>>,
			cooldowns: (cooldowns ?? {}) as Readonly<Record<string, ProviderCooldown>>,
		};
	} catch {
		return undefined;
	}
}

/** Active provider limits, from shared cooldowns and from armed waits that name their provider. */
export function activeLimits(state: ProviderLimitState | undefined, now: number): readonly ProviderLimit[] {
	if (state === undefined) return [];
	const limits = new Map<string, number>();
	for (const [provider, cooldown] of Object.entries(state.cooldowns)) {
		if (cooldown === undefined || cooldown.resetAt <= now) continue;
		limits.set(provider, Math.max(limits.get(provider) ?? 0, cooldown.resetAt));
	}
	for (const entry of Object.values(state.armed)) {
		if (entry === undefined || entry.blocked === true || entry.provider === null || entry.resetAt <= now) continue;
		limits.set(entry.provider, Math.max(limits.get(entry.provider) ?? 0, entry.resetAt));
	}
	return [...limits].map(([provider, resetAt]) => ({ provider, resetAt })).sort((a, b) => a.resetAt - b.resetAt);
}

export default defineFacet((host) => {
	contribute(host, chiefPlugin.id("engine"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const { host: worker, session } = self.registry(WorkerRuntime).value;
		/** Those the session holds, the one in effect first. */
		let things: readonly Reference<typeof ChiefKind.contract>[] = [];
		let usageRef: Reference<typeof ProviderUsageKind.contract> | undefined;
		let hereRef: Reference<typeof Workspace> | undefined;
		let cachedLimits: readonly ProviderLimit[] = [];
		let refreshingLimits = false;
		const currentLimits = (): readonly ProviderLimit[] => {
			const state = limitStateOf(usageRef);
			if (state !== undefined) cachedLimits = activeLimits(state, Date.now());
			return cachedLimits;
		};
		const refreshLimits = async (context: Context) => {
			const here = hereRef;
			if (here === undefined || refreshingLimits) return;
			refreshingLimits = true;
			try {
				const thing = await chord(
					(ctx) => inEffectAt(here, undefined, ProviderUsageKind, ctx),
					bounded(2_000, context),
				);
				if (thing === undefined) {
					cachedLimits = [];
					return;
				}
				const state = limitStateOf(thing);
				if (state !== undefined) cachedLimits = activeLimits(state, Date.now());
			} catch (error) {
				if (context.abortSignal?.aborted) throw error;
				// Provider usage is absent or not readable here: keep the last known limits.
			} finally {
				refreshingLimits = false;
			}
		};

		/** Whether Chief is on here; `undefined` where it was never switched. */
		const mode = self.writable<boolean | undefined>(undefined);
		/** This Chief's tasks that started from the queue, by hand or by auto-pull: their ids, joined. */
		const dequeued = self.writable("");

		const board = (): ChiefBoardData | undefined => withTicks(things[0], "read")?.board.value;
		const isChief = () => board()?.chiefs[session]?.on === true;
		const isMain = (conversation: HookApi["conversationId"]) => {
			const now = settings.value;
			return now?.known === true && !now.ended && conversationKey(conversation) === now.main;
		};
		const ownTask = () => {
			const now = board();
			return now && taskOf(now, session);
		};
		const render = {
			[CHIEF]: () => (isChief() ? CHIEF_INSTRUCTIONS : undefined),
			[CHILD]: () => {
				const task = ownTask();
				return task && buildChildInstructions(task);
			},
			[CONTEXT]: () => {
				if (isChief()) return buildChiefContext(board()!, session, currentLimits());
				return ownTask() && buildChildContext(board()!);
			},
		};

		/** A choice made in a project waits on its board, any other on Pi's. */
		const nextOf = async (person: PersonId, context: Context) => {
			for (const thing of things) {
				const next = await chord(async (ctx) => withTicks(thing, "use")?.takeNext({ person }, ctx), context);
				if (next) return next;
			}
			return undefined;
		};
		/** The session's first message brings what its person chose on the start screen. */
		const takeOver = async (api: HookApi, context: Context) => {
			const { items } = await api.entries({ order: "ascending" }, FIRST_ENTRIES, undefined, context);
			const author = items.map((entry) => inputAuthor(entry)).find((each) => each !== undefined);
			const next = author?.kind === "person" ? await nextOf(author.person, context) : undefined;
			const chief = withTicks(things[0], "use");
			if (next === undefined || chief === undefined) return;
			await chord((ctx) => chief.setMode({ session, ...next }, ctx), context);
			// Pi's board may have made the project's, which is the first of `things` once the session holds it.
			await until(mode, (on) => on === next.on, context);
		};

		/** Writes `entry` in the main conversation, without waking its agent. */
		const write = async (entry: { readonly kind: string; readonly data: JsonValue }, context: Context) => {
			const open = (await until(harness, (now) => now !== undefined && !now.closing, context))!;
			const now = (await until(settings, (each) => each?.known === true, context)) as KnownSettings;
			const conversation = await open.durable.conversation(conversationId(now.main), context);
			await conversation?.submit({ type: "write", entry }, context);
		};

		thingTools(
			self,
			ChiefKind,
			chiefTools((taskIds, context) => write({ kind: ChiefDispatch.kind, data: { taskIds } }, context)),
		);
		thingHarness(self, ChiefKind, (held, { here }) => {
			hereRef = here;
			things = held.map(({ ref }) => ref).reverse();
			const shown = withTicks(things[0], "read")?.board;
			const look = (now: ChiefBoardData) => `${now.chiefs[session]?.on} ${dequeuedOf(now, session)}`;
			mode.set(shown?.value.chiefs[session]?.on);
			dequeued.set(shown === undefined ? "" : dequeuedOf(shown.value, session));
			return shown === undefined ? {} : { again: againWhen([shown], look) };
		});
		thingHarness(self, ProviderUsageKind, (held, { here }) => {
			hereRef = here;
			usageRef = held.at(-1)?.ref;
			return {};
		});
		// Whoever switched it, on the page or with a tool, and also while this worker was stopped.
		self.on(mode, async (call, ctx) => {
			if (call.kind !== "value" || call.value === undefined) return;
			const on = call.value;
			const open = (await until(harness, (now) => now !== undefined && !now.closing, ctx))!;
			if (((await open.durable.snapshot(ToldDoc, ctx))?.on ?? false) === on) return;
			// Told only once Orchestrate is off, so a switch that fails is made again when this worker next starts.
			if (on) await withTicks(await ctx.get(SessionOrchestration, { session }), "send")?.switch({ on: false }, ctx);
			await open.durable.commit(async (tx) => {
				(await tx.doc(ToldDoc)).on = on;
			}, ctx);
			await write({ kind: ChiefSwitched.kind, data: { on } }, ctx);
		});
		self.on(dequeued, async (call, ctx) => {
			if (call.kind !== "value" || call.value === "") return;
			const now = call.value.split(" ");
			const open = (await until(harness, (each) => each !== undefined && !each.closing, ctx))!;
			const taskIds = await open.durable.commit(async (tx) => {
				const told = await tx.doc(DispatchedDoc);
				const fresh = now.filter((id) => !told.taskIds.includes(id));
				if (fresh.length > 0) told.taskIds = now;
				return fresh;
			}, ctx);
			if (taskIds.length > 0) await write({ kind: ChiefDispatch.kind, data: { taskIds } }, ctx);
		});
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: chiefPlugin.id("rules"),
				sections: SECTIONS.map((key) => ({
					key,
					render: ({ conversationId }) => (isMain(conversationId) ? render[key]() : undefined),
				})),
				tasks: [EndQuietly],
				hooks: [
					...allWellHooks,
					hook(GenerationTask, {
						// The sections are rendered before this, so a mode that came on since is told here.
						beforeRequest: async ({ messages }, api, context) => {
							if (!isMain(api.conversationId)) return undefined;
							await refreshLimits(context);
							const now = board();
							const untouched = now !== undefined && now.chiefs[session] === undefined;
							if (untouched && !messages.some(({ role }) => role === "assistant"))
								await takeOver(api, bounded(TAKE_MS, context)).catch((error: unknown) => {
									context.abortSignal?.throwIfAborted();
									reportError("chief: taking over the start screen's choice", error, context);
								});
							const sections: Record<string, string> = {};
							for (const key of SECTIONS) {
								const text = render[key]();
								if (text !== undefined && !instructed(messages, key)) sections[key] = text;
							}
							if (Object.keys(sections).length === 0) return undefined;
							return {
								messages: [...messages, { role: "system", content: "", sections, timestamp: api.now() }],
							};
						},
					}),
				],
			}),
		]);

		// The other way round: Orchestrate coming on turns Chief off. One that was on before Chief does not: Chief coming on
		// turns that off.
		self.onLive(async (ctx) => {
			const orchestration = worker.hold(SessionOrchestration, { session }, ctx);
			try {
				await until(orchestration.state, ({ kind }) => kind === "live", ctx);
				const { chosen } = withTicks(orchestration, "read")!;
				const open = (await until(harness, (now) => now !== undefined && !now.closing, ctx))!;
				// Chief is told of as on only after it switched Orchestrate off. So Orchestrate that is on by now came on
				// since, as where that switch is what started this worker.
				let wasOff = (await open.durable.snapshot(ToldDoc, ctx))?.on === true;
				if (wasOff) await until(mode, (on) => on !== undefined, ctx);
				for (;;) {
					if (!wasOff) await until(chosen, (now) => now?.on === false, ctx);
					wasOff = false;
					await until(chosen, (now) => now?.on === true, ctx);
					if (isChief()) await withTicks(things[0], "use")?.setMode({ session, on: false }, ctx);
				}
			} finally {
				orchestration.release();
			}
		});
	});
});

const dequeuedOf = ({ tasks }: ChiefBoardData, session: SessionId): string =>
	Object.values(tasks)
		.filter(
			({ ownerChief, queueOrder, attempts }) =>
				ownerChief === session && queueOrder !== undefined && attempts.length > 0,
		)
		.map(({ id }) => id)
		.join(" ");

const instructed = (messages: readonly Message[], key: string): boolean =>
	messages.reduce((told, message) => {
		const section = message.role === "system" ? message.sections?.[key] : undefined;
		return section === undefined ? told : section !== null;
	}, false);

function bounded(ms: number, context: Context): Context {
	const timeout = AbortSignal.timeout(ms);
	return withAbortSignal(
		context.abortSignal === undefined ? timeout : AbortSignal.any([context.abortSignal, timeout]),
		context,
	);
}
