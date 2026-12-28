// A ticket's thread: what it does now, in short for the board and closer up for Chief, and what the server does to it.
import {
	type Context,
	type EpochMs,
	epochNow,
	idOf,
	invalid,
	reportError,
	type SessionId,
	sleep,
	ThingsList,
	until,
	Workspace,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, type InputAuthor, inputAuthor, type Location } from "@earendil-works/pi-roam/v1/harness";
import { type WidgetId, WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	type ConversationInfo,
	type RunState,
	type ServerInput,
	SessionControl,
	type SubagentRow,
} from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView, LiveState } from "@earendil-works/pi-roam/v1/worker";
import { CHIEF, type ExecutionState, type ThreadSnapshot, type Ticket } from "./contract.ts";
import { type BoardSide, type Call, isClosed, plain, projectOf, ticketIn } from "./project-board.ts";
import { isAtWork } from "./queue.ts";
import { short } from "./short.ts";
import { callKey } from "./standing.ts";

/** A session whose worker is down starts it first. */
export const SEND_WITHIN = 60_000;
/** How long another session's worker, or another plugin, may take over something this one can do without. */
export const ASIDE_WITHIN = 15_000;
/** How long a conversation may take to show a message its session took. */
const ARRIVES_WITHIN = 10_000;
export const within = (ms: number, context: Context) => withAbortSignal(AbortSignal.timeout(ms), context);

export async function presenceOf(session: SessionId, root: Call): Promise<"here" | "archived" | "removed"> {
	const things = await root.get(Things, {});
	// A removed session is left out of the answer.
	const [place] = await things.archivedOf({ workspaces: [session] }, root);
	return place === undefined ? "removed" : place.archived ? "archived" : "here";
}

export const isArchived = async (session: SessionId, root: Call) => (await presenceOf(session, root)) !== "here";

export async function sendTo(
	{ host }: Pick<BoardSide, "host">,
	session: SessionId,
	input: Omit<ServerInput, "author"> & { readonly author?: InputAuthor },
	context: Context,
): Promise<void> {
	await host.root(
		async (root) => {
			if (await isArchived(session, root)) throw invalid("args", "chief: that session is archived or removed");
			const control = await root.get(SessionControl, { session });
			await control.send({ author: CHIEF, whenBusy: "followUp", ...input }, root);
		},
		within(SEND_WITHIN, context),
	);
}

/**
 * Whether a conversation took the first of two texts sent under one id, not the second; `false` too where it shows neither.
 * Each text names its answer by id, so none of an earlier answer counts.
 */
export async function arrived(
	{ host }: Pick<BoardSide, "host">,
	session: SessionId,
	conversation: ConversationKey | undefined,
	[text, other]: readonly [string, string],
	context: Context,
): Promise<boolean> {
	const reads = within(ARRIVES_WITHIN, context);
	const shows = host.root(async (root) => {
		const at = conversation ?? (await until((await agentOf(session, root)).main, (key) => key !== null, root))!;
		const held = withTicks(await root.get(AgentConversation, { session, conversation: at }), "read")!;
		const has = (view: unknown, words: string) => {
			const { docs, entries } = view as ConversationView;
			// The inbox has what waits for the run's next step.
			return JSON.stringify([docs["pi.inbox"], entries]).includes(JSON.stringify(words).slice(1, -1));
		};
		const view = await until(held.view, (now) => now !== null && (has(now, text) || has(now, other)), root);
		return has(view, text);
	}, reads);
	return shows.catch((error: unknown) => {
		if (context.abortSignal?.aborted || !reads.abortSignal?.aborted) throw error;
		return false;
	});
}

export async function agentOf(session: SessionId, root: Call) {
	const things = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const { rows } = await until(things.list, (list) => list.rows.length > 0, root);
	return root.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
}

/** Where a live session currently works (its main conversation's location, else its session default). */
export async function locationOf(session: SessionId, root: Call): Promise<Location | undefined> {
	if (await isArchived(session, root)) return undefined;
	const agent = await agentOf(session, root);
	const [main, settings, fallback] = await Promise.all([
		until(agent.main, () => true, root),
		until(agent.settings, () => true, root),
		until(agent.location, () => true, root),
	]);
	const own = main === null ? undefined : settings.rows.find(({ conversation }) => conversation === main)?.location;
	return own ?? fallback ?? undefined;
}

