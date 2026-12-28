// The questions of a ticket's thread: whose answer each waits for, and what the thread is still to hear. Each has an id,
// so an answer never reaches another one. Edits of the board only; `reconcile.ts` sends the `mail`.
import { isDeepStrictEqual } from "node:util";
import { type EpochMs, epochNow, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { AskedInCall, Board, CallState, DecisionAnswer, Ticket, TicketQuestion } from "./contract.ts";
import { holdDesign, latestAttempt, log, plain, putToWork, refused, tellOf } from "./project-board.ts";
import { isOpen, isUndecided, openQuestions } from "./standing.ts";

const answerMail = ({ id }: TicketQuestion, { at }: DecisionAnswer) => `chief-answer:${id}:${at}`;

/** The letter that takes back the answer of letter `id`. */
export const undoId = (id: string) => `${id}:undo`;

/** What tells the question from another of the same words: what it is about, and what the choice stood for. */
function aboutOf({ questionDetail, prototype, options = [], answer }: TicketQuestion): string[] {
	const chosen = options.filter(({ label }) => label === answer!.choice);
	const optionsAsked = options.map(({ label, detail }) => (detail === undefined ? label : `${label} (${detail})`));
	return [
		...(questionDetail === undefined ? [] : [`About: ${questionDetail}`]),
		...(prototype === undefined ? [] : [`Prototype: ${prototype}`]),
		// Reports from before version 7 could give two options one label.
		...(chosen.length > 1
			? [
					`Several options are called "${answer!.choice}", and the choice does not say which. Unless the words with it do, it approves none of them: ask again, with a label of its own for each.`,
				]
			: []),
		...(chosen.length === 1
			? chosen.flatMap(({ label, detail }) => (detail === undefined ? [] : [`What "${label}" said: ${detail}`]))
			: optionsAsked.length === 0
				? []
				: [`Its options: ${optionsAsked.join("; ")}`]),
	];
}

/** Which question, and which of the answers it got: the same one given again is another. */
const namesOf = ({ id, answer }: TicketQuestion) => [
	`Its \`questionId\`: ${id}`,
	...(answer!.decisionId === "" ? [] : [`The answer's \`decisionId\`: ${answer!.decisionId}`]),
];

const DESIGN_CHOSEN =
	"This approves the design, so build it now. It is no yes to ship: report the finished work as your instructions say.";
const DESIGN_STILL_OPEN =
	"This approves that design. Another design of this ticket still waits for its choice, so build nothing yet.";
const NO_DESIGN_YET =
	"This chooses no direction, so nothing is built yet. Show another round, and ask for the choice again.";

const wordsOf = ({ choice, customText }: DecisionAnswer) => [choice, customText].filter(Boolean).join(": ");

/** All the thread hears: which question, about what, and who decided. */
function answerText(ticket: Ticket, asked: TicketQuestion): string {
	const { choice, customText, by, byPerson } = asked.answer!;
	return [
		`Question: ${asked.question}`,
		...(choice === "" ? [] : [`Answer: ${choice}`]),
		...(customText === undefined ? [] : [`In their words: ${customText}`]),
		...aboutOf(asked),
		...namesOf(asked),
		byPerson
			? `Decided by ${by}, a person.`
			: `Decided by ${by}, an agent. No person gave this answer, so it approves no destructive, costly or risky step.`,
		...(asked.prototype === undefined
			? []
			: [choice === "" ? NO_DESIGN_YET : ticket.questions.some(isUndecided) ? DESIGN_STILL_OPEN : DESIGN_CHOSEN]),
	].join("\n");
}

const takenBackText = (asked: TicketQuestion) =>
	[
		`The answer "${wordsOf(asked.answer!)}" to "${asked.question}" was taken back. Do not act on it, and wait for a new answer. This is about that question only:`,
		...aboutOf(asked),
		...namesOf(asked),
	].join("\n");

function answeredIn(ticket: Ticket, id: string): TicketQuestion {
	const asked = ticket.questions.find((each) => each.id === id);
	if (asked === undefined || !isOpen(asked)) throw refused("this question waits for no answer", "errorNotWaiting");
	return asked;
}

/**
 * A choice of a direction, or a wish for others, says nothing of the directions that come after it. `of`: the prototype
 * with a new round, since a ticket can have several; left out: all of them.
 */
function forgetDirections(ticket: Ticket, of?: TicketQuestion["prototype"]): void {
	if (ticket.answers !== undefined)
		ticket.answers = ticket.answers.filter(
			({ prototype }) => prototype === undefined || (of !== undefined && prototype !== of),
		);
}

/**
 * What stays when the thread reports again: what the person was shown, untold answers, what a call asked, and a design
 * nobody chose yet. A new round of directions is what they asked for, and takes the place of the same widget's last one.
 */
export function keepAsked(ticket: Ticket, round?: Pick<TicketQuestion, "prototype" | "version">): void {
	if (round?.prototype !== undefined) forgetDirections(ticket, round.prototype);
	ticket.questions = ticket.questions.filter((asked) => {
		const { call, answer, waitsFor, prototype, version } = asked;
		if (round !== undefined && isUndecided(asked))
			return answer === undefined && (prototype !== round.prototype || version === round.version);
		if (isUndecided(asked)) return true;
		return call !== undefined || (answer === undefined ? waitsFor === "person" : answer.told !== true);
	});
}

/**
 * The question of the ticket's new report. One the person has already is not asked twice, and it is the same one only
 * if all they read is the same. An approval has the report's outcome and commit too: they say what the yes is for.
 * Between a prototype's directions the person chooses, and nothing recommends one.
 */
export function askInReport(ticket: Ticket, approval: boolean, at: EpochMs, version?: number): void {
	const { question, outcome, options, recommendedOption, reason, holdsUp, commit, prototype, ...report } =
		ticket.latestReport!;
	const about = [
		report.questionDetail,
		...(approval ? [question === undefined ? undefined : outcome, commit && `Commit: ${commit}`] : []),
	].filter(Boolean);
	const questionDetail = about.length === 0 ? undefined : about.join("\n\n");
	const asked = plain({
		question: question ?? outcome,
		questionDetail,
		holdsUp,
		...(prototype === undefined
			? { options, recommendedOption, reason }
			: { prototype, version, options: options?.map(({ recommended: _recommended, ...option }) => option) }),
	});
	const same = openQuestions(ticket).find(
		({ id: _id, waitsFor: _waitsFor, at: _at, ...each }) =>
			each.call === undefined && isDeepStrictEqual(plain(each), asked),
	);
	// Its pictures are the new report's.
	if (same !== undefined) same.at = at;
	else
		ticket.questions.push({
			...asked,
			id: uuidv7(),
			waitsFor: approval || prototype !== undefined ? "person" : "chief",
			at,
		});
}

/** Where the questions of `call` stand; `undefined`: they were not asked yet. */
export function callState({ questions, mail }: Ticket, call: string): CallState | undefined {
	const group = questions.filter((each) => each.call === call);
	if (group.length === 0) return undefined;
	const isTold = (asked: TicketQuestion) =>
		asked.answer?.told === true && !mail.some(({ id }) => id === answerMail(asked, asked.answer!));
	return group.every(isTold) ? "told" : "waits";
}

/** Asks the questions of a call, once however often it is run again. */
export function inCall(
	board: Board,
	ticket: Ticket,
	{ call, conversation, from, approval, questions }: AskedInCall,
): CallState {
	const known = callState(ticket, call);
	if (known !== undefined) return known;
	const at = epochNow();
	const waitsFor = approval === true ? "person" : "chief";
	for (const asked of questions)
		ticket.questions.push(plain({ ...asked, id: uuidv7(), waitsFor, call, conversation, from, at }));
	for (const { question } of questions) log(ticket, "asked", question, from);
	ticket.workState = "needs_you";
	ticket.stalledNudges = 0;
	delete ticket.review;
	delete ticket.shipProblem;
	tellOf(board, ticket);
	return "waits";
}

export function answer(
	ticket: Ticket,
	id: string,
	given: Pick<DecisionAnswer, "choice" | "customText" | "by" | "byPerson">,
	/** The newest version of its prototype. A question that names none was asked before version 8: see `showAgain`. */
	newest?: number,
): void {
	const asked = answeredIn(ticket, id);
	if (asked.waitsFor === "person" && !given.byPerson)
		throw refused("only the person answers this question, on its card", "errorPersons");
	const { prototype, version, options = [] } = asked;
	const isDesign = prototype !== undefined && given.choice !== "";
	if (isDesign && !options.some(({ label }) => label === given.choice))
		throw refused("the prototype has no such direction", "errorNoDirection");
	if (isDesign && (version === undefined || version !== newest))
		throw refused("the prototype changed since it was shown", "errorPrototypeChanged");
	const at = epochNow();
	const decisionId = uuidv7();
	asked.answer = plain({ ...given, at, decisionId });
	if (isDesign) {
		const { byPerson: _byPerson, ...chosen } = given;
		ticket.designChoice = plain({ ...chosen, at, questionId: id, prototype, version });
	}
	ticket.mail.push(
		plain({ id: answerMail(asked, asked.answer), conversation: asked.conversation, text: answerText(ticket, asked) }),
	);
	log(ticket, "answered", wordsOf(asked.answer), given.by);
	goOn(ticket);
	const about = aboutOf(asked);
	ticket.answers ??= [];
	ticket.answers.push({
		id: decisionId,
		question: asked.question,
		choice: wordsOf(asked.answer),
		...(about.length === 0 ? {} : { about: about.join("\n") }),
		...(prototype === undefined ? {} : { prototype }),
		by: given.by,
		at,
	});
}

/** The open question about a prototype that does not say which version the person was shown. */
export const unversioned = ({ questions }: Ticket): TicketQuestion | undefined =>
	questions.find(
		({ prototype, version, answer }) => prototype !== undefined && version === undefined && answer === undefined,
	);

/** Asks it anew about `version`, under an id of its own: a page that still shows the old question can't answer this one. */
export function showAgain(ticket: Ticket, id: string, version: number): void {
	const asked = ticket.questions.find((each) => each.id === id);
	if (asked === unversioned(ticket) && asked !== undefined) Object.assign(asked, { id: uuidv7(), version });
}

/** The thread works again, unless another question of it is open. */
function goOn(ticket: Ticket): void {
	putToWork(ticket);
	if (openQuestions(ticket).length > 0) ticket.workState = "needs_you";
}

export function leaveToPerson(ticket: Ticket, id: string): void {
	const asked = answeredIn(ticket, id);
	if (asked.waitsFor === "person") throw refused("the person has this question already", "errorAsked");
	asked.waitsFor = "person";
}

/**
 * Takes the answer `decisionId` back, never a newer one, and the ticket forgets it, or the project's decisions where an
 * earlier version kept it. One nothing sent yet is never sent. The word that takes back one on its way goes in its
 * place, under its id, so whichever of the two arrives first keeps the other out; `deliver` says it once more only
 * where that was the answer.
 */
export function takeBackAnswer(
	board: Board,
	ticket: Ticket,
	{ questionId: id, decisionId }: { readonly questionId: string; readonly decisionId: string },
	byPerson: boolean,
): void {
	const asked = ticket.questions.find((each) => each.id === id);
	const { answer: before } = asked ?? {};
	if (asked === undefined || before === undefined || !["working", "needs_you"].includes(ticket.workState))
		throw refused("the answer can't be undone", "errorNoUndo");
	if (before.decisionId !== decisionId) throw refused("a newer answer took its place", "errorNoUndo");
	if (before.byPerson && !byPerson) throw refused("only a person takes back a person's answer", "errorPersons");
	const mail = ticket.mail.find((each) => each.id === answerMail(asked, before));
	if (mail !== undefined && mail.sending !== true) ticket.mail = ticket.mail.filter((each) => each !== mail);
	else if (mail !== undefined) Object.assign(mail, { insteadOf: mail.text, text: takenBackText(asked) });
	else if (before.told === true)
		ticket.mail.push(
			plain({ id: undoId(answerMail(asked, before)), conversation: asked.conversation, text: takenBackText(asked) }),
		);
	log(ticket, "answerTakenBack", wordsOf(before));
	delete asked.answer;
	if (asked.prototype !== undefined) holdDesign(ticket, "all");
	if (byPerson) asked.waitsFor = "person";
	ticket.answers = ticket.answers?.filter((each) => each.id !== before.decisionId) ?? [];
	board.decisions = board.decisions.filter((each) => each.id !== before.decisionId);
	ticket.workState = "needs_you";
	if (asked.call === undefined) Object.assign(latestAttempt(ticket), { status: "reported", endedAt: epochNow() });
}

/** Marks a letter as on its way: from then on an answer can only be followed by a word that takes it back. */
export function sending(ticket: Ticket, id: string): Ticket["mail"][number] | undefined {
	const mail = ticket.mail.find((each) => each.id === id);
	if (mail === undefined) return undefined;
	mail.sending = true;
	const asked = ticket.questions.find((each) => each.answer !== undefined && answerMail(each, each.answer) === id);
	if (asked !== undefined) asked.answer!.told = true;
	return mail;
}

/** The next letter of each conversation, which hears them in order. */
export const nextMail = ({ mail }: Ticket) =>
	mail.filter((each, at) => mail.findIndex(({ conversation }) => conversation === each.conversation) === at);

const DESIGN_OPEN =
	"The design of this ticket is open again, so stop building. Have its directions prototyped and ask for the choice, as your instructions say.";
const DESIGN_SETTLED =
	"A person settled the design of this ticket without a choice between directions, so build what the brief says. It is no yes to ship.";

const tell = (ticket: Ticket, text: string) => void ticket.mail.push({ id: `chief-letter:${uuidv7()}`, text });

/** What was chosen, built or accepted of the design before counts no more, and the thread goes back to its directions. */
export function reopenDesign(ticket: Ticket): void {
	forgetDirections(ticket);
	ticket.questions = ticket.questions.filter((asked) => asked.prototype === undefined || isUndecided(asked));
	holdDesign(ticket, "all");
	if (ticket.workState === "ready") putToWork(ticket);
	tell(ticket, DESIGN_OPEN);
}

/** A person wants no choice between directions, so none is asked any more. */
export function settleDesign(ticket: Ticket): void {
	const wishes = new Set(ticket.questions.filter(isUndecided).map(({ answer }) => answer?.decisionId));
	if (ticket.answers !== undefined) ticket.answers = ticket.answers.filter(({ id }) => !wishes.has(id));
	ticket.questions = ticket.questions.filter((asked) => !isUndecided(asked));
	if (ticket.workState === "needs_you") goOn(ticket);
	tell(ticket, DESIGN_SETTLED);
}
