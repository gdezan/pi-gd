// Chief: a project's one conversation that gives whole tickets to threads of their own. The thing seeded in Pi holds the rules every project shares; the one in a project overrides it and
// holds that project's board, made when Chief is first used there. Data only: every facet imports it.
import {
	agentTool,
	arr,
	bool,
	bytes,
	EpochMs,
	editor,
	int,
	lit,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	ThingId,
	union,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, type InputAuthor, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { WidgetId, WidgetVersion } from "@earendil-works/pi-roam/v1/html-widgets";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BlockedBase, ShipHow, ShipRefusal, ShipWays } from "../gd-git/worktrees/contract.ts";
import { Condition } from "../orchestrate/condition.ts";
import { DIRECTIONS, ReaderChoice, ReviewerChoice, WorkerChoice } from "../orchestrate/contract.ts";
import { TicketPriority, TicketStatus } from "../tickets/contract.ts";
import {
	MessageRef,
	PageMade,
	PageRead,
	PageRef,
	ReadArgs,
	SearchArgs,
	SearchPage,
	Source,
} from "./history-contract.ts";
import { messages } from "./messages.ts";
import { chiefPlugin } from "./plugin.ts";

/** What the ticket's thread does now. `subagents_working`: its own turn ended and its subagents go on. */
export const ExecutionState = oneOf("idle", "busy", "subagents_working", "failed", "stopped", "archived");
export type ExecutionState = Static<typeof ExecutionState>;

export const ReportStatus = oneOf("done", "blocked", "needs_decision", "failed");
export type ReportStatus = Static<typeof ReportStatus>;

export const DecisionOption = obj({ label: str(), detail: opt(str()), recommended: opt(bool()) });
export type DecisionOption = Static<typeof DecisionOption>;

/** One picture or video of a report, as the server keeps it: a copy of its own, never a path of the thread's machine. */
export const ProofFile = obj({
	id: str(),
	kind: oneOf("picture", "video"),
	mime: str(),
	/** In bytes. */
	size: int(),
});
export type ProofFile = Static<typeof ProofFile>;

/** How a view of the work and the same view of the approved design were taken, both alike. */
const DESIGN_VIEW = {
	/** Of the window, in CSS pixels. */
	width: int({ min: 1 }),
	height: int({ min: 1 }),
	/** What both show, as in "Unread, menu open". */
	state: str({ min: 1, max: 140 }),
	/** What was pressed or typed in both to get there. Only a view with steps shows an interaction. */
	steps: opt(str({ min: 1, max: 280 })),
};

/** One thing a person can see of the work. */
export const ReportVisual = obj({
	caption: str(),
	/** How it is now. */
	file: ProofFile,
	/** The same view before the work. */
	before: opt(ProofFile),
	/** The same view of the design that `round` approved. */
	design: opt(obj({ file: ProofFile, round: str(), ...DESIGN_VIEW })),
});
export type ReportVisual = Static<typeof ReportVisual>;

/** The longest briefing, in characters: a few plain sentences. */
export const BRIEFING_MAX = 600;
export const CAPTION_MAX = 140;
export const VISUALS_MAX = 12;

/** What a thread attaches: files on its machine, by paths from the folder it works in. */
export const VisualAsked = obj({
	caption: str({ min: 1, max: CAPTION_MAX }),
	path: str({ min: 1 }),
	before: opt(str({ min: 1 })),
	/** `round` left out: the one design that is approved. */
	design: opt(obj({ path: str({ min: 1 }), round: opt(str()), ...DESIGN_VIEW })),
});
export type VisualAsked = Static<typeof VisualAsked>;

/** What of a design is compared. */
export const DesignSide = oneOf("sizes", "states", "interactions");
export type DesignSide = Static<typeof DesignSide>;

/**
 * One way in which the work is to differ from the design that was chosen in `round` with the answer `decisionId`. It
 * ends with that answer: the round can get another one, for another direction.
 */
const DESIGN_CHANGE = { side: DesignSide, differs: str({ min: 1, max: 280 }) };
export const DesignChange = obj({ round: str(), decisionId: str(), ...DESIGN_CHANGE });
export type DesignChange = Static<typeof DesignChange>;

const REPORT = {
	/** The attempt it reports on, so a late report of an earlier one is told apart. */
	attemptId: str(),
	status: ReportStatus,
	/** For Chief, as technical as it needs; the person reads it only where there is no `briefing`. */
	outcome: str(),
	evidence: opt(str()),
	notVerified: opt(str()),
	followUps: opt(arr(str())),
	question: opt(str()),
	questionDetail: opt(str()),
	options: opt(arr(DecisionOption)),
	/** The `label` of one of `options`; none with a `prototype`, whose directions nothing recommends. */
	recommendedOption: opt(str()),
	/** Why that option is recommended. */
	reason: opt(str()),
	/** What waits for the answer. */
	holdsUp: opt(str()),
	/** The widget in the thread's session where a person tries the `options`: working directions of an open design. */
	prototype: opt(WidgetId),
	commits: opt(int()),
	testsPassed: opt(int()),
	diffAdded: opt(int()),
	diffRemoved: opt(int()),
};

/** The commit that holds work that is `done`; left out: it has none. */
const COMMIT = opt(str());

const CHECK = {
	command: str(),
	/** What came of it, as it was, whatever took its place later. `skipped`: it was not run. */
	result: oneOf("passed", "failed", "skipped"),
	detail: opt(str()),
};
/** What a check is for. Only a `required` one keeps work from passing review; `informational`: a comparison. */
export const CheckPurpose = oneOf("required", "optional", "informational");
export type CheckPurpose = Static<typeof CheckPurpose>;

export const ReportedCheck = obj({
	...CHECK,
	/** Left out: `required`. */
	purpose: opt(CheckPurpose),
	/** The `command` of the check whose place it takes, above it or in an earlier report. */
	rerunOf: opt(str()),
});
export type ReportedCheck = Static<typeof ReportedCheck>;

/** A required check that passed on an earlier commit of the attempt, and was not run again. */
export const StillApplies = obj({
	command: str(),
	/** Why the changes since then don't touch it. */
	why: str({ min: 1 }),
});
export type StillApplies = Static<typeof StillApplies>;

/** One run of a check, as a ticket keeps it. */
export const TicketCheck = obj({
	id: str(),
	...CHECK,
	purpose: CheckPurpose,
	/** Of the report that gave it. */
	attemptId: str(),
	commit: COMMIT,
	at: EpochMs,
	/** The `id` of the run that took its place. */
	supersededBy: opt(str()),
	/** The later commits its thread said it still counts for, and why, the oldest first. */
	applies: opt(arr(obj({ commit: str(), why: str(), at: EpochMs }))),
});
export type TicketCheck = Static<typeof TicketCheck>;

export const DecisionAnswer = obj({
	/** An option's `label`, or `""` where `customText` is the whole answer. */
	choice: str(),
	customText: opt(str()),
	by: str(),
	/** A person gave it, so only a person takes it back. */
	byPerson: bool(),
	at: EpochMs,
	/** What `answers` of the ticket keep of it, or the project's decisions if it was given before there were any. */
	decisionId: str(),
	/** The thread has it, or it is on its way. */
	told: opt(bool()),
});
export type DecisionAnswer = Static<typeof DecisionAnswer>;

