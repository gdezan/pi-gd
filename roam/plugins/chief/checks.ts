// What a ticket's reports say was run: which checks count now, and which a later run took the place of. Pure, for every
// facet.
import { invalid, uuidv7 } from "@earendil-works/pi-roam/v1";
import { REVIEW_CHECK, type ReportedCheck, type StillApplies, type Ticket, type TicketCheck } from "./contract.ts";

type Kept = Pick<Ticket, "latestReport" | "earlierChecks" | "attempts">;
type Checked = Kept & Pick<Ticket, "useWorktree" | "deploy">;

/** Whether its thread has each commit reviewed. Read-only work and a deployment change no code. */
export const reviewsItself = ({ useWorktree, deploy }: Pick<Ticket, "useWorktree" | "deploy">) =>
	useWorktree !== false && deploy === undefined;

/** How many checks of earlier reports a ticket keeps, besides the required ones of the current attempt. */
const EARLIER_MAX = 60;

const allChecks = ({ earlierChecks = [], latestReport }: Omit<Kept, "attempts">): readonly TicketCheck[] => [
	...earlierChecks,
	...(latestReport?.checks ?? []),
];
const isCurrent = ({ supersededBy }: TicketCheck) => supersededBy === undefined;
const isRequired = ({ purpose }: Pick<TicketCheck, "purpose">) => purpose === "required";
const isKnown = (check: TicketCheck) => isCurrent(check) && isRequired(check);
/** The run that stands in the place of `check` now. */
function currentOf(all: readonly TicketCheck[], check: TicketCheck): TicketCheck {
	const next = all.find(({ id }) => id === check.supersededBy);
	return next === undefined ? check : currentOf(all, next);
}

/** What the current attempt has to show. An earlier attempt's checks were of another thread's work. */
function requiredChecks(ticket: Kept): TicketCheck[] {
	const attemptId = ticket.attempts.at(-1)?.id;
	return allChecks(ticket).filter((check) => isKnown(check) && check.attemptId === attemptId);
}

/** What the thread said last of why a pass on another commit still counts. */
export const lastApplied = ({ applies = [] }: TicketCheck) => applies.at(-1);

/** Whether a check passed on `commit`, or on an earlier one with the thread's word that it still applies. */
const isMet = (check: TicketCheck, commit: string | undefined) =>
	check.result === "passed" &&
	(commit === undefined || check.commit === commit || lastApplied(check)?.commit === commit);

/**
 * What the ticket's checks come to for the commit its latest report gives. `current`: what counts now, also what only
 * an earlier report ran. `unmet`: those that keep the work from passing review; a later report that leaves one out
 * doesn't settle it. `earlier`: what earlier reports ran, and nothing needs any more.
 */
export function checksOf(ticket: Checked) {
	const { earlierChecks = [], latestReport } = ticket;
	const commit = latestReport?.commit;
	const all = allChecks(ticket);
	const required = requiredChecks(ticket);
	const unmet = required.filter((check) => !isMet(check, commit));
	const carried = required.filter((check) => earlierChecks.includes(check));
	/** The runs that `id` took the place of, at once or through others, the newest first. */
	const replacedBy = (id: string): TicketCheck[] =>
		all
			.filter(({ supersededBy }) => supersededBy === id)
			.flatMap((check) => [check, ...replacedBy(check.id)])
			.sort((a, b) => all.indexOf(b) - all.indexOf(a));
	return {
		current: [
			...carried.filter((check) => unmet.includes(check)),
			...(latestReport?.checks ?? []).filter(isCurrent),
			...carried.filter((check) => !unmet.includes(check)),
		],
		earlier: earlierChecks.filter((check) => isCurrent(check) && !carried.includes(check)),
		unmet,
		required: required.length,
		passed: required.length - unmet.length,
		/** A commit with no required run of its own shows nothing of itself. A thread's own review runs nothing. */
		lacksRun:
			commit !== undefined &&
			!required.some(
				(check) => check.commit === commit && !(reviewsItself(ticket) && check.command === REVIEW_CHECK),
			),
		/** A commit that needs a review of its thread's own and has none, not even one that failed or read another commit. */
		lacksReview:
			commit !== undefined && reviewsItself(ticket) && !required.some(({ command }) => command === REVIEW_CHECK),
		replacedBy,
	};
}

/** The checks to keep once `latestReport` goes. */
export function keptChecks(ticket: Kept): TicketCheck[] {
	const all = allChecks(ticket);
	const required = new Set(requiredChecks(ticket));
	return all.filter((check, at) => at >= all.length - EARLIER_MAX || required.has(check));
}

/** The one run that a rerun is of: a required one that failed, then any required one, then the newest. */
const pick = (runs: readonly TicketCheck[]) =>
	runs.findLast((run) => isRequired(run) && run.result !== "passed") ?? runs.findLast(isRequired) ?? runs.at(-1);

/**
 * Links each run of a new report to the one run before it whose place it takes, and marks that superseded. `earlier`: of
 * the reports before; only those of the same attempt count. `rerunOf` names the run, and without it the same command in
 * an earlier report is it. No rerun lowers a required check, so that a failure can't be explained away.
 */