/** Stops a session's work: its subagents first, whose ends would start its main conversation again. */
export async function stopSession(session: SessionId, root: Call): Promise<void> {
	const subagents = await until((await agentOf(session, root)).subagents!, () => true, root);
	const control = await root.get(SessionControl, { session });
	for (const { conversation, run } of subagents.rows)
		if (run.kind === "busy") await control.stop({ conversation }, root);
	await control.stop({}, root);
}

/** How long the call that reported a design may take to answer its script. */
const REPORT_ENDS_MS = 2_000;

/** Stops what began before a ticket's design held it. Later calls are refused, so nothing has to be stopped twice. */
export async function quiesce(side: BoardSide, { id, childSession, halt }: Ticket, root: Call): Promise<void> {
	const session = childSession!;
	if (!(await isArchived(session, root))) {
		const agent = await agentOf(session, root);
		const control = await root.get(SessionControl, { session });
		const subagents = await until(agent.subagents!, () => true, root);
		for (const { conversation, run } of subagents.rows)
			if (run.kind === "busy") await control.stop({ conversation }, root);
		/** The round of calls the main agent is in, if it is in one. */
		const calling = async () => {
			const main = await until(agent.main!, () => true, root);
			const { rows } = await until(agent.conversations!, () => true, root);
			return callsOf(rows.filter(({ conversation }) => conversation === main));
		};
		const before = halt!.who === "all" ? "" : await calling();
		if (before !== "") await sleep(REPORT_ENDS_MS, root);
		if (halt!.who === "all" || (before !== "" && (await calling()) === before)) await control.stop({}, root);
	}
	await side.board.change(({ tasks }) => {
		if (tasks[id]?.halt?.id === halt!.id) delete tasks[id].halt;
		return null;
	}, root);
}

/** The newest version of a widget of the thread's own making; `undefined` where it has none such. */
export async function versionOf(session: SessionId, widget: WidgetId, root: Call): Promise<number | undefined> {
	const things = await root.get(ThingsList, { workspace: session, kind: WidgetKind.name, from: "" });
	const { rows } = await until(things.list, () => true, root);
	if (!rows.some((row) => row.thing === widget)) return undefined;
	const held = await root.get(WidgetKind.contract, { workspace: session, thing: widget });
	return (await until(withTicks(held, "read")!.newest, () => true, root)).version;
}

/** A version of a widget of the thread's own making, whole. */
export async function pageHtml(session: SessionId, widget: WidgetId, version: number, root: Call): Promise<string> {
	const held = await root.get(WidgetKind.contract, { workspace: session, thing: widget });
	return (await withTicks(held, "source")!.readVersion({ version }, root)).html;
}

/** Archives a session of the board's project, which stops its worker, or restores it. A removed one stays gone. */
export async function archiveSession(
	side: BoardSide,
	session: SessionId,
	archived: boolean,
	root: Call,
): Promise<void> {
	if ((await presenceOf(session, root)) !== (archived ? "here" : "archived")) return;
	const place = withTicks(await root.get(Workspace, { workspace: await projectOf(side, root) }), "move")!;
	await place.archiveWorkspace({ workspace: session, archived }, root);
}

/** Whether a closed ticket's thread still has to be put away. */
export const isLeftOpen = (ticket: Ticket) =>
	isClosed(ticket) && ticket.childSession !== null && ticket.execution !== "archived";

/** Stops a closed ticket's thread and archives it. */
export async function putAway(side: BoardSide, ticket: Ticket, root: Call): Promise<void> {
	const session = ticket.childSession!;
	// Archiving stops the worker too, so one that can't be stopped is archived all the same.
	if (isAtWork(ticket))
		await side.host
			.root((own) => stopSession(session, own), within(ASIDE_WITHIN, root))
			.catch((error: unknown) => {
				root.abortSignal?.throwIfAborted();
				reportError("chief: stopping a closed ticket's thread", error, root);
			});
	await archiveSession(side, session, true, root);
	const isOpen = await side.board.change((board) => {
		const now = ticketIn(board, ticket.id);
		if (!isClosed(now)) return true;
		Object.assign(now, { execution: "archived", subagentCount: 0 });
		delete now.activityLine;
		return false;
	}, root);
	// Taken back meanwhile.
	if (isOpen) await archiveSession(side, session, false, root);
}

