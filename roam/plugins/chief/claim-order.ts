// Puts tickets with one claim in order, and passes a claim on once the ticket before is closed. Edits of the board only.
import { epochNow, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { StoredBoard } from "./board-document.ts";
import {
	askedOf,
	CLAIM_CALL,
	CLAIM_MAIL,
	claimLines,
	claimsInForce,
	claimText,
	GIVE_UP,
	holdersOf,
	isOfClaim,
	keyOf,
	sharedWith,
	undecidedOf,
	unsettledBy,
} from "./claims.ts";
import {
	BOARD_NAME,
	type Board,
	type ClaimState,
	type ReportStatus,
	type Ticket,
	type TicketQuestion,
} from "./contract.ts";
import { isClosed, log, plain, refused, resume, tellOf, touch } from "./project-board.ts";
import { dropUnsent, tell } from "./questions.ts";
import { isNotStarted, wouldCycle } from "./queue.ts";
import { openQuestions } from "./standing.ts";

/** Each claim once; `undefined`: none. */
export function namesOf(claims: readonly string[] = []): Ticket["claims"] {
	const named = new Map<string, string>();
	for (const claim of claims)
		if (keyOf(claim) !== "" && !named.has(keyOf(claim))) named.set(keyOf(claim), claim.trim());
	return named.size === 0 ? undefined : [...named.values()];
}

const waitFor = (ticket: Ticket, id: string) => {
	ticket.dependsOn = [...(ticket.dependsOn ?? []), id];
};
function waitNoMore(ticket: Ticket, id: string): void {
	const left = ticket.dependsOn?.filter((each) => each !== id) ?? [];
	if (left.length === 0) delete ticket.dependsOn;
	else ticket.dependsOn = left;
}

/**
 * Has one of each two open tickets with one claim wait on the other. The one with a thread goes first, else the one that
 * was there first. `waitedOn`: what `ticket` waited on until someone said otherwise; it then goes before the queued ones
 * that were taken off. `added`: what `ticket` claims only now. `behind`: those that wait for it again.
 */
export function orderClaims(
	board: Pick<Board, "tasks">,
	ticket: Ticket,
	{
		waitedOn,
		added = [],
		behind = [],
	}: {
		readonly waitedOn?: readonly string[];
		readonly added?: readonly string[];
		readonly behind?: readonly string[];
	} = {},
): void {
	const isStarted = !isNotStarted(ticket);
	for (const other of Object.values(board.tasks)) {
		const shared = sharedWith(ticket, other);
		if (other === ticket || other.id === ticket.id || isClosed(other) || shared.length === 0) continue;
		const isBefore = wouldCycle(board, ticket.id, other.id);
		const isAfter = wouldCycle(board, other.id, ticket.id);
		const isOtherStarted = !isNotStarted(other);
		if (
			isBefore &&
			!behind.includes(other.id) &&
			isStarted &&
			isOtherStarted &&
			shared.some((claim) => added.includes(claim))
		)
			throw refused(
				`"${other.title}" (${other.id}) changes ${shared.join(", ")} already and waits for this ticket, so neither could go on. One ticket has to make both changes: report \`blocked\` to Chief and say so`,
				"errorClaimCycle",
			);
		const goesFirst = isBefore || (!isAfter && !isOtherStarted && (isStarted || waitedOn !== undefined));
		const [first, later] = goesFirst ? [ticket, other] : [other, ticket];
		if (later.dependsOn?.includes(first.id)) continue;
		if (later === ticket && waitedOn?.includes(other.id))
			throw refused(
				`"${other.title}" (${other.id}) changes ${shared.join(", ")} first; change \`claims\` where they don't change the same thing`,
				"errorClaimed",
			);
		if (later === ticket && ticket.workState === "ready")
			throw refused(
				`its work is reported, and "${other.title}" (${other.id}) changes ${shared.join(", ")} already`,
				"errorClaimHeld",
			);
		waitFor(later, first.id);
		if (later === other) touch(other);
	}
}

/**
 * What `ticket` claims from now on. Threads that waited only for what it gives up go on. `tells`: its own thread did not
 * ask, so it hears where it has to wait now. `again`: those that wait for it again.
 */
export function setClaims(
	board: StoredBoard,
	ticket: Ticket,
	claims: readonly string[] | undefined,
	{
		waitedOn,
		tells = false,
		again = [],
	}: {
		readonly waitedOn?: readonly string[];
		readonly tells?: boolean;
		readonly again?: readonly string[];
	} = {},
): void {
	const before = { claims: ticket.claims };
	const held = holdersOf(board, ticket).map(({ id }) => id);
	const behind = Object.values(board.tasks).filter((other) =>
		holdersOf(board, other).some(({ id }) => id === ticket.id),
	);
	const now = namesOf(claims);
	if (now === undefined) delete ticket.claims;
	else ticket.claims = now;
	// A started ticket waits on an open one for a claim alone.
	for (const id of held) if (sharedWith(ticket, board.tasks[id]!).length === 0) waitNoMore(ticket, id);
	const wasAsked = openQuestions(ticket).length > 0;
	// What was left to it of a cancelled ticket goes to the next in line, and comes back to it with the claim.
	for (const claim of before.claims ?? []) {
		if (sharedWith(ticket, { claims: [claim] }).length > 0) continue;
		const heirs = behind.filter((other) => sharedWith(other, { claims: [claim] }).length > 0);
		if (ticket.childSession !== null) heirs.push(ticket);
		for (const id of askedOf(ticket, claim))
			for (const heir of heirs) if (heir.dependsOn?.includes(id) !== true) waitFor(heir, id);
	}
	ticket.questions = ticket.questions.filter(
		(asked) =>
			!isOfClaim(asked) || asked.answer !== undefined || sharedWith(ticket, { claims: [asked.claim!] }).length > 0,
	);
	if (wasAsked && openQuestions(ticket).length === 0) resume(ticket);
	for (const other of behind) {
		const isAsked = askWho(board, other);
		if (sharedWith(other, ticket).length > 0) continue;
		waitNoMore(other, ticket.id);
		if (!isAsked) goOn(board, other, `"${ticket.title}" no longer changes it.`);
	}
	const known = new Set(before.claims?.map(keyOf));
	const added = (now ?? []).filter((claim) => !known.has(keyOf(claim)));
	orderClaims(board, ticket, { added, behind: again, ...(waitedOn === undefined ? {} : { waitedOn }) });
	const late = landedSince(board, ticket, added);
	for (const id of late) waitFor(ticket, id);
	askWho(board, ticket);
	if (!tells || isNotStarted(ticket)) return;
	const holders = holdersOf(board, ticket);
	if (held.length > 0 && holders.length === 0) goOn(board, ticket, "Chief changed what your ticket claims.");
	else if (late.length > 0 || holders.some(({ id }) => !held.includes(id)))
		tellOfClaims(board, ticket, "Chief changed what your ticket claims.");
}

/**
 * The tickets that shipped a change of what `ticket` claims only now, after its branch was made. Nobody waited for them,
 * so its thread hears of them here. They stay in `dependsOn`, from which its instructions name them.
 */
function landedSince({ tasks }: Pick<Board, "tasks">, ticket: Ticket, added: readonly string[]): string[] {
	const startedAt = isNotStarted(ticket) ? undefined : ticket.attempts[0]?.startedAt;
	if (startedAt === undefined) return [];
	return Object.values(tasks)
		.filter(
			(other) =>
				other.workState === "resolved" &&
				(other.shipped?.how === "pull" ||
					(other.shipped?.how === "merge" && other.shipped.takenBack === undefined)) &&
				other.shipped.at >= startedAt &&
				other.baseBranch === ticket.baseBranch &&
				ticket.dependsOn?.includes(other.id) !== true &&
				sharedWith({ claims: [...added] }, other).length > 0,
		)
		.sort((a, b) => a.shipped!.at - b.shipped!.at)
		.map(({ id }) => id);
}

/** Only the newest word on its claims counts, so one that was not sent yet goes. */
function tellOfClaims(board: StoredBoard, ticket: Ticket, why: string): void {
	dropUnsent(ticket, CLAIM_MAIL);
	tell(ticket, `${why} ${claimText(board, ticket)}`, CLAIM_MAIL);
}

/** Has a thread that nobody is before any more go on with what it claimed. */
function goOn(board: StoredBoard, ticket: Ticket, why: string): void {
	if (holdersOf(board, ticket).length > 0) return;
	// One that is launched, or that failed and Chief starts again, has the same in its instructions.
	if (ticket.workState !== "working" && ticket.workState !== "needs_you") return;
	tellOfClaims(board, ticket, why);
	log(ticket, "told", `${why} ${claimText(board, ticket).split("\n")[0]}`, BOARD_NAME);
	resume(ticket);
	touch(ticket);
}

const GO_ON = [
	{ label: "Change it here", detail: "This ticket makes the change that its own work needs." },
	{ label: GIVE_UP, detail: "Another ticket makes the change. Pi takes the claim off this one, which does the rest." },
] as const;

/**
 * Asks Chief who makes the change of each cancelled ticket that `ticket` is next to answer for. The open question is what
 * is left of it: it holds up `done` until it is answered. Whether anything was asked.
 */
function askWho(board: StoredBoard, ticket: Ticket): boolean {
	const unsettled = unsettledBy(board, ticket);
	for (const { cancelled, claim } of unsettled) {
		const question = `"${cancelled.title}" was to change ${claim} before this ticket, and was cancelled. Does this ticket change it now?`;
		ticket.questions.push(
			plain({
				id: uuidv7(),
				waitsFor: "chief" as const,
				question,
				options: GO_ON.map((option) => ({ ...option })),
				// As one of a call, it stays when the thread reports.
				call: `${CLAIM_CALL}${cancelled.id}`,
				claim,
				at: epochNow(),
			}),
		);
		log(ticket, "asked", question, BOARD_NAME);
		// Until each claim of it was asked about, the ticket stays named as one that this one waited on.
		if (sharedWith(ticket, cancelled).every((each) => askedOf(ticket, each).includes(cancelled.id)))
			waitNoMore(ticket, cancelled.id);
	}
	if (unsettled.length === 0) return false;
	// One without a thread yet, or whose thread failed, is asked about once it runs.
	if (ticket.workState === "working") Object.assign(ticket, { workState: "needs_you", stalledNudges: 0 });
	tellOf(board, ticket);
	touch(ticket);
	return true;
}

/**
 * Passes on what a closed ticket claimed. A ticket without a thread keeps what it waits on, as with any other
 * prerequisite.
 */
export function freeClaims(board: StoredBoard, closed: Ticket): void {
	for (const ticket of Object.values(board.tasks)) {
		if (isClosed(ticket) || isNotStarted(ticket) || !ticket.dependsOn?.includes(closed.id)) continue;
		if (sharedWith(ticket, closed).length === 0) continue;
		const isAsked = askWho(board, ticket);
		if (closed.workState === "cancelled" && (isAsked || ticket.dependsOn?.includes(closed.id) !== true)) continue;
		const { shipped } = closed;
		// The thread is to merge all of it, so nothing up to there is news.
		if (shipped?.how === "merge" && closed.baseBranch === ticket.baseBranch && holdersOf(board, ticket).length === 0)
			board.baseTold = { ...board.baseTold, [ticket.id]: { commit: shipped.commit } };
		goOn(board, ticket, `"${closed.title}" is ${closed.workState === "cancelled" ? "cancelled" : "done"}.`);
	}
}

/** Whether the answer to `asked` had its ticket give up the claim. */
export const gaveUp = (asked: TicketQuestion | undefined): boolean =>
	asked !== undefined && isOfClaim(asked) && asked.answer?.choice === GIVE_UP;

/** Takes the claim off a ticket whose question was answered so, and nothing else. */
export function applyAnswer(board: StoredBoard, ticket: Ticket, questionId: string): void {
	const asked = ticket.questions.find(({ id }) => id === questionId);
	if (!gaveUp(asked)) return;
	setClaims(
		board,
		ticket,
		ticket.claims?.filter((claim) => keyOf(claim) !== keyOf(asked!.claim!)),
	);
}

/**
 * Gives a claim back whose loss was undone, with its question open again. Those that were asked in its place, and not
 * answered, wait for it again. One that was told to make the change goes first; where that one waits for this ticket too,
 * it is refused.
 */
export function claimAgain(board: StoredBoard, ticket: Ticket, questionId: string): void {
	const { claim, call } = ticket.questions.find(({ id }) => id === questionId)!;
	const isAbout = (asked: TicketQuestion) =>
		isOfClaim(asked) && asked.answer === undefined && keyOf(asked.claim!) === keyOf(claim!);
	ticket.questions = ticket.questions.filter(
		(asked) => asked.id === questionId || asked.call !== call || !isAbout(asked),
	);
	const again: string[] = [];
	for (const other of Object.values(board.tasks)) {
		if (other.id === ticket.id || isClosed(other) || !other.questions.some(isAbout)) continue;
		if (wouldCycle(board, other.id, ticket.id)) continue;
		for (const id of askedOf({ questions: other.questions.filter(isAbout) }, claim!))
			if (other.dependsOn?.includes(id) !== true) waitFor(other, id);
		other.questions = other.questions.filter((asked) => !isAbout(asked));
		if (other.dependsOn?.includes(ticket.id) !== true) waitFor(other, ticket.id);
		if (other.workState === "needs_you" && openQuestions(other).length === 0) other.workState = "working";
		again.push(other.id);
		touch(other);
	}
	setClaims(board, ticket, [...(ticket.claims ?? []), claim!], { again });
}

/** Refuses finished work of a ticket while another one is to change what it claims first. */
export function checkClaims(board: Pick<Board, "tasks">, ticket: Ticket, status: ReportStatus): void {
	if (status !== "done") return;
	const undecided = undecidedOf(ticket);
	if (undecided.length > 0)
		throw refused(
			`Chief has yet to say who changes ${undecided.join(", ")}, since the ticket before was cancelled. End your turn and wait for the answer, or give up the claim if your work changes nothing of it`,
			"errorClaimHeld",
		);
	const [holder] = holdersOf(board, ticket);
	if (holder === undefined) return;
	throw refused(
		`"${holder.title}" (${holder.id}) changes ${sharedWith(ticket, holder).join(", ")} first. End your turn and wait for the message that it is your turn, or give up the claim if your work changes nothing of it`,
		"errorClaimHeld",
	);
}

export function claimState(board: Pick<Board, "tasks">, ticket: Ticket): ClaimState {
	const holders = holdersOf(board, ticket);
	const waits = (ticket.claims ?? []).flatMap((claim) =>
		holders
			.filter((other) => sharedWith(other, { claims: [claim] }).length > 0)
			.map(({ id, title }) => ({ claim, taskId: id, title })),
	);
	const notYet = new Set([...waits.map(({ claim }) => claim), ...undecidedOf(ticket)]);
	return {
		yours: (ticket.claims ?? []).filter((claim) => !notYet.has(claim)),
		waits,
		said: claimLines(board, ticket),
		others: claimsInForce(board).flatMap(({ claim, tickets }) =>
			tickets.filter(({ id }) => id !== ticket.id).map(({ id, title }) => ({ claim, taskId: id, title })),
		),
	};
}
