// What a ticket's thread and its subagents may do while no person chose its design: read, and make prototypes in a
// folder of their own. Every other call asks the project's board first, also one from a script, after a restart and
// after an answer was taken back. It is no sandbox: it refuses the agents' calls, and a shell is one of them.
import { agentKind, agentTool, type Context, reportError, type SessionId } from "@earendil-works/pi-roam/v1";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import type { ExecutionEnv, ToolHookCall } from "@earendil-works/pi-roam/v1/worker";
import { OrchestrationKind, PROTOTYPER, ROLES } from "../orchestrate/contract.ts";
import {
	inPrototypeFolder,
	isPrototyper,
	prototypeFolder,
	READS,
	SPAWN,
	subagentRole,
} from "../orchestrate/contract.worker.ts";
import { ChiefKind } from "./contract.ts";

const ALSO: ReadonlySet<string> = new Set([
	...["tool_search", "show_image_sequence", "list_conversation_images", "handoff"],
	...["things", "workspaces"].map((name) => `pi__things__workspace__${name}`),
	...["status", "overview", "search", "read-conversation", "cite", "report", "tell", "save-proof", "save-design"].map(
		(name) => agentTool(ChiefKind.name, name),
	),
	...["make-prototype", "try-prototype"].map((name) => agentTool(OrchestrationKind.name, name)),
	agentTool(SubagentToolsKind.name, "stop"),
]);
/** All tools of these: widgets are where prototypes are shown, and the others only read. */
const KINDS = [agentKind(WidgetKind.name), "pi__context__tools", "pi__docs__tools"].map((name) => `${name}__`);

type Sources = {
	/** The ticket's thread, which its subagents share: the folder they may write in is named after it. */
	readonly session: SessionId;
	readonly mayBuild: () => Promise<boolean>;
	readonly env: () => Promise<ExecutionEnv | undefined>;
};

export async function heldToDesign(
	{ name: tool, arguments: args }: ToolHookCall,
	{ session, mayBuild, env }: Sources,
	context: Context,
): Promise<{ readonly block: string } | undefined> {
	if (READS.has(tool) || ALSO.has(tool) || KINDS.some((kind) => tool.startsWith(kind))) return undefined;
	try {
		if (await mayBuild()) return undefined;
		if (tool === SPAWN) return startsNoBuilder(args.name) ? undefined : { block: `${WAITS} ${ONLY_DESIGNER}` };
		if (tool !== "write" && tool !== "edit") return { block: `${WAITS} ${ONLY_READS}` };
		const at = await env();
		const folder = at && (await prototypeFolder(at, session, context));
		if (at === undefined || folder === undefined) return { block: `${WAITS} ${ONLY_READS}` };
		return (await inPrototypeFolder(at, folder, args.path, context))
			? undefined
			: { block: `${WAITS} ${onlyIn(folder)}` };
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		const said = error instanceof Error ? error.message : String(error);
		return { block: `Whether this ticket's design was chosen can't be read now, so nothing is changed: ${said}` };
	}
}

/** The same for what another program's agent does by itself, such as Gemini's own edits. `writes`: all it would write. */
export async function holdsOwnAction(
	writes: readonly string[],
	{ session, mayBuild, env }: Sources,
	context: Context,
): Promise<boolean> {
	try {
		if (await mayBuild()) return false;
		const at = await env();
		const folder = at && (await prototypeFolder(at, session, context));
		if (at === undefined || folder === undefined || writes.length === 0) return true;
		const kept = await Promise.all(writes.map((path) => inPrototypeFolder(at, folder, path, context)));
		return kept.includes(false);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		reportError("chief: whether a ticket may be built", error, context);
		return true;
	}
}

function startsNoBuilder(name: unknown): boolean {
	const role = subagentRole(name);
	return isPrototyper(name) || (role !== undefined && ROLES[role].readOnly);
}

const WAITS = "No person chose this ticket's design yet, so nothing is built.";
const ONLY_READS =
	"Until then you read (`read`, web search, `gdezan__orchestrate__mode__read_git`), have the design prototyped and report. There is no shell; `gdezan__orchestrate__mode__try_prototype` opens a prototype's page.";
const ONLY_DESIGNER = `Until then a subagent only prototypes (its name begins with \`${PROTOTYPER}\`) or only reads (researcher, specialist, reviewer).`;
const onlyIn = (folder: string) =>
	`Until then you write only a prototype's files, in this ticket's own folder and in no checkout: \`${folder}/\`, as in \`${folder}/tabs.html\`.`;
