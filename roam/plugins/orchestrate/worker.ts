// Orchestration on a session's worker: what the session chose, kept with its main conversation, the instructions its
// agent gets while it is on, and the rules a prompt alone can't hold.
import {
	type Context,
	contribute,
	defineFacet,
	invalid,
	type PersonId,
	reportError,
	type SessionId,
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
	chord,
	defineDoc,
	defineExtension,
	GenerationTask,
	type HookApi,
	hook,
	LiveDoc,
	type Message,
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
	type Mode,
	type NextSession,
	NOTHING_CHOSEN,
	OrchestrationKind,
	type Paused,
	ROLES,
	SessionOrchestration,
	type Slot,
	type SlotModels,
} from "./contract.ts";
import { ProviderUsageNow, type UsageReference } from "./contract.worker.ts";
import { Switched } from "./entry.ts";
import { asHelper, asUpdate, heldToRole, refusePolling, roleOf, SEND, SPAWN, UPDATE } from "./helpers.ts";
import { briefOf, INSTRUCTIONS } from "./instructions.ts";
import { chosenOf, type OldChosen } from "./migrate.ts";
import { pausesSection, providerPauses } from "./pauses.ts";
import { orchestratePlugin } from "./plugin.ts";
import { isPrototyper, prototyping } from "./prototype.ts";
import { handoffNow } from "./relay.ts";
import { orchestrationTools } from "./tools.ts";
import { ProviderUsageKind } from "./usage-contract.ts";
import { isWriter, writerPlaces } from "./writers.ts";

const SECTION = "orchestration";
const PAUSED_SECTION = "orchestration-paused";

type Kept = {
	mode: Mode;
	models: { [slot: string]: ModelChoice };
	/** The four roles' models from before the three slots, kept as they were. */
	before?: { [role: string]: ModelChoice };
};
const ChosenDoc = defineDoc<Kept>({
	kind: orchestratePlugin.id("chosen"),
	version: 2,
	scope: "session",
	initial: () => ({ mode: "solo", models: {} }),
	migrate: (old) => chosenOf(old as OldChosen) as Kept,
	checkpointWhen: () => true,
});

type Engine = { readonly change: (next: (now: Chosen) => NextSession, context: Context) => Promise<void> };
const EngineNow = orchestratePlugin.registry<Engine, Engine | undefined>("engine-now", { version: 1 });
const PausedNow = orchestratePlugin.registry<Paused[], Paused[]>("paused-now", { version: 1 });
const ChosenNow = orchestratePlugin.registry<Chosen | null, Chosen | null>("chosen-now", { version: 1 });

