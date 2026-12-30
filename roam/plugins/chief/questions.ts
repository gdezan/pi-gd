// The questions of a ticket's thread: whose answer each waits for, and what the thread is still to hear. Each has an id,
// so an answer never reaches another one. Edits of the board only; `reconcile.ts` sends the `mail`.
import { isDeepStrictEqual } from "node:util";
import { type EpochMs, epochNow, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { WidgetId } from "@earendil-works/pi-roam/v1/html-widgets";
import { ANSWER_MAIL, CLAIM_MAIL, claimText, isOfClaim, mailToSend } from "./claims.ts";
import type {
	AskedInCall,
	Board,
	CallState,
	DecisionAnswer,
	DesignChange,
	DesignFeedback,
	DesignRound,
	DesignWish,
	Ticket,
	TicketQuestion,
} from "./contract.ts";
import { answerOf, isCurrent } from "./design-rounds.ts";
import { chooserOf, designRulesOf } from "./design-rules.ts";
import { CHANGE_OPTIONS } from "./fidelity.ts";
import { holdDesign, latestAttempt, log, plain, putToWork, refused, resume, tellOf } from "./project-board.ts";
import { isOpen, isUndecided, openQuestions } from "./standing.ts";
import { NEXT_ROUND, nextCount, wishesInForce, wishLine } from "./wishes.ts";

const answerMail = ({ id }: TicketQuestion, { at }: DecisionAnswer) => `${ANSWER_MAIL}${id}:${at}`;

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
	"This approves that design. Another design of this ticket is still open, so build nothing yet. If another round of it was asked for, make that round and report it. Otherwise wait for its choice.";
const NO_DESIGN_YET =
	"This chooses no direction, so nothing is built yet. Show another round, and ask for the choice again.";
const CHANGE_AGREED =
	"This agrees to that one difference from the approved design and to nothing else. Build it, and show the view beside the design.";
const CHANGE_REFUSED = "This agrees to no difference: build what the approved design shows.";
const CHANGE_ENDED =
	"wait for the design's new choice: the one it was about counts no more. Propose the change again if the new one needs it";
const ROUND =
	"Send all of this to the subagent that made the prototype, and have it write a new version of the same widget, which keeps the earlier versions to read. " +
	"Then report the widget again as `prototype`, with the new directions as `options`.";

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
		...(asked.change === undefined ? [] : [choice === CHANGE_OPTIONS.agree.label ? CHANGE_AGREED : CHANGE_REFUSED]),
		...(asked.prototype === undefined
			? []
			: [
					ticket.questions.some(isUndecided) ? DESIGN_STILL_OPEN : DESIGN_CHOSEN,
					...wishesText(ticket, asked.prototype),
				]),
	].join("\n");
}

const wishesText = (ticket: Ticket, prototype: TicketQuestion["prototype"]) => {
	const wishes = wishesInForce(ticket, prototype);
	return wishes.length === 0
		? []
		: [
				"What was asked of the design so far, the oldest first. Each holds, unless a later one says otherwise or it is about a direction left behind:",
				...wishes.map((wish) => `- ${wishLine(wish)}`),
			];
};

/**
 * Refuses a prototype with another number of directions than was set, in its page or in the question. `made`: the
 * directions in the page. The person's own wish for a round goes over the number. A version that was shown keeps the
 * options it was shown with, since its page is the same.
 */
export function checkDirections(
	ticket: Ticket,
	{ prototype, version }: Pick<TicketQuestion, "prototype" | "version">,
	labels: readonly string[],
	made = labels.length,
): void {
	const { variants, exact } = designRulesOf(ticket);
	const rounds = ticket.questions.filter((asked) => asked.prototype === prototype);
	const shown = [...(ticket.designRounds ?? []), ...rounds].find(
		(round) => round.prototype === prototype && round.version === version,
	);
	const known = shown?.options?.map(({ label }) => label);
	if (known !== undefined && !isDeepStrictEqual(known, labels))
		throw refused(
			`version ${version} was shown with the options ${known.join(", ")}. Report it with the same ones in the same order, ` +
				"or have its designer make a new version",
			"errorOtherOptions",
		);
	const options = labels.length;
	const isWished =
		rounds.some(({ waitsFor }) => waitsFor === "person") &&
		(ticket.designWishes ?? []).some((wish) => wish.prototype === prototype);
	if (exact !== true || isWished || rounds.some((asked) => asked.version === version)) return;
	if (options === variants && made === variants) return;
	const has = made === 0 ? "no page that `make_prototype` made" : `${made} in the prototype`;
	throw refused(
		`this ticket's design rules want exactly ${variants} directions, and there are ${options} in \`options\` and ${has}. ` +
			"Have its designer make a version with that many by `make_prototype`, and name each in `options`",
		"errorCount",
	);
}