/** What a thread asks. */
const QUESTION = {
	question: str(),
	questionDetail: opt(str()),
	options: opt(arr(DecisionOption)),
	recommendedOption: opt(str()),
	reason: opt(str()),
	holdsUp: opt(str()),
};

/** A question of a ticket's thread. A later report drops neither one the person was shown nor an answer still to tell. */
export const TicketQuestion = obj({
	id: str(),
	/** Whose answer it waits for. Of a `person`'s no agent gives one. */
	waitsFor: oneOf("chief", "person"),
	/**
	 * A thread's report of being stuck, which marked no choice or yes. It may need one all the same. Chief can settle it also while the person has it,
	 * and a `done` report ends it. Left out: whoever it waits for answers it, also where a board from before did not say.
	 */
	blocker: opt(bool()),
	...QUESTION,
	/** Where a person tries the `options`, as its report named it. */
	prototype: opt(WidgetId),
	/** The prototype's version they were asked about; left out: from a board that did not keep it. */
	version: opt(WidgetVersion),
	/** The change of an approved design it asks a person to agree to, with `CHANGE_OPTIONS`. */
	change: opt(DesignChange),
	/** The call that asked, with its conversation; left out: a report asked. */
	call: opt(str()),
	/** The one claim of a cancelled ticket that it is about, as its ticket names it. */
	claim: opt(str()),
	/** The conversation that asked; left out: the main one. */
	conversation: opt(ConversationKey),
	/** The subagent that asked. */
	from: opt(str()),
	at: EpochMs,
	answer: opt(DecisionAnswer),
});
export type TicketQuestion = Static<typeof TicketQuestion>;

/** The direction of a prototype that a person chose, or Chief where the design rules leave it to Chief. */
export const DesignChoice = obj({
	choice: str(),
	customText: opt(str()),
	by: str(),
	at: EpochMs,
	/** The question it answered. */
	questionId: str(),
	prototype: WidgetId,
	version: opt(WidgetVersion),
});
export type DesignChoice = Static<typeof DesignChoice>;

/** How the next round of an open design comes from the one that was shown. */
export const Refining = oneOf("riff", "combine", "adjust", "restart");
export type Refining = Static<typeof Refining>;

/** What a person wants of the next round of directions. It chooses none, so nothing is built of it. */
export const DesignWish = obj({
	/** The `decisionId` of the answer it was given as. */
	id: str(),
	how: Refining,
	/** The shown directions it is about, as they were then. */
	directions: arr(obj({ label: str(), detail: opt(str()) })),
	words: str(),
	by: str(),
	byPerson: bool(),
	at: EpochMs,
	/** The question that showed them. */
	questionId: str(),
	prototype: WidgetId,
	version: opt(WidgetVersion),
});
export type DesignWish = Static<typeof DesignWish>;

/** What was said of a round of a design. Nothing removes one, also not a new round or a design that starts over. */
export const DesignFeedback = obj({
	decisionId: str(),
	/** The direction a person chose, or `""` where another round was asked for. */
	choice: str(),
	customText: opt(str()),
	/** How they want the next round, and the names of the directions that is about. */
	how: opt(Refining),
	directions: opt(arr(str())),
	by: str(),
	byPerson: bool(),
	at: EpochMs,
	/** It was undone, or a wish took the place of the choice. */
	takenBack: opt(bool()),
});
export type DesignFeedback = Static<typeof DesignFeedback>;

/** One round of a design, as the person saw it. Nothing that comes after it changes what was shown. */
export const DesignRound = obj({
	/** Its question's id. */
	id: str(),
	at: EpochMs,
	question: str(),
	questionDetail: opt(str()),
	options: opt(arr(DecisionOption)),
	prototype: WidgetId,
	version: opt(WidgetVersion),
	/** The server's own copy of that version, which still works. Left out: it was gone before there were copies. */
	page: opt(
		obj({
			id: str(),
			size: int(),
			/** The names of the directions in it, in their places. Empty: Pi did not make the page, or it was changed. */
			directions: arr(str()),
		}),
	),
	visuals: opt(arr(ReportVisual)),
	/** All they said of it, the oldest first. The last one that was not taken back counts: see `answerOf`. */
	feedback: arr(DesignFeedback),
});
export type DesignRound = Static<typeof DesignRound>;

/** What a call of a thread asks: its questions are answered together. */
const ASKED = {
	call: str(),
	conversation: ConversationKey,
	from: opt(str()),
	/** Only the person may answer. */
	approval: opt(bool()),
	questions: arr(obj(QUESTION), { min: 1, max: 8 }),
};
export const AskedInCall = obj(ASKED);
export type AskedInCall = Static<typeof AskedInCall>;

/** Where they stand. The answers go to the conversation as messages; `told`: all are there. */
export const CallState = oneOf("waits", "told");
export type CallState = Static<typeof CallState>;

/** A message to a ticket's thread, until it is there. */
const Letter = obj({
	id: str(),
	conversation: opt(ConversationKey),
	text: str(),
	/** It may have arrived. */
	sending: opt(bool()),
	/** What the letter said before; that may have arrived in its place. */
	insteadOf: opt(str()),
});
export type Letter = Static<typeof Letter>;

/** One run at a ticket by one thread. */
export const AttemptRecord = obj({
	id: str(),
	session: union([SessionId, nul()]),
	startedAt: EpochMs,
	endedAt: union([EpochMs, nul()]),
	status: oneOf("launching", "running", "reported", "failed", "stopped", "cancelled"),
});
export type AttemptRecord = Static<typeof AttemptRecord>;

/** What a thread is told to do. */
export const BRIEF = {
	context: opt(str()),
	constraints: opt(str()),
	/** When the work is done. */
	done: opt(str()),
	/** What shows that it is. */
	proof: opt(str()),
};

/**
 * Where a ticket stands. A thread that says it is done is `ready`; only shipping or closing it makes it `resolved`.
 * `shipping`: the server is merging it, or opening its pull request.
 */
export const TicketState = oneOf(
	"queued",
	"launching",
	"working",
	"needs_you",
	"ready",
	"shipping",
	"resolved",
	"failed",
	"cancelled",
);
export type TicketState = Static<typeof TicketState>;

/** The longest time to a checkpoint, in minutes. */
export const CHECK_MAX = 240;

