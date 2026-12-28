// Pi's tools as Antigravity calls them: found by `tool_search`, run by `tool_call` as nested calls of the turn's own
// task, so Pi's checks and other plugins' gates apply. agy gives up on a call after 180 s, so a slower one answers
// before that and is fetched with `tool_result`. After davidgasquez's Antigravity plugin (MIT), see the README.
import { randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { CODING_TOOLS } from "@earendil-works/pi-roam/v1/tools";
import {
	type Agent,
	CODEMODE_TOOL_NAME,
	type ConversationId,
	type Harness,
	type JsonObject,
	NestedCallDoc,
	type NestedCallState,
	namespacesOf,
	type TaskId,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import { type Json, list, record, text } from "./acp.ts";
import { PI_TOOL_MS } from "./limits.ts";
import type { McpAnswer, PiTool } from "./mcp.ts";

const ANSWER_MAX = 128_000;
const SCHEMAS_MAX = 16_000;
const NAMES_MAX = 60;

const say = (words: string, isError = false): McpAnswer => ({
	content: [{ type: "text", text: words.length > ANSWER_MAX ? `${words.slice(0, ANSWER_MAX)}\n[truncated]` : words }],
	isError,
});

/** Pi's hands on the computer. agy has its own, which ask. */
const AGY_HAS: ReadonlySet<string> = new Set(CODING_TOOLS);
const under = (namespace: string, names: string) => names.split(" ").map((name) => `${namespace}__${name}`);
/**
 * Pi's tools that need no question: they read, or write only what Pi itself keeps and shows (a document, a board, a
 * widget, a subagent's task). Every other tool asks as agy's own actions do, also one that is new or from elsewhere.
 */
export const FREE_TOOLS: ReadonlySet<string> = new Set([
	...under("pi__context__tools", "config read search"),
	...under("pi__docs__tools", "config list read"),
	...under("pi__subagents__tools", "answer config list send spawn stop"),
	...under("pi__markdown_documents__document", "edit make read write"),
	...under("pi__canvas__board", "change draw erase make read view"),
	...under("pi__html_widgets__widget", "change_state edit errors frames make read state write"),
	...under("pi__things__workspace", "archived ask candidates group groups invites open preview_invite preview_move"),
	...under("pi__things__workspace", "preview_private request_schema requests roles things workspaces"),
	...under("pi__agent_to_agent__messages", "config inbox list"),
	...under("pi__control__plugins", "check_updates config errors list sources"),
	...under("pi__terminals__tools", "capture config list read"),
	...under("pi__vcs__tools", "comments config"),
	...under("pi__model_tools__tools", "config models"),
	...under("pi__ports__forwards", "config list"),
	...under("pi__prompt__instructions", "read"),
	...["agents_files", "skills", "templates"].flatMap((kind) => under(`pi__prompt__${kind}`, "config")),
	...under("pi__providers__model_provider", "config models"),
	...["control__tools", "harness__codemode", "harness__places", "mcp__files", "mcp__server"].flatMap((kind) =>
		under(`pi__${kind}`, "config"),
	),
	...["public_address__address", "sessions__defaults", "sessions__session", "tools__coding"].flatMap((kind) =>
		under(`pi__${kind}`, "config"),
	),
	...under("gdezan__antigravity__models", "config session status"),
	...under("gdezan__citations__sent", "read"),
	...under("gdezan__favorite_models__favorites", "list"),
	...under("gdezan__gd_ui__folders", "find ignored list plan"),
	...under("gdezan__gd_ui__look", "config snoozed"),
	...under("gdezan__git__commits", "changes config"),
	...under("gdezan__git__worktrees", "list config branches"),
	...under("gdezan__orchestrate__mode", "status"),
	...under("gdezan__provider_usage__usage", "limits get_usage recovery_status"),
	...under("gdezan__resources__machines", "status"),
	...under("gdezan__subagent_threads__lines", "activity"),
	...under("gdezan__text_generator__settings", "config suggestion"),
]);

/** What the conversation's scripts may call, or without scripts only what is offered beside them. */
export function callableTools(agent: Agent) {
	const direct = new Set(agent.tools.map(({ name }) => name));
	return agent.callable.filter(
		({ name }) =>
			!name.startsWith("pi.codemode.") && !AGY_HAS.has(name) && (direct.has(CODEMODE_TOOL_NAME) || direct.has(name)),
	);
}

/** Runs a tool and writes it down; one that `acts` runs once it may. */
export type Runs = (name: string, args: Json, acts: boolean, run: () => Promise<McpAnswer>) => Promise<McpAnswer>;

export class PiTools {
	readonly #durable: Harness;
	readonly #conversation: ConversationId;
	readonly #parent: TaskId;
	readonly #runs: Runs;
	readonly #running = new Map<string, Promise<McpAnswer>>();

	constructor(durable: Harness, conversation: ConversationId, parent: TaskId, runs: Runs) {
		this.#durable = durable;
		this.#conversation = conversation;
		this.#parent = parent;
		this.#runs = runs;
	}

	async call(tool: PiTool, args: Json): Promise<McpAnswer> {
		if (tool === "tool_result") return this.#runs(tool, args, false, () => this.#result(text(args.id)));
		const conversation = (await this.#durable.conversation(this.#conversation, BACKGROUND_CONTEXT))!;
		const agent = await conversation.agent(BACKGROUND_CONTEXT);
		if (tool === "tool_search") return this.#runs(tool, args, false, async () => search(agent, text(args.query)));
		const name = text(args.name);
		const given = record(args.arguments);
		if (!callableTools(agent).some((each) => each.name === name))
			return this.#runs(name, given, false, async () =>
				say("There is no such tool here. Use tool_search for the current names.", true),
			);
		const id = randomUUID();
		const run = this.#runs(name, given, !FREE_TOOLS.has(name), () =>
			this.#run(id, name, given).catch((error: unknown) =>
				say(`Pi could not run it: ${error instanceof Error ? error.message : String(error)}`, true),
			),
		);
		this.#running.set(id, run);
		return this.#result(id);
	}

	async #run(key: string, name: string, args: Json): Promise<McpAnswer> {
		const parent = this.#parent;
		const parentCallId = `antigravity-${parent}`;
		const task = await this.#durable.commit(async (tx) => {
			const nested = await tx.doc(NestedCallDoc, parent, key, null);
			nested.kind = "nested";
			nested.taskId = await tx.createTask(
				ToolTask,
				{
					kind: "nested",
					parent,
					parentCallId,
					key,
					call: { type: "toolCall", id: `${parentCallId}/${key}`, name, arguments: args as JsonObject },
				},
				{
					ownership: { kind: "task", taskId: parent },
					conversationId: this.#conversation,
					abandonOnRestart: true,
				},
			);
			return nested.taskId;
		}, BACKGROUND_CONTEXT);
		await this.#durable.waitForTask(task, BACKGROUND_CONTEXT);
		const nested = await this.#durable.snapshot(NestedCallDoc, parent, key, BACKGROUND_CONTEXT);
		return nested?.result === undefined ? say("It was interrupted.", true) : answerOf(nested.result);
	}

	async #result(id: string): Promise<McpAnswer> {
		const run = this.#running.get(id);
		if (run === undefined) return say("There is no such call in this turn, or its result was fetched already.", true);
		const { promise: late, resolve } = Promise.withResolvers<undefined>();
		const timer = setTimeout(() => resolve(undefined), PI_TOOL_MS);
		const answer = await Promise.race([run, late]);
		clearTimeout(timer);
		if (answer === undefined) return say(`still running. Wait for it with tool_result({"id":"${id}"}).`);
		this.#running.delete(id);
		return answer;
	}
}

