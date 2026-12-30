// A line remembers the start of each message. Its full report stays in the transcript.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	INPUT_ENTRY,
	type InputAuthor,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord, InboxState, LiveState, Message } from "@earendil-works/pi-roam/v1/worker";
import { type Activity, type End, type Line, START_MAX } from "./contract.ts";
import { plainText } from "./plain-text.ts";
import { reviewIn } from "./review.ts";

type Summary = Pick<Line, "said" | "more" | "review"> & { entry: number };
type Drafted = {
	asked: string;
	startedAt: number;
	notes: Line["notes"];
	answer: Summary | null;
	newest: number;
};
type Calls = Record<string, { args: Args; question: string }>;
export type History = { through: number; drafts: Drafted[]; reports: Report[]; calls: Calls };
export type Input = { at: number; text: string; author: InputAuthor | undefined };

function summary(entry: number, text: string): Summary {
	const said = startOf(text);
	return {
		entry,
		said,
		more: text.trim().split("\n").length > 1 || said.endsWith("…"),
		review: reviewIn(text)?.verdict ?? null,
	};
}

export function append(history: History, entry: EntryRecord, main: boolean) {
	history.through = entry.id;
	const message = entry.model?.[0];
	if (!message) return;
	const at = message.timestamp ?? 0;
	if (entry.kind === INPUT_ENTRY) {
		const { author } = (entry.data ?? {}) as { readonly author?: InputAuthor };
		if (!main) addInput(history.drafts, { at, text: saidIn(message), author });
		else if (author?.kind === "subagent") {
			const { conversation, outcome } = author;
			history.reports.push({ conversation, outcome, at, ...summary(entry.id, saidIn(message)) });
		}
		return;
	}
	if (main || message.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted")
		return;
	const last = history.drafts.at(-1);
	if (!last) return;
	if (!last.answer) last.newest = at;
	const calls = message.content.filter((part) => part.type === "toolCall");
	history.calls = Object.fromEntries(
		calls.map(({ id, arguments: args }) => {
			const first = Array.isArray(args.questions) ? args.questions[0] : args;
			return [
				id,
				{ args: shortened(args), question: typeof first?.question === "string" ? startOf(first.question) : "" },
			];
		}),
	);
	if (calls.length === 0) last.answer = summary(entry.id, textOf(message));
}

export function fullText(entry: EntryRecord | undefined): string {
	const message = entry?.model?.[0];
	if (!message) return "";
	return entry?.kind === INPUT_ENTRY ? saidIn(message) : textOf(message);
}

function textOf(message: Message): string {
	if (typeof message.content === "string") return message.content;
	return message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
}

/** An input's own words: the harness puts the sender block first, in a part of its own. */
function saidIn(message: Message): string {
	if (typeof message.content === "string") return message.content;
	return message.content
		.flatMap((part) => (part.type === "text" && !part.text.startsWith("<sender ") ? [part.text] : []))
		.join("\n");
}

/** The inputs in a conversation’s inbox. */
export function queuedIn(inbox: Readonly<InboxState> | undefined): Input[] {
	return (inbox?.items ?? []).flatMap((item) => {
		if (item.mode === "write" || item.entry?.kind !== INPUT_ENTRY) return [];
		const { author } = (item.entry.data ?? {}) as { readonly author?: InputAuthor };
		const text = saidIn({ role: "user", content: item.content, timestamp: 0 });
		return [{ at: Date.now(), text, author }];
	});
}

/** The first line with words, as plain text. */
export function startOf(text: string): string {
	const line = plainText(text)
		.split("\n")
		.find((each) => /[\p{L}\p{N}]/u.test(each));
	const plain = (line ?? "").replace(/\s+/g, " ").trim();
	return plain.length > START_MAX ? `${plain.slice(0, START_MAX - 1).trimEnd()}…` : plain;
}

/** Whether the main agent sent it: what puts a subagent to work, as its lines in the main transcript tell. */
const byMain = ({ author }: Input) => author?.kind === "conversation" && author.main === true;

function addInput(lines: Drafted[], input: Input) {
	const last = lines.at(-1);
	const text = startOf(input.text);
	if (!last || (last.answer && byMain(input))) {
		lines.push({ asked: text, startedAt: input.at, notes: [], answer: null, newest: input.at });
		return;
	}
	if (!last.answer) last.newest = input.at;
	last.answer = null;
	last.notes = [...last.notes.slice(-4), { by: byMain(input) ? "" : (input.author?.name ?? ""), text }];
}

export type Followed = {
	readonly conversation: ConversationKey;
	readonly name: string;
	readonly model: ModelChoice | null;
	readonly history: History;
	/** The messages that wait for its next step. */
	readonly queued: readonly Input[];
	readonly live: Readonly<LiveState> | undefined;
	/** What it was last seen doing: between two tools a line keeps it. */
	readonly activity: Activity | null;
	/** When the main agent looks at it next; 0 when it set no time. */
	readonly checkAt: number;
};

export function linesOf({ conversation, name, model, history, queued, live, activity, checkAt }: Followed): Line[] {
	const lines = [...history.drafts];
	const last = lines.at(-1);
	if (queued.length && last) lines[lines.length - 1] = { ...last };
	for (const input of queued) addInput(lines, input);
	return lines.map(({ asked, startedAt, notes, answer, newest }, at): Line => {
		const line = {
			conversation,
			name,
			model,
			at,
			asked,
			activity: null,
			question: "",
			said: "",
			more: false,
			review: null,
			notes,
			startedAt: startedAt as EpochMs,
			endedAt: newest as EpochMs,
			checkAt: 0 as EpochMs,
			reported: false,
		};
		if (answer) {
			const { said, more, review } = answer;
			return { ...line, state: "done", said, more, review };
		}
		const failure = at === lines.length - 1 && live?.run === undefined ? live?.runFailure : undefined;
		if (failure !== undefined)
			return failure.reason === "aborted"
				? { ...line, state: "stopped" }
				: { ...line, state: "failed", said: startOf(failure.detail ?? failure.reason) };
		const question = questionIn(live, history.calls);
		return {
			...line,
			state: question === "" ? "working" : "asks",
			activity,
			question,
			endedAt: 0 as EpochMs,
			checkAt: checkAt as EpochMs,
		};
	});
}

/** A subagent's report as the main conversation has it. */
type Report = Summary & {
	readonly conversation: ConversationKey;
	readonly outcome: "answered" | "failed" | "stopped";
	readonly at: number;
};

const ENDED = { answered: "done", failed: "failed", stopped: "stopped" } as const;

/** The reports with the lines they ended, and the lines that have one marked: both oldest first. */
export function withReports(lines: readonly Line[], reports: readonly Report[]): { lines: Line[]; ends: End[] } {
	const reported = new Set<Line>();
	const next = new Map<ConversationKey, number>();
	const groups = Map.groupBy(lines, (line) => line.conversation);
	const ends = reports.flatMap(({ entry, conversation, outcome, said, more, review, at }): End[] => {
		const mine = groups.get(conversation) ?? [];
		const open = mine.filter((line) => line.at >= (next.get(conversation) ?? 0) && line.startedAt <= at);
		const state = ENDED[outcome];
		// A person who writes to it after its report has the line go on, with other words.
		const line =
			open.find((each) => each.state === state && (state !== "done" || each.said === said)) ??
			open[0] ??
			mine.at(-1);
		if (line === undefined) return [];
		reported.add(line);
		next.set(conversation, line.at + 1);
		const ended = {
			...line,
			state,
			activity: null,
			question: "",
			notes: [],
			said: state === "done" ? said : line.said,
			more: state === "done" && more,
			review: state === "done" ? review : null,
			endedAt: (line.endedAt === 0 ? at : Math.min(line.endedAt, at)) as EpochMs,
			checkAt: 0 as EpochMs,
			reported: true,
		};
		return [{ entry, line: ended }];
	});
	return { lines: lines.map((line) => (reported.has(line) ? { ...line, reported: true } : line)), ends };
}

const parked = (status: string) => status === "sleeping" || status === "waiting";

/** The question of a parked call that asks a person, whichever plugin's tool it is. */
function questionIn(live: Readonly<LiveState> | undefined, calls: Calls): string {
	for (const slot of live?.tools ?? []) {
		// A call that works on beside its question says so in its details.
		const { asks } = (slot.details ?? {}) as { readonly asks?: unknown };
		if (typeof asks === "string") return startOf(asks);
		if (!parked(slot.status)) continue;
		const call = calls[slot.callId];
		if (call?.question) return call.question;
	}
	return "";
}

/** What a conversation does now; `undefined` between two steps. */
export function activityIn(live: Readonly<LiveState> | undefined, calls: Calls): Activity | undefined {
	if (live?.run === undefined) return undefined;
	if (live.compactions?.some(({ blocking }) => blocking) === true) return { kind: "compacting" };
	const nested = live.nestedTools?.findLast(({ status }) => status === "running");
	if (nested !== undefined) return { kind: "tool", tool: nested.name, args: shortened(nested.arguments) };
	const slot = live.tools?.findLast(({ status }) => status === "running");
	if (slot !== undefined) return { kind: "tool", tool: slot.name, args: calls[slot.callId]?.args ?? {} };
	return undefined;
}

type Args = Extract<Activity, { kind: "tool" }>["args"];

function shortened(args: Readonly<Record<string, unknown>>): Args {
	const kept: Args = {};
	for (const [key, value] of Object.entries(args)) {
		if (typeof value === "string") kept[key] = value.slice(0, START_MAX);
		else if (typeof value === "number" || typeof value === "boolean") kept[key] = value;
	}
	return kept;
}