/** What a ticket's thread does at this moment, short enough to read at each checkpoint. */
export const ThreadSnapshot = obj({
	taskId: str(),
	title: str(),
	workState: TicketState,
	execution: ExecutionState,
	branch: union([str(), nul()]),
	checkAt: union([EpochMs, nul()]),
	/** When its current attempt began. */
	startedAt: EpochMs,
	updatedAt: EpochMs,
	/** When this was read, to compare the other times with. */
	now: EpochMs,
	main: obj({
		run: oneOf("busy", "failed", "stopped", "idle", "archived"),
		tool: opt(str()),
		/** The start of the call's arguments, as JSON. */
		args: opt(str()),
		lastActivityAt: EpochMs,
		/** The tool rounds of its run so far. */
		rounds: opt(int()),
		/** What it waits for a person to answer. */
		question: opt(str()),
		error: opt(str()),
	}),
	/** Those at work first, then the newest. */
	subagents: arr(
		obj({
			name: str(),
			/** `asks`: it waits for a person's answer to `question`. */
			state: oneOf("busy", "asks", "failed", "stopped", "idle"),
			tool: opt(str()),
			args: opt(str()),
			question: opt(str()),
			startedAt: EpochMs,
			/** 0 while it works. */
			endedAt: EpochMs,
			/** The start of the last thing it wrote; of a thread's own code reviewer, each of its answers whole. */
			said: opt(str()),
			/** Why it goes on or doesn't; left out once it is done. */
			condition: opt(Condition),
		}),
	),
	activityLine: opt(str()),
	/** Why the ticket's work goes on or doesn't. */
	condition: opt(Condition),
});
export type ThreadSnapshot = Static<typeof ThreadSnapshot>;

/** An answer a ticket's thread got. It counts on that ticket only, and stays when a later report drops its question. */
export const TicketAnswer = obj({
	id: str(),
	question: str(),
	choice: str(),
	/** What the question was about, and what the choice stood for. */
	about: opt(str()),
	/** The prototype whose direction it picked. The next round of that prototype drops it. `designWishes` has the wishes. */
	prototype: opt(WidgetId),
	by: str(),
	/** The change of an approved design that a person agreed to with it. Nothing else lets built work differ. */
	agreed: opt(DesignChange),
	/** The proposed change it answers, whatever it says. */
	change: opt(DesignChange),
	/** It counts no more: the design was chosen anew, or a newer answer to the same `change` took its place. */
	withdrawn: opt(bool()),
	at: EpochMs,
});
export type TicketAnswer = Static<typeof TicketAnswer>;

/** Whether a ticket's layout or interaction is still open, whatever its model and whether its thread orchestrates. */
export const TicketDesign = obj({
	/** Its thread explores the design before it builds. */
	first: bool(),
	why: str(),
	/** The person said so, so only their word changes it. */
	asked: opt(bool()),
	/** `false`: a small change, for the approver `major`. Left out: it counts as a major one. */
	major: opt(bool()),
});
export type TicketDesign = Static<typeof TicketDesign>;

const DESIGN_RULES = {
	/**
	 * When a ticket's design is prototyped before it is built. `auto`: where Chief finds it open. `ui`: for each ticket
	 * that changes what people see. `asked`: only where the person asked for it.
	 */
	when: oneOf("auto", "ui", "asked", "never"),
	/** How many directions a prototype has. */
	variants: int(DIRECTIONS),
	/** Who chooses between them, which is never a yes to ship. `major`: the person, and Chief for small changes. */
	approver: oneOf("person", "chief", "major"),
};
export const DesignRules = obj({
	...DESIGN_RULES,
	/** Someone set the number, so a prototype has exactly that many. Left out: fewer will do where one would repeat another. */
	exact: opt(bool()),
});
export type DesignRules = Static<typeof DesignRules>;

const OWN_DESIGN_RULES = {
	when: opt(DESIGN_RULES.when),
	variants: opt(DESIGN_RULES.variants),
	approver: opt(DESIGN_RULES.approver),
};
/** Those one place or one ticket has of its own. */
export const OwnDesignRules = obj(OWN_DESIGN_RULES);
export type OwnDesignRules = Static<typeof OwnDesignRules>;

const DESIGN_RULES_CHANGE = {
	when: opt(union([DESIGN_RULES.when, nul()])),
	variants: opt(union([DESIGN_RULES.variants, nul()])),
	approver: opt(union([DESIGN_RULES.approver, nul()])),
};

/** `asked`: the person said so. An agent's change of one ticket's rules is refused without it. */
const PERSONS_WORD = { asked: opt(bool()) };

/** What happens to finished work once it passed review. `ask`: a person accepts it, and then it merges. */
export const Ship = oneOf("ask", "pull", "merge");
export type Ship = Static<typeof Ship>;

const RULES = {
	ship: Ship,
	/** How many threads work at once when tickets start by themselves. */
	threads: int({ min: 1, max: 6 }),
	/** Who starts queued tickets. `self`: they start by themselves. */
	start: oneOf("self", "hand"),
	/** The model a new conversation starts with. */
	chiefModel: ModelChoice,
};
export const Rules = obj({
	...RULES,
	designRules: DesignRules,
	/** Of tickets that name none of their own. */
	defaultModel: ModelChoice,
	/** Of build/edit subagents in orchestrated threads. */
	worker: WorkerChoice,
	/** Of read-only subagents, Chief's too. */
	reader: ReaderChoice,
	/** Of the code reviewers of the tickets' threads. */
	reviewer: ReviewerChoice,
	/** Of tickets that are `heavy`. */
	heavy: ModelChoice,
});
export type Rules = Static<typeof Rules>;

/**
 * The rules one place chose. In a project, one left out follows the shared rules; in those, `STARTING_RULES`, and for
 * `worker`, `reader` and `reviewer` Orchestrate's defaults. There `null` is a choice of its own: same as the session.
 */
export const OwnRules = obj({
	ship: opt(RULES.ship),
	threads: opt(RULES.threads),
	start: opt(RULES.start),
	chiefModel: opt(ModelChoice),
	defaultModel: opt(ModelChoice),
	worker: opt(WorkerChoice),
	reader: opt(ReaderChoice),
	reviewer: opt(ReviewerChoice),
	heavy: opt(ModelChoice),
	designRules: opt(OwnDesignRules),
});
export type OwnRules = Static<typeof OwnRules>;

const ModelBack = opt(union([ModelChoice, nul()]));
/** Drops the place's own `worker`, `reader` or `reviewer`, where `null` is a choice of its own. */
const Shared = lit("shared");
/** The rules given change, the others stay; `null` drops the place's own choice, and for `worker`, `reader` and `reviewer` `"shared"` does. */
export const RulesChange = obj({
	ship: opt(union([RULES.ship, nul()])),
	threads: opt(union([RULES.threads, nul()])),
	start: opt(union([RULES.start, nul()])),
	chiefModel: ModelBack,
	defaultModel: ModelBack,
	worker: opt(union([WorkerChoice, Shared])),
	reader: opt(union([ReaderChoice, Shared])),
	reviewer: opt(union([ReviewerChoice, Shared])),
	designRules: opt(obj(DESIGN_RULES_CHANGE)),
});
export type RulesChange = Static<typeof RulesChange>;

export const TicketReport = obj({
	...REPORT,
	commit: COMMIT,
	/** What the thread ran on that commit. */
	checks: opt(arr(TicketCheck)),
	/** For the person: what the whole ticket changed for them, in plain words that need no earlier report. */
	briefing: opt(str()),
	visuals: opt(arr(ReportVisual)),
	/** Its number on the ticket, in the order reports were sent. It never changes. Left out: from before they were counted. */
	revision: opt(int()),
	at: EpochMs,
});
export type TicketReport = Static<typeof TicketReport>;

