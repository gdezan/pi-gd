// One action of Antigravity's own, read from what agy tells about it: what a card shows, what a person is asked, and
// the short record that another model reads later.

import { type Json, list, record, text } from "./acp.ts";
import { type Action, ASKED_CHANGES_MAX, ASKED_MAX, ASKED_PATCHES_MAX, type Change } from "./contract.ts";
import { patchOf } from "./patch.ts";
import type { Target } from "./target.ts";

export type Activity = {
	readonly id: string;
	/** Its record's call id in Pi's transcript. */
	readonly call: string;
	/** Done by one of agy's own subagents. */
	readonly subagent: boolean;
	/** agy's own name for the tool, and the kind agy says it is of. What an action may do is decided by these alone. */
	tool: string;
	kind: string;
	action: Action;
	/** What the person reads: the command, the path, the tool. It is agy's words, so nothing is decided by it. */
	text: string;
	/** A command's own line; empty while agy gave only a title. */
	command: string;
	/** What the tool is given; `undefined` while agy did not say. */
	args: Json | undefined;
	changes: readonly Change[];
	/** Every path it was said to write, as agy gave it; `undefined` once anything made it more than writing files. */
	writes: readonly string[] | undefined;
	/** Where a command runs, when agy says so. */
	folder: string | undefined;
	state: "running" | "done" | "failed" | "refused";
	/** Refused by a rule of the conversation, with no one asked. */
	byRule: boolean;
	/** Who let it act. */
	permit: "person" | "setting" | undefined;
	/** A Pi tool, which Pi runs and writes down itself: nothing agy tells changes it. */
	own: boolean;
	/** Some word of agy's made it more than a look, so without a question it may not have run. */
	acts: boolean;
	/** Another hook of agy's denied it, or agy dropped it after a refusal, so it never ran. */
	denied: boolean;
	output: string;
	exitCode: number | undefined;
};

const OUTPUT_MAX = 40_000;
/** What another model gets of an output, as T3 Code hands over (`handoffBudget.ts`): verdicts are at the end. */
const RECORD_MAX = 2_000;
/** How much of a change its card in the transcript keeps; the question before it shows all. */
const CHANGES_MAX = 20;
const PATCH_MAX = 50_000;
const DENIED = "tool call denied by pre-tool hook";
/** agy's bookkeeping, which changes nothing outside its own session. */
const HARMLESS = new Set(["send_message", "manage_subagents", "update_steps", "list_dir"]);

export function startedActivity(id: string, call: string): Activity {
	return {
		id,
		call,
		// agy names a subagent's calls `<its session>:<call>`.
		subagent: /^[0-9a-f-]{36}:/.test(id),
		tool: "",
		kind: "",
		action: "tool",
		text: "",
		command: "",
		args: undefined,
		changes: [],
		writes: [],
		folder: undefined,
		state: "running",
		byRule: false,
		permit: undefined,
		own: false,
		acts: false,
		denied: false,
		output: "",
		exitCode: undefined,
	};
}

/** Takes over what `call`, a tool call of an update or of a permission request, says. */
export function readInto(activity: Activity, call: Json, { cwd, path: { relative, isAbsolute } }: Target): void {
	const args = call.rawInput ?? call.args;
	const input = record(args);
	if (args !== undefined) activity.args = typeof args === "object" && !Array.isArray(args) ? input : undefined;
	activity.tool = text(call.name) || activity.tool;
	activity.kind = text(call.kind) || activity.kind;
	const { tool: name } = activity;
	activity.writes = writesOf(activity, call);
	const action = actionOf(activity.kind, name);
	activity.action = action;
	activity.acts ||= (text(call.name) !== "" || text(call.kind) !== "") && !isFree(activity);
	activity.command = text(input.CommandLine) || activity.command;
	const near = (path: string) => {
		const from = relative(cwd, path);
		return isAbsolute(path) && from !== "" && !from.startsWith("..") ? from : path;
	};
	const path = text(record(list(call.locations)[0]).path) || text(input.Path) || text(input.AbsolutePath);
	const said = {
		command: activity.command || text(call.title),
		edit: near(path) || text(call.title),
		read: near(path) || text(call.title),
		search: text(input.Query) || text(input.query) || text(input.Url) || text(call.title),
		pi: "",
		tool: (text(call.title) || name).replace(/^Run /, ""),
		subagent: text(input.Prompt) || text(call.title),
		question: "",
	}[action];
	if (text(input.Cwd) !== "") activity.folder = text(input.Cwd);
	if (said !== "") activity.text = said;
	const diffs = list(call.content)
		.map(record)
		.filter(({ type }) => type === "diff");
	if (diffs.length > 0 && diffs.every(({ newText }) => typeof newText === "string"))
		activity.changes = diffs.map((diff) => ({
			path: near(text(diff.path)),
			patch: patchOf(text(diff.oldText), text(diff.newText)),
		}));

	if (call.status === "completed" || call.status === "failed") {
		if (text(call.rawOutput).startsWith(DENIED)) activity.denied = true;
		const raw = record(call.rawOutput);
		const words = list(call.content)
			.map((part) => text(record(record(part).content).text))
			.join("");
		activity.output = outputOf(text(raw.output) || text(call.rawOutput) || words);
		if (typeof raw.exit_code === "number") activity.exitCode = raw.exit_code;
		if (activity.state === "running")
			activity.state = call.status === "failed" || (activity.exitCode ?? 0) !== 0 ? "failed" : "done";
	}
}

