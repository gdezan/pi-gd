// A routine turn that ends without an answer: a script's `all_well` ends the run after its round. No final answer means
// no unread mark either. Only in a run that the project's own coordination alone began, and that leaves nothing for the
// person: anyone else's message is owed an answer. It began as a copy of `gdezan.subagent-threads`' file of this name.

import type { Context, EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { type InputAuthor, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	type AfterToolsDecision,
	CODEMODE_TOOL_NAME,
	defineTask,
	type EntryRecord,
	GenerationTask,
	type HookApi,
	hook,
	hookTask,
	LiveDoc,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import { ALL_WELL, BOARD_NAME, CHECK_NAME, COMPARER, isReviewer } from "./contract.ts";
import { ChiefDigest } from "./entry.ts";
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

type Owed = { readonly waits: readonly string[]; readonly untold: readonly { batchId: string; title: string }[] };

/** What a run needs of the project's board. */
export type Telling = {
	readonly owed: (run: { readonly taskIds: string[]; readonly since: EpochMs }, context: Context) => Promise<Owed>;
	readonly told: (batchIds: string[], context: Context) => Promise<void>;
};
type OfBoard = Telling & {
	readonly isThread: (session: SessionId) => boolean;
	/** Whether the conversation is Chief's own, also just after the person started fresh. */
	readonly speaks: (conversation: HookApi["conversationId"]) => boolean;
	/** Steers the run with a message of the board's own, once per `requestId`. */
	readonly remind: (
		conversation: HookApi["conversationId"],
		text: string,
		requestId: string,
		context: Context,
	) => Promise<void>;
};

export const allWellHooks = (board: OfBoard) => [
	hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			if (call.name !== ALL_WELL) return undefined;
			const block = await whyNotQuiet(board, api, context);
			return block === undefined ? undefined : { block };
		},
	}),
	hook(GenerationTask, {
		// What came after `all_well` can have changed what it was allowed on, so the round's end decides.
		afterTools: async (assistant, results, api, context) => {
			const round = await Promise.all(results.map(async (id) => (await api.entry(id, context))?.model?.[0]));
			const calls = round.map((result) =>
				result?.role === "toolResult" && result.toolName === CODEMODE_TOOL_NAME
					? (result.details as { readonly calls: readonly Call[] }).calls
					: [],
			);
			if (!calls.flat().some(isAllWell)) return undefined;
			const failed = round.some((result) => result?.role !== "toolResult" || result.isError);
			const last = calls.at(-1)?.at(-1);
			const why =
				failed || last === undefined || !isAllWell(last) ? NOT_LAST : await whyNotQuiet(board, api, context);
			if (why === undefined) return { tasks: [hookTask(EndQuietly, null)] };
			await board.remind(api.conversationId, `The turn goes on. ${why}`, `chief-not-quiet:${assistant}`, context);
			return undefined;
		},
		afterRun: async ({ reason, answer }, api, context) => {
			if (reason !== "answer" || !board.speaks(api.conversationId)) return undefined;
			const { untold } = await board.owed({ taskIds: [], since: api.now() as EpochMs }, context);
			const heard = await heardOf(untold, api, context, answer);
			if (heard.length > 0) await board.told([...new Set(heard.map(({ batchId }) => batchId))], context);
			return undefined;
		},
	}),
];

type Call = { readonly name: string; readonly status: string };
const isAllWell = ({ name, status }: Call) => name === ALL_WELL && status === "ok";

const ANSWER = "This turn has more in it than routine news of the tickets, so it needs an answer: end it with one.";
const NOT_LAST =
	"all_well has to be the last call. Check what the calls after it changed, then call it again or answer.";
const OUTCOME =
	"The person was not told yet what came of this shipped work. End the turn with one answer that says it: ";
const WAITS =
	"These tickets still wait for you or the person, or stopped. Settle them, or end the turn with an answer: ";

/** Why the run now under way can't end in silence. */
async function whyNotQuiet({ isThread, owed }: OfBoard, api: HookApi, context: Context): Promise<string | undefined> {
	const first = (await api.snapshot(LiveDoc, api.conversationId, context))?.run?.first;
	if (first === undefined) return ANSWER;
	const inputs: EntryRecord[] = [];
	for await (const entry of entriesOf(api, { minEntryId: first, order: "ascending" }, context))
		if (inputAuthor(entry) !== undefined) inputs.push(entry);
	if (inputs.length === 0 || !inputs.every((entry) => isRoutine(inputAuthor(entry)!, isThread))) return ANSWER;
	const taskIds = inputs.flatMap((entry) => digestOf(entry)?.taskIds ?? []);
	const since = (inputs[0]!.model?.[0]?.timestamp ?? 0) as EpochMs;
	const { waits, untold } = await owed({ taskIds, since }, context);
	const heard = await heardOf(untold, api, context);
	const problems = [
		...(waits.length > 0 ? [WAITS + waits.join(", ")] : []),
		...(heard.length > 0 ? [OUTCOME + heard.map(({ title }) => title).join(", ")] : []),
	];
	return problems.length === 0 ? undefined : problems.join("\n");
}

/** Those of `untold` whose news stands in the transcript, up to entry `last`: news can still wait behind the run. */
async function heardOf(
	untold: Owed["untold"],
	api: HookApi,
	context: Context,
	last?: EntryRecord["id"],
): Promise<Owed["untold"]> {
	const missing = new Set(untold.map(({ batchId }) => batchId));
	if (missing.size === 0) return [];
	const upTo = last === undefined ? {} : { maxEntryId: last };
	for await (const entry of entriesOf(api, { ...upTo, order: "descending" }, context)) {
		missing.delete(digestOf(entry)?.batchId ?? "");
		if (missing.size === 0) break;
	}
	return untold.filter(({ batchId }) => !missing.has(batchId));
}

async function* entriesOf(api: HookApi, query: Parameters<HookApi["entries"]>[0], context: Context) {
	let cursor: Parameters<HookApi["entries"]>[2];
	do {
		const page = await api.entries(query, 200, cursor, context);
		yield* page.items;
		cursor = page.next;
	} while (cursor !== undefined);
}

type Digest = { readonly batchId: string; readonly taskIds?: readonly string[] };
const digestOf = (entry: EntryRecord): Digest | undefined =>
	entry.kind === ChiefDigest.kind ? (entry.data as unknown as { readonly drawn: Digest }).drawn : undefined;

/** The board's own news, a reviewer's or a design comparison's report and a word from a ticket's thread. Other subagents work on a person's question. */
function isRoutine(author: InputAuthor, isThread: OfBoard["isThread"]): boolean {
	switch (author.kind) {
		case "plugin":
			return author.plugin === chiefPlugin.name && (author.name === CHECK_NAME || author.name === BOARD_NAME);
		case "subagent":
			return isReviewer(author.name) || author.name.startsWith(COMPARER);
		case "agent":
			return isThread(author.session);
		default:
			return false;
	}
}
