// Gives each failure that several tickets hit to one thread, passes it on when that thread stops, and tells the others of
// the repair. Each change runs inside the board's own transaction, so of two claims at once the second finds the first.
import { epochNow, invalid, uuidv7 } from "@earendil-works/pi-roam/v1";
import { currentRun, keepFailed, stillFails } from "./checks.ts";
import { FAILURE_MAIL, holdersOf } from "./claims.ts";
import {
	BOARD_NAME,
	type Board,
	type ClaimFailure,
	type FailureClaim,
	type SettleFailure,
	type SharedFailure,
	type Ticket,
} from "./contract.ts";
import { awaitedBy, coveredText, memberOf, ownedBy, repairedText, titleOf, yoursText } from "./failures.ts";
import { isClosed, latestAttempt, log, plain, refused, reopen, resume, touch } from "./project-board.ts";
import { dropUnsent, tell } from "./questions.ts";
import { isAtWork } from "./queue.ts";
import { isFullId, isStalled, lacksDesign } from "./standing.ts";

/** How many repaired ones stay, for a ticket that hits one later on an older base. */
const REPAIRED_MAX = 20;

const wordsOf = (text: string) => text.replace(/\s+/g, " ").trim();
/**
 * Names the files of a ticket's own checkout from its root, so that a failure reads the same in every checkout. Any other
 * path can be what tells two failures apart.
 */
function fromItsRoot(text: string, { worktreePath }: Ticket): string {
	if (worktreePath === null) return text;
	const path = worktreePath.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
	return text.replace(new RegExp(`(?<![\\w.-])${path}(?:[\\\\/]|(?![\\w-]|\\.\\w))`, "g"), "");
}

/** Whether a letter reaches its thread without starting one that a person stopped. */
const hears = ({ execution }: Ticket) => execution === "idle" || isAtWork({ execution });

/**
 * Whether a thread can be sent on now without one more at work than the rules allow. One at work or at rest has its place,
 * and reported work waits for one, which it can do once its turn is over. Whoever waits for an answer gets that first.
 */
const canGoOn = (ticket: Ticket) =>
	hears(ticket) && (ticket.workState === "working" || (ticket.workState === "ready" && !isAtWork(ticket)));

const restsForClaim = (board: Board, ticket: Ticket) => !isAtWork(ticket) && holdersOf(board, ticket).length > 0;
const waitsForPlace = (ticket: Ticket) =>
	!isAtWork(ticket) && (ticket.resumes !== undefined || ticket.restsForRepair === true);

/** Whether a thread still has what it owns. One that rests for a claim may wait for a ticket that waits for this repair. */
const holdsOn = (board: Board, ticket: Ticket) =>
	!restsForClaim(board, ticket) &&
	!isClosed(ticket) &&
	ticket.workState !== "failed" &&
	ticket.workState !== "queued" &&
	ticket.execution !== "archived" &&
	!isStalled(ticket);

const canTake = (board: Board, ticket: Ticket) =>
	!restsForClaim(board, ticket) && canGoOn(ticket) && !isStalled(ticket) && !lacksDesign(ticket);

const addNote = (failure: SharedFailure, note: string) => {
	failure.note = failure.note === undefined ? `- ${note}` : `${failure.note}\n- ${note}`;
};

const mailOf = ({ id }: SharedFailure) => `${FAILURE_MAIL}${id}:`;
/** Writes to a thread how a failure stands, in place of what it was not told yet. */
function write(ticket: Ticket, failure: SharedFailure, text: string) {
	dropUnsent(ticket, mailOf(failure));
	tell(ticket, text, mailOf(failure));
}

/** Sends a thread on with a failure. Reported work, which has that check open, goes on once there is room for it. */
function sendOn(ticket: Ticket, failure: SharedFailure, text: string, said: string) {
	if (ticket.workState === "ready") reopen(ticket);
	write(ticket, failure, text);
	log(ticket, "told", said, BOARD_NAME);
	touch(ticket);
}

/** Corrects a letter that waits for its thread, once another thread has the failure. */
function correct(board: Board, failure: SharedFailure, ticket: Ticket) {
	if (dropUnsent(ticket, mailOf(failure)) && !isClosed(ticket) && memberOf(failure, ticket) !== undefined)
		write(ticket, failure, coveredText(board, failure, ticket));
}

