// Orchestration on a session's worker: what the session chose, kept with its main conversation, the instructions its
// agent gets while it is on, and the rules a prompt alone can't hold.
import {
	agentTool,
	type Context,
	contribute,
	defineFacet,
	invalid,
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
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import {
	admitBySessionAccess,
	chord,
	defineDoc,
	defineExtension,
	GenerationTask,
	type HookApi,
	hook,
	type Message,
	type ToolHookCall,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type Chosen,
	NOTHING_CHOSEN,
	OrchestrationKind,
	ROLES,
	type Role,
	type RoleModels,
	SessionOrchestration,
} from "./contract.ts";
import { Switched } from "./entry.ts";
import { briefOf, INSTRUCTIONS } from "./instructions.ts";
import { orchestratePlugin } from "./plugin.ts";
import { orchestrationTools } from "./tools.ts";

const SPAWN = agentTool(SubagentToolsKind.name, "spawn");
const OWN_HANDS: ReadonlySet<string> = new Set(["write", "edit"]);
const SECTION = "orchestration";

type Kept = { on: boolean; roles: { [role: string]: ModelChoice } };
const ChosenDoc = defineDoc<Kept>({
	kind: orchestratePlugin.id("chosen"),
	version: 1,
	scope: "session",
	initial: () => ({ on: false, roles: {} }),
	checkpointWhen: () => true,
});

type Engine = { readonly change: (next: (now: Chosen) => Chosen, context: Context) => Promise<void> };
const EngineNow = orchestratePlugin.registry<Engine, Engine | undefined>("engine-now", { version: 1 });
const ChosenNow = orchestratePlugin.registry<Chosen | null, Chosen | null>("chosen-now", { version: 1 });

export default defineFacet((host, facet) => {
	thingTools(facet, OrchestrationKind, orchestrationTools);
	host.serve(EngineNow, { compose: (table) => table[0]?.value });
	host.serve(ChosenNow, { compose: (table) => table[0]?.value ?? null });
	host.serve(
		SessionOrchestration,
		(_params, _principal, _admitted, self) => {
			const engines = self.registry(EngineNow);
			const chosen = self.registry(ChosenNow);
			const change = async (next: (now: Chosen) => Chosen, ctx: Context) => {
				await (await until(engines, (now) => now !== undefined, ctx))!.change(next, ctx);
				return null;
			};
			return {
				chosen: () => self.derive([chosen], ([now]) => now),
				switch: ({ on }, ctx) => change((now) => ({ ...now, on }), ctx),
				setRoles: (roles, ctx) => change((now) => ({ ...now, roles: { ...now.roles, ...roles } }), ctx),
				resetRoles: (_args, ctx) => change((now) => ({ ...now, roles: {} }), ctx),
			};
		},
		{ admit: admitBySessionAccess(SessionOrchestration) },
	);

	contribute(host, orchestratePlugin.id("engine"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const chosen = self.writable<Chosen | null>(null);
		let defaults = (): RoleModels | undefined => undefined;
		let takeNext: ((person: PersonId, context: Context) => Promise<Chosen | null>) | undefined;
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
			chosen.set(kept ?? NOTHING_CHOSEN);
		};
		const orchestrates = (conversation: HookApi["conversationId"]) =>
			chosen.value?.on === true && conversationKey(conversation) === main();
		const modelOf = (role: Role): ModelChoice | undefined => chosen.value?.roles[role] ?? defaults()?.[role];

		const change: Engine["change"] = async (next, context) => {
			const open = (await until(harness, (now) => now !== undefined && !now.closing, context))!;
			await until(settings, () => main() !== undefined, context);
			const changed = await open.durable.commit(async (tx) => {
				const doc = await tx.doc(ChosenDoc);
				// A copy: the draft and all in it end with the commit.
				const before = JSON.parse(JSON.stringify(doc)) as Chosen;
				const after = next(before);
				doc.on = after.on;
				doc.roles = { ...after.roles } as Kept["roles"];
				return { switched: before.on !== after.on, after };
			}, context);
			untouched = false;
			chosen.set(changed.after);
			if (!changed.switched) return;
			const conversation = await open.durable.conversation(conversationId(main()!), context);
			await conversation?.submit(
				{ type: "write", entry: { kind: Switched.kind, data: { on: changed.after.on } } },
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
		self.contribute(EngineNow, { change });
		thingHarness(self, OrchestrationKind, (things) => {
			const held = things.at(-1);
			const use = held === undefined ? undefined : withTicks(held.ref, "read");
			defaults = () => use?.roles.value;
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
						render: ({ conversationId: at }) => (orchestrates(at) ? INSTRUCTIONS : undefined),
					},
				],
				hooks: [
					hook(GenerationTask, {
						// The sections are rendered before this, so a mode that came on since is told here.
						beforeRequest: async ({ messages }, api, context) => {
							if (conversationKey(api.conversationId) !== main()) return undefined;
							if (chosen.value === null) await load(context);
							if (untouched && !messages.some(({ role }) => role === "assistant"))
								await takeOver(api, context).catch((error: unknown) =>
									reportError("orchestrate: taking over the start screen's choice", error, context),
								);
							if (!orchestrates(api.conversationId) || instructed(messages)) return undefined;
							const sections = { [SECTION]: INSTRUCTIONS };
							return {
								messages: [...messages, { role: "system", content: "", sections, timestamp: api.now() }],
							};
						},
					}),
					hook(ToolTask, {
						beforeTool: async (call, api) => {
							if (!orchestrates(api.conversationId)) return undefined;
							if (OWN_HANDS.has(call.name)) return { block: DELEGATE };
							return call.name === SPAWN ? briefed(call.arguments, modelOf) : undefined;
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

const instructed = (messages: readonly Message[]): boolean =>
	messages.reduce((told, message) => {
		const section = message.role === "system" ? message.sections?.[SECTION] : undefined;
		return section === undefined ? told : section !== null;
	}, false);

const DELEGATE =
	"Orchestration mode is on, so you don't write or edit files yourself: brief a subagent. If the person asked you to " +
	"do this one thing personally, do it through the shell.";

const roleIn = (name: unknown): Role | undefined =>
	typeof name === "string" ? ROLES.find((role) => name === role || name.startsWith(`${role}-`)) : undefined;

/** A spawn with its role's model, whatever model the call named, and what every brief says. */
function briefed(args: ToolHookCall["arguments"], modelOf: (role: Role) => ModelChoice | undefined) {
	const role = roleIn(args.name);
	if (role === undefined)
		return {
			block: `Orchestration mode is on: begin the subagent's name with its role (${ROLES.join(", ")}), as in worker-building-csv-export. The role decides its model.`,
		};
	const model = modelOf(role);
	if (model === undefined) throw invalid("args", "orchestrate: the roles' models are not known yet");
	return { arguments: { ...args, model, task: briefOf(role, String(args.task ?? "")) } };
}
