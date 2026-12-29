// What only one open ticket changes at a time, by name: a stored data format, or code that two tickets would rewrite.
// Of two tickets with one claim the later has the earlier in its `dependsOn`, set by `claim-order.ts`. Pure, for every facet.
import type { Board, Ticket, TicketQuestion } from "./contract.ts";
import { isAtWork, isNotStarted } from "./queue.ts";

type Tasks = Pick<Board, "tasks">;

/** What a claim is compared by, since the same name is not always written alike. */
export const keyOf = (claim: string) =>
	claim
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

/** The claims of `ticket` that `other` has too. */
export function sharedWith({ claims = [] }: Pick<Ticket, "claims">, other: Pick<Ticket, "claims">): string[] {
	const theirs = new Set(other.claims?.map(keyOf));
	return claims.filter((claim) => theirs.has(keyOf(claim)));
}

const isOpen = ({ workState }: Ticket) => workState !== "resolved" && workState !== "cancelled";

const waitedOn = ({ tasks }: Tasks, ticket: Ticket): Ticket[] =>
	(ticket.dependsOn ?? []).flatMap((id) => {
		const other = tasks[id];
		return other !== undefined && sharedWith(ticket, other).length > 0 ? [other] : [];
	});

/** The open tickets that change something first which a ticket with a thread claims too. */
export const holdersOf = (board: Tasks, ticket: Ticket): Ticket[] =>
	isNotStarted(ticket) || !isOpen(ticket) ? [] : waitedOn(board, ticket).filter(isOpen);

/**
 * Its thread did all it can and rests until another ticket is closed or repaired a failure, or until there is room for it
 * to go on.
 */
export const isParked = (board: Tasks, ticket: Ticket): boolean =>
	ticket.workState === "working" &&
	!isAtWork(ticket) &&
	(ticket.resumes !== undefined ||
		ticket.restsForRepair === true ||
		(ticket.execution === "idle" && holdersOf(board, ticket).length > 0));

/**
 * Whether it is one of the threads that the rules limit. One that is asked about a claim can still be in a turn. A
 * deployment has a place of its own.
 */
export const takesPlace = (board: Tasks, ticket: Ticket): boolean =>
	ticket.deploy === undefined &&
	(ticket.workState === "launching" ||
		(ticket.workState === "working" && !isParked(board, ticket)) ||
		(ticket.workState === "needs_you" && isAtWork(ticket) && ticket.questions.some(isOfClaim)));

/**
 * Those that go on once there is room, the first one first. Another ticket can have come before one of them since it was
 * its turn: that one rests on, unless someone's answer is to wake it or something else did already.
 */
export const resumingIn = (board: Tasks): Ticket[] =>
	Object.values(board.tasks)
		.filter(
			(ticket) =>
				ticket.workState === "working" &&
				ticket.resumes !== undefined &&
				(isAtWork(ticket) ||
					holdersOf(board, ticket).length === 0 ||
					ticket.mail.some(({ id }) => id.startsWith(ANSWER_MAIL))),
		)
		.sort((a, b) => a.resumes! - b.resumes!);

/** The start of the id of a letter with what someone answered. All other letters are notices of the board's own. */
export const ANSWER_MAIL = "chief-answer:";
/** The start of the id of a letter on a failure that several tickets hit. */
export const FAILURE_MAIL = "chief-failure:";
/**
 * What of its mail can go out now. No notice wakes a thread that rests for a claim or a repair, whatever it tells of: it comes along
 * once the thread goes on. An answer is meant to wake it. A letter on a shared failure waits while the thread doesn't
 * work, and comes after the answer to what it asked.
 */
export function mailToSend(board: Tasks, ticket: Ticket): Ticket["mail"] {
	if (holdsMail(ticket)) return [];
	// One that is asked something meanwhile rests all the same.
	const rests =
		ticket.execution === "idle" &&
		(ticket.restsForRepair === true ||
			holdersOf(board, ticket).length > 0 ||
			ticket.questions.some((asked) => isOfClaim(asked) && asked.answer === undefined));
	const isAnswer = ({ id }: Ticket["mail"][number]) => id.startsWith(ANSWER_MAIL);
	if (rests) return ticket.mail.filter(isAnswer);
	if (ticket.workState === "working" && !ticket.mail.some(isAnswer)) return ticket.mail;
	return ticket.mail.filter(({ id }) => !id.startsWith(FAILURE_MAIL));
}

/**
 * Its thread hears nothing until it is there, and until there is room for it. That of a failed deployment, which let go of
 * its target, hears nothing until it is put to work again.
 */
const holdsMail = (ticket: Ticket): boolean =>
	ticket.childSession === null ||
	ticket.workState === "launching" ||
	(ticket.deploy !== undefined && ticket.workState === "failed") ||
	(ticket.resumes !== undefined && !isAtWork(ticket));

/** The `call` of the question that Chief gets where the ticket before was cancelled. */
export const CLAIM_CALL = "chief-claim:";
export const isOfClaim = ({ call }: Pick<TicketQuestion, "call">) => call?.startsWith(CLAIM_CALL) === true;
const isSame = (one: string | undefined, other: string) => one !== undefined && keyOf(one) === keyOf(other);

/** The claims of `ticket` that Chief has yet to give to someone, since the ticket before was cancelled. */
export const undecidedOf = (ticket: Ticket): string[] =>
	(ticket.claims ?? []).filter((claim) =>
		ticket.questions.some((asked) => isOfClaim(asked) && asked.answer === undefined && isSame(asked.claim, claim)),
	);

/** The answer that has a ticket give up the claim it was asked about. */
export const GIVE_UP = "Give up the claim";

