// What Antigravity did by itself, as cards of the transcript: named as its work, never as one of Pi's tools.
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
const DONE = {
	command: "ran",
	edit: "edited",
	read: "read",
	search: "searched",
	pi: "usedPi",
	tool: "used",
	subagent: "delegated",
} as const;
const NOW = {
	command: "running",
	edit: "editing",
	read: "reading",
	search: "searching",
	pi: "usingPi",
	tool: "using",
	subagent: "delegated",
} as const;

/** The record's arguments, which Pi wrote (`provider.ts`). */
function recorded({ args }: CardCall): { readonly action: Action; readonly text: string } {
	const { action, text } = (args.kind === "object" ? args.value : {}) as { action?: Action; text?: string };
	return { action: action !== undefined && action in KINDS ? action : "tool", text: text ?? "" };
}

function words(call: CardCall, running: boolean): Label {
	const { action, text } = recorded(call);
	const kind = KINDS[action];
	if (action === "question") return { kind, verb: messages.message(running ? "asking" : "asked") };
	const [line = ""] = text.split("\n");
	const object = action === "pi" ? line.replace(/^pi__/, "").replaceAll("__", " ").replaceAll("_", "-") : line;
	return { kind, verb: messages.message((running ? NOW : DONE)[action], object), object };
}

const details = ({ details }: ToolCall) =>
	(details ?? {}) as { state?: string; exitCode?: number | null; output?: string; changes?: readonly Change[] };

export const recordCard: ToolCard = {
	describe: (call) => words(call, false),
	running: (call) => words(call, true),
	failure: (call) => {
		const { state, exitCode } = details(call);
		if (state === "refused") return messages.message("refusedShort");
		return typeof exitCode === "number" && exitCode !== 0 ? messages.message("exit", exitCode) : undefined;
	},
	// The run's line counts the steps itself.
	summary: (count) => ({ message: messages.message("itself"), count }),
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
