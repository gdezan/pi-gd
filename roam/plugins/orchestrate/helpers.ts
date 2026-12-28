// Subagents by role, on a session's worker: the model and the tools a role gets, whatever its spawn asked for.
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
import { OrchestrationKind, ROLES, type Role, type Slot } from "./contract.ts";

type Arguments = { [name: string]: JsonValue };

export const SPAWN = agentTool(SubagentToolsKind.name, "spawn");
export const SEND = agentTool(SubagentToolsKind.name, "send");
export const UPDATE = agentTool(SubagentToolsKind.name, "update");

/** No shell, no `write` and no `edit`: git comes from this plugin's `read_git`. Those a Pi doesn't have are left out. */
const READ_ONLY_TOOLS = ["read", "web_search", "web_fetch", agentKind(OrchestrationKind.name)];
/** All that one may call. A namespace is given whole, and a subagent from before the mode came on may have any tool. */
export const READS: ReadonlySet<string> = new Set([
	...["read", "web_search", "web_fetch", "codemode", "reply"],
	...["status", "read-git"].map((name) => agentTool(OrchestrationKind.name, name)),
	...["send", "answer", "list"].map((name) => agentTool(SubagentToolsKind.name, name)),
]);
/** Pi exports no name for it. */
export const CONFIGURE = "pi__sessions__session__configure";

export const roleOf = (name: unknown): Role | undefined =>
	typeof name === "string"
		? (Object.keys(ROLES) as Role[]).find((role) => name === role || name.startsWith(`${role}-`))
		: undefined;

/** `args` of a spawn with what `role` gives a helper. */
export const asHelper = (args: Arguments, role: Role, modelOf: (slot: Slot) => ModelChoice): Arguments =>
	({ ...args, model: modelOf(ROLES[role].slot), ...toolsOf(role) }) as Arguments;

/** `args` of an update: the model a subagent started with holds for as long as it lives, and so do its role's tools. */
export const asUpdate = ({ model: _kept, ...args }: Arguments, role: Role): Arguments =>
	({ ...args, ...toolsOf(role) }) as Arguments;

const toolsOf = (role: Role) => (ROLES[role].readOnly ? { tools: [...READ_ONLY_TOOLS] } : {});

/**
 * Holds a subagent to its role, whenever it was made and whoever woke it: refuses a call its role may not make, and takes
 * the other tools from one that only reads before a message reaches it.
 */
export async function heldToRole(
	{ name: tool, arguments: args }: ToolHookCall,
	{ conversationId }: HookApi,
	roleNamed: (name: string) => Role | undefined,
	{ settings, harness }: Sources,
	context: Context,
): Promise<{ readonly block: string } | undefined> {
	const now = settings.value;
	if (now?.known !== true) throw new Error("orchestrate: the session's settings are not known yet");
	const own = now.conversations.get(conversationKey(conversationId))?.name;
	const role = own === undefined ? undefined : roleNamed(own);
	if (role !== undefined && ROLES[role].readOnly && !READS.has(tool)) return { block: ONLY_READS };
	if (role !== undefined && tool === CONFIGURE && (args.model !== undefined || args.thinking !== undefined))
		return { block: "Your role decides your model. Only your `location` can change." };
	if (tool !== SEND) return undefined;
	const to = String(args.to);
	const asked = roleNamed(to);
	if (asked === undefined || !ROLES[asked].readOnly) return undefined;
	// As Pi finds it: an archived one can share its name with the one that has it now, and only the main agent wakes one.
	const named = [...now.conversations].filter(([, { name }]) => name === to);
	const [conversation, target] = named.findLast(([, { archived }]) => archived !== true) ?? named[0] ?? [];
	const onlyReads = (tools: readonly string[] | null | undefined) => tools?.every(isReadOnly) === true;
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
const isReadOnly = (tool: string) => READ_ONLY_TOOLS.includes(tool);
const ONLY_READS =
	"You only read. Use `read`, web search and `gdezan__orchestrate__mode__read_git`, and say in your answer what must be run or changed.";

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