/**
 * How the work compares with one side of its approved design. `agreed`: it differs as a person agreed to on the ticket.
 * `missing`: nothing shows it. `none`: the design has nothing of it.
 */
export const DesignCompared = obj({
	result: oneOf("matches", "differs", "agreed", "missing", "none"),
	/** What was compared, or what differs or is missing. */
	note: str({ min: 1 }),
	/** For `agreed`: the `id`s of the `answers` that agreed to each of these changes. */
	answers: opt(arr(str())),
});
export type DesignCompared = Static<typeof DesignCompared>;

/** The work beside the design that `round` approved. */
export const DesignVerdict = obj({
	round: str(),
	sizes: DesignCompared,
	states: DesignCompared,
	interactions: DesignCompared,
});
export type DesignVerdict = Static<typeof DesignVerdict>;

/** Chief's verdict on the latest report; the next report drops it. */
export const TicketReview = obj({
	/** The commit it read; `null` for work without commits. */
	commit: union([str(), nul()]),
	pass: bool(),
	note: opt(str()),
	/** One for each approved design, where the work was compared with it. */
	designs: opt(arr(DesignVerdict)),
	at: EpochMs,
});
export type TicketReview = Static<typeof TicketReview>;

/** A verdict on the report that was read. Refused once a newer one took its place, also one of the same commit or of none. */
export const ReviewTask = obj({
	taskId: str(),
	/** Of the report it judges; `null` for one from before they were counted. */
	revision: union([int(), nul()]),
	commit: union([str(), nul()]),
	pass: bool(),
	note: opt(str()),
	/** One for each approved design of the ticket. */
	designs: opt(arr(DesignVerdict)),
});
export type ReviewTask = Static<typeof ReviewTask>;

/** Whether the reported commit merges into its base, as last tried before its review. A conflict goes to the thread instead. */
export const TicketMergeCheck = union([
	/** `tip`: the commit `base` was at. */
	obj({ result: lit("clean"), base: str(), tip: str(), at: EpochMs }),
	/** It could not be found out, with why and what git said. It may conflict. */
	obj({ result: lit("unknown"), reason: ShipRefusal, said: str(), at: EpochMs }),
]);
export type TicketMergeCheck = Static<typeof TicketMergeCheck>;

/** A yes to ship. It outlives a conflict, so the person is not asked twice. */
export const Approval = obj({
	by: str(),
	/** What the person said, where an agent accepted for them. */
	words: opt(str()),
	at: EpochMs,
});
export type Approval = Static<typeof Approval>;

/** How accepted work left the project's hands. Without an `approval` on the ticket, the shipping rule did it. */
export const Shipped = union([
	obj({
		how: lit("merge"),
		commit: str(),
		base: str(),
		at: EpochMs,
		/** The commit that reverted it. */
		takenBack: opt(obj({ commit: str(), at: EpochMs })),
		/**
		 * What becomes of the ticket's worktree. `leaving`: it goes once its thread is archived. `kept`: `why` says what is in
		 * it, or who has it. Left out: from before worktrees went by themselves, so it stays.
		 */
		worktree: opt(union([obj({ state: oneOf("leaving", "removed") }), obj({ state: lit("kept"), why: str() })])),
	}),
	obj({ how: lit("pull"), number: int(), url: str(), at: EpochMs }),
	/** Chief merged nothing: work without commits, or accepted before Chief could ship. */
	obj({ how: lit("none"), at: EpochMs }),
]);
export type Shipped = Static<typeof Shipped>;

/** How much of an event's words a ticket keeps, and how many events. */
export const SAID_MAX = 300;
export const HISTORY_MAX = 60;

/** One step of a ticket's work, kept because reports and reviews replace each other. */
export const TicketEvent = obj({
	kind: oneOf(
		"started",
		"reminded",
		"stalled",
		"told",
		"asked",
		"blocked",
		"answered",
		"answerTakenBack",
		"reported",
		"failed",
		"returned",
		"notPassed",
		"passed",
		"accepted",
		"conflict",
		"mergeUnknown",
		"refused",
		"shipped",
		"takenBack",
		"closed",
	),
	at: EpochMs,
	by: opt(str()),
	said: opt(str()),
});
export type TicketEvent = Static<typeof TicketEvent>;

/** Why reviewed work did not ship. `said`: in git's or GitHub's words, or Pi's. */
export const ShipProblem = obj({
	reason: ShipRefusal,
	said: str(),
	/** For `base-in-use`, as Pi saw it last; left out: it has not looked yet. It ships by itself once that is gone. */
	blockedBy: opt(BlockedBase),
	/** Those that worked in that folder when it was found; left out: Pi could not find out. That is no proof of whose changes those are. */
	sessions: opt(arr(obj({ session: SessionId, name: str(), busy: bool(), taskId: opt(str()) }))),
	/** What only the person can settle about that, in Chief's words. Until then the wait is Chief's. */
	decision: opt(str()),
});
export type ShipProblem = Static<typeof ShipProblem>;