/** Those that could go on with a failure: who passed it on last, else who has a place first, in the order they hit it. */
const nextFor = (board: Board, failure: SharedFailure, not: string | null): Ticket[] =>
	failure.members
		.filter(({ taskId }) => taskId !== not)
		.map(({ taskId }) => board.tasks[taskId]!)
		.filter((ticket) => canTake(board, ticket))
		.sort((a, b) => rankOf(failure, a) - rankOf(failure, b));
const rankOf = (failure: SharedFailure, ticket: Ticket) =>
	(memberOf(failure, ticket)?.passedOn === true ? 2 : 0) +
	(ticket.workState === "ready" || waitsForPlace(ticket) ? 1 : 0);

function passOn(board: Board, failure: SharedFailure) {
	const before = failure.owner;
	const [next] = nextFor(board, failure, before);
	failure.owner = next?.id ?? null;
	if (next !== undefined) delete memberOf(failure, next)!.passedOn;
	const last = failure.members.filter(({ taskId }) => taskId === before);
	failure.members = [...failure.members.filter(({ taskId }) => taskId !== before), ...last];
	const left = before === null ? undefined : board.tasks[before];
	if (left !== undefined) correct(board, failure, left);
	if (next !== undefined)
		sendOn(next, failure, yoursText(failure), `The failure of "${failure.test}" is its to repair now.`);
}

/** Tells each thread of a repair once, as soon as it can go on with it. */
function tellRepaired(board: Board, failure: SharedFailure, { commit }: NonNullable<SharedFailure["fix"]>) {
	for (const member of failure.members) {
		const ticket = board.tasks[member.taskId]!;
		// It reported or asked something before the letter went out.
		if (member.told === commit && ticket.workState !== "working" && dropUnsent(ticket, mailOf(failure)))
			delete member.told;
		if (member.told === commit || !canGoOn(ticket)) continue;
		member.told = commit;
		sendOn(
			ticket,
			failure,
			repairedText(board, failure, ticket),
			`The failure of "${failure.test}" was repaired by ${titleOf(board, failure.owner)}.`,
		);
	}
}

/**
 * Frees the place of each thread that can do nothing until another one's repair, or that stopped before it. One at rest
 * goes on once there is room, when it has no more to wait for or a letter to read. One that stopped has its place again
 * when somebody sets it to work.
 */
function keepPlaces(board: Board, rests: (ticket: Ticket) => boolean): void {
	for (const ticket of Object.values(board.tasks)) {
		const { workState, execution, mail, resumes } = ticket;
		const waits = !isAtWork(ticket) && resumes === undefined && awaitedBy(board, ticket) !== undefined;
		const isIdle = workState === "working" && execution === "idle" && resumes === undefined;
		if (ticket.restsForRepair !== true) {
			const isOver = execution === "archived" || isStalled(ticket);
			if (waits && (isOver || (isIdle && mail.length === 0 && rests(ticket)))) ticket.restsForRepair = true;
		} else if (isIdle && (!waits || mail.some(({ id }) => id.startsWith(FAILURE_MAIL)))) {
			resume(ticket);
			touch(ticket);
		} else if (isAtWork(ticket) || workState !== "working" || resumes !== undefined) delete ticket.restsForRepair;
	}
}

/**
 * Drops who no longer has a failure, passes on what lost its owner, and tells of repairs. `rests`: whether nothing but the
 * board can have a thread go on; left out where that is not known.
 */