const LINE_MAX = 200;
/** The most of a call's arguments, and of what a subagent wrote, in a snapshot. */
const START_MAX = 240;
const SUBAGENTS_MAX = 12;
/** A worker that hangs is a reason to look at its thread, so a snapshot goes on without what it can't say. */
const LOOK_WITHIN = 10_000;

export type Thread = {
	readonly execution: ExecutionState;
	readonly subagentCount: number;
	readonly line: string | undefined;
	/** It waits for a person to answer a question of its own. */
	readonly asks: boolean;
	/** The newest activity in any of its conversations. */
	readonly lastActivityAt: number;
};
export const ARCHIVED: Thread = {
	execution: "archived",
	subagentCount: 0,
	line: undefined,
	asks: false,
	lastActivityAt: 0,
};

/** `question`: what one of its conversations asks a person now, which only the conversation itself tells. */
export function threadOf(lead: ConversationInfo, subagents: readonly SubagentRow[], question?: string): Thread {
	const working = subagents.filter(({ run }) => run.kind === "busy");
	const waitsForThem = lead.run.kind !== "busy" && working.length > 0;
	const line = question ?? (waitsForThem ? working.map(({ name }) => name).join(", ") : lineOf(lead.run));
	return {
		execution: waitsForThem ? "subagents_working" : lead.run.kind,
		subagentCount: working.length,
		line: line?.slice(0, LINE_MAX),
		asks: question !== undefined,
		lastActivityAt: Math.max(lead.lastActivityAt, ...subagents.map((each) => each.lastActivityAt)),
	};
}

/** The rounds `conversations` may be held up in by a call, which reads as `working` once it is parked for a person. */
export const callsOf = (conversations: readonly ConversationInfo[]): string =>
	conversations
		.flatMap(({ conversation, run }) => {
			const work = run.kind === "busy" ? run.work : undefined;
			return work?.step.kind === "tools" || work?.step.kind === "working" ? [`${conversation}:${work.rounds}`] : [];
		})
		.join();

/** The calls whose questions stand on the board, which says whose answer they wait for. */
export const callsOnBoard = ({ questions }: Pick<Ticket, "questions">): ReadonlySet<string> =>
	new Set(questions.flatMap(({ call }) => call ?? []));

/** What only a thread's conversations tell: a question that is not on the board. */
export async function questionIn(
	{ host }: Pick<BoardSide, "host">,
	session: SessionId,
	conversations: readonly ConversationInfo[],
	onBoard: ReadonlySet<string>,
	root: Call,
): Promise<string | undefined> {
	const calling = conversations.filter((each) => callsOf([each]) !== "");
	const seen = await Promise.all(calling.map((each) => closeUp(host, session, each, onBoard, root)));
	return seen.find(({ question }) => question !== undefined)?.question;
}

function lineOf(run: RunState): string | undefined {
	if (run.kind === "failed") return run.detail ?? run.reason;
	if (run.kind !== "busy") return undefined;
	const step = run.work?.step;
	switch (step?.kind) {
		case "thinking":
			return "Thinking";
		case "tools":
			return `Using ${[...new Set(step.names)].join(", ")}`;
		case "compacting":
			return "Compacting its context";
		default:
			return "Working";
	}
}

export async function snapshotOf({ host }: Pick<BoardSide, "host">, task: Ticket, root: Call): Promise<ThreadSnapshot> {
	const { id: taskId, title, workState, branch, checkAt = null, updatedAt, childSession: session } = task;
	const startedAt = task.attempts.at(-1)?.startedAt ?? task.createdAt;
	const known = { taskId, title, workState, branch, checkAt, startedAt, updatedAt };
	const atRest = (execution: "idle" | "archived"): ThreadSnapshot => ({
		...known,
		execution,
		now: epochNow(),
		main: { run: execution, lastActivityAt: updatedAt },
		subagents: [],
	});
	if (session === null) return atRest("idle");
	if (await isArchived(session, root)) return atRest("archived");
	const agent = await agentOf(session, root);
	const [main, conversations, subagents] = await Promise.all([
		until(agent.main!, () => true, root),
		until(agent.conversations!, () => true, root),
		until(agent.subagents!, () => true, root),
	]);
	const lead = conversations.rows.find(({ conversation }) => conversation === main);
	if (lead === undefined) return atRest("idle");
	const shown = subagents.rows
		.toSorted((a, b) => Number(b.run.kind === "busy") - Number(a.run.kind === "busy"))
		.slice(0, SUBAGENTS_MAX);
	const [mine, ...theirs] = await Promise.all(
		[lead, ...shown].map((each) => closeUp(host, session, each, callsOnBoard(task), root)),
	);
	const { execution, line } = threadOf(lead, subagents.rows);
	const { run } = lead;
	return plain<ThreadSnapshot>({
		...known,
		execution,
		now: epochNow(),
		main: {
			run: run.kind,
			tool: mine!.tool,
			args: mine!.args,
			question: mine!.question,
			lastActivityAt: lead.lastActivityAt,
			rounds: run.kind === "busy" ? run.work?.rounds : undefined,
			error: run.kind === "failed" ? short(run.detail ?? run.reason) : undefined,
		},
		subagents: shown.map(({ name, run, lastActivityAt }, at) => {
			const { asked, question, ...now } = theirs[at]!;
			const working = run.kind === "busy";
			return {
				name,
				state: question === undefined ? run.kind : "asks",
				...now,
				question,
				startedAt: asked ?? (working ? run.work?.startedAt : undefined) ?? lastActivityAt,
				endedAt: working ? (0 as EpochMs) : lastActivityAt,
			};
		}),
		activityLine: line,
	});
}