const TICKET = {
	id: str(),
	title: str(),
	createdAt: EpochMs,
	/** Its revision too: it goes up with every change of the ticket. */
	updatedAt: EpochMs,
	goal: str(),
	...BRIEF,
	/** Whether its thread works with Orchestrate on; `false`: solo. */
	orchestrate: bool(),
	/** Left out: nobody judged it, or the work has nothing to see. */
	design: opt(TicketDesign),
	/** Its own, over the project's. */
	designRules: opt(OwnDesignRules),
	/** All that apply, fixed when its thread started; left out: it did not start, or there were none yet. */
	designAs: opt(DesignRules),
	/** Until it starts, the one named for it, and `null` is the rules' `defaultModel`; then the one its thread started with. */
	model: union([ModelChoice, nul()]),
	/** Queued as heavy work when there were levels: until its model changes, it gets the rules' `heavy` model. */
	heavy: opt(bool()),
	/** Its own shipping rule; left out: the project's. */
	ship: opt(Ship),
	/** The rule it ships by, fixed when its thread reported `done`. */
	shipAs: opt(Ship),
	workState: TicketState,
	execution: ExecutionState,
	/** When Chief looks at it next; none once it is no longer at work. */
	checkAt: opt(union([EpochMs, nul()])),
	/** When `checkAt` was chosen. */
	checkSetAt: opt(EpochMs),
	childSession: union([SessionId, nul()]),
	branch: union([str(), nul()]),
	/** The managed worktree of `gdezan.git`; `null` without that plugin. */
	worktreeId: union([str(), nul()]),
	worktreePath: union([str(), nul()]),
	/** The worktree that was asked for, saved first. It stays until that is known to be there, so no other one is made. */
	making: opt(obj({ id: str(), location: Location })),
	attempts: arr(AttemptRecord),
	latestReport: union([TicketReport, nul()]),
	/** The last `revision` given out, over all attempts, also to a report that never came through. */
	reportRevision: opt(int()),
	/** The checks of the reports before it, the oldest first. */
	earlierChecks: opt(arr(TicketCheck)),
	/** The ticket is `needs_you` while one is open. */
	questions: arr(TicketQuestion),
	/** Those in force, the oldest first. One that was taken back is gone. */
	answers: opt(arr(TicketAnswer)),
	/** What the thread is still to be told, in order. */
	mail: arr(Letter),
	/** It lets the thread build that direction, and is no `approval` to ship. A newer prototype drops it. */
	designChoice: opt(DesignChoice),
	/** What was asked of its prototypes in every round, the oldest first. `wishesInForce` says which still hold. */
	designWishes: opt(arr(DesignWish)),
	/** What the person was shown of its design each time, the oldest first. */
	designRounds: opt(arr(DesignRound)),
	/** Work that is still to be stopped because the design waits. `helpers`: also a call of the main agent that hangs. */
	halt: opt(obj({ id: str(), who: oneOf("helpers", "all") })),
	/** Left out: not tried yet, or its base moved since. Chief hears of a ticket with a commit once it was. */
	mergeCheck: opt(TicketMergeCheck),
	review: opt(TicketReview),
	approval: opt(Approval),
	shipProblem: opt(ShipProblem),
	/** The local branch whose checkout held its merge up. It merges there or nowhere, until someone ships it again. */
	landsOn: opt(str()),
	shipped: opt(Shipped),
	/** What to fix, from the last return. */
	reviewNote: opt(str()),
	/** Why it was closed without shipping. */
	resolvedReason: opt(str()),
	/** Its work shipped, and no answer of Chief's told the person yet. `batchId`: the news Chief heard it with. */
	untold: opt(obj({ batchId: opt(str()) })),
	/** What happened to it, the oldest first. Left out: nothing since the board keeps this. */
	history: opt(arr(TicketEvent)),
	/** How often its thread was reminded since it stopped without a report. */
	stalledNudges: int(),
	/** The request it came from, so one sent twice makes one ticket. */
	requestId: opt(str()),
	/** Its place in the queue. It stays once the ticket has started, and says that it came from there. */
	queueOrder: opt(int()),
	/** Priority mirrored from `gdezan.tickets`, used to order queued pickup (urgent -> high -> medium -> low -> none). */
	priority: opt(TicketPriority),
	/** Last `updatedAt` pulled from `gdezan.tickets` for this ticket (prevents sync loops). */
	syncedTicketAt: opt(EpochMs),
	/** Last Chief `updatedAt` pushed to `gdezan.tickets` for this ticket (prevents sync loops). */
	syncedToTrackerAt: opt(EpochMs),
	/** The status last read from or written to `gdezan.tickets`, so only a change of it there acts here. */
	syncedTrackerStatus: opt(TicketStatus),
	/** Its run was stopped by moving it back to `todo` in Tickets. It stays there until Chief is assigned or starts it. */
	stoppedInTodo: opt(bool()),
	/** A person or another session has it in Tickets, so Chief holds it and leaves its status and assignee alone. */
	externallyOwned: opt(bool()),
	/** The tickets that must all be resolved before this one starts, or, once it has, before it changes what both claim. */
	dependsOn: opt(arr(str(), { min: 1 })),
	/** What no other open ticket may change meanwhile, by name, such as a stored data format. See `claims.ts`. */
	claims: opt(arr(str(), { min: 1 })),
	/** Since when its thread, which rested for a claim, may go on once fewer threads work than the rules allow. */
	resumes: opt(EpochMs),
	/** Another ticket repairs a failure for it, and its thread waits only for that, or stopped. Its place is free meanwhile. */
	restsForRepair: opt(bool()),
	/** Only a start by hand takes it from the queue. */
	holdQueue: opt(bool()),
	useWorktree: opt(bool()),
	/**
	 * It only puts merged work live, on this target: the host name of the installation it changes. It works in the
	 * project's folder and starts beside the rules' `threads`, one at a time, and one per target over all projects.
	 */
	deploy: opt(str()),
	/** Where its branch starts and its work ships to; left out: the repository's default branch. */
	baseBranch: opt(str()),
};
/** As the board keeps it. */
export const StoredTicket = obj(TICKET);
export const Ticket = obj({
	...TICKET,
	/**
	 * Why its work goes on or doesn't, as it is now: it is worked out for each reader and never stored. Left out once it is
	 * closed, and in the answer to a change.
	 */
	condition: opt(Condition),
	/** What its thread does now, and how many of its subagents are at work. Neither is stored: as `condition`. */
	activityLine: opt(str()),
	subagentCount: opt(int()),
});
export type Ticket = Static<typeof Ticket>;

/** A machine that can't be reached, and the tickets that wait for it. */
export const Outage = obj({
	/** The machine's name. */
	name: str(),
	since: EpochMs,
	/** Why, in the words of what tried to reach it. */
	said: str(),
	/** The tickets whose next step needs it. */
	waiting: arr(str()),
	/** The tickets whose threads were told, and are told again once it is back. */
	told: arr(str()),
	/** Chief was told of it. */
	chiefTold: opt(bool()),
});
export type Outage = Static<typeof Outage>;

/** A failure that tickets hit and none of them has to have caused. One thread finds the cause and repairs it for all. */
export const SharedFailure = obj({
	id: str(),
	/** What fails, by its own name, such as a test's title. */
	test: str(),
	/** How it fails. */
	error: str(),
	/** The commit that the branch of its first ticket started from. */
	base: str(),
	at: EpochMs,
	/** The ticket whose thread repairs it, or did. `null`: none of its tickets can go on with it now. */
	owner: union([str(), nul()]),
	/** The attempts whose own checks still fail with it, the owner's too, in the order they hit it. */
	members: arr(
		obj({
			taskId: str(),
			attemptId: str(),
			/** Each command that fails with it there. `checkId`: its failed run, which holds the work up until a rerun passes. */
			checks: arr(obj({ command: str(), checkId: str() })),
			/** The commit of the repair that its thread was told of. */
			told: opt(str()),
			/** Its thread had the failure and gave it to another one, so it takes it back only where nobody else can. */
			passedOn: opt(bool()),
		}),
	),
	/** What its owners found so far, the oldest first. */
	note: opt(str()),
	/** The commit that holds only the repair. No other ticket's check counts as passed by it. */
	fix: opt(obj({ commit: str(), at: EpochMs })),
});
export type SharedFailure = Static<typeof SharedFailure>;

/** One project's Chief: its conversation and everything it keeps. */
export const BOARD = {
	chief: obj({
		/** The conversation; `null` until the next message or report makes one. */
		session: union([SessionId, nul()]),
		/** The earlier ones, the oldest first. */
		past: arr(obj({ session: SessionId, endedAt: EpochMs })),
		/** Until then, reports wait in `heldTaskIds` and don't wake it. */
		holdUntil: union([EpochMs, nul()]),
		holdReason: opt(str()),
		/** Tickets with news it was not told yet. */
		heldTaskIds: arr(str()),
		/** The news on its way to it. Where nothing says that it arrived, it is sent once more, without what changed since. */
		sending: opt(
			obj({
				batchId: str(),
				text: str(),
				urgent: bool(),
				news: arr(obj({ id: str(), title: str(), at: EpochMs, shipped: bool() })),
			}),
		),
		lastWakeAt: union([EpochMs, nul()]),
		lastDigestBatchId: union([str(), nul()]),
	}),
	rules: OwnRules,
	/** By the ticket's id. */
	tasks: map(Ticket),
	/** By the machine's id; gone once it is back. */
	outages: opt(map(Outage)),
	/** Open ones, and the last that were repaired, the oldest first. */
	failures: opt(arr(SharedFailure)),
	/** Set once legacy Chief tickets and proof files have been migrated into `gdezan.tickets`. */
	migratedToTickets: opt(bool()),
	/** The tickets that others here wait on, which are done in `gdezan.tickets` and were never on this board. */
	externalDone: opt(arr(str())),
};
export const Board = obj({
	...BOARD,
	/** Never stored: those of its deployments' targets where another project deploys now. */
	targetsTaken: opt(arr(str())),
});
export type Board = Static<typeof Board>;