export function keepFailures(board: Board, rests: (ticket: Ticket) => boolean = () => false): void {
	const kept: SharedFailure[] = [];
	for (const failure of board.failures ?? []) {
		const owner = failure.owner === null ? undefined : board.tasks[failure.owner];
		failure.members = failure.members.filter((member) => {
			const ticket = board.tasks[member.taskId];
			if (ticket === undefined || isClosed(ticket) || memberOf(failure, ticket) !== member) return false;
			member.checks = member.checks.filter(({ checkId }) => stillFails(ticket, checkId));
			return (failure.fix === undefined && ticket.id === failure.owner) || member.checks.length > 0;
		});
		if (failure.fix === undefined) {
			const isLost = owner !== undefined && !(holdsOn(board, owner) && memberOf(failure, owner) !== undefined);
			if (isLost) {
				const { branch, worktreePath } = owner;
				const place =
					branch === null
						? ""
						: ` What it did is on branch ${branch}${worktreePath ? `, in ${worktreePath}` : ""}.`;
				addNote(failure, `The thread of ${titleOf(board, owner.id)} had it and stopped.${place}`);
			}
			// Who has a place already doesn't wait for an owner without one, unless it passed the failure on itself.
			const isOvertaken =
				owner !== undefined &&
				waitsForPlace(owner) &&
				nextFor(board, failure, owner.id).some((ticket) => rankOf(failure, ticket) === 0);
			if (isLost || isOvertaken || owner === undefined) passOn(board, failure);
			if (failure.members.length === 0) continue;
		} else tellRepaired(board, failure, failure.fix);
		kept.push(failure);
	}
	// One that somebody still has to check stays, however old it is.
	const extra = kept
		.filter(({ fix, members }) => fix !== undefined && members.length === 0)
		.sort((a, b) => a.fix!.at - b.fix!.at)
		.slice(0, -REPAIRED_MAX);
	const failures = kept.filter((failure) => !extra.includes(failure));
	if (failures.length > 0) board.failures = failures;
	else delete board.failures;
	keepPlaces(board, rests);
}

/** Has a ticket's failures name the runs that count now, before its history lets go of those they took the place of. */
export function followRuns({ failures = [] }: Board, ticket: Ticket): void {
	for (const failure of failures)
		for (const check of memberOf(failure, ticket)?.checks ?? [])
			check.checkId = currentRun(ticket, check.checkId)?.id ?? check.checkId;
}

/** Whether `keepFailures` would change something. */
export function isUnkept({ failures = [], tasks }: Board, rests: (ticket: Ticket) => boolean): boolean {
	const resting = Object.values(tasks).flatMap(({ id, restsForRepair }) => (restsForRepair ? [id] : []));
	if (failures.length + resting.length === 0) return false;
	const hit = failures.flatMap(({ owner, members }) => [owner ?? "", ...members.map(({ taskId }) => taskId)]);
	const ids = [...resting, ...hit, ...hit.flatMap((id) => tasks[id]?.dependsOn ?? [])];
	const named = Object.fromEntries(ids.flatMap((id) => (tasks[id] === undefined ? [] : [[id, tasks[id]]])));
	const now = plain({ failures, tasks: named }) as Board;
	keepFailures(now, rests);
	return (
		JSON.stringify(now.failures ?? []) !== JSON.stringify(failures) ||
		Object.values(now.tasks).some(({ id, restsForRepair }) => restsForRepair !== tasks[id]!.restsForRepair)
	);
}

