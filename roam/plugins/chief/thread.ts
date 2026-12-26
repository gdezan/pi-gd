// What a task's thread does now: in short for the board, and closer up for its Chief.
import { type EpochMs, epochNow, reportError, type SessionId, until, withTicks } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	AgentConversation,
	type ConversationInfo,
	type RunState,
	type SubagentRow,
} from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView, LiveState } from "@earendil-works/pi-roam/v1/worker";
import type { ChiefTask, ExecutionState, ThreadSnapshot } from "./contract.ts";
import { short } from "./instructions.ts";
import { agentOf, type BoardSide, type Call, isArchived, plain, within } from "./launch.ts";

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
	/** The newest activity in any of its conversations. */
	readonly lastActivityAt: number;
};
export const ARCHIVED: Thread = { execution: "archived", subagentCount: 0, line: undefined, lastActivityAt: 0 };

export function threadOf(lead: ConversationInfo, subagents: readonly SubagentRow[]): Thread {
	const working = subagents.filter(({ run }) => run.kind === "busy");
	const atRest = lead.run.kind !== "busy";
	return {
		execution: atRest && working.length > 0 ? "subagents_working" : lead.run.kind,
		subagentCount: working.length,
		line: (atRest && working.length > 0 ? working.map(({ name }) => name).join(", ") : lineOf(lead.run))?.slice(
			0,
			LINE_MAX,
		),
		lastActivityAt: Math.max(lead.lastActivityAt, ...subagents.map((each) => each.lastActivityAt)),
	};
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

export async function snapshotOf(
	{ host }: Pick<BoardSide, "host">,
	task: ChiefTask,
	root: Call,
): Promise<ThreadSnapshot> {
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
	const [mine, ...theirs] = await Promise.all([lead, ...shown].map((each) => closeUp(host, session, each, root)));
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
	context: Call,
): Promise<CloseUp> {
	try {
		return await host.root(
			async (root) => {
				const held = withTicks(await root.get(AgentConversation, { session, conversation }), "read")!;
				const view = await until(held.view, (now) => now !== null, root);
				return closeUpOf(view as ConversationView);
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

function closeUpOf({ docs, entries }: ConversationView): CloseUp {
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
	const question = slots.map(questionOf).find((each) => each !== undefined);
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