const SessionBoard = obj({
	...BOARD,
	targetsTaken: opt(arr(str())),
	started: opt(arr(str())),
	threads: opt(arr(SessionId)),
	threadContext: opt(obj({ claims: arr(str()), failures: str() })),
});
export type SessionBoard = Static<typeof SessionBoard>;

const ClosedTicket = obj({
	id: str(),
	title: str(),
	createdAt: EpochMs,
	updatedAt: EpochMs,
	workState: oneOf("resolved", "cancelled"),
	execution: ExecutionState,
	childSession: TICKET.childSession,
	shipped: TICKET.shipped,
	deploy: TICKET.deploy,
});
export type ClosedTicket = Static<typeof ClosedTicket>;
export type PageTicket = Ticket | ClosedTicket;
export const hasDetails = (ticket: PageTicket): ticket is Ticket => "goal" in ticket;
export const PageBoard = obj({
	...BOARD,
	/** Open work, plus closed dependencies and deployments that still affect it. */
	tasks: map(union([ClosedTicket, Ticket])),
	ticketCount: int(),
	targetsTaken: opt(arr(str())),
});
export type PageBoard = Static<typeof PageBoard>;

/** What a session does now. `asks`: it waits for a person's answer to a question of its own, not to a report. */
export const Live = oneOf("rest", "busy", "asks", "failed");
export type Live = Static<typeof Live>;

/** What a project's heading, the sidebar and a session's header need, far smaller than the board. */
export const Lead = obj({
	/** The conversation, as in `Board`. */
	session: union([SessionId, nul()]),
	live: Live,
	past: arr(SessionId),
	/** Chief was used here. */
	used: bool(),
	/** The tickets that wait for the person, and Chief's own question. */
	waiting: int(),
	/** The tickets at work that wait for nobody. */
	working: int(),
	/** The tickets' sessions that are not archived. */
	threads: arr(
		obj({
			session: SessionId,
			taskId: str(),
			workState: TicketState,
			/** Its question, else what its thread does now. */
			line: opt(str()),
			/** As on the ticket. */
			condition: opt(Condition),
			waits: bool(),
		}),
	),
});
export type Lead = Static<typeof Lead>;

const DependsOn = union([str(), arr(str())]);

export const Claims = arr(str({ min: 1, max: 120 }), { max: 8 });

/** What a thread hears of its claims. */
export const ClaimState = obj({
	/** Its own to change now. None while Chief has to say who goes on after a cancelled ticket. */
	yours: arr(str()),
	/** Those another ticket changes first. */
	waits: arr(obj({ claim: str(), taskId: str(), title: str() })),
	/** How each of its own stands and what to build on, as its instructions say it too. */
	said: arr(str()),
	/** What other open tickets claim, to notice the same thing under another name. */
	others: arr(obj({ claim: str(), taskId: str(), title: str() })),
});
export type ClaimState = Static<typeof ClaimState>;

/** One ticket to add. */
export const NewTicket = obj({
	title: str({ min: 1 }),
	goal: str({ min: 1 }),
	...BRIEF,
	/** Left out: `false`, solo. */
	orchestrate: opt(bool()),
	design: opt(TicketDesign),
	/** Left out: the project's. */
	designRules: opt(obj({ ...OWN_DESIGN_RULES, ...PERSONS_WORD })),
	/** Left out: the rules' `defaultModel`. */
	model: opt(ModelChoice),
	/** Left out: the project's rule. */
	ship: opt(Ship),
	/** The id of a ticket on the board, or of each of several. */
	dependsOn: opt(DependsOn),
	/** Where another open ticket claims one of these too, this one waits on it. */
	claims: opt(Claims),
	holdQueue: opt(bool()),
	/** Left out: true in a git repository. False works in the project's folder. */
	useWorktree: opt(bool()),
	/** As in `Ticket`. Needs `dependsOn`, and is refused with `orchestrate`, a worktree or a design of its own. */
	deploy: opt(str()),
	/** Left out: named after the title. */
	branch: opt(str()),
	baseBranch: opt(str()),
	requestId: opt(str()),
});
export type NewTicket = Static<typeof NewTicket>;

/** `expectedRevision`: the `updatedAt` the caller saw; the call is refused once it differs. Left out: not checked. */
export const QueuedTicket = { taskId: str(), expectedRevision: opt(EpochMs) };
/** The fields given change, the others stay. Once a thread has the ticket, only its title, brief, design, design rules and claims may change. */
export const TicketChange = obj({
	...QueuedTicket,
	title: opt(str({ min: 1 })),
	goal: opt(str({ min: 1 })),
	...BRIEF,
	orchestrate: opt(bool()),
	/** Refused without `asked` where the person chose it, unless a person changes it. */
	design: opt(TicketDesign),
	/** The fields given change, the others stay; `null`: the project's. */
	designRules: opt(obj({ ...DESIGN_RULES_CHANGE, ...PERSONS_WORD })),
	/** `null`: the rules' `defaultModel`. */
	model: opt(union([ModelChoice, nul()])),
	/** `null`: the project's rule. */
	ship: opt(union([Ship, nul()])),
	/** All it waits on from then on; `null` or none: nothing. */
	dependsOn: opt(union([DependsOn, nul()])),
	/** All it claims from then on; `null` or none: nothing. It can change after the start too. */
	claims: opt(union([Claims, nul()])),
	holdQueue: opt(bool()),
	/** `null`: it is no deployment. */
	deploy: opt(union([str(), nul()])),
});
export type TicketChange = Static<typeof TicketChange>;

/** What a thread reports. The server adds the time. */
export const ReportTask = obj({
	taskId: str(),
	...REPORT,
	/** Its full id, as `git rev-parse HEAD` prints it. */
	commit: COMMIT,
	checks: opt(arr(ReportedCheck)),
	stillApplies: opt(arr(StillApplies)),
	/** The question asks for a yes that only the person may give. */
	approval: opt(bool()),
	/** The question asks the person to agree to this change of an approved design. `round` left out: the one there is. */
	designChange: opt(obj({ ...DESIGN_CHANGE, round: opt(str()) })),
	briefing: opt(str({ min: 1, max: BRIEFING_MAX })),
	visuals: opt(arr(VisualAsked, { max: VISUALS_MAX })),
});
export type ReportTask = Static<typeof ReportTask>;