export function claimFailure(
	board: Board,
	ticket: Ticket,
	{ command, test, error, base, sameAs, repairTried, apartFrom = [] }: Omit<ClaimFailure, "taskId">,
): FailureClaim {
	if (!["launching", "working", "needs_you"].includes(ticket.workState))
		throw refused("the ticket is not at work", "errorNotAtWork");
	if (!isFullId(base))
		throw invalid("args", "chief: `base` is a commit's full id, as `git merge-base HEAD <your base>` prints it");
	const known = board.failures ?? [];
	const named = sameAs === undefined ? undefined : known.find(({ id }) => id === sameAs);
	if (sameAs !== undefined && named === undefined)
		throw refused("there is no such failure; claim it without `sameAs`", "errorNoFailure");
	const own = { test: fromItsRoot(test, ticket), error: fromItsRoot(error, ticket) };
	const ofTest = known.filter((each) => wordsOf(each.test) === wordsOf(own.test) && !apartFrom.includes(each.id));
	const same = named ?? ofTest.find((each) => wordsOf(each.error) === wordsOf(own.error) && each.base === base);
	const at = epochNow();
	const checkId = keepFailed(ticket, { command, detail: `${test}: ${error}` }, at);
	touch(ticket);
	if (same === undefined && ofTest.length > 0)
		return { state: "unclear", failure: null, candidates: plain(ofTest), next: UNCLEAR };

	const failure: SharedFailure = same ?? { id: uuidv7(), ...own, base, at, owner: ticket.id, members: [] };
	const mine = memberOf(failure, ticket) ?? { taskId: ticket.id, attemptId: latestAttempt(ticket).id, checks: [] };
	mine.checks = [...mine.checks.filter((each) => each.command !== command), { command, checkId }];
	if (memberOf(failure, ticket) === undefined)
		failure.members = [...failure.members.filter(({ taskId }) => taskId !== ticket.id), mine];
	// A repair that came after the one it tried stands.
	if (failure.fix !== undefined && failure.fix.commit === repairTried) {
		addNote(
			failure,
			`The repair in ${repairTried} by ${titleOf(board, failure.owner)} did not hold in ${titleOf(board, ticket.id)}: ${error}`,
		);
		delete failure.fix;
		failure.owner = ticket.id;
		for (const member of failure.members) {
			delete member.told;
			delete member.passedOn;
			if (member.taskId !== ticket.id) correct(board, failure, board.tasks[member.taskId]!);
		}
	}
	if (failure.fix !== undefined) memberOf(failure, ticket)!.told = failure.fix.commit;
	if (same === undefined) board.failures = [...known, failure];
	keepFailures(board);
	const now = board.failures!.find(({ id }) => id === failure.id)!;
	const [state, next] =
		now.fix !== undefined
			? (["repaired", repairedText(board, now, ticket)] as const)
			: now.owner === ticket.id
				? (["yours", yoursText(now)] as const)
				: (["covered", coveredText(board, now, ticket)] as const);
	const said = {
		yours: "is its to repair",
		covered: `is repaired by ${titleOf(board, now.owner)}`,
		repaired: "was repaired",
	};
	log(ticket, "told", `The failure of "${now.test}" ${said[state]}.`, BOARD_NAME);
	// Its answer tells it.
	dropUnsent(ticket, mailOf(now));
	return { state, failure: plain(now), candidates: [], next };
}

const UNCLEAR =
	"This test fails for another ticket too, and it is not certain that it is the same failure. Your failed check is open on your ticket, and nothing else was recorded. Compare your error with those in `candidates`. The same cause: call again with its `id` as `sameAs`. Another cause: call again with all of their `id`s as `apartFrom`.";

/** `isOwn`: its own thread says so, not Chief or a person. */
export function settleFailure(
	board: Board,
	ticket: Ticket,
	{ failureId, outcome, commit, note }: Omit<SettleFailure, "taskId">,
	isOwn: boolean,
): SharedFailure | null {
	const failure = board.failures?.find(({ id }) => id === failureId);
	if (failure === undefined || failure.fix !== undefined)
		throw refused("there is no such failure to settle", "errorNoFailure");
	if (!ownedBy(board, ticket).includes(failure))
		throw refused(
			`the failure went to ${titleOf(board, failure.owner)}, so leave it to that thread`,
			"errorNotOwner",
		);
	const title = titleOf(board, ticket.id);
	if (outcome === "repaired") {
		if (commit === undefined || !isFullId(commit))
			throw invalid("args", "chief: `repaired` needs the `commit` of the repair, as its full id");
		failure.fix = { commit, at: epochNow() };
		addNote(failure, `${title}: ${note}`);
		const own = memberOf(failure, ticket);
		if (own !== undefined) own.told = commit;
		log(ticket, "told", `It repaired the failure of "${failure.test}": ${note}`, BOARD_NAME);
	} else {
		const isOwnChange = outcome === "own_change";
		if (!isOwnChange && nextFor(board, failure, ticket.id).length === 0)
			throw refused("no other thread that hit this failure can go on with it now", "errorNobodyElse");
		addNote(
			failure,
			isOwnChange
				? `${title} found that its own change caused it there, and that it passes on ${failure.base}: ${note}`
				: `${title}: ${note}`,
		);
		if (isOwnChange) failure.members = failure.members.filter(({ taskId }) => taskId !== ticket.id);
		else {
			const own = memberOf(failure, ticket);
			if (own !== undefined) own.passedOn = true;
		}
		passOn(board, failure);
		if (!isOwn && hears(ticket))
			write(
				ticket,
				failure,
				`Another thread has the failure of "${failure.test}" (\`${failure.id}\`) now, so stop repairing it. ${coveredText(board, failure, ticket)}`,
			);
	}
	touch(ticket);
	keepFailures(board);
	return board.failures?.find(({ id }) => id === failureId) ?? null;
}