/** agy's tools that make or change the text of a file. No other one is known to do only that. */
const WRITERS: ReadonlySet<string> = new Set(["edit_file", "write_file"]);
const isText = (value: unknown) => typeof value === "string";
const isPath = (value: unknown) => isText(value) && value !== "";
const PATHS: ReadonlySet<string> = new Set(["Path", "AbsolutePath"]);
const EDIT = { Target: isText, Replacement: isText };
/** All that these tools are known to be given. */
const GIVEN: Readonly<Record<string, (value: unknown) => boolean>> = {
	...{ Path: isPath, AbsolutePath: isPath, Content: isText, ...EDIT },
	Edits: (value) => Array.isArray(value) && value.every((each) => isGiven(each, EDIT)),
	Overwrite: (value) => typeof value === "boolean",
	...{ Description: isText, toolSummary: isText, toolAction: isText },
};
const isGiven = (value: unknown, known: typeof GIVEN) =>
	typeof value === "object" &&
	value !== null &&
	!Array.isArray(value) &&
	Object.entries(value).every(([name, each]) => Object.hasOwn(known, name) && known[name]!(each));

/** `activity.writes` with what `call` adds: a move, a deletion or an argument nobody knows leaves none. */
function writesOf({ writes, tool, kind }: Activity, call: Json): Activity["writes"] {
	const { rawInput, args, locations = [], content = [] } = call;
	if (writes === undefined || !Array.isArray(locations) || !Array.isArray(content)) return undefined;
	if ((tool !== "" && !WRITERS.has(tool)) || (kind !== "" && kind !== "edit")) return undefined;
	const given = [rawInput, args].filter((each) => each !== undefined);
	if (!given.every((each) => isGiven(each, GIVEN))) return undefined;
	const parts = content.map(record);
	if (parts.some(({ type, newText }) => type !== "diff" || !isText(newText))) return undefined;
	const named = [
		...given.flatMap((each) =>
			Object.entries(record(each)).flatMap(([name, path]) => (PATHS.has(name) ? [path] : [])),
		),
		...[...locations.map(record), ...parts].map(({ path }) => path),
	];
	return named.every(isPath) ? [...new Set([...writes, ...(named as string[])])] : undefined;
}

/** The files it would write and nothing else; empty where agy did not say all of that in a way that is known. */
export const onlyWrites = ({ tool, writes = [] }: Activity): readonly string[] => (WRITERS.has(tool) ? writes : []);

/** Where the question shows all that it does, by the shapes of a call that are known; `undefined`: it is none of them. */
function shownIn({ action, command, args, changes }: Activity): "itself" | "args" | undefined {
	if (action === "command") return command.trim() === "" ? undefined : "itself";
	if (action !== "edit") return args === undefined ? undefined : "args";
	if (changes.length > 0) return changes.every(({ path }) => path !== "") ? "itself" : undefined;
	const has = (...names: string[]) => names.every((name) => typeof args?.[name] === "string");
	return text(args?.Path) !== "" && (has("Content") || has("Target", "Replacement")) ? "args" : undefined;
}

/** A tool's arguments as a person reads them, without the summary agy adds for itself. */
function givenOf({ toolSummary: _summary, ...args }: Json): string {
	return Object.keys(args).length === 0 ? "" : JSON.stringify(args, null, 2);
}

