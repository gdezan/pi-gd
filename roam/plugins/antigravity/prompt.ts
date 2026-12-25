// What agy is told: Pi's instructions for the session, the message itself, and where to read what it has not seen.
import { type InputAuthor, inputAuthor, inputMentions, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
	type Agent,
	CODEMODE_TOOL_NAME,
	type EntryRecord,
	getCurrentSystemMessage,
	type Message,
	namespacesOf,
} from "@earendil-works/pi-roam/v1/worker";
import { MODEL_API } from "./contract.ts";
import { callableTools } from "./pi-tools.ts";
import type { Block } from "./turn.ts";

/** Pi's words about itself, its scripts and its message format, none of which hold for agy. */
const PI_ONLY = new Set([
	"identity",
	"where",
	"senders",
	"mentions",
	"history",
	"a2a",
	"machine",
	"html-widgets",
	CODEMODE_TOOL_NAME,
]);
const HISTORY = ["pi__context__tools__read", "pi__context__tools__search"];

/**
 * The session's own instructions as they are now: AGENTS.md files, what people wrote for its agents, the skills, and
 * what plugins add. `known` are texts agy loads by itself: a part that stands in one of them is left out.
 */
export function instructionsFor(
	messages: readonly Message[],
	agent: Agent,
	known: readonly string[],
	subagent: string | undefined,
): string {
	const sections = getCurrentSystemMessage(messages)?.sections ?? {};
	const own = Object.entries(sections).flatMap(([key, text]) => {
		if (!text || PI_ONLY.has(key)) return [];
		const left = withoutKnown(text, known);
		return left === "" ? [] : [left];
	});
	const spaces = namespacesOf(agent.extensions);
	const tools = callableTools(agent);
	const names = [...new Set(tools.map(({ name }) => spaces.get(name)?.name ?? name))];
	return [
		"This session is shown to the person in Pi, an app that also runs other assistants. These are the session's " +
			"instructions.",
		"Work with your own tools. The MCP server `pi` has this session's tools for what yours can't do: find one with " +
			`tool_search, run it with tool_call.${names.length === 0 ? "" : ` It has: ${names.join(", ")}.`}`,
		...(subagent === undefined
			? []
			: [`You are the subagent ${JSON.stringify(subagent)}. Your last message is your report to the main agent.`]),
		...own,
	].join("\n\n");
}

/** `text` without the headed parts that one of `known` has word for word. */
function withoutKnown(text: string, known: readonly string[]): string {
	const parts = text.split(/^(?=#{1,3} )/m);
	const left = parts.filter((part) => !part.startsWith("#") || !known.some((each) => each.includes(part.trim())));
	if (left.length === parts.length) return text;
	const rest = left.join("").trim();
	// Only the frame of the file is left: its tag, its markers and what agy also has.
	const words = rest
		.split("\n")
		.filter((line) => !/^\s*(?:<[^>]*>\s*)*$/.test(line) && !known.some((each) => each.includes(line.trim())));
	return words.length === 0 ? "" : rest;
}

/** The messages in `entries` as one prompt; throws words for a person when one can't go to agy. */
export function promptOf(entries: readonly EntryRecord[]): Block[] {
	return entries.flatMap((entry): Block[] => {
		const message = entry.model?.[0];
		if (message?.role !== "user") return [];
		const author = inputAuthor(entry);
		if (typeof message.content === "string") return [{ type: "text", text: message.content }];
		const said = author === undefined ? message.content : saidParts(message.content, entry);
		const expansions = inputMentions(entry).reduce((sum, { blocks }) => sum + blocks, 0);
		const mentioned = expansions === 0 ? [] : message.content.slice(-expansions);
		const from = author === undefined ? undefined : senderOf(author);
		return [
			...(from === undefined ? [] : [{ type: "text" as const, text: from }]),
			...said.map((part) => blockOf(part, author?.kind === "person")),
			...mentioned.map((part) => blockOf(part, false)),
		];
	});
}

type Part = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

function blockOf(part: Part, theirs: boolean): Block {
	if (part.type === "image") return { type: "image", data: part.data, mimeType: part.mimeType };
	// agy runs a command of its own found anywhere in a prompt, so only the person's own words may hold one (T3 Code,
	// `ContextHandoffDelivery.ts`).
	return { type: "text", text: theirs ? part.text : part.text.replace(/(?<=^|\s)\/(?=[^\s/]+(?:\s|$))/gu, "/\u2060") };
}

/** Who wrote it, when it was not the person. */
function senderOf(author: InputAuthor): string | undefined {
	switch (author.kind) {
		case "person":
			return undefined;
		case "subagent":
			return `Report of the subagent ${JSON.stringify(author.name)} (${author.outcome}):`;
		case "conversation":
			return author.main === true
				? "Task from the main agent:"
				: `Message from the subagent ${JSON.stringify(author.name)}:`;
		case "agent":
			return `Message from the agent of another session, ${JSON.stringify(author.name)}:`;
		case "plugin":
			return `Message from Pi's ${JSON.stringify(author.name)}, not from the person:`;
	}
}

/** Why `author` may not write to an Antigravity conversation; `undefined`: it may. */
export function refusedAuthor(author: InputAuthor | undefined, fresh: boolean): string | undefined {
	if (author === undefined || author.kind === "person") return undefined;
	if (author.kind === "conversation" && author.main === true) return undefined;
	const known = author.kind === "subagent" || author.kind === "conversation";
	if (!known && !(author.kind === "plugin" && author.plugin.startsWith("gdezan.")))
		return "Antigravity answers you and this session's own agents only, so this message was not sent to it.";
	return fresh ? "A conversation with Antigravity starts with a message of yours." : undefined;
}

/** Entries agy has not seen: from the first to the last. */
export type Unseen = { readonly from: number; readonly to: number };

/** What was said in `entries`; `known`: agy still has what it said itself. */
export function unseenIn(entries: readonly EntryRecord[], known: boolean): Unseen | undefined {
	const missed = entries.filter((entry) =>
		(entry.model ?? []).some(
			(message) =>
				message.role === "user" ||
				(message.role === "assistant" && !(known && message.api === MODEL_API) && message.content.length > 0),
		),
	);
	return missed.length === 0 ? undefined : { from: missed[0]!.id, to: missed.at(-1)!.id };
}

export function unseenNote({ from, to }: Unseen, agent: Agent): Block {
	const has = new Set(callableTools(agent).map(({ name }) => name));
	const how = HISTORY.every((name) => has.has(name))
		? `If you need them, read them with tool_call: pi__context__tools__read({"mode":"range","from":${from},"to":${to}}), ` +
			'or find words in them with pi__context__tools__search({"query":"…","before":' +
			`${to + 1}}).`
		: "You can't read them here: ask the person for what you need.";
	return {
		type: "text",
		text:
			`[Note from Pi: this conversation has earlier messages that you have not seen, from another assistant's work, in ` +
			`entries ${from} to ${to}. ${how}]`,
	};
}
