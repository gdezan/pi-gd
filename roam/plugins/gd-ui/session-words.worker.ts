// Follows the session's main conversation while its worker runs, and tells the server its last words.
import {
	epochOf,
	type PiRoamPrincipal,
	reportError,
	type StoreSelf,
	until,
	untilAborted,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { type EntryId, type EntryRecord, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { type AnswerLine, SessionWords } from "./contract.ts";

const PAGE = 20;

export function sessionWordsWorker(self: StoreSelf<PiRoamPrincipal>) {
	const server = self.get(SessionWords, { session: self.registry(WorkerRuntime).value.session });
	const harness = self.registry(SessionHarness);
	const settings = self.registry(SessionSettings);
	self.onLive(async (ctx) => {
		let followed: { open: OpenHarness; key: ConversationKey; stop: () => void } | undefined;
		const follow = (open: OpenHarness, key: ConversationKey) => {
			let stopped = false;
			let detach: (() => unknown) | undefined;
			/** The newest entry read. */
			let read = 0;
			let words: string | null = null;
			let answer: AnswerLine | null = null;
			let told: { words: string | null; answer: AnswerLine | null } | undefined;
			const failed = (error: unknown) => {
				if (!stopped && !open.closing && ctx.abortSignal?.aborted !== true)
					reportError("gd-ui: a session's last words", error, ctx);
			};
			const start = async () => {
				const conversation = (await open.durable.conversation(conversationId(key), ctx))!;
				const tell = async () => {
					try {
						const since = { minEntryId: (read + 1) as EntryId };
						let page = await conversation.entries(since, PAGE, undefined, ctx);
						const newest = page.items[0]?.id ?? read;
						const found: Lines = {};
						newestLines(page.items, found);
						while ((found.words === undefined || found.answer === undefined) && page.next !== undefined) {
							page = await conversation.entries(since, PAGE, page.next, ctx);
							newestLines(page.items, found);
						}
						read = newest;
						words = found.words ?? words;
						if (found.answer !== undefined) answer = found.answer;
						await until(server.state, ({ kind }) => kind === "live", ctx);
						if (stopped || (words === told?.words && answer === told.answer)) return;
						const preview = { words, answer };
						await withTicks(server, "report")!.tell(preview, ctx);
						told = preview;
					} catch (error) {
						failed(error);
					}
				};
				const watch = await conversation.watch(ctx, { min: 1, max: 2 });
				detach = () => watch.stop();
				if (stopped) return detach();
				await tell();
				if (stopped) return;
				watch.start(async (call) => {
					// The view also changes with every streamed token: only a committed entry is new to read.
					if (call.kind === "value" && (call.value.entries.at(-1)?.id ?? 0) > read) await tell();
				});
			};
			start().catch(failed);
			return {
				open,
				key,
				stop: () => {
					stopped = true;
					detach?.();
				},
			};
		};
		const sync = async () => {
			const open = harness.value;
			const known = settings.value;
			if (open === undefined || open.closing || known?.known !== true) return;
			if (followed?.open === open && followed.key === known.main) return;
			followed?.stop();
			followed = follow(open, known.main);
		};
		const opened = await harness.watch(ctx);
		const chosen = await settings.watch(ctx);
		try {
			opened.start(sync);
			chosen.start(sync);
			await sync();
			await untilAborted(ctx);
		} finally {
			followed?.stop();
			await Promise.all([opened.stop(), chosen.stop()]);
		}
	});
}

// A session row can quote a tool step. An unread answer must match Pi Roam's SessionSummary.answeredAt:
// no tool calls, and nonempty text or thinking. A final without a usable line clears the earlier answer.
type Lines = { words?: string; answer?: AnswerLine | null };

function newestLines(entries: readonly EntryRecord[], found: Lines): void {
	for (const entry of entries) {
		const message = entry.kind === "pi.assistant" ? entry.model?.[0] : undefined;
		if (message?.role !== "assistant") continue;
		const parts = message.content;
		const text = parts.map((part) => (part.type === "text" ? part.text : "")).join("\n");
		const line = firstLine(text);
		if (line !== undefined) found.words ??= line;
		if (
			found.answer === undefined &&
			!parts.some((part) => part.type === "toolCall") &&
			(text.trim() !== "" || parts.some((part) => part.type === "thinking" && part.thinking.trim() !== ""))
		) {
			found.answer = line === undefined ? null : { at: epochOf(message.timestamp), words: line };
		}
		if (found.words !== undefined && found.answer !== undefined) break;
	}
}

const FENCE = /^(?:```|~~~)/;
const RULE = /^([-*_])(?:\s*\1){2,}$/;
const QUOTE = /^(?:>\s*)+/;
const BLOCK_MARKS = /^(?:(?:#{1,6}|[-*+]|\d{1,9}[.)]|>)(?:\s+|$))+(?:\[[ xX]\]\s+)?/;
const LINK = /!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;
const AUTOLINK = /<((?:https?|mailto):[^>\s]*)>/g;
const STARS = /(\*{1,3}|~~)(?=[^\s*~])(.*?[^\s*~])\1/g;
/** Underscores inside a word, as in `snake_case`, are no emphasis. */
const UNDERSCORES = /(?<![\p{L}\p{N}_])(_{1,3})(?=[^\s_])(.*?[^\s_])\1(?![\p{L}\p{N}_])/gu;

/** The first line of `text` with words in it, without its Markdown marks. */
function firstLine(text: string): string | undefined {
	for (const raw of text.split("\n")) {
		const quoted = raw.trim().replace(QUOTE, "");
		if (RULE.test(quoted)) continue;
		const bare = quoted.replace(BLOCK_MARKS, "");
		if (FENCE.test(bare) || bare.startsWith("|")) continue;
		const code: string[] = [];
		// Code spans are set aside: what they hold is not Markdown.
		let line = bare.replace(/(`+)(.+?)\1/g, (_span, _ticks, inside: string) => `\0${code.push(inside) - 1}\0`);
		line = line.replace(LINK, "$1").replace(AUTOLINK, "$1");
		for (let before = ""; before !== line; ) {
			before = line;
			line = line.replace(STARS, "$2").replace(UNDERSCORES, "$2");
		}
		line = line
			.replaceAll("`", "")
			.replace(/\0(\d+)\0/g, (_mark, at: string) => code[Number(at)]!)
			.replace(/\s+/g, " ")
			.trim();
		// By code points, as the contract counts: no character is cut in half.
		if (line !== "") return Array.from(line).slice(0, 200).join("");
	}
	return undefined;
}