/** What the transcript keeps of `changes`. */
export const shortened = (changes: readonly Change[]): Change[] =>
	changes.slice(0, CHANGES_MAX).map(({ path, patch }) => ({
		path: path.slice(0, 4_000),
		patch:
			patch.length > PATCH_MAX ? `${patch.slice(0, PATCH_MAX)}\n@@ the change goes on, too long to show @@` : patch,
	}));

/** What a person is asked about; `cut`: the card does not show all that it does, so it can't be allowed. */
export function askedOf(activity: Activity) {
	const { text, args, changes } = activity;
	const shows = shownIn(activity);
	const given = shows === "itself" ? "" : givenOf(args ?? {});
	let room = ASKED_PATCHES_MAX;
	const shown: Change[] = [];
	for (const { path, patch } of changes) {
		room -= path.length + patch.length;
		if (room < 0 || shown.length === ASKED_CHANGES_MAX) break;
		shown.push({ path, patch });
	}
	const cut = shows === undefined || shown.length < changes.length || Math.max(text.length, given.length) > ASKED_MAX;
	return { text: text.slice(0, ASKED_MAX), given: given.slice(0, ASKED_MAX), changes: shown, cut };
}

/** Whether it needs no question: it only looks, asks the person itself, or its own actions ask. */
export const isFree = ({ action, tool }: Activity): boolean =>
	["read", "search", "question", "subagent"].includes(action) || (action === "tool" && HARMLESS.has(tool));

/** What one of agy's subagents tells another is in what it answers, so it is no action of its own. */
export const isChatter = (activity: Activity): boolean =>
	activity.subagent && activity.action === "tool" && isFree(activity);

function actionOf(kind: string, name: string): Action {
	// Another MCP server says itself what kind its tools are of, so its word lets nothing through.
	if (name.startsWith("mcp_") || name === "call_mcp_tool") return "tool";
	// What acts comes before what only looks, whichever of the two words says so.
	if (kind === "execute") return "command";
	if (kind === "edit" || kind === "delete" || kind === "move") return "edit";
	if (name === "run_command") return "command";
	if (name === "edit_file" || name === "write_file") return "edit";
	if (name === "ask_question") return "question";
	if (name === "invoke_subagent") return "subagent";
	switch (kind) {
		case "read":
			return "read";
		case "search":
		case "fetch":
			return "search";
		default:
			return "tool";
	}
}

/** Without the sentences agy puts around a command's output. */
function outputOf(said: string): string {
	const plain = said
		.replace(/\r\n/g, "\n")
		.replace(
			/^(?:Duration: \S+\n)?Command exited with code -?\d+\.\n\n(?:Command output:\n|No output from the command\.)/,
			"",
		);
	return plain.length > OUTPUT_MAX ? `…${plain.slice(-OUTPUT_MAX)}` : plain.trimEnd();
}

/** What Pi keeps of it for a model that takes over. */
export function recordOf({ action, output, exitCode, changes, state, byRule, permit, own, args }: Activity): string {
	const asked = own ? `\n${givenOf(args ?? {}).slice(0, RECORD_MAX)}` : "";
	if (state === "refused")
		return `Not done: ${byRule ? "this conversation may not do it itself" : "the person refused it"}.${asked}`;
	if (state === "running") return "Still running when Antigravity went on.";
	const tail = output.length > RECORD_MAX ? `[truncated]\n${output.slice(-RECORD_MAX)}` : output;
	if (own) {
		const by = {
			person: "The person allowed it",
			setting: "The approval setting allows it",
			none: "It needed no approval",
		}[permit ?? "none"];
		return `${by}.${asked}\n${state === "failed" ? "It failed" : "It answered"}: ${tail || "nothing"}`;
	}
	if (action === "edit") {
		const counts = changes.map(({ path, patch }) => {
			const lines = patch.split("\n");
			const count = (sign: string) => lines.filter((line) => line.startsWith(sign)).length;
			return `${path} (+${count("+")} -${count("-")})`;
		});
		return state === "failed" ? `The edit failed. ${tail}`.trim() : `Changed ${counts.join(", ") || "a file"}`;
	}
	if (action === "command") return [`Exit code: ${exitCode ?? "unknown"}`, ...(tail === "" ? [] : [tail])].join("\n");
	if (state === "failed") return `Failed. ${tail}`.trim();
	// What it read or was told is in its own context; another model asks the source again.
	return "Done.";
}
