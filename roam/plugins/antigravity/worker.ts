// Antigravity on a session's worker: it opens agy's turns for the conversations that chose a Gemini model, hands on what
// a person decides, and keeps for each conversation which agy session it has and what that session was sent.
import {
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	contribute,
	defineFacet,
	int,
	invalid,
	map,
	obj,
	opt,
	reportError,
	str,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { type ConversationKey, conversationId, conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	CompactionTask,
	clampThinkingLevel,
	defineExtension,
	type EntryRecord,
	GenerationTask,
	getCurrentTools,
	type HookApi,
	hook,
	LiveDoc,
	type Message,
	WorkerBusy,
	WorkerRuntime,
	withChordHost,
} from "@earendil-works/pi-roam/v1/worker";
import { MachineProcesses, MachineUploads } from "@earendil-works/pi-roam/v1/worker/environments";
import {
	againWhen,
	defineTool,
	HarnessPlugins,
	type HeldThing,
	HeldThings,
	type InterfaceHeld,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ActionHolds, QuestionTakers } from "../questions/contract.worker.ts";
import { askedOf, onlyWrites, recordOf, shortened } from "./activity.ts";
import { Desk } from "./asking.ts";
import {
	Action,
	type AgySession,
	AntigravityKind,
	MODEL_API,
	RECORD_TOOL,
	SessionAntigravity,
	StartedFresh,
} from "./contract.ts";
import { askHooks } from "./hooks.ts";
import { inside } from "./inside.ts";
import { messages } from "./messages.ts";
import { PiTools } from "./pi-tools.ts";
import { antigravityPlugin } from "./plugin.ts";
import { instructionsFor, promptOf, refusedAuthor, unseenIn, unseenNote } from "./prompt.ts";
import { antigravityProvider, type Ticket } from "./provider.ts";
import { elicited, elsewhere, questionsIn, askedOf as questionsOf } from "./questions.ts";
import { openTarget } from "./target.ts";
import { antigravityTools } from "./tools.ts";
import { Turn, type Verdict } from "./turn.ts";

/** Each conversation's agy session, the folder it works in, and the newest entry it was sent. */
const Sessions = antigravityPlugin.document("sessions", {
	version: 2,
	persist: true,
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 32,
	schema: obj({ sessions: map(obj({ id: str(), cwd: str(), machine: opt(str()), sent: int() })) }),
	initial: () => ({ sessions: {} }),
	migrate: (old) => old as { sessions: Record<string, { id: string; cwd: string; machine?: string; sent: number }> },
});

const PAGE = 200;
/** How much of an output its card keeps. */
const SHOWN_MAX = 8_000;
type Conversations = Readonly<Record<string, AgySession>>;
type Engine = { readonly startFresh: (conversation: ConversationKey, context: Context) => Promise<void> };
const EngineNow = antigravityPlugin.registry<Engine, Engine | undefined>("engine-now", { version: 1 });
const ConversationsNow = antigravityPlugin.registry<Conversations, Conversations>("conversations-now", { version: 1 });

type Live = { readonly turn: Turn; sent: number };
type Held = HeldThing<typeof AntigravityKind>;

export default defineFacet((host, facet) => {
	const tickets = new WeakMap<Message, Ticket>();
	facet.contribute(ModelProviderCode, [
		{ kind: AntigravityKind.name, load: async () => antigravityProvider(tickets) },
	]);
	thingTools(facet, AntigravityKind, antigravityTools);
	host.serve(EngineNow, { compose: (table) => table[0]?.value });
	host.serve(ConversationsNow, { compose: (table) => table[0]?.value ?? {} });
	host.serve(
		SessionAntigravity,
		(_params, _principal, _admitted, self) => {
			const engines = self.registry(EngineNow);
			const conversations = self.registry(ConversationsNow);
			return {
				conversations: () => self.derive([conversations], ([now]) => ({ ...now })),
				startFresh: async ({ conversation }, ctx) => {
					await (await until(engines, (now) => now !== undefined, ctx))!.startFresh(conversation, ctx);
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(SessionAntigravity) },
	);
	contribute(host, antigravityPlugin.id("turns"), (self) => {
		const processes = self.registry(MachineProcesses);
		const uploads = self.registry(MachineUploads);
		const runtime = self.registry(WorkerRuntime).value;
		const settings = self.registry(SessionSettings);
		const harness = self.registry(SessionHarness);
		const things = self.registry(HeldThings);
		const takers = self.registry(QuestionTakers);
		const holds = self.registry(ActionHolds);
		const sessions = self.document(Sessions);
		const busy = self.writable(0);
		const desk = new Desk();
		const turns = new Map<ConversationKey, Live>();
		/** The last turn's processes, which the next one of the conversation waits for. */
		const leaving = new Map<ConversationKey, Promise<void>>();
		let held: readonly Held[] = [];
		let closed = false;
		/** A refusal of Google's, from the moment it is seen until the provider has it for every session. */
		let latch: { readonly reason: string; readonly by: Held } | undefined;
		const halted = () => {
			const reason =
				latch?.reason ?? held.map(({ ref }) => ref.stopped.value?.reason).find((each) => each !== undefined);
			return reason === undefined
				? undefined
				: `Google refused a request, so Antigravity stopped everywhere: ${reason}`;
		};
		const halt = (reason: string, by: Held) => {
			// Once the provider has it, only the provider says when it is over.
			if (by.ref.stopped.value === null) latch = { reason, by };
			for (const { turn } of turns.values()) turn.fail(halted()!);
			withTicks(by.ref, "run")
				?.stop({ reason }, BACKGROUND_CONTEXT)
				.catch((error: unknown) => {
					reportError("antigravity: telling Pi that Google refused a request", error, BACKGROUND_CONTEXT);
				});
		};
		const shownSessions = self.writable<Conversations>({});
		const showSessions = () => {
			if (closed) return;
			busy.set(turns.size);
			shownSessions.set(
				Object.fromEntries(
					Object.entries(sessions.value.sessions).map(([key, { id, cwd, sent }]) => [
						key,
						{ id, folder: cwd, sent, running: turns.has(key as ConversationKey) },
					]),
				),
			);
		};

		self.contribute(WorkerBusy, busy);
		self.contribute(ConversationsNow, shownSessions);
		self.contribute(EngineNow, {
			startFresh: async (key, context) => {
				const saved = sessions.value.sessions[key];
				if (turns.has(key))
					throw invalid("args", "antigravity: a turn runs", { message: messages.message("stillWorking") });
				if (saved === undefined || saved.id === "")
					throw invalid("args", "antigravity: no session", { message: messages.message("noSession") });
				// What was sent stays noted, so that the fresh session gets none of it again.
				await send(key, { id: "", sent: saved.sent });
				const conversation = await harness.value?.durable.conversation(conversationId(key), context);
				await conversation?.submit({ type: "write", entry: { kind: StartedFresh.kind, data: {} } }, context);
			},
		});
		self.on(sessions, showSessions);
		self.open(
			async () => turns,
			(all) => {
				closed = true;
				for (const { turn } of all.values()) void turn.stop();
			},
		);

		const known = () => {
			const now = settings.value;
			return now?.known === true && !now.ended ? now : undefined;
		};
		const isOurs = async (api: Pick<HookApi, "agent" | "models">, context: Context) => {
			const { model } = await api.agent(context);
			return model !== undefined && api.models.getModel(model.provider, model.modelId)?.api === MODEL_API;
		};
		const send = async (
			key: ConversationKey,
			change: { id?: string; cwd?: string; machine?: string; sent: number },
		) => {
			await sessions.change((draft) => {
				draft.sessions[key] = { ...(draft.sessions[key] ?? { id: "", cwd: "" }), ...change };
			}, BACKGROUND_CONTEXT);
		};
		const entriesFrom = async (
			api: HookApi,
			minEntryId: number,
			maxEntryId: number | undefined,
			context: Context,
		) => {
			const read: EntryRecord[] = [];
			let cursor: Parameters<HookApi["entries"]>[2];
			do {
				const page = await api.entries(
					{ order: "ascending", minEntryId, ...(maxEntryId === undefined ? {} : { maxEntryId }) } as never,
					PAGE,
					cursor,
					context,
				);
				read.push(...page.items);
				cursor = page.next;
			} while (cursor !== undefined);
			return read;
		};

		const ticketFor =
			(api: HookApi, key: ConversationKey, context: Context): Ticket =>
			async (request, level, signal) => {
				const now = known();
				const open = harness.value;
				const row = now?.conversations.get(key);
				if (now === undefined || open === undefined || open.closing) throw new Error("This session is closing.");
				const why = halted();
				if (why !== undefined) {
					if (latch !== undefined) halt(latch.reason, latch.by);
					throw new Error(why);
				}
				const run = (await api.snapshot(LiveDoc, api.conversationId, context))?.run;
				const agent = await api.agent(context);
				const records = getCurrentTools(request.messages).some(({ name }) => name === RECORD_TOOL);
				const live = turns.get(key);
				const saved = sessions.value.sessions[key];
				const sent = live?.sent ?? saved?.sent ?? -1;
				const inputs = (await entriesFrom(api, run?.first ?? sent + 1, undefined, context)).filter(
					(entry) => entry.id > sent && entry.model?.[0]?.role === "user",
				);
				if (live !== undefined) {
					for (let [next] = inputs; next !== undefined && live.turn.ended === undefined; [next] = inputs) {
						const refused = refusedAuthor(inputAuthor(next), false);
						if (refused !== undefined) throw new Error(refused);
						const blocks = promptOf([next]);
						if (!(await live.turn.steer(blocks, () => send(key, { sent: next.id }), signal))) break;
						live.sent = next.id;
						inputs.shift();
					}
					// What the turn ended too early for starts the next one, after what the ended one still had to say.
					if (inputs.length === 0 || live.turn.ended?.kind !== "answered") return { turn: live.turn, records };
				} else if ((run?.turns ?? 0) > 0 && inputs.length === 0)
					throw new Error(
						"Pi restarted while Antigravity worked, which ended its turn. What it did is above, and nothing was sent again.",
					);
				const last = inputs.at(-1);
				if (last === undefined)
					throw new Error(
						"Antigravity already got this message, and it is not sent twice. Send a new one to go on.",
					);
				if (row?.reply !== undefined && row.reply !== null)
					throw new Error(
						"Antigravity can't fill in a reply schema. Start this subagent without `schema`: it answers in plain text.",
					);
				const location = await open.location(key, context);
				if (location === undefined || location === null) throw new Error("Antigravity needs a folder to work in.");
				const machine = [...(things.value?.things.values() ?? [])]
					.flat()
					.find(({ thing }) => thing === location.machine) as InterfaceHeld<typeof Machine> | undefined;
				const name = machine?.ref.name.value || location.machine;
				const env = await open.env(location, context).catch(() => undefined);
				if (!env) throw new Error(`Antigravity can't reach ${name}, or this session may not work there.`);
				const local = machine?.kind === ThisDevice.name;
				const target = await openTarget(
					env,
					processes.value,
					uploads.value,
					local ? runtime.dir : undefined,
					name,
					// A turn spans multiple generation requests while `pi.ssh` still needs a worker host context.
					withChordHost(runtime.host, BACKGROUND_CONTEXT),
				);
				const provider = held.find(({ thing }) => thing === agent.model?.provider);
				const model = agent.model && api.models.getModel(agent.model.provider, agent.model.modelId);
				if (provider === undefined || model === undefined)
					throw new Error("Antigravity is no longer offered here.");
				const { cwd } = target;
				const session =
					saved?.cwd === cwd &&
					(saved.machine === undefined ? local : saved.machine === location.machine) &&
					saved.id !== ""
						? saved.id
						: undefined;
				for (const entry of inputs) {
					const refused = refusedAuthor(inputAuthor(entry), session === undefined);
					if (refused !== undefined) throw new Error(refused);
				}
				const subagent = key === now.main ? undefined : row?.name;
				const main = subagent === undefined ? undefined : (await open.location(now.main, context))?.folder;
				const sessionFolder = main === undefined ? cwd : await target.canonicalPath(main).catch(() => main);
				const files = await target.readOwnFiles();
				await leaving.get(key);
				const token = crypto.randomUUID();
				const hooks = await askHooks(target, target.path.join(target.scratchDir, `hooks-${token}`));
				if (signal.aborted) {
					await target.removeScratch(hooks.folder);
					signal.throwIfAborted();
				}

				const over = Promise.withResolvers<void>();
				const lasting = desk.opened(token, over.promise);
				const { durable } = open;
				const task = await durable.commit(
					(tx) =>
						tx.createTask(
							desk.turn,
							{ turn: token },
							{ ownership: { kind: "conversation" }, conversationId: api.conversationId, background: true },
						),
					context,
				);
				const tools = new PiTools(durable, api.conversationId, task, (...call) => next.turn.runPi(...call));
				const next: Live = {
					sent: last.id,
					turn: new Turn({
						target,
						hooks,
						model: model.id,
						level: model.reasoning ? clampThinkingLevel(model, (level ?? "off") as never) : undefined,
						instructions: instructionsFor(request.messages, agent, files.filter(Boolean), subagent),
						session,
						prompt: async (fresh) => {
							const before = await entriesFrom(api, fresh ? 0 : sent + 1, inputs[0]!.id - 1, context);
							const unseen = unseenIn(before, !fresh);
							return [...(unseen === undefined ? [] : [unseenNote(unseen, agent)]), ...promptOf(inputs)];
						},
						sending: (id) => send(key, { id, cwd, machine: location.machine, sent: last.id }),
						halted,
						verdict: async ({ action, changes }): Promise<Verdict> => {
							if (!records) return "refuse";
							const { approvals } = provider.ref.settings.value;
							if (approvals !== "edits" || action !== "edit") return approvals === "all" ? "allow" : "ask";
							const here = await Promise.all(changes.map(({ path }) => inside(target, cwd, path)));
							return here.length > 0 && here.every(Boolean) ? "allow" : "ask";
						},
						held: async (activity) => {
							const writes = onlyWrites(activity).map((path) => target.path.resolve(cwd, path));
							const running = await lasting;
							const all = holds.value.map((holds) => holds({ conversation: key, writes }, running));
							return (await Promise.all(all)).includes(true);
						},
						approve: async (activity) => {
							const { action, folder = cwd } = activity;
							const input = {
								action,
								...askedOf(activity),
								asker: subagent ?? "",
								subagent: activity.subagent,
								...(folder === sessionFolder ? {} : { folder }),
							};
							const { status, result } = await desk.ask(
								durable,
								task,
								activity.call,
								{ kind: "approval", input },
								BACKGROUND_CONTEXT,
							);
							return (
								!input.cut &&
								status === "resolved" &&
								(result as { allow?: unknown } | undefined)?.allow === true
							);
						},
						question: async ({ call }, form) => {
							const fields = questionsIn(form);
							if (fields.length === 0) return { action: "cancel" };
							const input = questionsOf(fields);
							const waits = new AbortController();
							const waiting = withAbortSignal(waits.signal, await lasting);
							const asker = { conversation: key, call };
							for (const take of takers.value) {
								const taken = take(input, asker, waiting);
								if (taken === undefined) continue;
								void over.promise.then(() => waits.abort());
								return elsewhere(fields, await taken);
							}
							const { status, result } = await desk.ask(
								durable,
								task,
								call,
								{ kind: "question", input },
								BACKGROUND_CONTEXT,
							);
							return elicited(fields, status, result);
						},
						tool: (name, args) => tools.call(name, args),
						refused: (reason) => halt(reason || "no reason given", provider),
					}),
				};
				if (live !== undefined) next.turn.takeRest(live.turn);
				turns.set(key, next);
				showSessions();
				leaving.set(key, next.turn.closed.then(over.resolve));
				void next.turn.start(signal);
				return { turn: next.turn, records };
			};

		const recordTool = defineTool({
			name: RECORD_TOOL,
			direct: true,
			callers: ["model"],
			description: "Pi's record of what Antigravity did by itself. It can't be called.",
			parameters: obj({ action: Action, text: str(), query: opt(str()), subagent: opt(bool()) }),
			execute: async ({ text }, api, context) => {
				const key = conversationKey(api.conversationId);
				const signal = context.abortSignal ?? new AbortController().signal;
				const activity = await turns.get(key)?.turn.settled(api.callId, signal, (now) =>
					// Whoever shows what a subagent does reads here that it waits for a person.
					api.details({ asks: now ? `Antigravity asks: ${text}` : null }, context),
				);
				if (activity === undefined)
					return { output: [{ type: "text", text: "Antigravity's turn ended before this did." }], isError: true };
				const { changes, state, exitCode, output } = activity;
				return {
					output: [{ type: "text", text: recordOf(activity) }],
					details: {
						state,
						changes: shortened(changes),
						exitCode: exitCode ?? null,
						output: (activity.own ? recordOf(activity) : output).slice(-SHOWN_MAX),
					},
					isError: state === "failed" || state === "refused",
				};
			},
		});

		thingHarness(self, AntigravityKind, (given) => {
			held = given;
			if (given.some(({ ref }) => ref.stopped.value !== null)) latch = undefined;
			const why = halted();
			if (why !== undefined) for (const { turn } of turns.values()) turn.fail(why);
			return {
				...(given.length === 0 ? {} : { tools: [recordTool] }),
				again: againWhen(
					given.map(({ ref }) => ref.stopped),
					(stopped) => stopped !== null,
				),
			};
		});
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: antigravityPlugin.id("turns"),
				tasks: [desk.turn, desk.task],
				hooks: [
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, api, context) => {
							if (!(await isOurs(api, context))) return withoutRecordTool(messages);
							const at = messages.findLastIndex(({ role }) => role !== "system");
							if (at < 0) return undefined;
							const marked = { ...messages[at]! };
							tickets.set(marked, ticketFor(api, conversationKey(api.conversationId), context));
							return { messages: messages.with(at, marked) };
						},
						onRunEnd: (_end, api) => {
							const key = conversationKey(api.conversationId);
							const live = turns.get(key);
							turns.delete(key);
							showSessions();
							void live?.turn.stop();
						},
					}),
					hook(CompactionTask, {
						beforeCompact: async ({ reason }, api, context) => {
							// agy compacts its own sessions, and never writes Pi's summaries.
							if (await isOurs(api, context)) return { kind: "decline" };
							// The size Pi compacts at was measured by the last answer: agy's says how full agy was, not this context.
							if (reason !== "threshold") return undefined;
							const { items } = await api.entries({ order: "descending" }, PAGE, undefined, context);
							const answer = items.flatMap(({ model }) => model ?? []).find(({ role }) => role === "assistant");
							return answer?.role === "assistant" && answer.api === MODEL_API ? { kind: "decline" } : undefined;
						},
					}),
				],
			}),
		]);
	});
});

/** Another model neither sees the record tool nor learns that there is one. */
function withoutRecordTool(messages: readonly Message[]): { messages: readonly Message[] } | undefined {
	let changed = false;
	const left = messages.flatMap((message): Message[] => {
		if (message.role !== "system") return [message];
		const isRecord = ({ name }: { readonly name: string }) => name === RECORD_TOOL;
		if (!message.toolsAdded?.some(isRecord) && !message.toolsRemoved?.some(isRecord)) return [message];
		changed = true;
		const toolsAdded = message.toolsAdded?.filter((tool) => !isRecord(tool)) ?? [];
		const toolsRemoved = message.toolsRemoved?.filter((tool) => !isRecord(tool)) ?? [];
		const { toolsAdded: _added, toolsRemoved: _removed, ...rest } = message;
		const says = message.content.length > 0 || message.sections !== undefined;
		if (!says && toolsAdded.length === 0 && toolsRemoved.length === 0) return [];
		return [
			{
				...rest,
				...(toolsAdded.length === 0 ? {} : { toolsAdded }),
				...(toolsRemoved.length === 0 ? {} : { toolsRemoved }),
			},
		];
	});
	return changed ? { messages: left } : undefined;
}