export function linkChecks(
	earlier: TicketCheck[],
	reported: readonly ReportedCheck[],
	from: Pick<TicketCheck, "attemptId" | "at" | "commit">,
): TicketCheck[] {
	const own = earlier.filter(({ attemptId }) => attemptId === from.attemptId);
	const made: TicketCheck[] = [];
	for (const { rerunOf, purpose = "required", ...said } of reported) {
		const check: TicketCheck = { id: uuidv7(), ...said, purpose, ...from };
		const before = [...own, ...made];
		const replaced =
			rerunOf === undefined
				? pick(
						own.filter(
							(each) =>
								isCurrent(each) && each.command === check.command && (isRequired(check) || !isRequired(each)),
						),
					)
				: pick(before.filter(({ command }) => command === rerunOf).map((each) => currentOf(before, each)));
		if (rerunOf !== undefined && replaced === undefined)
			throw invalid(
				"args",
				`chief: \`rerunOf\` names no check before "${check.command}": give the exact \`command\` of one above it or of an earlier report of this attempt`,
			);
		if (replaced !== undefined && isRequired(replaced) && !isRequired(check))
			throw invalid(
				"args",
				`chief: "${replaced.command}" is required, so its rerun "${check.command}" is too: leave out \`purpose\``,
			);
		if (replaced !== undefined) replaced.supersededBy = check.id;
		made.push(check);
	}
	return made;
}

/** Keeps a failed run that no report gave yet, once, so that the work can't pass review until a rerun did. */
export function keepFailed(
	ticket: Ticket,
	run: Pick<ReportedCheck, "command" | "detail">,
	at: TicketCheck["at"],
): string {
	const attemptId = ticket.attempts.at(-1)!.id;
	const known = requiredChecks(ticket).findLast(
		({ command, detail, result }) => command === run.command && detail === run.detail && result === "failed",
	);
	if (known !== undefined) return known.id;
	const [check] = linkChecks([...allChecks(ticket)], [{ ...run, result: "failed" }], { attemptId, at });
	ticket.earlierChecks = [...(ticket.earlierChecks ?? []), check!];
	return check!.id;
}

/** The run that stands in the place of run `id` now. */
export function currentRun(ticket: Omit<Kept, "attempts">, id: string): TicketCheck | undefined {
	const all = allChecks(ticket);
	const check = all.find((each) => each.id === id);
	return check && currentOf(all, check);
}

/** Whether run `id` failed and nothing that took its place passed. */
export function stillFails(ticket: Omit<Kept, "attempts">, id: string): boolean {
	const now = currentRun(ticket, id);
	return now !== undefined && now.result !== "passed";
}

/** Notes on earlier passes why they still count for a new commit. They keep the commit they ran on; without one, nothing can be said of them. */
export function applyChecks(
	earlier: readonly TicketCheck[],
	claims: readonly StillApplies[],
	{ attemptId, at, commit }: Pick<TicketCheck, "attemptId" | "at" | "commit">,
): void {
	for (const { command, why } of claims) {
		if (commit === undefined) throw invalid("args", "chief: `stillApplies` needs the `commit` it speaks of");
		if (command === REVIEW_CHECK)
			throw invalid(
				"args",
				`chief: a review counts only for the commit it read, so \`stillApplies\` can't name "${command}": have this commit reviewed`,
			);
		const passes = earlier.filter(
			(each) =>
				isKnown(each) && each.attemptId === attemptId && each.command === command && each.result === "passed",
		);
		if (passes.length > 0 && passes.every((check) => check.commit === undefined))
			throw invalid(
				"args",
				`chief: "${command}" passed without a commit, so nothing says what it ran on: run it again on this one`,
			);
		if (passes.length === 0)
			throw invalid(
				"args",
				`chief: \`stillApplies\` names no required check that passed in an earlier report and was not run again: "${command}"`,
			);
		for (const check of passes)
			if (check.commit !== undefined) check.applies = [...(check.applies ?? []), { commit, why, at }];
	}
}

const shortOf = (commit: string) => commit.slice(0, 7);

/** One check in words, for agents. `commit`: the one it is held against. */
export function saidOf(check: TicketCheck, commit?: string): string {
	const { command, result, purpose, detail, commit: ranOn } = check;
	const applied = lastApplied(check);
	return [
		`${command} ${result}`,
		purpose === "required" ? "" : `, ${purpose}`,
		commit === undefined || ranOn === commit
			? ""
			: ranOn === undefined
				? " without a commit"
				: ` on ${shortOf(ranOn)}`,
		commit !== undefined && ranOn !== commit && applied?.commit === commit
			? `, said to apply still: ${applied.why}`
			: "",
		detail ? ` (${detail})` : "",
	].join("");
}

/** What keeps the work from passing review, for agents, or nothing. */
export function heldUpBy(ticket: Checked): string | undefined {
	const { unmet, lacksRun, lacksReview } = checksOf(ticket);
	const commit = ticket.latestReport?.commit;
	const said = unmet.map((check) =>
		check.result === "passed" && check.commit !== undefined
			? `${saidOf(check, commit)}, and ${
					check.command === REVIEW_CHECK
						? "the reported commit has no review of its own: its thread has it reviewed"
						: "the report says not whether that still applies: run it again or name it in `stillApplies`"
				}`
			: saidOf(check, commit),
	);
	if (lacksRun)
		said.push(
			`no required check ran on the reported commit${reviewsItself(ticket) ? "; an independent review does not count as a project check" : ""}`,
		);
	if (lacksReview)
		said.push(`the report has no "${REVIEW_CHECK}" among its required checks: its thread has the commit reviewed`);
	return said.length === 0 ? undefined : said.join("; ");
}