/** A required check of a ticket that failed. Without `sameAs` or `apartFrom`, one that may be known is not recorded yet. */
export const ClaimFailure = obj({
	taskId: str(),
	/** The command as the ticket reports it. */
	command: str({ min: 1 }),
	test: str({ min: 1, max: 300 }),
	error: str({ min: 1, max: 1_000 }),
	base: str(),
	/** The `id` of the known failure that this is. */
	sameAs: opt(str()),
	/** The `commit` of the repair of `sameAs` that is in the branch, where it fails all the same. */
	repairTried: opt(str()),
	/** The `id`s of failures of the same test that this is not. */
	apartFrom: opt(arr(str())),
});
export type ClaimFailure = Static<typeof ClaimFailure>;

export const FailureClaim = obj({
	/** `yours`: its thread repairs it. `covered`: another one does. `repaired`: that is there. `unclear`: only the failed run was kept. */
	state: oneOf("yours", "covered", "repaired", "unclear"),
	failure: union([SharedFailure, nul()]),
	/** For `unclear`: the known failures of the same test. */
	candidates: arr(SharedFailure),
	/** What its thread does now. */
	next: str(),
});
export type FailureClaim = Static<typeof FailureClaim>;

export const SettleFailure = obj({
	taskId: str(),
	failureId: str(),
	/** `own_change`: it passes on the base, so the ticket's own work causes it. `passed_on`: another thread goes on with it. */
	outcome: oneOf("repaired", "own_change", "passed_on"),
	commit: opt(str()),
	note: str({ min: 1, max: 1_000 }),
});
export type SettleFailure = Static<typeof SettleFailure>;

const Task = obj({ taskId: str() });