/** The cancelled tickets whose change of `claim` Chief was asked about on this ticket. */
export const askedOf = ({ questions }: Pick<Ticket, "questions">, claim: string): string[] =>
	questions.flatMap((asked) =>
		isOfClaim(asked) && isSame(asked.claim, claim) ? [asked.call!.slice(CLAIM_CALL.length)] : [],
	);

/**
 * Each claim of a cancelled ticket that `ticket` is next to answer for, and that Chief was not asked about yet. Where a
 * ticket between them took that claim over, its end says what came of it.
 */
export function unsettledBy(board: Tasks, ticket: Ticket): { readonly cancelled: Ticket; readonly claim: string }[] {
	const holders = holdersOf(board, ticket);
	const before =
		isNotStarted(ticket) || !isOpen(ticket) ? [] : waitedOn(board, ticket).filter((each) => !isOpen(each));
	// One that gave the claim up is asked again if it claims the same once more.
	const standing = { questions: ticket.questions.filter(({ answer }) => answer?.choice !== GIVE_UP) };
	return before
		.filter(({ workState }) => workState === "cancelled")
		.flatMap((cancelled) =>
			sharedWith(ticket, cancelled).flatMap((claim) => {
				const has = (other: Ticket) => sharedWith(other, { claims: [claim] }).length > 0;
				const tookOver = (other: Ticket) =>
					has(other) &&
					(other.dependsOn?.includes(cancelled.id) === true || askedOf(other, claim).includes(cancelled.id));
				const isSettled =
					holders.some(has) || before.some(tookOver) || askedOf(standing, claim).includes(cancelled.id);
				return isSettled ? [] : [{ cancelled, claim }];
			}),
		);
}

/** What came of the tickets that had a claim before, for the one whose turn it is. */
function landed(board: Tasks, ticket: Ticket, claim: string): string {
	const before = waitedOn(board, ticket).filter(
		(other) => !isOpen(other) && sharedWith(other, { claims: [claim] }).length > 0,
	);
	return before
		.map(({ title, shipped, branch, workState, resolvedReason }) => {
			if (shipped?.how === "merge" && shipped.takenBack === undefined)
				return ` "${title}" changed it in ${shipped.commit} on \`${shipped.base}\`: have that commit in your branch before you change it, and build on what it made. A new version or migration comes after its newest one.`;
			if (shipped?.how === "pull")
				return ` "${title}" changed it in a pull request that may not be merged yet, ${shipped.url}: have its branch \`${branch}\` in yours before you change it, and build on what it made. Your work goes out as a pull request too.`;
			const how = workState === "cancelled" ? "was cancelled" : "was closed";
			return ` "${title}" ${how}, and nothing of it is on the base${resolvedReason === undefined ? "" : ` (${resolvedReason})`}.`;
		})
		.join("");
}

/** Where each claim of a ticket with a thread stands, for that thread. */
export function claimLines(board: Tasks, ticket: Ticket): string[] {
	const undecided = undecidedOf(ticket);
	return (ticket.claims ?? []).map((claim) => {
		const has = (other: Ticket) => sharedWith(other, { claims: [claim] }).length > 0;
		const holders = holdersOf(board, ticket).filter(has);
		if (holders.length > 0)
			return `"${claim}": ${holders.map(({ id, title }) => `"${title}" (\`${id}\`)`).join(", then ")} changes it first. Leave it as it is on the base, also what you changed of it already, and do the rest of your ticket. Then end your turn without a report: a message comes once it is your turn.`;
		if (undecided.includes(claim))
			return `"${claim}": the ticket that was to change it first was cancelled. Leave it as it is until Chief's answer comes as a message.`;
		const behind = Object.values(board.tasks).filter(
			(other) => isOpen(other) && has(other) && other.dependsOn?.includes(ticket.id),
		);
		const waiting =
			behind.length === 0
				? ""
				: ` ${behind.map(({ title }) => `"${title}"`).join(", ")} waits for your result. Do only your own ticket's part of it.`;
		return `"${claim}": yours to change now.${landed(board, ticket, claim)}${waiting}`;
	});
}

/** The start of the id of a letter that says how the claims stand. */
export const CLAIM_MAIL = "chief-claims:";
/** How its claims stand at this moment, as the thread hears it. */
export function claimText(board: Tasks, ticket: Ticket): string {
	const lines = claimLines(board, ticket);
	if (lines.length === 0) return "Your ticket claims nothing now.";
	const isItsTurn = holdersOf(board, ticket).length === 0 && undecidedOf(ticket).length === 0;
	const turn = isItsTurn ? "It is your turn to change what you claimed." : "This is how what you claimed stands now.";
	return `${turn}\n${lines.map((line) => `- ${line}`).join("\n")}`;
}

/** Each claim of the open tickets, with those that have it in the order in which they change it. */
export function claimsInForce({ tasks }: Tasks): { readonly claim: string; readonly tickets: readonly Ticket[] }[] {
	const found = new Map<string, { claim: string; tickets: Ticket[] }>();
	for (const ticket of Object.values(tasks).filter(isOpen))
		for (const claim of ticket.claims ?? []) {
			const known = found.get(keyOf(claim));
			if (known === undefined) found.set(keyOf(claim), { claim, tickets: [ticket] });
			else known.tickets.push(ticket);
		}
	return [...found.values()].map(({ claim, tickets }) => {
		const before = ({ dependsOn = [] }: Ticket) => tickets.filter(({ id }) => dependsOn.includes(id)).length;
		return { claim, tickets: tickets.toSorted((a, b) => before(a) - before(b)) };
	});
}
