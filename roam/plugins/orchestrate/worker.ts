// Orchestration on a session's worker: binary on/off, optional worker/reader/reviewer overrides, capability boundaries,
// worktree isolation for builders, opt-in experiment handoffs, provider cooldown pauses, and guardrails.
import {
	type Context,
	contribute,
	defineFacet,
	type PersonId,
	reportError,
	until,
	untilAborted,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	inputAuthor,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	CompactionTask,
	type Cursor,
	chord,
	defineDoc,
	defineExtension,
	GenerationTask,
	type HookApi,
	hook,
	LiveDoc,
	type ToolHookCall,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type Chosen,
	DEFAULT_OVERRIDES,
	type GuardAlert,
	type NextSession,
	NOTHING_CHOSEN,
	OrchestrationKind,
	type Overrides,
	type Paused,
	SessionOrchestration,
} from "./contract.ts";
import { ProviderUsageNow, type UsageReference } from "./contract.worker.ts";
import { Switched } from "./entry.ts";
import { registerGuard } from "./guard.ts";
import { asHelper, asUpdate, heldToKind, kindOf, resolveModel, SEND, SPAWN, UPDATE } from "./helpers.ts";
import { briefOf, INSTRUCTIONS, REVIEW_PREFIX } from "./instructions.ts";
import { migrateChosen } from "./migrate.ts";
import { pausesSection, providerPauses } from "./pauses.ts";
import { orchestratePlugin } from "./plugin.ts";
import { experimentNow } from "./relay.ts";
import { orchestrationTools } from "./tools.ts";
import { ProviderUsageKind } from "./usage-contract.ts";
import { isWriter, writerPlaces } from "./writers.ts";

const SECTION = "orchestration";
const PAUSED_SECTION = "orchestration-paused";

const ChosenDoc = defineDoc<Chosen>({
	kind: orchestratePlugin.id("chosen"),
	version: 4,
	scope: "session",
	initial: () => ({ on: false, overrides: {} }),
	migrate: (old) => migrateChosen(old as never),
	checkpointWhen: () => true,
});

type Engine = {
	readonly change: (next: (now: Chosen) => NextSession, context: Context) => Promise<void>;
};
const EngineNow = orchestratePlugin.registry<Engine, Engine | undefined>("engine-now", { version: 1 });
const PausedNow = orchestratePlugin.registry<Paused[], Paused[]>("paused-now", { version: 1 });
const ChosenNow = orchestratePlugin.registry<Chosen | null, Chosen | null>("chosen-now", { version: 1 });
const AlertsNow = orchestratePlugin.registry<GuardAlert[], GuardAlert[]>("alerts-now", { version: 1 });
const ExperimentNow = orchestratePlugin.registry<string | null, string | null>("experiment-now", { version: 1 });