export default defineFacet((host, facet) => {
	thingTools(facet, OrchestrationKind, orchestrationTools);
	host.serve(EngineNow, { compose: (table) => table[0]?.value });
	host.serve(ChosenNow, { compose: (table) => table[0]?.value ?? null });
	host.serve(ProviderUsageNow, { compose: (table) => table[0]?.value });
	host.serve(PausedNow, { compose: (table) => table[0]?.value ?? [] });
	host.serve(
		SessionOrchestration,
		(_params, _principal, _admitted, self) => {
			const engines = self.registry(EngineNow);
			const chosen = self.registry(ChosenNow);
			const paused = self.registry(PausedNow);
			const change = async (next: (now: Chosen) => Chosen, ctx: Context) => {
				await (await until(engines, (now) => now !== undefined, ctx))!.change(next, ctx);
				return null;
			};
			return {
				chosen: () => self.derive([chosen], ([now]) => now),
				paused: () => self.derive([paused], ([now]) => now ?? []),
				choose: ({ mode, models }, ctx) =>
					change(
						(now) => ({
							mode: mode ?? now.mode,
							models: models === null ? {} : { ...now.models, ...models },
						}),
						ctx,
					),
			};
		},
		{ admit: admitBySessionAccess(SessionOrchestration) },
	);

	contribute(host, orchestratePlugin.id("engine"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const { session } = self.registry(WorkerRuntime).value;
		const chosen = self.writable<Chosen | null>(null);
		let defaults = (): SlotModels | undefined => undefined;
		let takeNext: ((person: PersonId, context: Context) => Promise<NextSession | null>) | undefined;
		/** The session never chose, so its first message may bring what its person chose on the start screen. */
		let untouched = false;

		const main = (): ConversationKey | undefined => {
			const now = settings.value;
			return now?.known === true && !now.ended ? now.main : undefined;
		};
		const load = async (context: Context) => {
			const open = harness.value;
			if (open === undefined || open.closing) return;
			const kept = await open.durable.snapshot(ChosenDoc, context);
			untouched = kept === undefined;
			chosen.set(kept === undefined ? NOTHING_CHOSEN : { mode: kept.mode, models: { ...kept.models } });
		};
		/** What the main agent is told; `undefined` for a subagent, and until the choice is read. */
		const instructionsIn = (conversation: HookApi["conversationId"]) =>
			chosen.value !== null && conversationKey(conversation) === main()
				? INSTRUCTIONS[chosen.value.mode]
				: undefined;
		const modelOf = (slot: Slot): ModelChoice => {
			const model = chosen.value?.models[slot] ?? defaults()?.[slot];
			if (model === undefined) throw invalid("args", "orchestrate: the models are not known yet");
			return model;
		};

		const isOn = () => (chosen.value?.mode ?? "solo") !== "solo";
		/** The model of the subagent that a call starts. */
		const startsOn = ({ name, arguments: args }: ToolHookCall): ModelChoice | undefined => {
			const role = name === SPAWN ? roleOf(args.name) : undefined;
			return role && modelOf(ROLES[role].slot);
		};

		/** The subagent that each call under way starts or wakes. Until the call ends, nothing else shows that it works. */
		const admitted = new Map<HookApi["taskId"], string>();
		/** The names of the subagents at work or about to be, those that wait for their provider included. */
		const atWork = async (api: HookApi, context: Context) => (await count(undefined, api, context)).busy;
		/** Those names, and in `taken` the ones that take a place: neither `but` nor those that wait for their provider. */
		const count = async (
			but: ConversationKey | undefined,
			api: HookApi,
			context: Context,
		): Promise<{ readonly busy: ReadonlySet<string>; readonly taken: ReadonlySet<string> }> => {
			const now = settings.value;
			if (now?.known !== true) return { busy: new Set(), taken: new Set() };
			const calling = () => [...admitted].flatMap(([call, name]) => (pauses.isForPaused(call) ? [] : [name]));
			// In this order: a message under way ends as a carrier, and a carrier as a run.
			const starting = [...admitted.values()];
			const startingNow = calling();
			const carried = await carriedTo(harness.value!.durable, context);
			// Archived ones too: a message brings one back before the settings say so.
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
		/** Counts those at work and takes a place among them before the next one counts. */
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
		/**
		 * Lets the main agent start or wake subagent `name` beside those at work; one that works already may be told more. In
		 * a team, one that writes gets a safe place first. Answers the call's new arguments, or why it may not go on.
		 */
		const admit = async (
			call: { readonly name: string; readonly arguments: Parameters<typeof asHelper>[0] },
			api: HookApi,
			context: Context,
		) => {
			const { arguments: args } = call;
			const name = String(call.name === SPAWN ? args.name : args.to);
			const busy = await inTurn(async () => {
				const { busy: now, taken } = await count(undefined, api, context);
				if (conversationKey(api.conversationId) !== main()) return now;
				const takesPlace = !now.has(name) && !pauses.isForPaused(api.taskId);
				if (takesPlace && taken.size >= AT_ONCE) return undefined;
				admitted.set(api.taskId, name);
				return now;
			});
			if (busy === undefined) return { block: FULL };
			if (chosen.value?.mode !== "team" || !isWriter(name)) return { arguments: args };
			try {
				if (call.name === SEND) {
					const note = await places.wake(name, api, busy, context);
					return { arguments: note === undefined ? args : { ...args, message: `${args.message}${note}` } };
				}
				const place = await places.place({ name, location: args.location }, api, busy, context);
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
				// A copy: the draft and all in it end with the commit.
				const { mode, models } = JSON.parse(JSON.stringify(doc)) as Chosen;
				const { before, ...after } = next({ mode, models });
				if (before !== undefined) doc.before = { ...before };
				doc.mode = after.mode;
				doc.models = { ...after.models } as Kept["models"];
				return { switched: mode !== after.mode, after };
			}, context);
			untouched = false;
			chosen.set(changed.after);
			if (!changed.switched) return;
			const conversation = await open.durable.conversation(conversationId(main()!), context);
			await conversation?.submit(
				{
					type: "write",
					entry: {
						kind: Switched.kind,
						data: { on: changed.after.mode !== "solo", mode: changed.after.mode },
					},
				},
				context,
			);
		};
		const takeOver = async (api: HookApi, context: Context) => {
			const { items } = await api.entries({ order: "ascending" }, FIRST_ENTRIES, undefined, context);
			const author = items.map((entry) => inputAuthor(entry)).find((each) => each !== undefined);
			const next = author?.kind === "person" ? await takeNext?.(author.person, context) : undefined;
			if (next) await change(() => next, context);
		};

		self.contribute(ChosenNow, chosen);
		self.contribute(PausedNow, pauses.paused);
		self.contribute(ProviderUsageNow, usage);
		thingHarness(self, ProviderUsageKind, (held) => {
			usage.set(held.at(-1)?.ref);
			return {};
		});
		self.contribute(EngineNow, { change });
		thingHarness(self, OrchestrationKind, (things) => {
			const held = things.at(-1);
			const use = held === undefined ? undefined : withTicks(held.ref, "read");
			defaults = () => use?.models.value;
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
						render: ({ conversationId: at }) => instructionsIn(at),
					},
					{
						key: PAUSED_SECTION,
						render: ({ conversationId: at }) =>
							conversationKey(at) === main() ? pausesSection(pauses.paused.value) : undefined,
					},
				],
				hooks: [
					hook(GenerationTask, {
						// The sections are rendered before this, so a mode that came on since is told here.
						beforeRequest: async ({ messages }, api, context) => {
							if (chosen.value === null) await load(context);
							if (conversationKey(api.conversationId) !== main()) {
								await pauses.hold(isOn(), api, context);
								return undefined;
							}
							if (untouched && !messages.some(({ role }) => role === "assistant"))
								await takeOver(api, context).catch((error: unknown) =>
									reportError("orchestrate: taking over the start screen's choice", error, context),
								);
							const instructions = instructionsIn(api.conversationId);
							if (instructions === undefined || told(messages) === instructions) return undefined;
							const sections = { [SECTION]: instructions };
							return {
								messages: [...messages, { role: "system", content: "", sections, timestamp: api.now() }],
							};
						},
						onRunEnd: (_end, { conversationId: at }) => pauses.ended(conversationKey(at)),
					}),
					hook(CompactionTask, {
						beforeCompact: async (_compaction, api, context) => {
							if (chosen.value === null) await load(context);
							await pauses.hold(isOn(), api, context);
							return undefined;
						},
					}),
					hook(ToolTask, {
						beforeTool: async (call, api, context) => {
							// After a restart, a subagent can go on before the main agent does.
							if (chosen.value === null) await load(context);
							// A design ticket is prototyped the same way, however its thread works.
							if (!isOn())
								return call.name === SPAWN && isPrototyper(call.arguments.name)
									? briefed(call.arguments as Parameters<typeof asHelper>[0], modelOf, session)
									: undefined;
							const refused =
								refusePolling(call) ?? (await heldToRole(call, api, roleOf, { settings, harness }, context));
							if (refused !== undefined) return refused;
							const waits = await pauses.mark(call, startsOn(call), api, context);
							if (waits !== undefined) return waits;
							const isTeam = chosen.value?.mode === "team";
							const block = isTeam
								? await places.refusal(call, api, () => atWork(api, context), context)
								: undefined;
							if (block !== undefined) return { block };
							if (instructionsIn(api.conversationId) === undefined)
								return isTeam && call.name === SEND
									? admit(
											{ name: SEND, arguments: call.arguments as Parameters<typeof asHelper>[0] },
											api,
											context,
										)
									: undefined;
							if (call.name === SPAWN) {
								// A prototype is no leg, and a reviewer judges without the lead's opinions.
								const handoff =
									chosen.value?.mode === "relay" &&
									!isPrototyper(call.arguments.name) &&
									roleOf(call.arguments.name) !== "reviewer"
										? await handoffNow(api, context)
										: undefined;
								const made = briefed(
									call.arguments as Parameters<typeof asHelper>[0],
									modelOf,
									session,
									handoff,
								);
								return made.block === undefined
									? admit({ name: SPAWN, arguments: made.arguments }, api, context)
									: made;
							}
							if (call.name === SEND)
								return admit(
									{ name: SEND, arguments: call.arguments as Parameters<typeof asHelper>[0] },
									api,
									context,
								);
							const role = roleOf(call.arguments.name);
							if (call.name !== UPDATE || role === undefined) return undefined;
							return { arguments: asUpdate(call.arguments as Parameters<typeof asHelper>[0], role) };
						},
						afterTool: async (call, result, api, context) => {
							await pauses.settle(call, result, api, context);
							admitted.delete(api.taskId);
							pauses.changed();
							await places.settle(api.taskId, result.isError === true, context);
							return undefined;
						},
					}),
				],
			}),
		]);
		self.onLive(async (ctx) => {
			const follow = () =>
				load(ctx).catch((error: unknown) => {
					if (harness.value?.closing !== true)
						reportError("orchestrate: reading the session's choice", error, ctx);
				});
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

const FIRST_ENTRIES = 10;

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

const told = (messages: readonly Message[]): string | undefined =>
	messages.reduce<string | undefined>((before, message) => {
		const section = message.role === "system" ? message.sections?.[SECTION] : undefined;
		return section === undefined ? before : (section ?? undefined);
	}, undefined);

/** A spawn with its role's model and tools, whatever the call named, never a fork, and what every brief says. */
function briefed(
	args: Parameters<typeof asHelper>[0],
	modelOf: (slot: Slot) => ModelChoice,
	session: SessionId,
	handoff?: string,
) {
	const role = roleOf(args.name);
	if (role === undefined)
		return {
			block: `Orchestration is on: begin the subagent's name with its role (${Object.keys(ROLES).join(", ")}), as in worker-building-csv-export. The role decides its model.`,
		};
	const { context: _fresh, ...given } = asHelper(args, role, modelOf);
	const isPrototype = isPrototyper(args.name);
	const task = `${args.task ?? ""}${isPrototype ? prototyping(session) : ""}${handoff === undefined ? "" : `\n\n---\n${handoff}`}`;
	return { arguments: { ...given, name: args.name!, task: briefOf(role, task, isPrototype) } };
}
