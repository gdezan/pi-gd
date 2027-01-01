// Subagent capability boundaries: `read-…` and `review-…` only read; any other name builds in a git worktree.
// Legacy prefixes (`researcher-`, `specialist-`, `reviewer-`) stay read-only so in-flight subagents keep their limits.
import {
	agentKind,
	agentTool,
	type Context,
	type JsonValue,
	type RegistryValue,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import { chord, type HookApi, type ToolHookCall } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { isReaderThinking, OrchestrationKind, type Overrides } from "./contract.ts";

export type SubagentKind = "read" | "review" | "build";

type Arguments = { [name: string]: JsonValue };

export const SPAWN = agentTool(SubagentToolsKind.name, "spawn");
export const SEND = agentTool(SubagentToolsKind.name, "send");
export const UPDATE = agentTool(SubagentToolsKind.name, "update");

/** No shell, no `write` and no `edit`: git comes from this plugin's `read_git`. Those a Pi doesn't have are left out. */
const READ_ONLY_TOOLS = ["read", "web_search", "web_fetch", agentKind(OrchestrationKind.name)];
/** All that a read-only subagent may call. */
export const READS: ReadonlySet<string> = new Set([
	...["read", "web_search", "web_fetch", "codemode", "reply"],
	...["status", "read-git"].map((name) => agentTool(OrchestrationKind.name, name)),
	...["send", "answer", "list"].map((name) => agentTool(SubagentToolsKind.name, name)),
]);
/** Pi exports no name for it. */
export const CONFIGURE = "pi__sessions__session__configure";

const READ_PREFIXES = ["read", "researcher", "specialist"] as const;
const REVIEW_PREFIXES = ["review", "reviewer"] as const;
const matchesPrefix = (name: string, prefixes: readonly string[]) =>
	prefixes.some((prefix) => name === prefix || name.startsWith(`${prefix}-`));

/** Maps any subagent name to its capability boundary. */
export function kindOf(name: unknown): SubagentKind | undefined {
	if (typeof name !== "string" || name.trim() === "") return undefined;
	if (matchesPrefix(name, REVIEW_PREFIXES)) return "review";
	if (matchesPrefix(name, READ_PREFIXES)) return "read";
	return "build";
}

export const isReadOnlyKind = (kind: SubagentKind | undefined): boolean => kind === "read" || kind === "review";

export { isReaderThinking };

/** Resolves the model for a subagent kind from overrides and the session's current model (`undefined`: inherit). */
export function resolveModel(
	kind: SubagentKind,
	overrides: Overrides,
	sessionModel: ModelChoice | null | undefined,
): ModelChoice | undefined {
	if (kind === "build") return overrides.worker ?? undefined;
	if (kind === "review") return overrides.reviewer ?? undefined;
	const reader = overrides.reader;
	if (reader === null) return undefined;
	if (isReaderThinking(reader)) return sessionModel ? { ...sessionModel, thinking: reader.thinking } : undefined;
	return reader;
}

/** `args` of a spawn with the boundary's model override (if any) and tools. Omits `model` to inherit session model. */
export function asHelper(args: Arguments, kind: SubagentKind, model: ModelChoice | undefined): Arguments {
	const { model: _ignored, ...rest } = args;
	return {
		...rest,
		...(model === undefined ? {} : { model }),
		...toolsOf(kind),
	} as Arguments;
}

/** `args` of an update: a subagent keeps the model it started with, and stays held to its boundary's tools. */
export const asUpdate = ({ model: _kept, ...args }: Arguments, kind: SubagentKind): Arguments =>
	({ ...args, ...toolsOf(kind) }) as Arguments;

const toolsOf = (kind: SubagentKind) => (isReadOnlyKind(kind) ? { tools: [...READ_ONLY_TOOLS] } : {});

/**
 * Holds a subagent to its boundary, whenever it was made and whoever woke it: refuses write/shell calls on read/review
 * subagents, blocks self-model changes, and strips extra tools before waking a read-only subagent.
 */
export async function heldToKind(
	{ name: tool, arguments: args }: ToolHookCall,
	{ conversationId }: HookApi,
	kindNamed: (name: string) => SubagentKind | undefined,
	{ settings, harness }: Sources,
	context: Context,
): Promise<{ readonly block: string } | undefined> {
	const now = settings.value;
	if (now?.known !== true) throw new Error("orchestrate: the session's settings are not known yet");
	const own = now.conversations.get(conversationKey(conversationId))?.name;
	const kind = own === undefined ? undefined : kindNamed(own);
	if (isReadOnlyKind(kind) && !READS.has(tool)) return { block: onlyReadsMessage(own!) };
	if (kind !== undefined && tool === CONFIGURE && (args.model !== undefined || args.thinking !== undefined))
		return { block: "Your model is set by orchestration. Only your `location` can change." };
	if (tool !== SEND) return undefined;
	const to = String(args.to);
	const asked = kindNamed(to);
	if (!isReadOnlyKind(asked)) return undefined;
	const named = [...now.conversations].filter(([, { name }]) => name === to);
	const [conversation, target] = named.findLast(([, { archived }]) => archived !== true) ?? named[0] ?? [];
	const onlyReads = (tools: readonly string[] | null | undefined) => tools?.every(isReadOnlyTool) === true;
	if (conversation === undefined || onlyReads(target?.tools) || (own !== undefined && target?.archived === true))
		return undefined;
	const open = harness.value!;
	await chord(
		(ctx) => withTicks(open.objects!.agent, "spawn")!.setTools({ conversation, tools: [...READ_ONLY_TOOLS] }, ctx),
		context,
	);
	await until(
		settings,
		(each) => each?.known === true && onlyReads(each.conversations.get(conversation)?.tools),
		context,
	);
	await open.ready(context);
	return undefined;
}

type Sources = {
	readonly settings: RegistryValue<SessionSettings | undefined | null>;
	readonly harness: RegistryValue<OpenHarness | undefined>;
};
const isReadOnlyTool = (tool: string) => READ_ONLY_TOOLS.includes(tool);
const onlyReadsMessage = (name: string) =>
	`You only read because your name (\`${name}\`) starts with a read-only prefix (\`read-\` or \`review-\`). Use \`read\`, web search and \`gdezan__orchestrate__mode__read_git\`, and say in your answer what must be run or changed (or ask \`main\` to respawn without that prefix if you need to edit files).`;

const POLL_S = 20;
const SECONDS = { s: 1, m: 60, h: 3600, d: 86_400 } as const;

/** Refuses a shell command that sleeps to look again later: each look sends the whole conversation once more. */
export function refusePolling({ name, arguments: args }: ToolHookCall): { readonly block: string } | undefined {
	if (name !== "bash" || typeof args.command !== "string") return undefined;
	const sleeps = [...args.command.matchAll(/(?:^|[\s;&|("'`/])sleep["']?\s+["']?(\d+(?:\.\d+)?)([smhd]?)/g)];
	const isLong = ([, time, unit]: RegExpExecArray) =>
		Number(time) * SECONDS[(unit || "s") as keyof typeof SECONDS] >= POLL_S;
	return sleeps.some(isLong) ? { block: POLLING } : undefined;
}

const POLLING = `Don't sleep ${POLL_S} seconds or more to look again: each look costs a whole request. Run the command itself in the foreground with \`timeout\`. For something that already runs, wait for its end in one call: \`timeout 600 bash -c 'until <it is done>; do sleep 5; done'\`. A subagent's answer wakes you by itself.`;
