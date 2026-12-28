// What the reviewers of a solo thread answered, read from their own conversations: the thread's word for it is no evidence.
import { invalid, type SessionId, until, withTicks } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { agentOf } from "../orchestrate/session-agent.ts";
import { reviewsItself } from "./checks.ts";
import { REVIEW_CHECK, REVIEWER, type ReportTask, type Ticket } from "./contract.ts";
import type { Call } from "./project-board.ts";

const PAGE = 100;

/** Chief's worker holds each subagent of such a name to the reviewer's role, task and model. */
export const isReviewer = (name: string) => `${name}-`.startsWith(REVIEWER);

type Answers = {
	/** When it got its first message. */
	readonly startedAt: number | undefined;
	/** Each answer it ended a run with, whole, the oldest first. */
	readonly answers: readonly string[];
};

export async function answersOf(session: SessionId, conversation: ConversationKey, root: Call): Promise<Answers> {
	const held = withTicks(await root.get(AgentConversation, { session, conversation }), "read")!;
	const answers: string[] = [];
	let startedAt: number | undefined;
	for (let next: EntryRecord["id"] | undefined; ; ) {
		const from = next === undefined ? {} : { minEntry: next };
		const { items, more } = await held.entries({ ...from, order: "ascending", limit: PAGE }, root);
		const entries = items as readonly EntryRecord[];
		for (const entry of entries) {
			const message = entry.model?.[0];
			if (inputAuthor(entry) !== undefined) startedAt ??= message?.timestamp;
			if (message?.role !== "assistant" || message.stopReason !== "stop") continue;
			const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
			if (text.trim() !== "") answers.push(text);
		}
		if (!more || entries.length === 0) return { startedAt, answers };
		next = (entries.at(-1)!.id + 1) as EntryRecord["id"];
	}
}

/** Markdown's emphasis and code marks around a line's words; a quote's or a list's mark stays, so such a line is no record. */
const bare = (line: string) =>
	line
		.replace(/^(\s*)\*(?=\s)/, "$1-")
		.replace(/[*_`]/g, "")
		.trimEnd();
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/**
 * The commit an answer gives a verdict on: that of its one `VERDICT:` line with the `COMMIT:` line right under it.
 * `undefined` where these are quoted, in a code block, apart, or more than one verdict.
 */
export function reviewedIn(answer: string): string | undefined {
	let open: string | undefined;
	const lines = answer.split(/\r?\n/).map((line) => {
		const [, fence, rest = ""] = FENCE.exec(line) ?? [];
		if (open === undefined && fence === undefined) return bare(line);
		if (open === undefined) open = fence;
		// Only one of its kind, as long and with nothing behind it, ends a block.
		else if (fence?.startsWith(open) && rest.trim() === "") open = undefined;
		return "";
	});
	const [at, ...more] = lines.flatMap((line, place) => (/^ {0,3}VERDICT:/i.test(line) ? [place] : []));
	if (at === undefined || more.length > 0) return undefined;
	// Markdown takes a line right under a quote into it.
	if (/^\s*>/.test(lines[at - 1] ?? "")) return undefined;
	const said = lines[at]!.match(/\b(?:APPROVE|CHANGES)\b/g);
	if (said?.length !== 1 || !/^ {0,3}VERDICT:\s*(?:APPROVE|CHANGES)\b/.test(lines[at]!)) return undefined;
	return /^ {0,3}COMMIT:\s*([0-9a-f]{64}|[0-9a-f]{40})$/.exec(lines[at + 1] ?? "")?.[1];
}

/**
 * Refuses a solo thread's word that its review passed where no reviewer of its own gave a verdict on that commit. A ticket
 * that is tried again can keep its session and its commit, so only a reviewer that started in this attempt counts.
 */
export async function checkReviewed(
	ticket: Ticket,
	{ checks = [], commit }: Pick<ReportTask, "checks" | "commit">,
	root: Call,
): Promise<void> {
	if (!reviewsItself(ticket)) return;
	const crossed = checks.find(
		({ command, rerunOf }) => rerunOf !== undefined && (command === REVIEW_CHECK) !== (rerunOf === REVIEW_CHECK),
	);
	if (crossed !== undefined)
		throw invalid(
			"args",
			`chief: a review and a check of the project never take each other's place, so "${crossed.command}" is no rerun of "${crossed.rerunOf}"`,
		);
	if (!checks.some(({ command, result }) => command === REVIEW_CHECK && result === "passed")) return;
	if (commit === undefined) throw invalid("args", `chief: "${REVIEW_CHECK}" needs the \`commit\` that was read`);
	const session = ticket.childSession!;
	const { rows } = await until((await agentOf(session, root)).subagents!, () => true, root);
	const since = ticket.attempts.at(-1)!.startedAt;
	for (const { name, conversation, run } of rows) {
		if (!isReviewer(name) || run.kind !== "idle") continue;
		const { startedAt, answers } = await answersOf(session, conversation, root);
		if (startedAt !== undefined && startedAt >= since && answers.some((answer) => reviewedIn(answer) === commit))
			return;
	}
	throw invalid(
		"args",
		`chief: no \`${REVIEWER}\` subagent started in this attempt has answered with a verdict on ${commit}, so "${REVIEW_CHECK}" did not pass: have a fresh one review this commit and wait for its answer, which has one \`VERDICT:\` line with \`COMMIT: <full id>\` right under it, not quoted`,
	);
}
