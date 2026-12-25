// A subagent's lines, read from its own conversation, so they are the same after a restart and need no store.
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

/** What a line needs of an entry. */
export type Mark =
	| { readonly kind: "input"; readonly at: number; readonly text: string; readonly author: InputAuthor | undefined }
	| { readonly kind: "answer"; readonly at: number; readonly text: string }
	| { readonly kind: "calls"; readonly at: number; readonly args: Readonly<Record<string, unknown>> };

type Input = Extract<Mark, { kind: "input" }>;
type Drafted = {
	readonly first: Input;
	readonly notes: { readonly by: string; readonly text: string }[];
	answer: string | undefined;
	newest: number;
};

export function markOf(entry: EntryRecord): Mark | undefined {
	const message = entry.model?.[0];
	if (message === undefined) return undefined;
	const at = message.timestamp ?? 0;
	if (entry.kind === INPUT_ENTRY) {
		const { author } = (entry.data ?? {}) as { readonly author?: InputAuthor };
		return { kind: "input", at, text: saidIn(message), author };
	}
	if (message.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted")
		return undefined;
	const calls = message.content.filter((part) => part.type === "toolCall");
	return calls.length === 0
		? { kind: "answer", at, text: textOf(message) }
		: { kind: "calls", at, args: Object.fromEntries(calls.map(({ id, arguments: args }) => [id, args])) };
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

/** The inputs in a conversation's inbox, as the marks they become. */
export function queuedIn(inbox: Readonly<InboxState> | undefined): Mark[] {
	return (inbox?.items ?? []).flatMap((item) => {
		if (item.mode === "write" || item.entry?.kind !== INPUT_ENTRY) return [];
		const { author } = (item.entry.data ?? {}) as { readonly author?: InputAuthor };
		const text = saidIn({ role: "user", content: item.content, timestamp: 0 });
		return [{ kind: "input" as const, at: Date.now(), text, author }];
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

function drafted(marks: Iterable<Mark>): Drafted[] {
	const lines: Drafted[] = [];
	for (const mark of marks) {
		const last = lines.at(-1);
		// What comes after an answer is not the line's: its time stands.
		if (last !== undefined && last.answer === undefined) last.newest = mark.at;
		if (mark.kind === "answer") {
			if (last !== undefined) last.answer = mark.text;
			continue;
		}
		if (mark.kind !== "input") continue;
		if (last === undefined || (last.answer !== undefined && byMain(mark))) {
			lines.push({ first: mark, notes: [], answer: undefined, newest: mark.at });
			continue;
		}
		// Whoever else writes to it goes on with the line it has: the main transcript shows no other.
		last.answer = undefined;
		last.notes.push({ by: byMain(mark) ? "" : (mark.author?.name ?? ""), text: startOf(mark.text) });
	}
	return lines;
}

export type Followed = {
	readonly conversation: ConversationKey;
	readonly name: string;
	readonly model: ModelChoice | null;
	readonly marks: ReadonlyMap<number, Mark>;
	/** The messages that wait for its next step. */
	readonly queued: readonly Mark[];
	readonly live: Readonly<LiveState> | undefined;
	/** What it was last seen doing: between two tools a line keeps it. */
	readonly activity: Activity | null;
	/** When the main agent looks at it next; 0 when it set no time. */
	readonly checkAt: number;
};

export function linesOf({ conversation, name, model, marks, queued, live, activity, checkAt }: Followed): Line[] {
	const lines = drafted([...marks.values(), ...queued]);
	return lines.map(({ first, notes, answer, newest }, at): Line => {
		const line = {
			conversation,
			name,
			model,
			at,
			asked: startOf(first.text),
			activity: null,
			question: "",
			said: "",
			more: false,
			review: null,
			notes: notes.slice(-5),
			startedAt: first.at as EpochMs,
			endedAt: newest as EpochMs,
			checkAt: 0 as EpochMs,
			reported: false,
		};
		if (answer !== undefined) {
			const said = startOf(answer);
			return {
				...line,
				state: "done",
				said,
				more: saysMore(answer, said),
				review: reviewIn(answer)?.verdict ?? null,
			};
		}
		const failure = at === lines.length - 1 && live?.run === undefined ? live?.runFailure : undefined;
		if (failure !== undefined)
			return failure.reason === "aborted"
				? { ...line, state: "stopped" }
				: { ...line, state: "failed", said: startOf(failure.detail ?? failure.reason) };
		const question = questionIn(live, marks);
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
export type Report = {
	readonly entry: number;
	readonly conversation: ConversationKey;
	readonly outcome: "answered" | "failed" | "stopped";
	readonly text: string;
	readonly at: number;
};

export function reportIn(entry: EntryRecord): Report | undefined {
	const mark = markOf(entry);
	if (mark?.kind !== "input" || mark.author?.kind !== "subagent") return undefined;
	const { conversation, outcome } = mark.author;
	return { entry: entry.id, conversation, outcome, text: mark.text, at: mark.at };
}

const ENDED = { answered: "done", failed: "failed", stopped: "stopped" } as const;

/** The reports with the lines they ended, and the lines that have one marked: both oldest first. */
export function withReports(lines: readonly Line[], reports: readonly Report[]): { lines: Line[]; ends: End[] } {
	const reported = new Set<Line>();
	const next = new Map<ConversationKey, number>();
	const ends = reports.flatMap(({ entry, conversation, outcome, text, at }): End[] => {
		const mine = lines.filter((line) => line.conversation === conversation);
		const open = mine.filter((line) => line.at >= (next.get(conversation) ?? 0) && line.startedAt <= at);
		const state = ENDED[outcome];
		const said = startOf(text);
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
			more: state === "done" && saysMore(text, said),
			review: state === "done" ? (reviewIn(text)?.verdict ?? null) : null,
			endedAt: (line.endedAt === 0 ? at : Math.min(line.endedAt, at)) as EpochMs,
			checkAt: 0 as EpochMs,
			reported: true,
		};
		return [{ entry, line: ended }];
	});
	return { lines: lines.map((line) => (reported.has(line) ? { ...line, reported: true } : line)), ends };
}

const saysMore = (text: string, said: string) => text.trim().split("\n").length > 1 || said.endsWith("…");

/** The whole answer that ended line `at`. */
export const reportOf = (marks: ReadonlyMap<number, Mark>, at: number): string =>
	drafted(marks.values())[at]?.answer ?? "";

const parked = (status: string) => status === "sleeping" || status === "waiting";

/** The question of a parked call that asks a person, whichever plugin's tool it is. */
function questionIn(live: Readonly<LiveState> | undefined, marks: ReadonlyMap<number, Mark>): string {
	for (const slot of live?.tools ?? []) {
		// A call that works on beside its question says so in its details.
		const { asks } = (slot.details ?? {}) as { readonly asks?: unknown };
		if (typeof asks === "string") return startOf(asks);
		if (!parked(slot.status)) continue;
		const args = argsOf(slot.callId, marks);
		const first = Array.isArray(args.questions) ? (args.questions[0] as { readonly question?: unknown }) : args;
		if (typeof first?.question === "string") return startOf(first.question);
	}
	return "";
}

function argsOf(callId: string, marks: ReadonlyMap<number, Mark>): Readonly<Record<string, unknown>> {
	for (const mark of [...marks.values()].reverse())
		if (mark.kind === "calls" && callId in mark.args) return mark.args[callId] as Readonly<Record<string, unknown>>;
	return {};
}

/** What a conversation does now; `undefined` between two steps. */
export function activityIn(
	live: Readonly<LiveState> | undefined,
	marks: ReadonlyMap<number, Mark>,
): Activity | undefined {
	if (live?.run === undefined) return undefined;
	if (live.compactions?.some(({ blocking }) => blocking) === true) return { kind: "compacting" };
	const nested = live.nestedTools?.findLast(({ status }) => status === "running");
	if (nested !== undefined) return { kind: "tool", tool: nested.name, args: shortened(nested.arguments) };
	const slot = live.tools?.findLast(({ status }) => status === "running");
	if (slot !== undefined) return { kind: "tool", tool: slot.name, args: shortened(argsOf(slot.callId, marks)) };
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
