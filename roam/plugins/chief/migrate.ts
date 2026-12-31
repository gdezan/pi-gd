// The board of a project where several sessions could be Chief, as the one Chief the project has now.
import {
	arr,
	bool,
	EpochMs,
	int,
	map,
	nul,
	obj,
	oneOf,
	opt,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { Board, OwnRules, Ticket } from "./contract.ts";
import { unlikeDesign } from "./fidelity.ts";
import { isNotStarted } from "./queue.ts";

// Pi Roam reads a stored value only with the schema it was written with. So nothing below ever changes, and it takes
// no schema from `contract.ts` or from Pi Roam's own contracts, which do.
const Model = obj({
	provider: str<ModelChoice["provider"]>({ max: 200 }),
	model: str<ModelChoice["model"]>({ max: 200 }),
	thinking: oneOf("off", "minimal", "low", "medium", "high", "xhigh", "max"),
});

const WorkState = oneOf("queued", "launching", "working", "needs_you", "ready", "resolved", "failed", "cancelled");

export const Report = obj({
	attemptId: str(),
	status: oneOf("done", "blocked", "needs_decision", "failed"),
	outcome: str(),
	evidence: opt(str()),
	notVerified: opt(str()),
	followUps: opt(arr(str())),
	question: opt(str()),
	questionDetail: opt(str()),
	options: opt(arr(obj({ label: str(), detail: opt(str()), recommended: opt(bool()) }))),
	recommendedOption: opt(str()),
	reason: opt(str()),
	holdsUp: opt(str()),
	commits: opt(int()),
	testsPassed: opt(int()),
	diffAdded: opt(int()),
	diffRemoved: opt(int()),
	at: EpochMs,
});

export const Answer = obj({ choice: str(), customText: opt(str()), by: str(), at: EpochMs });

const Attempt = obj({
	id: str(),
	session: union([SessionId, nul()]),
	startedAt: EpochMs,
	endedAt: union([EpochMs, nul()]),
	status: oneOf("launching", "running", "reported", "failed", "stopped", "cancelled"),
});

const Decision = obj({
	id: str(),
	question: str(),
	choice: str(),
	reason: opt(str()),
	sourceTaskId: opt(str()),
	sourceTitle: opt(str()),
	by: str(),
	at: EpochMs,
	supersededBy: opt(str()),
});

const DocLink = obj({ thingId: str(), title: str(), note: opt(str()), addedAt: EpochMs });

export const OldTask = obj({
	id: str(),
	title: str(),
	ownerChief: SessionId,
	ownerChiefName: opt(str()),
	createdAt: EpochMs,
	updatedAt: EpochMs,
	goal: str(),
	context: opt(str()),
	constraints: opt(str()),
	done: opt(str()),
	proof: opt(str()),
	workState: WorkState,
	execution: oneOf("idle", "busy", "subagents_working", "failed", "stopped", "archived"),
	subagentCount: int(),
	activityLine: opt(str()),
	checkAt: opt(union([EpochMs, nul()])),
	checkSetAt: opt(EpochMs),
	childSession: union([SessionId, nul()]),
	branch: union([str(), nul()]),
	worktreeId: union([str(), nul()]),
	worktreePath: union([str(), nul()]),
	model: union([Model, nul()]),
	orchestrate: bool(),
	attempts: arr(Attempt),
	latestReport: union([Report, nul()]),
	decisionAnswer: union([Answer, nul()]),
	previousWorkState: opt(WorkState),
	reviewNote: opt(str()),
	acceptedAt: union([EpochMs, nul()]),
	resolvedReason: opt(str()),
	stalledNudges: int(),
	requestId: opt(str()),
	priority: opt(oneOf("high", "normal", "low")),
	queueOrder: opt(int()),
	dependsOn: opt(str()),
	holdQueue: opt(bool()),
	useWorktree: opt(bool()),
	baseBranch: opt(str()),
	pulledFromQueue: opt(bool()),
});
export type OldTask = Static<typeof OldTask>;

const OldChief = obj({
	on: bool(),
	updatedAt: EpochMs,
	childLeadModel: union([Model, nul()]),
	holdUntil: union([EpochMs, nul()]),
	holdReason: opt(str()),
	heldTaskIds: arr(str()),
	lastWakeAt: union([EpochMs, nul()]),
	lastDigestBatchId: union([str(), nul()]),
});
export type OldChief = Static<typeof OldChief>;

export const OldBoard = obj({
	childLeadModel: union([Model, nul()]),
	/** By session. */
	chiefs: map(OldChief),
	tasks: map(OldTask),
	decisions: arr(Decision),
	docs: arr(DocLink),
	autoPull: opt(bool()),
	revision: int(),
});
export type OldBoard = Static<typeof OldBoard>;
export const EMPTY_OLD_BOARD: OldBoard = {
	childLeadModel: null,
	chiefs: {},
	tasks: {},
	decisions: [],
	docs: [],
	autoPull: true,
	revision: 0,
};

/** Pure, so the board can be read this way until its first change stores it. */
export function fromOld({
	chiefs,
	tasks,
	childLeadModel,
	autoPull,
	decisions,
	docs: _docs,
	revision: _revision,
	...kept
}: OldBoard): Board {
	const [session, state] = newestOn(chiefs) ?? [null, undefined];
	const model = state?.childLeadModel ?? childLeadModel;
	const rules: OwnRules = {
		...(autoPull === false ? { start: "hand" } : {}),
		...(model === null ? {} : { defaultModel: model }),
	};
	const held = new Set(Object.values(chiefs).flatMap(({ heldTaskIds }) => heldTaskIds));
	return withSeveralWaits({
		...kept,
		chief: {
			session,
			past: [],
			holdUntil: state?.holdUntil ?? null,
			...(state?.holdReason === undefined ? {} : { holdReason: state.holdReason }),
			heldTaskIds: Object.values(tasks)
				.filter((task) => held.has(task.id) || isNews(task, session))
				.map(({ id }) => id),
			lastWakeAt: state?.lastWakeAt ?? null,
			lastDigestBatchId: state?.lastDigestBatchId ?? null,
		},
		rules,
		tasks: Object.fromEntries(Object.entries(tasks).map(([id, task]) => [id, asking(ticketOf(task), decisions)])),
	});
}

/**
 * A board from while a ticket waited on one other at most. What it waited on stays, also where that was cancelled:
 * a ticket that has not started then waits until a change takes it off. Only an id with no ticket behind it goes from
 * such a one, since nothing could show what it waits on.
 */
export const withSeveralWaits = <B extends Pick<Board, "tasks">>({ tasks, ...kept }: B) => ({
	...kept,
	tasks: Object.fromEntries(
		Object.entries(tasks).map(([id, { dependsOn, ...ticket }]) => {
			const one = dependsOn as unknown as string | undefined;
			const isLost = one === undefined || (tasks[one] === undefined && isNotStarted(ticket));
			return [id, { ...ticket, ...(isLost ? {} : { dependsOn: [one] }) } as Ticket];
		}),
	),
});

type Gone = Readonly<Partial<Record<"decisions" | "docs" | "revision", unknown>>>;
/** A board from while it kept what each thread did last, and before that the project's decisions and documents. */
export const withoutActivity = <B extends Pick<Board, "tasks">>({
	decisions: _decisions,
	docs: _docs,
	revision: _revision,
	tasks,
	...kept
}: B & Gone) => ({
	...kept,
	tasks: Object.fromEntries(
		Object.entries(tasks).map(([id, { activityLine: _line, subagentCount: _count, ...ticket }]) => [id, ticket]),
	),
});

/** A ticket from while its one question was its report's. */
export type AnsweredTicket = Omit<Ticket, "questions" | "mail"> & {
	readonly decisionAnswer: OldTask["decisionAnswer"];
};
export type AnsweredBoard = Omit<Board, "tasks"> & {
	readonly tasks: Readonly<Record<string, AnsweredTicket>>;
	readonly decisions?: readonly Static<typeof Decision>[];
};

export const withQuestions = <B extends AnsweredBoard>({ tasks, decisions = [], ...kept }: B) => ({
	...kept,
	tasks: Object.fromEntries(Object.entries(tasks).map(([id, ticket]) => [id, asking(ticket, decisions)])),
});

/** An open question stays the person's, who was shown it, and an answer was told as it was given. */
function asking({ decisionAnswer, ...kept }: AnsweredTicket, decisions: readonly Static<typeof Decision>[]): Ticket {
	const { id, workState, latestReport: report } = kept;
	const ticket: Ticket = { ...kept, questions: [], mail: [] };
	if (workState !== "needs_you" && decisionAnswer === null) return ticket;
	const { questionDetail, options, recommendedOption, reason, holdsUp, prototype, at = kept.updatedAt } = report ?? {};
	const question = report?.question ?? report?.outcome ?? kept.title;
	const decision = decisions.find((each) => each.sourceTaskId === id && each.at === decisionAnswer?.at);
	const asked = {
		id: `${id}:${at}`,
		waitsFor: "person",
		question,
		questionDetail,
		options,
		recommendedOption,
		reason,
		holdsUp,
		prototype,
		at,
		answer:
			decisionAnswer === null
				? undefined
				: {
						...decisionAnswer,
						byPerson: decisionAnswer.by !== "Chief",
						decisionId: decision?.id ?? "",
						told: true,
					},
	} as const;
	ticket.questions.push(JSON.parse(JSON.stringify(asked)));
	return ticket;
}

/** A board from while a ticket did not keep its design's choice. */
export const withDesigns = <B extends Pick<Board, "tasks">>({ tasks, ...kept }: B) => ({
	...kept,
	tasks: Object.fromEntries(Object.entries(tasks).map(([id, ticket]) => [id, withDesign(ticket)])),
});

/**
 * Only a person's own pick of a direction that was asked about lets a thread build. What a decision says in words is
 * none, nor is an answer from before version 7 (`asking` gives its question the ticket's id): it kept a name, not
 * whether a person gave it. Such a ticket asks again.
 */
function withDesign(ticket: Ticket): Ticket {
	const asked = ticket.questions.findLast(({ prototype }) => prototype !== undefined);
	const { id: questionId, prototype, answer, options = [] } = asked ?? {};
	if (questionId === undefined || prototype === undefined || questionId.startsWith(`${ticket.id}:`)) return ticket;
	if (answer?.byPerson !== true || !options.some(({ label }) => label === answer.choice)) return ticket;
	const { choice, customText, by, at } = answer;
	const words = customText === undefined ? {} : { customText };
	return { ...ticket, designChoice: { choice, ...words, by, at, questionId, prototype } };
}

/** A board from while a check only passed or failed. Each was required then, and none said what it took the place of. */
export const withResults = <B extends Pick<Board, "tasks">>({ tasks, ...kept }: B) => ({
	...kept,
	tasks: Object.fromEntries(Object.entries(tasks).map(([id, ticket]) => [id, withResult(ticket)])),
});

/**
 * A board from while work passed review without a word on its approved design. Such a pass ships nothing any more: open
 * work goes back to Chief, who is told of it. What was accepted stays accepted, and what shipped stays shipped. Of one
 * that was on its way the merge may be there; then the same commit, once compared, is found to be merged.
 */
export function withComparisons<B extends Pick<Board, "chief" | "tasks">>({ chief, tasks, ...kept }: B) {
	const again = Object.values(tasks).filter(
		(ticket) =>
			["ready", "shipping"].includes(ticket.workState) &&
			ticket.review?.pass === true &&
			unlikeDesign(ticket, ticket.review.designs) !== undefined,
	);
	const back = again.map(({ review: _review, shipProblem: _problem, ...ticket }) => [
		ticket.id,
		{ ...ticket, workState: "ready" as const },
	]);
	return {
		...kept,
		chief: { ...chief, heldTaskIds: [...new Set([...chief.heldTaskIds, ...again.map(({ id }) => id)])] },
		tasks: { ...tasks, ...(Object.fromEntries(back) as Board["tasks"]) },
	};
}

type PassedCheck = { readonly command: string; readonly passed: boolean; readonly detail?: string };

function withResult(ticket: Ticket): Ticket {
	const { latestReport: report } = ticket;
	if (report?.checks === undefined) return ticket;
	const { attemptId, at, commit } = report;
	const checks = (report.checks as unknown as readonly PassedCheck[]).map(
		({ passed, ...check }, index) =>
			({
				id: `${at}:${index}`,
				...check,
				result: passed ? "passed" : "failed",
				purpose: "required",
				attemptId,
				...(commit === undefined ? {} : { commit }),
				at,
			}) as const,
	);
	return { ...ticket, latestReport: { ...report, checks } };
}

/** The Chief that is on; of several, the one woken last. */
function newestOn(chiefs: OldBoard["chiefs"]): readonly [SessionId, OldChief] | undefined {
	const on = Object.entries(chiefs).filter(([, state]) => state.on) as [SessionId, OldChief][];
	return on.sort(([, a], [, b]) => (b.lastWakeAt ?? 0) - (a.lastWakeAt ?? 0) || b.updatedAt - a.updatedAt)[0];
}

/** Whether `session` has to hear of a task again: a report needs a review now, and it was never told of another Chief's. */
const isNews = ({ workState, ownerChief }: OldTask, session: SessionId | null) =>
	workState === "ready" || ((workState === "needs_you" || workState === "failed") && ownerChief !== session);

function ticketOf({
	ownerChief: _ownerChief,
	ownerChiefName: _ownerChiefName,
	priority: _priority,
	previousWorkState: _previousWorkState,
	pulledFromQueue: _pulledFromQueue,
	subagentCount: _subagentCount,
	activityLine: _activityLine,
	acceptedAt,
	...kept
}: OldTask): AnsweredTicket {
	return {
		...(kept as Omit<typeof kept, "dependsOn">),
		...(kept.workState === "ready" ? { shipAs: "ask" } : {}),
		...(acceptedAt === null ? {} : { shipped: { how: "none", at: acceptedAt } }),
	};
}

type Levels = Readonly<Record<"light" | "standard" | "heavy", ModelChoice>>;
type OldRoles = Readonly<Record<"specialist" | "designer" | "worker" | "reviewer", ModelChoice>>;
type LeveledRules = OwnRules & {
	readonly levels?: Partial<Levels>;
	readonly helpers?: Partial<OldRoles>;
};
type LeveledTicket = Omit<AnsweredTicket, "orchestrate"> & {
	readonly level: keyof Levels;
	readonly levelWhy?: string;
	readonly team: boolean;
};
/** A board from while each ticket had one of three levels and each helper role a model. */
export type LeveledBoard = Omit<Board, "rules" | "tasks"> & {
	readonly rules: LeveledRules;
	readonly tasks: Readonly<Record<string, LeveledTicket>>;
};
export type Before = Pick<LeveledRules, "levels" | "helpers">;

/** `before`: the models as they were, since two that became one can differ. */
export function fromLevels({ rules, tasks, ...kept }: LeveledBoard): AnsweredBoard & { before?: Before } {
	const { levels, helpers, ...ways } = rules;
	// What ran whole tickets comes before what helped in them.
	const defaultModel = levels?.standard ?? helpers?.specialist ?? helpers?.designer;
	const reviewer = helpers?.reviewer;
	const before: Before = {
		...(levels === undefined ? {} : { levels }),
		...(helpers === undefined ? {} : { helpers }),
	};
	return {
		...kept,
		rules: {
			...ways,
			...(defaultModel === undefined ? {} : { defaultModel }),
			...(reviewer === undefined ? {} : { reviewer }),
			...(levels?.heavy === undefined ? {} : { heavy: levels.heavy }),
		},
		tasks: Object.fromEntries(Object.entries(tasks).map(([id, ticket]) => [id, leveled(ticket)])),
		...(Object.keys(before).length === 0 ? {} : { before }),
	};
}

/** Heavy work that has not started keeps its model, which can be the one every project shares. */
const leveled = ({ level, levelWhy: _why, team, ...kept }: LeveledTicket): AnsweredTicket => ({
	...kept,
	orchestrate: team,
	...(level === "heavy" && kept.model === null ? { heavy: true } : {}),
});

/** A ticket from while it had a model slot and one of three modes. */
type SlottedTicket = Ticket & {
	readonly slot?: "lead" | "worker";
	readonly slotWhy?: string;
	readonly mode?: "solo" | "team" | "relay";
};
type SlottedRules = OwnRules & { readonly models?: Partial<Record<"lead" | "worker" | "reviewer", ModelChoice>> };

/**
 * A board from while a ticket had a model slot and one of three modes, and the rules a model for each slot. The Simple
 * model goes, and so does a ticket's slot: one that has not started gets the Default model. A board from levels has
 * neither, and passes as it is.
 */
export function withoutSlots<B extends Pick<Board, "rules" | "tasks">>({ rules, tasks, ...kept }: B) {
	const { models: { lead, reviewer } = {}, ...ways } = rules as SlottedRules;
	const unslotted = ({ slot: _slot, slotWhy: _why, mode, ...ticket }: SlottedTicket): Ticket =>
		mode === undefined ? ticket : { ...ticket, orchestrate: mode !== "solo" };
	return {
		...kept,
		rules: {
			...ways,
			...(lead === undefined ? {} : { defaultModel: lead }),
			...(reviewer === undefined ? {} : { reviewer }),
		} as OwnRules,
		tasks: Object.fromEntries(Object.entries(tasks).map(([id, ticket]) => [id, unslotted(ticket)])),
	};
}