export default defineFacet((host, facet) => {
	thingTools(facet, OrchestrationKind, orchestrationTools);
	host.serve(EngineNow, { compose: (table) => table[0]?.value });
	host.serve(ChosenNow, { compose: (table) => table[0]?.value ?? null });
	host.serve(ProviderUsageNow, { compose: (table) => table[0]?.value });
	host.serve(PausedNow, { compose: (table) => table[0]?.value ?? [] });
	host.serve(AlertsNow, { compose: (table) => table.flatMap(({ value }) => value) });
	host.serve(ExperimentNow, { compose: (table) => table[0]?.value ?? null });
	host.serve(
		SessionOrchestration,
		(_params, _principal, _admitted, self) => {
			const engines = self.registry(EngineNow);
			const chosen = self.registry(ChosenNow);
			const paused = self.registry(PausedNow);
			const alerts = self.registry(AlertsNow);
			const experiment = self.registry(ExperimentNow);
			const change = async (next: (now: Chosen) => Chosen, ctx: Context) => {
				await (await until(engines, (now) => now !== undefined, ctx))!.change(next, ctx);
				return null;
			};
			return {
				chosen: () => self.derive([chosen], ([now]) => now),
				paused: () => self.derive([paused], ([now]) => now ?? []),
				alerts: () => self.derive([alerts], ([now]) => now ?? []),
				experiment: () => self.derive([experiment], ([now]) => now ?? null),
				choose: ({ on, overrides }, ctx) =>
					change(
						(now) => ({
							on: on ?? now.on,
							overrides: overrides === null ? {} : { ...now.overrides, ...overrides },
						}),
						ctx,
					),
			};
		},
		{ admit: admitBySessionAccess(SessionOrchestration) },
	);

	registerGuard(host, { alerts: AlertsNow, paused: PausedNow });

	contribute(host, orchestratePlugin.id("engine"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const { session } = self.registry(WorkerRuntime).value;
		const chosen = self.writable<Chosen | null>(null);
		const experiment = self.writable<string | null>(null);
		let defaults = (): Overrides => DEFAULT_OVERRIDES;
		let takeNext: ((person: PersonId, context: Context) => Promise<NextSession | null>) | undefined;
		/** The session never chose, so its first message may bring what its person chose on the start screen. */
		let untouched = false;

		const main = (): ConversationKey | undefined => {
			const now = settings.value;
			return now?.known === true && !now.ended ? now.main : undefined;
		};
		const sessionModel = (): ModelChoice | null | undefined => {
			const now = settings.value;
			if (now?.known !== true) return undefined;
			return now.conversations.get(now.main)?.model ?? now.model;
		};
		const effectiveOverrides = (): Overrides => ({
			...defaults(),
			...(chosen.value?.overrides ?? {}),
		});
		const load = async (from: Pick<HookApi, "snapshot">, context: Context) => {
			const kept = await from.snapshot(ChosenDoc, context);
			untouched = kept === undefined;
			chosen.set(kept === undefined ? NOTHING_CHOSEN : { on: kept.on, overrides: { ...kept.overrides } });
			const active = await experimentNow(from, context);
			experiment.set(active?.goal ?? null);
		};
		const isMain = (conversation: HookApi["conversationId"]) => conversationKey(conversation) === main();
		const isOn = () => chosen.value?.on === true;

		/** The model of the subagent that a spawn call starts (falls back to session model for cooldown tracking). */
		const startsOn = ({ name, arguments: args }: ToolHookCall): ModelChoice | undefined => {
			if (name !== SPAWN) return undefined;
			const kind = kindOf(args.name);
			if (kind === undefined) return undefined;
			const lead = sessionModel();
			return resolveModel(kind, effectiveOverrides(), lead) ?? lead ?? undefined;
		};

		const admitted = new Map<HookApi["taskId"], string>();
		const atWork = async (api: HookApi, context: Context) => (await count(undefined, api, context)).busy;
		const count = async (
			but: ConversationKey | undefined,
			api: HookApi,
			context: Context,
		): Promise<{ readonly busy: ReadonlySet<string>; readonly taken: ReadonlySet<string> }> => {
			const now = settings.value;
			if (now?.known !== true) return { busy: new Set(), taken: new Set() };
			const calling = () => [...admitted].flatMap(([call, name]) => (pauses.isForPaused(call) ? [] : [name]));
			const starting = [...admitted.values()];
			const startingNow = calling();
			const carried = await carriedTo(harness.value!.durable, context);
			const others = [...now.conversations].filter(([key]) => key !== main());
			const live = await Promise.all(
				others.map(async ([key, each]) =>
					each.name !== undefined &&
					(carried.has(conversationId(key)) ||
						(await api.snapshot(LiveDoc, conversationId(key), context))?.run !== undefined)
						? [{ key, name: each.name }]
						: [],
				),
			);
			const names = (of: typeof live) => of.flat().map(({ name }) => name);
			const working = live.map((each) => each.filter(({ key }) => key !== but && !pauses.waits(key)));
			return {
				busy: new Set([...names(live), ...starting, ...admitted.values()]),
				taken: new Set([...names(working), ...startingNow, ...calling()]),
			};
		};
		let turn: Promise<unknown> = Promise.resolve();
		const inTurn = <T>(take: () => Promise<T>): Promise<T> => {
			const taken = turn.then(take);
			turn = taken.catch(() => undefined);
			return taken;
		};
		const usage = self.writable<UsageReference | undefined>(undefined);
		const pauses = providerPauses(self, {
			usageNow: () => usage.value,
			settings: () => (settings.value?.known === true ? settings.value : undefined),
			takePlace: (goOn, api, context) =>
				inTurn(async () => {
					const { taken } = await count(conversationKey(api.conversationId), api, context);
					return taken.size < AT_ONCE && goOn();
				}),
		});
		const places = writerPlaces({ session, harness, settings, main });

		const admit = async (
			call: { readonly name: string; readonly arguments: Parameters<typeof asHelper>[0] },
			api: HookApi,
			context: Context,
			bestCommit?: string,
		) => {
			const { arguments: args } = call;
			const name = String(call.name === SPAWN ? args.name : args.to);
			const busy = await inTurn(async () => {
				const { busy: now, taken } = await count(undefined, api, context);
				if (!isMain(api.conversationId)) return now;
				const takesPlace = !now.has(name) && !pauses.isForPaused(api.taskId);
				if (takesPlace && taken.size >= AT_ONCE) return undefined;
				admitted.set(api.taskId, name);
				return now;
			});
			if (busy === undefined) return { block: FULL };
			if (!isWriter(name)) return { arguments: args };
			try {
				if (call.name === SEND) {
					const note = await places.wake(name, api, busy, context);
					return { arguments: note === undefined ? args : { ...args, message: `${args.message}${note}` } };
				}
				const place = await places.place({ name, location: args.location }, api, busy, context, bestCommit);
				return {
					arguments: place ? { ...args, location: place.location, task: `${args.task}${place.note}` } : args,
				};
			} catch (error) {
				admitted.delete(api.taskId);
				context.abortSignal?.throwIfAborted();
				return {
					block: `${name} was not ${call.name === SEND ? "sent this" : "started"}. ${(error as Error).message}`,
				};
			}
		};

		const change: Engine["change"] = async (next, context) => {
			const open = (await until(harness, (now) => now !== undefined && !now.closing, context))!;
			await until(settings, () => main() !== undefined, context);
			const changed = await open.durable.commit(async (tx) => {
				const doc = await tx.doc(ChosenDoc);
				const { on, overrides } = JSON.parse(JSON.stringify(doc)) as Chosen;
				const after = next({ on, overrides });
				doc.on = after.on;
				doc.overrides = { ...after.overrides };
				return { switched: on !== after.on, after };
			}, context);
			untouched = false;
			chosen.set(changed.after);
			if (!changed.switched) return;
			const conversation = await open.durable.conversation(conversationId(main()!), context);
			await conversation?.submit(
				{
					type: "write",
					entry: { kind: Switched.kind, data: { on: changed.after.on } },
				},
				context,
			);
		};

		const takeOver = async (context: Context) => {
			const conversation = await harness.value!.durable.conversation(conversationId(main()!), context);
			let author: ReturnType<typeof inputAuthor>;
			let cursor: Cursor | undefined;
			do {
				const page = await conversation!.entries({ order: "ascending" }, ENTRIES_PAGE, cursor, context);
				for (const entry of page.items) {
					if (entry.model?.some(({ role }) => role === "assistant")) {
						untouched = false;
						return;
					}
					author ??= inputAuthor(entry);
				}
				cursor = page.next;
			} while (cursor !== undefined);
			const next = author?.kind === "person" ? await takeNext?.(author.person, context) : undefined;
			if (next) await change(() => next, context);
		};

		self.contribute(ChosenNow, chosen);
		self.contribute(PausedNow, pauses.paused);
		self.contribute(ExperimentNow, experiment);
		self.contribute(ProviderUsageNow, usage);
		thingHarness(self, ProviderUsageKind, (held) => {
			usage.set(held.at(-1)?.ref);
			return {};
		});
		self.contribute(EngineNow, { change });
		thingHarness(self, OrchestrationKind, (things) => {
			const held = things.at(-1);
			const use = held === undefined ? undefined : withTicks(held.ref, "read");
			defaults = () => use?.overrides.value ?? DEFAULT_OVERRIDES;
			const taker = held === undefined ? undefined : withTicks(held.ref, "use");
			takeNext = taker && ((person, context) => chord((ctx) => taker.takeNext({ person }, ctx), context));
			return {};
		});
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: orchestratePlugin.id("rules"),
				sections: [
					{
						key: SECTION,
						render: async ({ conversationId: at, read }, context) => {
							if (!isMain(at)) return undefined;
							if (chosen.value === null) await load(read, context);
							if (untouched)
								await takeOver(context).catch((error: unknown) =>
									reportError("orchestrate: taking over the start screen's choice", error, context),
								);
							return chosen.value!.on ? INSTRUCTIONS.on : INSTRUCTIONS.off;
						},
					},
					{
						key: PAUSED_SECTION,
						render: ({ conversationId: at }) => (isMain(at) ? pausesSection(pauses.paused.value) : undefined),
					},
				],
				hooks: [
					hook(GenerationTask, {
						beforeRequest: async (_request, api, context) => {
							if (chosen.value === null) await load(api, context);
							if (!isMain(api.conversationId)) await pauses.hold(isOn(), api, context);
							return undefined;
						},
						onRunEnd: (_end, { conversationId: at }) => pauses.ended(conversationKey(at)),
					}),
					hook(CompactionTask, {
						beforeCompact: async (_compaction, api, context) => {
							if (chosen.value === null) await load(api, context);
							await pauses.hold(isOn(), api, context);
							return undefined;
						},
					}),
					hook(ToolTask, {
						beforeTool: async (call, api, context) => {
							if (chosen.value === null) await load(api, context);
							if (!isOn()) return undefined;
							const refused = await heldToKind(call, api, kindOf, { settings, harness }, context);
							if (refused !== undefined) return refused;
							const waits = await pauses.mark(call, startsOn(call), api, context);
							if (waits !== undefined) return waits;
							const block = await places.refusal(call, api, () => atWork(api, context), context);
							if (block !== undefined) return { block };
							if (!isMain(api.conversationId))
								return call.name === SEND
									? admit(
											{ name: SEND, arguments: call.arguments as Parameters<typeof asHelper>[0] },
											api,
											context,
										)
									: undefined;
							if (call.name === SPAWN) {
								const kind = kindOf(call.arguments.name);
								const active = kind === "build" ? await experimentNow(api, context) : undefined;
								const made = briefed(
									call.arguments as Parameters<typeof asHelper>[0],
									effectiveOverrides(),
									sessionModel(),
									active?.handoff,
								);
								return made.block === undefined
									? admit({ name: SPAWN, arguments: made.arguments }, api, context, active?.bestCommit)
									: made;
							}
							if (call.name === SEND)
								return admit(
									{ name: SEND, arguments: call.arguments as Parameters<typeof asHelper>[0] },
									api,
									context,
								);
							const kind = kindOf(call.arguments.name);
							if (call.name !== UPDATE || kind === undefined) return undefined;
							return { arguments: asUpdate(call.arguments as Parameters<typeof asHelper>[0], kind) };
						},
						afterTool: async (call, result, api, context) => {
							await pauses.settle(call, result, api, context);
							if (result.isError !== true && (call.name === START_EXPERIMENT || call.name === END_EXPERIMENT)) {
								const active = await experimentNow(api, context);
								experiment.set(active?.goal ?? null);
							}
							const dirty =
								call.name === SPAWN && result.isError !== true ? places.dirtyWarningOf(api.taskId) : undefined;
							admitted.delete(api.taskId);
							pauses.changed();
							await places.settle(api.taskId, result.isError === true, context);
							if (dirty !== undefined) {
								const out =
									result.structuredOutput !== null &&
									typeof result.structuredOutput === "object" &&
									!Array.isArray(result.structuredOutput)
										? result.structuredOutput
										: undefined;
								const structuredOutput =
									out === undefined
										? result.structuredOutput
										: "name" in out
											? {
													...out,
													note: [typeof out.note === "string" ? out.note : undefined, dirty]
														.filter(Boolean)
														.join(" "),
												}
											: typeof out.text === "string"
												? { ...out, text: `${out.text}\n${dirty}` }
												: result.structuredOutput;
								return {
									...result,
									structuredOutput,
									diagnostics: [
										...(result.diagnostics ?? []),
										{ severity: "warn", code: "orchestrate_dirty_checkout", message: dirty },
									],
								};
							}
							return undefined;
						},
					}),
				],
			}),
		]);
		self.onLive(async (ctx) => {
			const follow = async () => {
				const open = harness.value;
				if (open === undefined || open.closing) return;
				await load(open.durable, ctx).catch((error: unknown) => {
					if (harness.value?.closing !== true)
						reportError("orchestrate: reading the session's choice", error, ctx);
				});
			};
			const opened = await harness.watch(ctx);
			try {
				opened.start(follow);
				await follow();
				await untilAborted(ctx);
			} finally {
				await opened.stop();
			}
		});
	});
});