type CloseUp = Partial<Record<"tool" | "args" | "question" | "said", string>> & { readonly asked?: EpochMs };

/** What only the conversation itself tells: the call it runs, what it asks, and when it was last asked something. */
async function closeUp(
	host: BoardSide["host"],
	session: SessionId,
	{ conversation, run }: ConversationInfo,
	onBoard: ReadonlySet<string>,
	context: Call,
): Promise<CloseUp> {
	try {
		return await host.root(
			async (root) => {
				const held = withTicks(await root.get(AgentConversation, { session, conversation }), "read")!;
				const view = await until(held.view, (now) => now !== null, root);
				return closeUpOf(view as ConversationView, (call) => onBoard.has(callKey(conversation, call)));
			},
			within(LOOK_WITHIN, context),
		);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		reportError("chief: looking at a thread's conversation", error, context);
		const step = run.kind === "busy" ? run.work?.step : undefined;
		return step?.kind === "tools" ? { tool: step.names.join(", ") } : {};
	}
}

const PARKED: ReadonlySet<string> = new Set(["sleeping", "waiting"]);

function closeUpOf({ docs, entries }: ConversationView, isOnBoard: (call: string) => boolean): CloseUp {
	const live = docs["pi.live"] as LiveState | undefined;
	const calls = new Map<string, unknown>();
	let said = "";
	let asked: number | undefined;
	for (const entry of entries) {
		const message = entry.model?.[0];
		if (inputAuthor(entry) !== undefined) asked = message?.timestamp;
		if (message?.role !== "assistant") continue;
		for (const part of message.content)
			if (part.type === "toolCall") calls.set(part.id, part.arguments);
			else if (part.type === "text" && part.text.trim() !== "") said = part.text;
	}
	// A script's own call stands behind the ones it makes.
	const slots = [
		...(live?.tools ?? []).map((slot) => ({ ...slot, arguments: calls.get(slot.callId) })),
		...(live?.nestedTools ?? []),
	].filter(({ status }) => status === "running" || PARKED.has(status));
	const slot = slots.at(-1);
	const question = slots
		.filter(({ callId }) => !isOnBoard(callId))
		.map(questionOf)
		.find((each) => each !== undefined);
	return {
		...(slot === undefined ? {} : { tool: slot.name }),
		...(slot?.arguments === undefined ? {} : { args: short(JSON.stringify(slot.arguments), START_MAX) }),
		...(question === undefined ? {} : { question: short(question, START_MAX) }),
		...(said === "" ? {} : { said: short(said, START_MAX) }),
		...(asked === undefined ? {} : { asked: asked as EpochMs }),
	};
}

/** The question of a call that waits for a person, whichever plugin's tool it is. */
function questionOf(slot: { status: string; details?: unknown; arguments?: unknown }): string | undefined {
	// A call that works on beside its question says so in its details.
	const { asks } = (slot.details ?? {}) as { readonly asks?: unknown };
	if (typeof asks === "string") return asks;
	if (!PARKED.has(slot.status)) return undefined;
	const args = (slot.arguments ?? {}) as { readonly question?: unknown; readonly questions?: unknown };
	const first = Array.isArray(args.questions) ? (args.questions[0] as typeof args | undefined) : args;
	return typeof first?.question === "string" ? first.question : undefined;
}