/** What the thread hears of a wish: all that still hold, so that a round never loses what was settled before it. */
const wishText = (ticket: Ticket, asked: TicketQuestion, { how, by, byPerson, version, words }: DesignWish) =>
	[
		`Question: ${asked.question}`,
		`In their words: ${words}`,
		`Prototype: ${asked.prototype}${version === undefined ? "" : `, version ${version}`}`,
		...(asked.options === undefined ? [] : [`It showed: ${asked.options.map(({ label }) => label).join(", ")}`]),
		...wishesText(ticket, asked.prototype),
		...namesOf(asked),
		byPerson
			? `Asked by ${by}, a person.`
			: asked.waitsFor === "person"
				? `Passed on by ${by}, an agent, from what the person said.`
				: `Asked by ${by}, an agent, who chooses this design.`,
		`${NO_DESIGN_YET} ${NEXT_ROUND[how]} ${ROUND} ${nextCount(ticket, asked.waitsFor)}`,
	].join("\n");

const takenBackText = (asked: TicketQuestion, instead = "wait for a new answer") =>
	[
		`The answer "${wordsOf(asked.answer!)}" to "${asked.question}" was taken back. Do not act on it, and ${instead}. This is about that question only:`,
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
 * What stays when the thread reports again: what the person was shown, untold answers, what a call asked, and the newest
 * directions of each prototype, chosen or not, which can still be refined. Only a new round of the same widget ends them.
 * A technical blocker ends with work that is done: the thread got past it.
 * Returns whether the round before was the person's: then the new one is too.
 */
export function keepAsked(ticket: Ticket, round?: Pick<TicketQuestion, "prototype" | "version">): boolean {
	const wasPersons =
		round?.prototype !== undefined &&
		ticket.questions.some(({ prototype, waitsFor }) => prototype === round.prototype && waitsFor === "person");
	if (round?.prototype !== undefined) {
		forgetDirections(ticket, round.prototype);
		retireChosen(ticket, round.prototype, "wait for the choice from the newer round");
	}
	const isDone = ticket.latestReport?.status === "done";
	ticket.questions = ticket.questions.filter((asked) => {
		const { call, answer, waitsFor, blocker, prototype, version } = asked;
		if (isUndecided(asked))
			return round?.prototype !== prototype || (answer === undefined && version === round?.version);
		if (prototype !== undefined) return true;
		if (answer !== undefined) return call !== undefined || answer.told !== true;
		return call !== undefined || (waitsFor === "person" && !(blocker === true && isDone));
	});
	return wasPersons;
}

/** What a person agrees to, or not, in full: which design, and what of it would be otherwise. */
function proposed({ designRounds = [] }: Ticket, { round: id, side, differs }: DesignChange): string {
	const round = designRounds.find((each) => each.id === id)!;
	return `Approved design: "${answerOf(round)!.choice}", for "${round.question}". What would differ in its ${side}: ${differs}`;
}

/**
 * The question of the ticket's new report. One the person has already is not asked twice, and it is the same one only
 * if all they read is the same. An approval has the report's outcome and commit too: they say what the yes is for.
 * Between a prototype's directions whoever the design rules name chooses, and nothing recommends one. An approval is
 * the person's whatever those rules say, also of a question that waited for Chief, and it never goes back. So is a change
 * of an approved design, also of one that Chief chose.
 */
export function askInReport(
	ticket: Ticket,
	{ approval, wasPersons }: Readonly<{ approval: boolean; wasPersons: boolean }>,
	at: EpochMs,
	{ version, change }: { readonly version?: number | undefined; readonly change?: DesignChange | undefined } = {},
): TicketQuestion {
	const { question, outcome, options, recommendedOption, reason, holdsUp, commit, prototype, ...report } =
		ticket.latestReport!;
	const about = [
		report.questionDetail,
		...(approval ? [question === undefined ? undefined : outcome, commit && `Commit: ${commit}`] : []),
		...(change === undefined ? [] : [proposed(ticket, change)]),
	].filter(Boolean);
	const questionDetail = about.length === 0 ? undefined : about.join("\n\n");
	const asked = plain({
		question: question ?? outcome,
		questionDetail,
		holdsUp,
		...(change !== undefined
			? { change, reason, options: Object.values(CHANGE_OPTIONS) }
			: prototype === undefined
				? { options, recommendedOption, reason }
				: { prototype, version, options: options?.map(({ recommended: _recommended, ...option }) => option) }),
	});
	const isPersons = approval || change !== undefined || (prototype !== undefined && wasPersons);
	const isBlocker = report.status === "blocked" && !isPersons && question === undefined && options === undefined;
	const open = openQuestions(ticket).filter(({ call }) => call === undefined);
	const same =
		open.find(({ id: _id, waitsFor: _waitsFor, blocker: _blocker, at: _at, ...each }) =>
			isDeepStrictEqual(plain(each), asked),
		) ??
		// The person was not shown it, so it can become theirs with the words of the approval.
		(isPersons && prototype !== undefined
			? open.find(
					(each) =>
						each.waitsFor === "chief" &&
						each.prototype === prototype &&
						each.version === version &&
						each.question === asked.question &&
						isDeepStrictEqual(plain(each.options ?? []), plain(asked.options ?? [])),
				)
			: undefined);
	const added: TicketQuestion = {
		...asked,
		id: same?.id ?? uuidv7(),
		waitsFor: isPersons ? "person" : (same?.waitsFor ?? "chief"),
		// The same words don't take back that only the person may answer.
		...(isBlocker && (same === undefined || same.blocker === true) ? { blocker: true } : {}),
		// Its pictures are the new report's.
		at,
	};
	ticket.questions =
		same === undefined
			? [...ticket.questions, added]
			: ticket.questions.map((each) => (each === same ? added : each));
	guardDesign(ticket);
	return ticket.questions.find(({ id }) => id === added.id)!;
}

/** Keeps what the person is shown by a question about a prototype, once however often it is asked. */
export function keepRound(ticket: Ticket, asked: TicketQuestion, shown: Pick<DesignRound, "page" | "visuals">): void {
	const { id, at, question, questionDetail, options, prototype, version } = asked;
	if (prototype === undefined) return;
	ticket.designRounds ??= [];
	const known = ticket.designRounds.find((round) => round.id === id);
	if (known !== undefined) {
		// The copy it has stays: a report on its way can already name it, and another one is of the same version.
		return void Object.assign(known, plain({ ...shown, questionDetail, page: known.page ?? shown.page }));
	}
	const feedback = feedbackSoFar(ticket, asked);
	ticket.designRounds.push(
		plain({ id, at, question, questionDetail, options, prototype, version, ...shown, feedback }),
	);
}

/** What was said of a question from before version 12, as far as the ticket still has it. */
const feedbackSoFar = ({ designWishes = [] }: Ticket, { id, answer }: TicketQuestion): DesignFeedback[] => [
	...designWishes.filter(({ questionId }) => questionId === id).map(feedbackOf),
	...(answer === undefined || answer.choice === "" ? [] : [chosenAs(answer)]),
];

const feedbackOf = ({ id, how, directions, words, by, byPerson, at }: DesignWish): DesignFeedback => ({
	decisionId: id,
	choice: "",
	customText: words,
	how,
	directions: directions.map(({ label }) => label),
	by,
	byPerson,
	at,
});
const chosenAs = ({ choice, customText, by, byPerson, at, decisionId }: DecisionAnswer): DesignFeedback =>
	plain({ decisionId, choice, customText, by, byPerson, at });

const hear = (ticket: Ticket, { id }: TicketQuestion, said: DesignFeedback) =>
	void ticket.designRounds?.find((round) => round.id === id)?.feedback.push(said);

/** An answer that counts no more stays in its round, which says so. */
function markTakenBack({ designRounds = [] }: Ticket, decisionId: string): void {
	for (const { feedback } of designRounds)
		for (const said of feedback) if (said.decisionId === decisionId) said.takenBack = true;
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
	/** A copy of that version, for a round from before each had one. */
	page?: DesignRound["page"],
): void {
	const asked = answeredIn(ticket, id);
	guardDesign(ticket);
	if (asked.waitsFor === "person" && asked.blocker !== true && !given.byPerson)
		throw refused("only the person answers this question, on its card", "errorPersons");
	const { prototype, version, options = [] } = asked;
	keepRound(ticket, asked, { page });
	if (prototype !== undefined && given.choice === "") {
		// They took part in it, so the next round is theirs too.
		if (given.byPerson) asked.waitsFor = "person";
		const { customText: words = "", by, byPerson } = given;
		wish(ticket, asked, { how: "adjust", directions: [], words, by, byPerson });
		return;
	}
	const isDesign = prototype !== undefined;
	if (isDesign && !options.some(({ label }) => label === given.choice))
		throw refused("the prototype has no such direction", "errorNoDirection");
	if (isDesign && (version === undefined || version !== newest))
		throw refused("the prototype changed since it was shown", "errorPrototypeChanged");
	const at = epochNow();
	const decisionId = uuidv7();
	asked.answer = plain({ ...given, at, decisionId });
	if (isDesign) hear(ticket, asked, chosenAs(asked.answer));
	if (isDesign) {
		if (given.byPerson) asked.waitsFor = "person";
		const { byPerson: _byPerson, ...chosen } = given;
		ticket.designChoice = plain({ ...chosen, at, questionId: id, prototype, version });
	}
	ticket.mail.push(
		plain({ id: answerMail(asked, asked.answer), conversation: asked.conversation, text: answerText(ticket, asked) }),
	);
	log(ticket, "answered", wordsOf(asked.answer), given.by);
	if (isOfClaim(asked)) resume(ticket);
	else goOn(ticket);
	const about = aboutOf(asked);
	ticket.answers ??= [];
	const { change } = asked;
	const agreed = change !== undefined && given.byPerson && given.choice === CHANGE_OPTIONS.agree.label;
	if (change !== undefined) endAnswers(ticket, (earlier) => isDeepStrictEqual(earlier, change));
	ticket.answers.push({
		id: decisionId,
		question: asked.question,
		choice: wordsOf(asked.answer),
		...(about.length === 0 ? {} : { about: about.join("\n") }),
		...(prototype === undefined ? {} : { prototype }),
		by: given.by,
		...(agreed ? { agreed: change } : {}),
		...(change === undefined ? {} : { change }),
		at,
	});
}

type Asked = Pick<DesignWish, "how" | "directions" | "words" | "by" | "byPerson">;

/**
 * Asks for another round. `designWishes` keeps it, and `answers` do not: they are dropped with each round, and a wish
 * holds through them all.
 */
function wish(ticket: Ticket, asked: TicketQuestion, given: Asked): void {
	const { words, by, byPerson } = given;
	// The time names the letter.
	const at = Math.max(epochNow(), (asked.answer?.at ?? 0) + 1) as EpochMs;
	const id = uuidv7();
	asked.answer = { choice: "", customText: words, by, byPerson, at, decisionId: id };
	const { id: questionId, prototype, version } = asked;
	const wished: DesignWish = plain({ id, ...given, at, questionId, prototype: prototype!, version });
	ticket.designWishes = [...(ticket.designWishes ?? []), wished];
	hear(ticket, asked, feedbackOf(wished));
	ticket.mail.push({ id: answerMail(asked, asked.answer), text: wishText(ticket, asked, wished) });
	log(ticket, "answered", words, by);
	goOn(ticket);
}

/**
 * Asks for another round from the directions that question `id` showed. A direction a person chose of them counts no
 * more; `decisionId` is that choice as the caller saw it.
 */
export function refineDesign(
	ticket: Ticket,
	id: string,
	{
		directions: names,
		decisionId,
		...given
	}: Omit<Asked, "directions"> & {
		readonly directions: readonly string[];
		readonly decisionId?: string | undefined;
	},
	/** The newest version of its prototype that the caller can open. */
	newest: number | undefined,
	/** See `answer`. */
	page?: DesignRound["page"],
): void {
	const asked = ticket.questions.find((each) => each.id === id);
	if (asked?.prototype === undefined || asked.version === undefined)
		throw refused(
			"these are not the directions of the newest round; read the ticket's questions again",
			"errorOldRound",
		);
	keepRound(ticket, asked, { page });
	const { answer: before, options = [] } = asked;
	if (before !== undefined && before.choice !== "" && before.decisionId !== decisionId)
		throw refused(
			"a direction of this round was chosen; give that answer's `decisionId` only if they want it changed",
			"errorChosenSince",
		);
	const directions = [...new Set(names)].map((name) => {
		const shown = options.find(({ label }) => label === name);
		if (shown === undefined)
			throw refused(
				`this round has no direction "${name}", only ${options.map(({ label }) => `"${label}"`).join(", ")}`,
				"errorNoDirection",
			);
		return plain({ label: shown.label, detail: shown.detail });
	});
	const { how } = given;
	const fits =
		how === "riff"
			? directions.length > 0
			: how === "combine"
				? directions.length > 1
				: how === "adjust" || names.length === 0;
	if (!fits)
		throw refused("`riff` names one direction or more, `combine` two or more, and `restart` none", "errorRefine");
	if (directions.length > 0 && asked.version !== newest)
		throw refused(
			"the prototype changed since the person saw these directions; wait for its new round, and ask which of those they mean",
			"errorPrototypeChanged",
		);
	if (before !== undefined && before.choice !== "") {
		withdraw(ticket, asked, before);
		forgetAnswer(ticket, before);
		markTakenBack(ticket, before.decisionId);
		holdDesign(ticket, "all");
		endChanges(ticket);
	}
	// `endChanges` replaces the list, and what was read from the old one is no part of the ticket any more.
	const again = ticket.questions.find((each) => each.id === id)!;
	// These are the person's words, whoever passes them on.
	again.waitsFor = "person";
	wish(ticket, again, { ...given, directions });
}

/** Refuses a round that can't have what was asked of the one before: its version was shown, or the wish is not told yet. */
export function checkRound({ questions, mail }: Ticket, prototype: WidgetId, version: number): void {
	for (const asked of questions) {
		if (asked.prototype !== prototype || !isUndecided(asked) || asked.answer === undefined) continue;
		const letter = answerMail(asked, asked.answer);
		if (mail.some(({ id, sending }) => id === letter && sending !== true))
			throw refused(
				"the person asked for more, and the message is on its way to you: end your turn",
				"errorWishWaits",
			);
		if (asked.version === version)
			throw refused(
				`version ${version} is what the person wants changed; report the widget once it has a new version`,
				"errorSameRound",
			);
	}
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

/**
 * The one rule of whose a shown design is, for every way in which one is asked, answered, undone or has its rules changed:
 * the person's where the rules name them, and where any question about the same prototype is theirs. It never goes back.
 */
export function guardDesign(ticket: Ticket): void {
	const shown = ticket.questions.filter(isUndecided);
	const theirs = new Set(shown.filter(({ waitsFor }) => waitsFor === "person").map(({ prototype }) => prototype));
	const isTheirs = chooserOf(ticket) === "person";
	for (const asked of shown) if (isTheirs || theirs.has(asked.prototype)) asked.waitsFor = "person";
}

/** Without `technical` it is the person's alone from then on, also one they have as technical. It never goes back. */
export function leaveToPerson(ticket: Ticket, id: string, technical: boolean): void {
	const asked = answeredIn(ticket, id);
	if (asked.waitsFor === "person" && (technical || asked.blocker !== true))
		throw refused("the person has this question already", "errorAsked");
	if (technical && asked.blocker !== true)
		throw refused(
			"this is no technical blocker: only a `blocked` report without a question, options or `approval` is one. Settle it yourself where you may, or ask with `technical: false`",
			"errorNotTechnical",
		);
	if (!technical) delete asked.blocker;
	asked.waitsFor = "person";
}

/**
 * Keeps the thread from acting on answer `before`, and says whether it hears of that. One nothing sent yet is never
 * sent. The word that takes back one on its way goes in its place, under its id, so whichever of the two arrives first
 * keeps the other out; `deliver` says it once more only where that was the answer.
 */
function withdraw(ticket: Ticket, asked: TicketQuestion, before: DecisionAnswer, instead?: string): boolean {
	const id = answerMail(asked, before);
	const mail = ticket.mail.find((each) => each.id === id);
	const text = takenBackText(asked, instead);
	if (mail !== undefined && mail.sending !== true) ticket.mail = ticket.mail.filter((each) => each !== mail);
	else if (mail !== undefined) Object.assign(mail, { insteadOf: mail.text, text });
	else if (before.told === true) ticket.mail.push(plain({ id: undoId(id), conversation: asked.conversation, text }));
	else return false;
	return mail === undefined || mail.sending === true;
}

/**
 * Ends the directions a person chose from, so that nothing can take that choice up again. A thread that has yet to hear
 * of it is not told to build it. `of`: one prototype; left out: all of them.
 */
function retireChosen(ticket: Ticket, of?: TicketQuestion["prototype"], instead?: string): void {
	ticket.questions = ticket.questions.filter((asked) => {
		const { answer, prototype } = asked;
		if (prototype === undefined || isUndecided(asked) || (of !== undefined && prototype !== of)) return true;
		if (ticket.mail.some(({ id }) => id === answerMail(asked, answer!))) withdraw(ticket, asked, answer!, instead);
		return false;
	});
}

/** Ends each proposal and agreement about a choice of a design that counts no more, so that no later yes can be for another. */
export function endChanges(ticket: Ticket): void {
	ticket.questions = ticket.questions.filter((asked) => {
		if (asked.change === undefined || isCurrent(ticket, asked.change)) return true;
		if (asked.answer !== undefined) withdraw(ticket, asked, asked.answer, CHANGE_ENDED);
		return false;
	});
	endAnswers(ticket, (change) => !isCurrent(ticket, change));
}

/** The answers stay to be read, and none of them counts or reaches the thread's instructions as one that does. */
function endAnswers({ answers = [] }: Ticket, isOver: (change: DesignChange) => boolean): void {
	for (const answer of answers) {
		if (answer.change === undefined || !isOver(answer.change)) continue;
		delete answer.agreed;
		answer.withdrawn = true;
	}
}

function forgetAnswer(ticket: Ticket, { decisionId }: DecisionAnswer): void {
	ticket.answers = ticket.answers?.filter(({ id }) => id !== decisionId) ?? [];
}

/** The answer that `wished` was, as it stands once a newer wish on the same round is taken back. */
function answerAgain({ mail }: Ticket, asked: TicketQuestion, wished: DesignWish): DecisionAnswer {
	const { id: decisionId, words: customText, by, byPerson, at } = wished;
	const answer = { choice: "", customText, by, byPerson, at, decisionId };
	const waits = mail.some(({ id, sending }) => id === answerMail(asked, answer) && sending !== true);
	return waits ? answer : { ...answer, told: true };
}

/**
 * Takes the answer `decisionId` back, never a newer one, and the ticket forgets it, or the project's decisions where an
 * earlier version kept it. Of several wishes on one round only the last goes, and the thread works on by those before it.
 */
export function takeBackAnswer(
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
	if (ticket.designWishes !== undefined)
		ticket.designWishes = ticket.designWishes.filter((each) => each.id !== decisionId);
	const earlier = ticket.designWishes?.findLast((each) => each.questionId === id);
	markTakenBack(ticket, decisionId);
	log(ticket, "answerTakenBack", wordsOf(before));
	if (earlier !== undefined) {
		const still = `go on with what was asked before it: ${wishesInForce(ticket, asked.prototype).map(wishLine).join("; ")}`;
		// What still works on it stops, and that letter starts the thread again.
		if (withdraw(ticket, asked, before, still)) holdDesign(ticket, "all");
		asked.answer = answerAgain(ticket, asked, earlier);
		guardDesign(ticket);
		return;
	}
	withdraw(ticket, asked, before);
	delete asked.answer;
	if (asked.prototype !== undefined) holdDesign(ticket, "all");
	if (byPerson) {
		asked.waitsFor = "person";
		delete asked.blocker;
	}
	guardDesign(ticket);
	forgetAnswer(ticket, before);
	endChanges(ticket);
	ticket.workState = "needs_you";
	if (asked.call === undefined) Object.assign(latestAttempt(ticket), { status: "reported", endedAt: epochNow() });
}

/**
 * Marks a letter as on its way: from then on an answer can only be followed by a word that takes it back. `undefined`
 * where it is gone, or is to wait since its thread came to rest.
 */
export function sending(board: Board, ticket: Ticket, id: string): Ticket["mail"][number] | undefined {
	const mail = mailToSend(board, ticket).find((each) => each.id === id);
	if (mail === undefined) return undefined;
	// What it says of the claims can have changed while it was held.
	if (id.startsWith(CLAIM_MAIL) && mail.sending !== true) {
		const text = claimText(board, ticket);
		if (!mail.text.endsWith(text)) mail.text = text;
	}
	mail.sending = true;
	const asked = ticket.questions.find((each) => each.answer !== undefined && answerMail(each, each.answer) === id);
	if (asked !== undefined) asked.answer!.told = true;
	return mail;
}

/** The next letter of each conversation, which hears them in order. */
export const nextMail = (mail: Ticket["mail"]) =>
	mail.filter((each, at) => mail.findIndex(({ conversation }) => conversation === each.conversation) === at);

const DESIGN_OPEN =
	"The design of this ticket is open again, so stop building. Have its directions prototyped and ask for the choice, as your instructions say.";
const designSettled = (who: string) =>
	`${who} settled the design of this ticket without a choice between directions, so build what the brief says. It is no yes to ship.`;

/** Puts a letter to the main conversation of the thread in the mail. */
export const tell = (ticket: Ticket, text: string, kind = "chief-letter:") =>
	void ticket.mail.push({ id: `${kind}${uuidv7()}`, text });

/** Takes the letters of one kind that were not sent yet out of the mail. Whether there were any. */
export function dropUnsent(ticket: Ticket, kind: string): boolean {
	const left = ticket.mail.filter((each) => each.sending === true || !each.id.startsWith(kind));
	const hadAny = left.length < ticket.mail.length;
	if (hadAny) ticket.mail = left;
	return hadAny;
}

/** What was chosen, built or accepted of the design before counts no more, and the thread goes back to its directions. */
export function reopenDesign(ticket: Ticket): void {
	forgetDirections(ticket);
	delete ticket.designWishes;
	retireChosen(ticket);
	holdDesign(ticket, "all");
	endChanges(ticket);
	if (ticket.workState === "ready") putToWork(ticket);
	else if (ticket.workState === "needs_you" && openQuestions(ticket).length === 0) putToWork(ticket);
	tell(ticket, DESIGN_OPEN);
}

/** Nobody is to choose between directions, so none is asked any more. */
export function settleDesign(ticket: Ticket, byPerson: boolean): void {
	const wishes = new Set(ticket.questions.filter(isUndecided).map(({ answer }) => answer?.decisionId));
	if (ticket.answers !== undefined) ticket.answers = ticket.answers.filter(({ id }) => !wishes.has(id));
	ticket.questions = ticket.questions.filter((asked) => !isUndecided(asked));
	delete ticket.designWishes;
	if (ticket.workState === "needs_you") goOn(ticket);
	tell(ticket, designSettled(byPerson ? "A person" : "Chief"));
}
