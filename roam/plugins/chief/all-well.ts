// A checkpoint's turn that ends without an answer: a script's `all_well` ends the run after its round. No final answer
// means no unread mark either. Only in a run that checkpoints alone began: anyone else's message is owed an answer.
// Chief's own copy of what `gdezan.subagent-threads` has, so that Chief works without that plugin.

import type { Context } from "@earendil-works/pi-roam/v1";
import { type InputAuthor, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	type AfterToolsDecision,
	CODEMODE_TOOL_NAME,
	defineTask,
	GenerationTask,
	type HookApi,
	hook,
	hookTask,
	LiveDoc,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import { ALL_WELL, CHECK_NAME } from "./contract.ts";
import { chiefPlugin } from "./plugin.ts";

/** Durable lets a hook end a run only through a task. */
export const EndQuietly = defineTask<null, { phase: "done" }, AfterToolsDecision>({
	name: chiefPlugin.id("end-quietly"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_task, runtime, context) =>
			runtime.commit(
				() => ({ status: "terminal", outcome: { status: "completed", result: { terminate: true } } }),
				context,
			),
	},
	abort: (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

export const allWellHooks = [
	hook(ToolTask, {
		beforeTool: async (call, api, context) =>
			call.name !== ALL_WELL || (await onlyCheckpoints(api, context)) ? undefined : { block: OWED },
	}),
	hook(GenerationTask, {
		afterTools: async (_assistant, results, api, context) => {
			let well = false;
			for (const id of results) {
				const result = (await api.entry(id, context))?.model?.[0];
				if (result?.role !== "toolResult" || result.isError) return undefined;
				if (result.toolName !== CODEMODE_TOOL_NAME) continue;
				const { calls } = result.details as { calls: readonly { name: string; status: string }[] };
				well ||= calls.some(({ name, status }) => name === ALL_WELL && status === "ok");
			}
			return well ? { tasks: [hookTask(EndQuietly, null)] } : undefined;
		},
	}),
];

const OWED = "This turn has more in it than a checkpoint, so it needs an answer: end it with one.";

async function onlyCheckpoints(api: HookApi, context: Context): Promise<boolean> {
	const first = (await api.snapshot(LiveDoc, api.conversationId, context))?.run?.first;
	if (first === undefined) return false;
	const { items } = await api.entries({ minEntryId: first, order: "ascending" }, 1000, undefined, context);
	const authors = items.flatMap((entry) => inputAuthor(entry) ?? []);
	return authors.length > 0 && authors.every(isCheckpoint);
}

const isCheckpoint = (author: InputAuthor) =>
	author.kind === "plugin" && author.plugin === chiefPlugin.name && author.name === CHECK_NAME;