function answerOf(result: NonNullable<NestedCallState["result"]>): McpAnswer {
	const { structuredOutput: value, structured, diagnostics, isError } = result;
	const content: McpAnswer["content"][number][] = [];
	// A refused call has no value, only what its diagnostics say.
	if (value !== undefined && (structured || typeof value === "string"))
		content.push(...say(typeof value === "string" ? value : JSON.stringify(value)).content);
	else
		for (const part of list(Array.isArray(value) ? value : [value]).map(record)) {
			if (part.type === "text") content.push(...say(text(part.text)).content);
			if (part.type === "image")
				content.push({ type: "image", data: text(part.data), mimeType: text(part.mimeType) });
		}
	for (const { severity, message } of diagnostics) content.push({ type: "text", text: `${severity}: ${message}` });
	return content.length === 0 ? say(isError ? "It failed." : "Done.", isError) : { content, isError };
}

function search(agent: Agent, query: string): McpAnswer {
	const tools = callableTools(agent);
	const spaces = namespacesOf(agent.extensions);
	const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) {
		const named = tools.flatMap(({ name }) => spaces.get(name) ?? []);
		return say(JSON.stringify(Object.fromEntries(named.map(({ name, description }) => [name, description]))));
	}
	const found = tools
		.flatMap((tool) => {
			const name = tool.name.toLowerCase();
			const space = spaces.get(tool.name)?.name.toLowerCase();
			const about = tool.description.toLowerCase();
			if (!words.every((word) => name.includes(word) || space === word || about.includes(word))) return [];
			const rank =
				name === words[0] ? 3 : space === words[0] ? 2 : words.every((word) => name.includes(word)) ? 1 : 0;
			return [{ tool, rank }];
		})
		.sort((a, b) => b.rank - a.rank);
	if (found.length === 0) return say("No tool matches. Try fewer words, or no query for the namespaces.");
	const full: Json[] = [];
	let room = SCHEMAS_MAX;
	for (const { tool, rank } of found) {
		const { name, description, parameters } = tool;
		const each = { name, description, inputSchema: parameters };
		room -= JSON.stringify(each).length;
		if (room < 0 && full.length > 0) break;
		full.push(each);
		if (rank === 3) break;
	}
	const instructions = found[0]!.rank >= 2 ? spaces.get(found[0]!.tool.name)?.instructions : undefined;
	const others = found[0]!.rank === 3 ? [] : found.slice(full.length, full.length + NAMES_MAX);
	return say(JSON.stringify({ tools: full, instructions, others: others.map(({ tool }) => tool.name) }));
}