const ENTRIES_PAGE = 50;
const START_EXPERIMENT = "gdezan__orchestrate__mode__start_experiment";
const END_EXPERIMENT = "gdezan__orchestrate__mode__end_experiment";

const AT_ONCE = 3;
const FULL = `${AT_ONCE} subagents work already, and no more may work at once. Go on with other work, or end your turn: the next answer wakes you, and then there is room.`;

/** The conversations a message is on its way to. Its carrier is a task of Pi's subagents plugin, found by its stored name. */
async function carriedTo(durable: OpenHarness["durable"], context: Context): Promise<ReadonlySet<unknown>> {
	const { tasks } = await durable.inspect(context);
	return new Set(
		tasks.flatMap(({ record: { kind, input, state } }) => {
			if (kind !== "pi.subagents.reporter" || !("checkpoint" in state)) return [];
			const { phase } = state.checkpoint as { readonly phase: string };
			return ["setup", "deliver", "ask"].includes(phase) ? [(input as { readonly to: number }).to] : [];
		}),
	);
}

/** A spawn with its boundary's model override (if any), tools, fresh context, review rubric or experiment handoff. */
function briefed(
	args: Parameters<typeof asHelper>[0],
	overrides: Overrides,
	sessionModel: ModelChoice | null | undefined,
	handoff?: string,
) {
	const kind = kindOf(args.name);
	if (kind === undefined) return { block: "Orchestrate: give the subagent a non-empty descriptive name." };
	const model = resolveModel(kind, overrides, sessionModel);
	const { context: _fresh, ...given } = asHelper(args, kind, model);
	const extra = kind === "review" ? REVIEW_PREFIX : handoff === undefined ? "" : `\n\n---\n${handoff}`;
	const task = `${args.task ?? ""}${extra}`;
	return { arguments: { ...given, name: args.name!, task: briefOf(kind, task) } };
}