/** Who acts (`by`) is always the caller, so no method takes it. A ticket's methods answer the ticket as it is after them. */
export const ChiefKind = chiefPlugin.thing("board", {
	version: 39,
	// The one seeded in Pi, and one in each project where Chief was used: the nearest applies.
	override: true,
	state: {
		project: whileFollowed(Board),
		overview: whileFollowed(PageBoard),
		closed: whileFollowed(map(ClosedTicket)),
		/** The worker's synchronous harness hooks run before they can follow a member. */
		sessionBoard: union([SessionBoard, nul()]),
		/** Small and live, so a page follows it for each project it lists. Pi's says that Chief was not used. */
		lead: Lead,
	},
	methods: {
		/** The receipts a conversation mentions. Older digests identified them by time. */
		mentioned: method(union([obj({ ids: arr(str()) }), obj({ since: EpochMs })]), map(ClosedTicket)),
		receipt: method(Task, Ticket),
		/**
		 * Makes the project's board and its conversation where there is none, once however many ask, and answers both. In a
		 * project without a board, `open`, `tell` and `add` called on Pi's thing there go to the board they make. The page
		 * takes the board's address from `thing`, and hands the first message to `session` (`handOver`), so the words, the
		 * files and a failure stay the composer's own. Every other page finds the new board as the nearest one of the
		 * project's things, and the conversation in its `lead`.
		 */
		open: method(obj({}), obj({ thing: ThingId, session: SessionId })),
		/** Which ways to ship can't work at this place, and why. `null`: its machine did not answer in time. */
		shipWays: method(obj({}), union([ShipWays, nul()])),
		/** Ends the conversation and keeps the board; the next message or report starts a new one. */
		startFresh: method(obj({})),
		/** Sends Chief a message as the caller, for whoever has no composer at hand. */
		tell: method(obj({ text: str({ min: 1 }) }), obj({ session: SessionId })),
		/**
		 * On Pi's thing, the rules every project shares. Answers what applies then. A project's `chiefModel` goes to its
		 * running conversation too.
		 */
		setRules: method(RulesChange, Rules),
		/**
		 * Adds tickets behind the others. Those the rules have room for start at once, whoever adds them, and are answered as
		 * `launching`. A `deploy` needs no room, only that no other one of the project or to its target is in progress.
		 */
		add: method(obj({ tickets: arr(NewTicket, { min: 1 }) }), arr(Ticket)),
		setTicket: method(TicketChange, Ticket),
		/**
		 * Chief's verdict on the reported `commit`; `null`: the work has none. A `pass` is refused while a required
		 * check failed, was skipped or passed only on another commit, also in an earlier report, for a commit without one, and
		 * for work with no commit while its worktree has some. So is one of work with an approved design, unless `designs`
		 * finds each to match and the report has pictures beside it. It then ships by itself, unless a person has to
		 * accept it first. It waits for the ticket's `mergeCheck`, and is refused where that finds a conflict.
		 */
		review: method(ReviewTask, Ticket),
		/**
		 * Shows the person a question about a merge that waits for changes in its base's checkout (`blockedBy`); null: it is
		 * settled, and the merge waits on. It also goes away with those changes, when the work ships by itself.
		 */
		askAboutMerge: method(obj({ taskId: str(), question: union([str({ min: 1, max: 1_000 }), nul()]) }), Ticket),
		/** Ships again after `shipProblem`, or in the other way. One that waits for changes in the way ships by itself. */
		shipAs: method(obj({ taskId: str(), how: ShipHow }), Ticket),
		/** Reverts a merge. Where Chief merged nothing, the ticket goes back to review; a pull request is refused. */
		takeBack: method(Task, Ticket),
		/** `until: null` ends the hold. */
		hold: method(obj({ until: union([EpochMs, nul()]), reason: opt(str()) })),

		/**
		 * Starts one now, also one on hold or above the rules' `threads`, or a failed one again. Refused while it waits on
		 * another, and for a `deploy` while another one is in progress. It answers the ticket as `launching`; one that can't start is `failed` soon after.
		 */
		startQueued: method(obj(QueuedTicket), Ticket),
		/** Those left out come after, in the order they had. Answers the queue, the first to start first. */
		reorderQueue: method(obj({ taskIds: arr(str()) }), arr(str())),
		/** Puts a queued one first. It still waits for room, its hold, its dependencies and a start by hand, as before. */
		expedite: method(Task, Ticket),
		/** Where another ticket waits on it, it stays on the board as cancelled instead, and that one stays blocked. Answers the queue. */
		deleteQueued: method(Task, arr(str())),
		/** `steer`: reaches a thread at work at its next step, not after its turn. */
		sendToChild: method(obj({ taskId: str(), text: str({ min: 1 }), steer: opt(bool()) }), Ticket),
		/**
		 * Wakes Chief in `minutes` if the ticket is still at work then. It replaces the earlier choice, or the 12 minutes that
		 * a ticket has once its thread goes to work.
		 */
		checkIn: method(obj({ taskId: str(), minutes: num({ min: 0, max: CHECK_MAX }) }), obj({ at: EpochMs })),
		inspectThread: method(Task, ThreadSnapshot),
		/** The tickets and the messages of the project with these words. A conversation counts by what the caller may read. */
		search: method(SearchArgs, SearchPage),
		/** Finds messages in a conversation of Chief or of a ticket, and answers only a name for them. It starts a worker that is down. */
		readConversation: method(ReadArgs, PageMade),
		/** What is behind a page, for a caller who may read it now. `known`: only whether they still may. */
		conversationPage: method(obj({ page: PageRef, known: opt(bool()) }), PageRead),
		/** The messages in the order asked; `null` for one the caller may not read, or that is not there. */
		sources: method(obj({ messages: arr(MessageRef, { min: 1, max: 10 }) }), arr(union([Source, nul()]))),
		/**
		 * What the person has to hear before Chief ends a turn in silence. `waits`: the titles of those of `taskIds`, and of
		 * those reviewed `since` then, that wait for the person or for Chief's own answer, or whose thread stopped. `untold`: the news with outcomes no
		 * answer gave yet.
		 */
		owed: method(
			obj({ taskIds: arr(str()), since: EpochMs }),
			obj({ waits: arr(str()), untold: arr(obj({ batchId: str(), title: str() })) }),
		),
		/** Chief gave the person an answer with this news before it, so its outcomes are told. */
		outcomesTold: method(obj({ batchIds: arr(str()) })),
		/**
		 * Copies the files of `visuals` from the thread's machine first; refused whole if one can't be kept. Of several at
		 * once the one sent last stays, and an earlier one changes nothing.
		 */
		report: method(ReportTask, Ticket),
		/**
		 * For the ticket's own thread, before it looks into a required check that fails. Of all that hit one failure, the
		 * first owns it. The failed run stays on the ticket, and holds its work up, until a rerun passes there.
		 */
		claimFailure: method(ClaimFailure, FailureClaim),
		/**
		 * Ends what the ticket's thread does about a failure it owns; Chief may only pass it on. The others are told of a
		 * repair and check it on their own work.
		 */
		settleFailure: method(SettleFailure, obj({ failure: union([SharedFailure, nul()]) })),
		/**
		 * For the ticket's own thread: all it claims from then on. What another ticket at work claimed first is not its own
		 * until that one is closed, and `done` is refused until then. Refused where the two would wait on each other.
		 */
		claim: method(obj({ taskId: str(), claims: Claims }), ClaimState),
		/**
		 * Where the browser of the person who asks loads each file of a ticket's report and of its design's rounds for a
		 * day, by the file's id.
		 */
		proofUrls: method(Task, map(str())),
		/** One of the same files, for agents. */
		proofFile: method(obj({ taskId: str(), file: str() }), obj({ mime: str(), data: bytes() })),
		/** Shows the person the question a thread asked Chief, and leaves its answer to them. */
		/** `technical` keeps a `blocker` one, which Chief can still settle. Without it only the person answers from then on. */
		askPerson: method(obj({ taskId: str(), questionId: str(), technical: bool() }), Ticket),
		/**
		 * For the ticket's own worker, whose call asks and waits. The same call again asks nothing twice, and takes the
		 * answers once they are there.
		 */
		askInCall: method(obj({ taskId: str(), ...ASKED }), CallState),
		/** Whether the calling session's ticket may be built now, for its worker to ask before each call that could. */
		mayBuild: method(obj({}), bool()),
		/**
		 * For this ticket only. Of the agents only Chief may, and only a question that waits for it. Of a `prototype` an option is the person's
		 * `designChoice`, and words alone ask for another round. Refused where the prototype has a newer version by now.
		 */
		answerDecision: method(obj({ taskId: str(), questionId: str(), choice: str(), customText: opt(str()) }), Ticket),
		/**
		 * Asks for another round of the `prototype` that `questionId` showed, in the person's `words`. `directions` are the
		 * names it showed: one or more for `riff`, two or more for `combine`, none for `restart`. It chooses nothing. Where a
		 * person chose a direction already, it takes that choice back and stops the work, and needs its `decisionId`, so that
		 * no newer choice is lost. Refused once a newer round took the question's place. Of the agents only Chief may.
		 */
		refineDesign: method(
			obj({
				taskId: str(),
				questionId: str(),
				how: Refining,
				directions: arr(str()),
				words: str({ min: 1 }),
				decisionId: opt(str()),
			}),
			Ticket,
		),
		/** Takes back the answer `decisionId`, which the caller saw. Refused where the question has a newer one by then. */
		undoDecision: method(obj({ taskId: str(), questionId: str(), decisionId: str() }), Ticket),
		/** Lets a reported ticket ship, now or as soon as it passes review. An agent gives the person's `words`. */
		accept: method(obj({ taskId: str(), words: opt(str({ min: 1 })) }), Ticket),
		returnForFixes: method(obj({ taskId: str(), note: str({ min: 1 }) }), Ticket),
		/** Stops its thread and closes it without shipping anything. */
		resolve: method(obj({ taskId: str(), reason: str({ min: 1 }) }), Ticket),
		/** As `resolve`, for work nobody wants any more. What waits on it stays blocked until its `dependsOn` changes. */
		cancel: method(obj({ taskId: str(), reason: opt(str()) }), Ticket),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"project",
				"overview",
				"closed",
				"mentioned",
				"sessionBoard",
				"receipt",
				"lead",
				"shipWays",
				"proofUrls",
				"proofFile",
				"search",
				"readConversation",
				"conversationPage",
				"sources",
			],
			atLeast: viewer,
		},
		use: {
			label: messages.message("tickUse"),
			gives: [
				"read",
				"open",
				"startFresh",
				"tell",
				"add",
				"setTicket",
				"review",
				"askAboutMerge",
				"shipAs",
				"takeBack",
				"hold",
				"startQueued",
				"reorderQueue",
				"expedite",
				"deleteQueued",
				"sendToChild",
				"checkIn",
				"inspectThread",
				"mayBuild",
				"owed",
				"outcomesTold",
				"report",
				"claim",
				"claimFailure",
				"settleFailure",
				"askPerson",
				"askInCall",
				"answerDecision",
				"refineDesign",
				"undoDecision",
				"accept",
				"returnForFixes",
				"resolve",
				"cancel",
			],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["use", "setRules"],
			// A session's agents are Participants of their project.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Chief", input: {} },
});

/** Who the board's own messages are from, to Chief and to the threads. */
export const BOARD_NAME = "Chief";
export const CHIEF: InputAuthor = { kind: "plugin", plugin: chiefPlugin.name, name: BOARD_NAME };

/** Who a checkpoint's message is from: the agent alone reads it, so the transcript leaves it out. */
export const CHECK_NAME = "Chief checkpoint";

/** How the name of a subagent that reviews a ticket's work begins. */
export const REVIEWER = "review-";
/** Also `reviewer-…`, which subagents from before are named. */
export const isReviewer = (name: string) => /^review(er)?(-|$)/.test(name);

/** How the name of Chief's subagent that compares work with its approved design begins. */
export const COMPARER = "read-design-";

/** The `command` a thread reports the review of its own code change under, among the checks of that commit. */
export const REVIEW_CHECK = "independent code review";

/** The tool that ends a routine turn with nothing to show, by the name agents call it. */
export const ALL_WELL = agentTool(ChiefKind.name, "all-well");

/** The tool that shows the person messages as links. */
export const CITE = agentTool(ChiefKind.name, "cite");

/** The project's sessions, the one last worked in first. */
export const ProjectSessions = chiefPlugin.selection("project-sessions", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/** Every board, which the server follows to reconcile it. */
export const ProjectChiefThings = chiefPlugin.selection("project-chief", {
	kinds: [ChiefKind],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
