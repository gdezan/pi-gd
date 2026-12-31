// Chief on a session's worker: the tools and instructions of the project's Chief and of its tickets' threads, by what the
// project's board says the session is.
import {
	type Context,
	contribute,
	defineFacet,
	type JsonValue,
	type Reference,
	type SessionId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineDoc,
	type HookApi,
	hook,
	type ToolHookCall,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	type KnownSettings,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { NOTHING_CHOSEN, SessionOrchestration } from "../orchestrate/contract.ts";
import {
	asHelper,
	asUpdate,
	defaultsOf,
	heldToKind,
	ProviderUsageNow,
	refusePolling,
	resolveModel,
	SPAWN,
	UPDATE,
} from "../orchestrate/contract.worker.ts";
import type { ArmedResume, ProviderCooldown } from "../orchestrate/usage-contract.ts";
import { textBeside } from "../questions/beside.ts";
import { ASK_TOOL, type Asked, refusal } from "../questions/contract.ts";
import { ActionHolds, QuestionTakers } from "../questions/contract.worker.ts";
import { allWellHooks, EndQuietly } from "./all-well.ts";
import { reviewsItself } from "./checks.ts";
import { type Board, CHIEF, ChiefKind, isReviewer, type SessionBoard } from "./contract.ts";
import { ChiefDigest, ChiefDispatch } from "./entry.ts";
import { heldToDesign, holdsOwnAction } from "./held-to-design.ts";
import {
	CHIEF_INSTRUCTIONS,
	chiefContext,
	type ProviderLimit,
	type Role,
	reviewTask,
	roleOf,
	threadInstructions,
	ticketOf,
} from "./instructions.ts";
import { pageHook } from "./pages.ts";
import { chiefPlugin } from "./plugin.ts";
import { ANSWER_FOLLOWS, askedInCall, askInCall, type HeldBoard } from "./routed.ts";
import { rulesOf } from "./rules.ts";
import { mayBuild, pageReader, roleTools, tellingOf } from "./tools.ts";

type ProviderLimitState = {
	readonly armed: Readonly<Record<string, ArmedResume>>;
	readonly cooldowns: Readonly<Record<string, ProviderCooldown>>;
};

/** Active provider limits, from shared cooldowns and from armed waits that name their provider. */
export function activeLimits(state: ProviderLimitState | undefined, now: number): readonly ProviderLimit[] {
	if (state === undefined) return [];
	const limits = new Map<string, number>();
	for (const [provider, cooldown] of Object.entries(state.cooldowns)) {
		if (cooldown.resetAt > now) limits.set(provider, cooldown.resetAt);
	}
	for (const entry of Object.values(state.armed)) {
		if (entry.blocked || entry.provider === null || entry.resetAt <= now) continue;
		limits.set(entry.provider, Math.max(limits.get(entry.provider) ?? 0, entry.resetAt));
	}
	return [...limits].map(([provider, resetAt]) => ({ provider, resetAt })).sort((a, b) => a.resetAt - b.resetAt);
}

/** The started tickets that the transcript has told of; none kept: the conversation is new to them. */
const StartedDoc = defineDoc<{ taskIds: string[] }>({
	kind: chiefPlugin.id("started"),
	version: 1,
	scope: "session",
	initial: () => ({ taskIds: [] }),
	checkpointWhen: () => true,
});

export default defineFacet((host) => {
	contribute(host, chiefPlugin.id("engine"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const { host: worker, session } = self.registry(WorkerRuntime).value;
		const role = self.writable<Role>("session");
		/** The ids of the tickets a thread started on, joined; `undefined` where this is not Chief. */
		const started = self.writable<string | undefined>(undefined);

		const isMain = (conversation: HookApi["conversationId"]) => {
			const now = settings.value;
			return now?.known === true && !now.ended && conversationKey(conversation) === now.main;
		};
		const sessionModel = () => {
			const now = settings.value;
			return now?.known === true ? (now.conversations.get(now.main)?.model ?? now.model) : undefined;
		};

		const withOrchestration = async (run: (held: Orchestration) => Promise<void>, ctx: Context) => {
			const held = worker.hold(SessionOrchestration, { session }, ctx);
			try {
				await until(held.state, ({ kind }) => kind === "live", ctx);
				await run(held);
			} finally {
				held.release();
			}
		};

		/** The subagent that `conversation` is. */
		const nameOf = (conversation: ConversationKey) => {
			const now = settings.value;
			const row = now?.known === true ? now.conversations.get(conversation) : undefined;
			return row?.name == null || (now?.known === true && conversation === now.main) ? {} : { from: row.name };
		};
		const envOf = async (conversation: ConversationKey, context: Context) => {
			const open = harness.value!;
			const at = await open.location(conversation, context);
			return at && open.env(at, context);
		};
		let ownBoard: HeldBoard | undefined;
		self.contribute(QuestionTakers, (asked, asker, context) => {
			const board = ownBoard && withTicks(ownBoard, "read")?.sessionBoard.value;
			const ticket = board ? ticketOf(board, session) : undefined;
			return ticket && askedInCall(ownBoard!, ticket, asked, { ...asker, ...nameOf(asker.conversation) }, context);
		});

		self.contribute(ActionHolds, async ({ conversation, writes }, context) => {
			if (role.value !== "thread") return false;
			const sources = {
				session,
				mayBuild: () => chord((ctx) => withTicks(ownBoard!, "edit")!.mayBuild({}, ctx), context),
				env: () => envOf(conversation, context),
			};
			return holdsOwnAction(writes, sources, context);
		});

		const usageNow = self.registry(ProviderUsageNow);
		const currentLimits = () => {
			const usage = usageNow.value;
			const read = usage?.state.value.kind === "live" ? withTicks(usage, "read") : undefined;
			return activeLimits(read && { armed: read.armed.value, cooldowns: read.cooldowns.value }, Date.now());
		};
		thingHarness(self, ChiefKind, (held, { here }) => {
			ownBoard = held.at(-1)?.ref;
			const boards = held.flatMap(({ ref }) => withTicks(ref, "read")?.sessionBoard ?? []);
			const [shared, nearest] = [boards[0], boards.at(-1)];
			if (shared === undefined || nearest === undefined) return {};
			const own = roleOf(nearest.value!, session);
			role.set(own);
			started.set(nearest.value!.started?.join(" "));
			/** Parks a call that would ask the person until the thread has the answer, which comes as a message. */
			const askChief = async (call: ToolHookCall, api: HookApi, context: Context) => {
				const given = await api.memo<string>(ANSWERED, context);
				if (given !== undefined) return { block: given };
				const ticket = ticketOf(nearest.value!, session);
				if (ticket === undefined) return undefined;
				const { questions, context: said, approval } = call.arguments as AskArguments;
				const wrong = refusal({ questions });
				if (wrong !== undefined) return { block: wrong };
				const { items } = await api.entries({ order: "descending" }, 20, undefined, context);
				const conversation = conversationKey(api.conversationId);
				const asker = {
					call: call.id,
					conversation,
					context: said ?? textBeside(items, call.id),
					...nameOf(conversation),
					...(approval === undefined ? {} : { approval }),
				};
				const state = await askInCall(held.at(-1)!.ref, ticket, { questions }, asker, context);
				if (state === "waits") return { sleep: { until: Date.now() + LOOK_AGAIN_MS } };
				return { block: await api.memo<string>(ANSWERED, ANSWER_FOLLOWS, context) };
			};
			const section = (key: string, render: (board: SessionBoard) => string | undefined) => ({
				key,
				render: ({ conversationId }: Pick<HookApi, "conversationId">) =>
					isMain(conversationId) ? render(nearest.value!) : undefined,
			});
			const tools = roleTools(own, here);
			return {
				...(tools.length > 0
					? {
							description:
								"Chief: the project's lead agent, its threads, reviews, design rounds, shipping and rules.",
							tools,
						}
					: {}),
				prompt: [
					section("chief", () => (own === "chief" ? CHIEF_INSTRUCTIONS : undefined)),
					section("chief-thread", (board) => {
						const ticket = ticketOf(board, session);
						return ticket && threadInstructions(ticket, board.threadContext!);
					}),
					// Apart from the rest: only it is sent again when a ticket moves.
					section("chief-context", (board) =>
						own === "chief" ? chiefContext(board, shared.value!.rules, currentLimits()) : undefined,
					),
				],
				hooks: [
					pageHook(pageReader(here)),
					...allWellHooks({
						isThread: (id) => nearest.value!.threads?.includes(id) ?? false,
						speaks: (conversation) =>
							isMain(conversation) &&
							(own === "chief" || nearest.value!.chief.past.some((each) => each.session === session)),
						...tellingOf(here),
						remind: async (conversation, text, requestId, context) => {
							const data = { batchId: requestId, taskIds: [], outcomes: [] };
							await harness.value?.submit(
								conversationKey(conversation),
								{ text, requestId, author: CHIEF, whenBusy: "steer", entry: { kind: ChiefDigest.kind, data } },
								context,
							);
						},
					}),
					hook(ToolTask, {
						beforeTool: async (call, api, context) => {
							if (own === "session") return undefined;
							if (own === "thread" && call.name === ASK_TOOL) return askChief(call, api, context);
							const ticket = own === "thread" ? ticketOf(nearest.value!, session) : undefined;
							const reviewed = ticket !== undefined && reviewsItself(ticket) ? ticket : undefined;
							// Chief changes nothing, so neither do its subagents. Of a thread's, Chief holds its code reviewers only.
							const kindNamed =
								own === "chief" ? readKind : reviewed === undefined ? () => undefined : reviewKind;
							const refused =
								refusePolling(call) ??
								(await heldToKind(call, api, kindNamed, { settings, harness }, context)) ??
								(own === "chief"
									? undefined
									: await heldToDesign(
											call,
											{
												session,
												mayBuild: () => mayBuild(here, context),
												env: () => envOf(conversationKey(api.conversationId), context),
											},
											context,
										));
							if (refused !== undefined || (own === "chief" && !isMain(api.conversationId))) return refused;
							const args = call.arguments as Arguments;
							const kind = kindNamed(args.name);
							if (kind === undefined) return undefined;
							if (call.name === UPDATE) {
								// A thread's reviewer stays where it started: in the ticket's folder.
								const { location: _elsewhere, ...rest } = args;
								return { arguments: asUpdate(reviewed === undefined ? args : rest, kind) };
							}
							if (call.name !== SPAWN) return undefined;
							const defaults = await chord((ctx) => defaultsOf(here, ctx), context);
							const rules = rulesOf(defaults, shared.value!.rules, nearest.value!.rules);
							if (reviewed === undefined)
								return { arguments: asHelper(args, kind, resolveModel(kind, rules, sessionModel())) };
							// Fresh, in the thread's own folder and with an answer in words that stays, whatever the call asked for.
							const { context: _fork, location: _elsewhere, once: _archived, schema: _data, ...given } = args;
							let chosen = NOTHING_CHOSEN;
							await withOrchestration(async (orchestration) => {
								const held = withTicks(orchestration, "read")!.chosen;
								chosen = (await until(held, (now) => now !== null, context))!;
							}, context);
							const task = reviewTask(reviewed, String(args.task ?? ""), chosen.on);
							// With Orchestrate on, it gives the model, the tools and the review rules, whichever hook runs first.
							if (chosen.on) return { arguments: { ...given, task } };
							// The thread keeps the reviewer it started with, also where the rules changed since.
							const model = resolveModel(kind, { ...rules, ...chosen.overrides }, undefined);
							return { arguments: asHelper({ ...given, task }, kind, model) };
						},
						// A blocked call reads as failed.
						afterTool: async (call, result, api, context) =>
							call.name === ASK_TOOL && (await api.memo<string>(ANSWERED, context)) !== undefined
								? { ...result, isError: false }
								: undefined,
					}),
				],
				tasks: [EndQuietly],
				// Before its first message, which would bring what its person chose for another session.
				...(own === "chief"
					? {
							ready: (ctx: Context) =>
								withOrchestration((orchestration) => orchestrateOff(orchestration, ctx), ctx),
						}
					: {}),
				again: againWhen([nearest], (board) => {
					if (!board) return "";
					const now = roleOf(board, session);
					// Giving the hooks again wakes the calls they parked.
					return `${now} ${board.started?.join(" ")} ${answeredIn(board, session)}`;
				}),
			};
		});

		self.on(started, async (call, ctx) => {
			if (call.kind !== "value" || call.value === undefined) return;
			const now = call.value.split(" ").filter(Boolean);
			const open = (await until(harness, (each) => each !== undefined && !each.closing, ctx))!;
			const isNew = (await open.durable.snapshot(StartedDoc, ctx)) === undefined;
			const taskIds = await open.durable.commit(async (tx) => {
				const told = await tx.doc(StartedDoc);
				const fresh = now.filter((id) => !told.taskIds.includes(id));
				if (isNew || fresh.length > 0) told.taskIds = now;
				return isNew ? [] : fresh;
			}, ctx);
			if (taskIds.length === 0) return;
			const { main } = (await until(settings, (each) => each?.known === true, ctx)) as KnownSettings;
			const conversation = await open.durable.conversation(conversationId(main), ctx);
			const data: JsonValue = { taskIds };
			await conversation?.submit({ type: "write", entry: { kind: ChiefDispatch.kind, data } }, ctx);
		});

		// Two leads in one session would give it two sets of instructions, so whoever turns Orchestrate on, it goes off.
		self.onLive((ctx) =>
			withOrchestration(async (orchestration) => {
				const { chosen } = withTicks(orchestration, "read")!;
				for (;;) {
					await until(role, (now) => now === "chief", ctx);
					await until(chosen, (now) => now?.on === true, ctx);
					if (role.value === "chief") await orchestrateOff(orchestration, ctx);
				}
			}, ctx),
		);
	});
});

type Orchestration = Reference<typeof SessionOrchestration>;
const orchestrateOff = async (held: Orchestration, ctx: Context) => {
	await withTicks(held, "send")!.choose({ on: false }, ctx);
};

type Arguments = Parameters<typeof asHelper>[0];
const readKind = () => "read" as const;
const reviewKind = (name: unknown) => (typeof name === "string" && isReviewer(name) ? ("review" as const) : undefined);

/** Kept in a call that asked: what it is given. */
const ANSWERED = chiefPlugin.id("answered");
/** A parked call wakes when its answer is there; this is for a wake that was missed. */
const LOOK_AGAIN_MS = 10_000;
type AskArguments = Asked & { readonly context?: string; readonly approval?: boolean };

/** Changes as the thread's questions are answered, and as the answers reach it. */
const answeredIn = (board: Board, session: SessionId) => {
	const { questions = [], mail = [] } = ticketOf(board, session) ?? {};
	return [
		...questions.flatMap(({ id, answer }) => (answer?.told === true ? [id] : [])),
		...mail.map(({ id }) => id),
	].join();
};
