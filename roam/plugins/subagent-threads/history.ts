// A conversation's lines up to the last entry read. Each worker resumes at the following entry.
import type { Context } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationView,
	defineDoc,
	type EntryId,
	LiveDoc,
	type LiveState,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { append, fullText, type History } from "./lines.ts";
import { threadsPlugin } from "./plugin.ts";

export const emptyHistory = (): History => ({ through: 0, drafts: [], reports: [], calls: {} });
export const HistoryDoc = defineDoc<History>({
	kind: threadsPlugin.id("history"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: emptyHistory,
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 32,
});

export async function readReport(open: OpenHarness, key: ConversationKey, entry: number, context: Context) {
	const conversation = await open.durable.conversation(conversationId(key), context);
	const id = entry as EntryId;
	const page = await conversation?.entries({ minEntryId: id, maxEntryId: id }, 1, undefined, context);
	return fullText(page?.items[0]);
}

const PAGE = 8;
const SAVE_EVERY = 64;

export async function followHistory(
	open: OpenHarness,
	key: ConversationKey,
	main: boolean,
	context: Context,
	receive: (history: History, view: ConversationView) => void,
) {
	const id = conversationId(key);
	const { durable } = open;
	const conversation = (await durable.conversation(id, context))!;
	const saved = await durable.snapshot(HistoryDoc, id, context);
	const history: History = saved ? structuredClone(saved) : emptyHistory();
	const watch = await conversation.watch(context, { min: 1, max: 4 });
	let pending = 0;
	const save = async () => {
		await durable.commit(async (tx) => {
			const draft = await tx.doc(HistoryDoc, id);
			if (draft.through >= history.through) return;
			draft.through = history.through;
			// Only the last line can still change. The earlier lines and all delivered reports are immutable.
			for (let i = Math.max(0, draft.drafts.length - 1); i < history.drafts.length; i++)
				draft.drafts[i] = structuredClone(history.drafts[i]!);
			for (let i = draft.reports.length; i < history.reports.length; i++) draft.reports.push(history.reports[i]!);
			draft.calls = history.calls;
		}, context);
		pending = 0;
	};
	let initial = true;
	const update = async (view: ConversationView) => {
		const reports = history.reports.length;
		const add = (entry: ConversationView["entries"][number]) => {
			if (entry.id <= history.through) return;
			append(history, entry, main);
			pending++;
		};
		// A subagent fork inherits its parent's transcript, but only its own entries make lines.
		if (!main && view.conversation.parent) history.through = Math.max(history.through, view.conversation.parent.at);
		if (view.before !== undefined && view.before > history.through) {
			const range = {
				order: "ascending",
				minEntryId: (history.through + 1) as EntryId,
				maxEntryId: view.before,
			} as const;
			let cursor: Parameters<typeof conversation.entries>[2];
			do {
				const page = await conversation.entries(range, PAGE, cursor, context);
				page.items.forEach(add);
				cursor = page.next;
				if (pending >= SAVE_EVERY) await save();
			} while (cursor !== undefined);
		}
		view.entries.forEach(add);
		const live = view.docs[LiveDoc.definition.kind] as Readonly<LiveState> | undefined;
		if (pending && (pending >= SAVE_EVERY || !live?.run)) await save();
		if (initial || !main || reports !== history.reports.length) receive(history, view);
		initial = false;
	};
	try {
		await update(watch.value);
		watch.start(async (call) => {
			if (call.kind === "value") await update(call.value);
		});
	} catch (error) {
		await watch.stop();
		throw error;
	}
}
