// What Antigravity did by itself, as cards of the transcript, worded as Pi words its own rows. The line of a folded run
// of steps says whose they are.
import { lastName } from "@earendil-works/pi-roam/v1";
import type { CardCall, Label, ToolCall, ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import type { Action, Change } from "./contract.ts";
import { messages } from "./messages.ts";
import { Output, Patch } from "./patch-view.tsx";

const KINDS: Readonly<Record<Action, Label["kind"]>> = {
	command: "command",
	edit: "edit",
	read: "read",
	search: "search",
	pi: "tool",
	tool: "tool",
	subagent: "agent",
	question: "tool",
};
const WORDS = {
	command: ["ran", "running"],
	edit: ["edited", "editing"],
	read: ["read", "reading"],
	search: ["searched", "searching"],
	tool: ["used", "using"],
	subagent: ["startedSubagent", "startingSubagent"],
} as const;
/** The commands Pi's own `bash` rows call a search. */
const SEARCH = /^\s*(rg|grep|egrep|fgrep|find|fd|ag|ack)(\s|$)/;

// A label gets no `details`. A row asks a failed call's `failure` before it draws its words, and both get the same
// arguments object.
const refused = new WeakSet<object>();

/** The record's arguments, which Pi wrote (`provider.ts`). */
function recorded({ args }: CardCall) {
	const { action, text, query } = (args.kind === "object" ? args.value : {}) as {
		action?: Action;
		text?: string;
		query?: string;
	};
	return { action: action !== undefined && action in KINDS ? action : "tool", text: text ?? "", query: query ?? "" };
}

function headline(text: string): string {
	const [first = "", ...rest] = text.trim().split("\n");
	return rest.length === 0 ? first : `${first} …`;
}

function words(call: CardCall, running: boolean): Label {
	const { action, text, query } = recorded(call);
	const kind = KINDS[action];
	const now = running ? 1 : 0;
	if (action === "question") return { kind, verb: messages.message(running ? "asking" : "asked") };
	const object = action === "read" || action === "edit" ? lastName(text) || text : headline(text);
	if (call.args.kind === "object" && refused.has(call.args.value)) {
		const verb = action === "command" ? "notRun" : action === "edit" ? "notEdited" : "notUsed";
		return { kind, verb: messages.message(verb, object), object };
	}
	if (action === "pi") {
		// The two MCP helpers are no tools of Pi's, so their rows say what they do.
		if (text === "tool_result") return { kind, verb: messages.message(running ? "waiting" : "waited") };
		if (text !== "tool_search") return { kind, verb: messages.message("piTool", text) };
		const verb = messages.message(running ? "lookingUp" : "lookedUp", query);
		return query === "" ? { kind: "search", verb } : { kind: "search", verb, object: query };
	}
	const search = action === "command" && SEARCH.test(object);
	return {
		kind: search ? "search" : kind,
		verb: messages.message(WORDS[search ? "search" : action][now], object),
		object,
	};
}

const details = ({ details }: ToolCall) =>
	(details ?? {}) as { state?: string; exitCode?: number | null; output?: string; changes?: readonly Change[] };

export const recordCard: ToolCard = {
	describe: (call) => words(call, false),
	running: (call) => words(call, true),
	failure: (call) => {
		const { state, exitCode } = details(call);
		if (state === "refused") {
			if (call.args.kind === "object") refused.add(call.args.value);
			return messages.message("refusedShort");
		}
		return typeof exitCode === "number" && exitCode !== 0 ? messages.message("exit", exitCode) : undefined;
	},
	// The run's line counts the steps itself.
	summary: (count) => ({ message: messages.message("itself"), count }),
	// A step's second line. Without one of its own it shows the input's first line, which its title says already; ""
	// leaves none.
	description: (call) => {
		const { action, text } = recorded(call);
		const failed = call.status === "error";
		// "refused" at the row's end says it all.
		if (details(call).state === "refused") return "";
		if (action === "command") {
			const lines = (details(call).output ?? call.output).trim().split("\n");
			return failed ? lines[0] || call.output.split("\n")[0] : lines.at(-1);
		}
		if (failed) return undefined;
		if (action === "read" || action === "edit") return text;
		return action === "subagent" ? "" : undefined;
	},
	input: (call) => {
		const { action, text } = recorded(call);
		if (action === "command") return { code: text, language: "bash" };
		return action === "subagent" ? { code: text } : null;
	},
	detail: ({ call }) => {
		const { changes = [], state, output = call.output } = details(call);
		return (
			<>
				{changes.map((change) => (
					<Patch change={change} key={change.path + change.patch} />
				))}
				{changes.length === 0 || state === "failed" ? <Output text={output} /> : null}
			</>
		);
	},
	file: (call) => {
		const { action, text } = recorded(call);
		return action === "edit" || action === "read" ? text : undefined;
	},
};
