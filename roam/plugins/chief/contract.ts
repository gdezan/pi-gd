// Chief: the tasks a project's Chiefs gave to threads of their own, and the decisions, memory and documents they share.
// The thing seeded in Pi holds the defaults; the one in a project overrides it and holds that project's board, made when
// Chief is first used there. Data only: every facet imports it.
import {
	agentTool,
	arr,
	bool,
	EpochMs,
	editor,
	int,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { chiefPlugin } from "./plugin.ts";

/** Where a task stands. A thread that says it is done is `ready`; only accepting or resolving it makes it `resolved`. */
export const WorkState = oneOf(
	"queued",
	"launching",
	"working",
	"needs_you",
	"ready",
	"resolved",
	"failed",
	"cancelled",
);
export type WorkState = Static<typeof WorkState>;

export const TaskPriority = oneOf("high", "normal", "low");
export type TaskPriority = Static<typeof TaskPriority>;

/** What the task's thread does now. `subagents_working`: its own turn ended and its subagents go on. */
export const ExecutionState = oneOf("idle", "busy", "subagents_working", "failed", "stopped", "archived");
export type ExecutionState = Static<typeof ExecutionState>;

export const ReportStatus = oneOf("done", "blocked", "needs_decision", "failed");
export type ReportStatus = Static<typeof ReportStatus>;

export const DecisionOption = obj({ label: str(), detail: opt(str()), recommended: opt(bool()) });
export type DecisionOption = Static<typeof DecisionOption>;

const REPORT = {
	/** The attempt it reports on, so a late report of an earlier one is told apart. */
	attemptId: str(),
	status: ReportStatus,
	outcome: str(),
	evidence: opt(str()),
	notVerified: opt(str()),
	followUps: opt(arr(str())),
	proposedLearnings: opt(arr(obj({ topic: str(), text: str() }))),
	question: opt(str()),
	questionDetail: opt(str()),
	options: opt(arr(DecisionOption)),
	/** The `label` of one of `options`. */
	recommendedOption: opt(str()),
	/** Why that option is recommended. */
	reason: opt(str()),
	/** What waits for the answer. */
	holdsUp: opt(str()),
	commits: opt(int()),
	testsPassed: opt(int()),
	diffAdded: opt(int()),
	diffRemoved: opt(int()),
};

export const ChildReport = obj({ ...REPORT, at: EpochMs });
export type ChildReport = Static<typeof ChildReport>;

export const DecisionAnswer = obj({
	/** An option's `label`, or `""` where `customText` is the whole answer. */
	choice: str(),
	customText: opt(str()),
	by: str(),
	at: EpochMs,
});
export type DecisionAnswer = Static<typeof DecisionAnswer>;

/** One run at a task by one thread. */
export const AttemptRecord = obj({
	id: str(),
	session: union([SessionId, nul()]),
	startedAt: EpochMs,
	endedAt: union([EpochMs, nul()]),
	status: oneOf("launching", "running", "reported", "failed", "stopped", "cancelled"),
});
export type AttemptRecord = Static<typeof AttemptRecord>;

/** What a thread is told to do. */
const BRIEF = {
	context: opt(str()),
	constraints: opt(str()),
	/** When the work is done. */
	done: opt(str()),
	/** What shows that it is. */
	proof: opt(str()),
};

export const ChiefTask = obj({
	id: str(),
	title: str(),
	ownerChief: SessionId,
	ownerChiefName: opt(str()),
	createdAt: EpochMs,
	updatedAt: EpochMs,
	goal: str(),
	...BRIEF,
	workState: WorkState,
	execution: ExecutionState,
	/** Its thread's subagents at work now. */
	subagentCount: int(),
	activityLine: opt(str()),
	/** When its Chief looks at it next; none once it is no longer at work. */
	checkAt: opt(union([EpochMs, nul()])),
	/** When `checkAt` was chosen. */
	checkSetAt: opt(EpochMs),
	childSession: union([SessionId, nul()]),
	branch: union([str(), nul()]),
	/** The managed worktree of `gdezan.git`; `null` without that plugin. */
	worktreeId: union([str(), nul()]),
	worktreePath: union([str(), nul()]),
	model: union([ModelChoice, nul()]),
	/** Its thread starts with Orchestrate on. */
	orchestrate: bool(),
	attempts: arr(AttemptRecord),
	latestReport: union([ChildReport, nul()]),
	decisionAnswer: union([DecisionAnswer, nul()]),
	/** What undoing the last answer or acceptance goes back to. */
	previousWorkState: opt(WorkState),
	/** What to fix, from the last return. */
	reviewNote: opt(str()),
	acceptedAt: union([EpochMs, nul()]),
	resolvedReason: opt(str()),
	/** How often its thread was reminded since it stopped without a report. */
	stalledNudges: int(),
	/** The launch it came from, so a launch sent twice makes one task. */
	requestId: opt(str()),
	/** Left out: normal. */
	priority: opt(TaskPriority),
	/** Its place in the queue. It stays once the task has started, and says that it came from there. */
	queueOrder: opt(int()),
	/** The task that must be resolved before this one starts. */
	dependsOn: opt(str()),
	/** Only a start by hand takes it from the queue. */
	holdQueue: opt(bool()),
	/** How a queued task starts, as for a launch. A queued task's `branch` is the name its branch gets. */
	useWorktree: opt(bool()),
	baseBranch: opt(str()),
	/** Auto-pull started it. */
	pulledFromQueue: opt(bool()),
});
export type ChiefTask = Static<typeof ChiefTask>;

/** The longest time to a checkpoint, in minutes. */
export const CHECK_MAX = 240;

/** What a task's thread does at this moment, short enough to read at each checkpoint. */
export const ThreadSnapshot = obj({
	taskId: str(),
	title: str(),
	workState: WorkState,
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
			/** The start of the last thing it wrote. */
			said: opt(str()),
		}),
	),
	activityLine: opt(str()),
});
export type ThreadSnapshot = Static<typeof ThreadSnapshot>;

export const ProjectDecision = obj({
	id: str(),
	question: str(),
	choice: str(),
	reason: opt(str()),
	sourceTaskId: opt(str()),
	sourceTitle: opt(str()),
	by: str(),
	at: EpochMs,
	/** The decision that replaced it. */
	supersededBy: opt(str()),
});
export type ProjectDecision = Static<typeof ProjectDecision>;

export const MemoryStatus = oneOf("curated", "proposed");
export type MemoryStatus = Static<typeof MemoryStatus>;

export const ProjectMemory = obj({
	id: str(),
	topic: str(),
	text: str(),
	sourceTaskId: opt(str()),
	sourceTitle: opt(str()),
	status: MemoryStatus,
	at: EpochMs,
});
export type ProjectMemory = Static<typeof ProjectMemory>;

export const ProjectDocLink = obj({ thingId: str(), title: str(), note: opt(str()), addedAt: EpochMs });
export type ProjectDocLink = Static<typeof ProjectDocLink>;

/** `null`: the default applies. */
const ChildLead = union([ModelChoice, nul()]);

/** One session's Chief mode. */
export const ChiefSessionState = obj({
	on: bool(),
	updatedAt: EpochMs,
	childLeadModel: ChildLead,
	/** Until then, reports wait in `heldTaskIds` and don't wake it. */
	holdUntil: union([EpochMs, nul()]),
	holdReason: opt(str()),
	heldTaskIds: arr(str()),
	lastWakeAt: union([EpochMs, nul()]),
	lastDigestBatchId: union([str(), nul()]),
});
export type ChiefSessionState = Static<typeof ChiefSessionState>;

/** What a person chose on the start screen for the session they start next. */
export const NextChiefChoice = obj({ on: bool(), childLeadModel: ChildLead });
export type NextChiefChoice = Static<typeof NextChiefChoice>;
export const NextChiefChoices = map(NextChiefChoice);

export const ChiefBoardData = obj({
	/** The model a new thread starts with; `null` in a project: Pi's, and in Pi: the session default. */
	childLeadModel: ChildLead,
	/** By session. */
	chiefs: map(ChiefSessionState),
	/** By the task's id. */
	tasks: map(ChiefTask),
	decisions: arr(ProjectDecision),
	memories: arr(ProjectMemory),
	docs: arr(ProjectDocLink),
	/** Accepting or resolving a task starts the next queued one; left out: on. */
	autoPull: opt(bool()),
	/** Goes up with every change. */
	revision: int(),
});
export type ChiefBoardData = Static<typeof ChiefBoardData>;
export const EMPTY_BOARD: ChiefBoardData = {
	childLeadModel: null,
	chiefs: {},
	tasks: {},
	decisions: [],
	memories: [],
	docs: [],
	autoPull: true,
	revision: 0,
};

/** One thread to start. */
export const LaunchTask = obj({
	title: str({ min: 1 }),
	goal: str({ min: 1 }),
	...BRIEF,
	/** Left out: the Chief's child lead, else the board's. */
	model: opt(ModelChoice),
	/** Left out: true for worktree tasks in a git repo; false reuses the project folder (e.g. research). */
	useWorktree: opt(bool()),
	/** Left out: on, except with `useWorktree: false`. */
	orchestrate: opt(bool()),
	/** Left out: named after the title. */
	branch: opt(str()),
	/** Left out: the repository's default branch. */
	baseBranch: opt(str()),
	requestId: opt(str()),
});
export type LaunchTask = Static<typeof LaunchTask>;

export const Launch = obj({ ownerChief: SessionId, tasks: arr(LaunchTask, { min: 1 }) });
export type Launch = Static<typeof Launch>;

/** One task to keep for later. The fields a launch has too mean the same. */
export const QueueTask = obj({
	title: str({ min: 1 }),
	goal: str({ min: 1 }),
	...BRIEF,
	priority: opt(TaskPriority),
	/** The id of a task on the board. */
	dependsOn: opt(str()),
	holdQueue: opt(bool()),
	useWorktree: opt(bool()),
	orchestrate: opt(bool()),
	/** Left out: chosen when it starts, as for a launch. */
	model: opt(ModelChoice),
	branch: opt(str()),
	baseBranch: opt(str()),
});
export type QueueTask = Static<typeof QueueTask>;

/** `expectedRevision`: the `updatedAt` the caller saw; the call is refused once it differs. Left out: not checked. */
export const QueuedTicket = { taskId: str(), expectedRevision: opt(EpochMs) };
/** What can change while a task is queued. */
export const QueueOptions = obj({
	...QueuedTicket,
	title: opt(str({ min: 1 })),
	goal: opt(str({ min: 1 })),
	...BRIEF,
	priority: opt(TaskPriority),
	dependsOn: opt(union([str(), nul()])),
	holdQueue: opt(bool()),
	useWorktree: opt(bool()),
	orchestrate: opt(bool()),
	model: opt(ChildLead),
});
export type QueueOptions = Static<typeof QueueOptions>;

/** What a thread reports. The server adds the time. */
export const ReportTask = obj({ taskId: str(), ...REPORT });
export type ReportTask = Static<typeof ReportTask>;

const Task = obj({ taskId: str() });
const Memory = obj({ memoryId: str() });

/** Who acts (`by`) is always the caller, so no method takes it. Task methods answer the task as it is after them. */
export const ChiefKind = chiefPlugin.thing("board", {
	version: 2,
	// The one seeded in Pi, and one in each project where Chief was used: the nearest applies.
	override: true,
	state: {
		board: ChiefBoardData,
		/** By person. */
		next: NextChiefChoices,
	},
	methods: {
		/**
		 * With `childLeadModel`, also chooses that session's child lead. Pi's board passes this, `queue`, `launch` and `holdUpdates` on to
		 * the board of the session's project, which it makes when Chief comes on there.
		 */
		setMode: method(obj({ session: SessionId, on: bool(), childLeadModel: opt(ChildLead) })),
		setDefaultChildLead: method(obj({ model: ChildLead })),
		/** For the caller's own next session. */
		setNext: method(NextChiefChoice),
		/** What `person` chose for the session they just started; it is no other session's then. */
		takeNext: method(obj({ person: PersonId }), union([NextChiefChoice, nul()])),

		/** Answers one task for each asked, in their order. One that could not start is `failed`; the others go on. */
		launch: method(Launch, arr(ChiefTask)),
		/** Keeps tasks for later, each behind those of its priority. */
		queue: method(obj({ ownerChief: SessionId, tasks: arr(QueueTask, { min: 1 }) }), arr(ChiefTask)),
		/** Starts one now, also one on hold, unless it is blocked. One that could not start is `failed`. */
		startQueued: method(obj(QueuedTicket), ChiefTask),
		/** Those left out come after, in the order they had. */
		reorderQueue: method(obj({ taskIds: arr(str()) })),
		setQueueOptions: method(QueueOptions, ChiefTask),
		/** What waited on it waits no more. */
		deleteQueued: method(Task),
		setAutoPull: method(obj({ on: bool() })),
		/** `steer`: reaches a thread at work at its next step, not after its turn. */
		sendToChild: method(obj({ taskId: str(), text: str({ min: 1 }), steer: opt(bool()) }), ChiefTask),
		/** Wakes the task's Chief in `minutes` if the task is still at work then. A later choice replaces the earlier. */
		checkIn: method(obj({ taskId: str(), minutes: num({ min: 0, max: CHECK_MAX }) }), obj({ at: EpochMs })),
		inspectThread: method(Task, ThreadSnapshot),
		report: method(ReportTask, ChiefTask),
		answerDecision: method(obj({ taskId: str(), choice: str(), customText: opt(str()) }), ChiefTask),
		undoDecision: method(Task, ChiefTask),
		accept: method(Task, ChiefTask),
		/** Restores its thread too. */
		undoAccept: method(Task, ChiefTask),
		returnForFixes: method(obj({ taskId: str(), note: str({ min: 1 }) }), ChiefTask),
		/** Closes a task without accepting a report. */
		resolve: method(obj({ taskId: str(), reason: str({ min: 1 }) }), ChiefTask),
		/** Stops its thread and closes it. As every task closed, its thread is archived then. */
		cancel: method(obj({ taskId: str(), reason: opt(str()) }), ChiefTask),
		/** Makes `session` the task's Chief. */
		claim: method(obj({ taskId: str(), session: SessionId }), ChiefTask),
		/** `until: null` ends the hold. */
		holdUpdates: method(obj({ session: SessionId, until: union([EpochMs, nul()]), reason: opt(str()) })),
		/** The fields given change, the others stay. */
		updateTaskMeta: method(
			obj({
				taskId: str(),
				title: opt(str({ min: 1 })),
				goal: opt(str({ min: 1 })),
				...BRIEF,
			}),
			ChiefTask,
		),

		/** With `memoryId`, changes that one. `status` left out: `curated`. */
		saveMemory: method(
			obj({
				memoryId: opt(str()),
				topic: str({ min: 1 }),
				text: str({ min: 1 }),
				sourceTaskId: opt(str()),
				status: opt(MemoryStatus),
			}),
			ProjectMemory,
		),
		/** Makes a proposed one curated. */
		promoteMemory: method(Memory, ProjectMemory),
		/** Drops a proposed one. */
		dismissMemory: method(Memory),
		deleteMemory: method(Memory),

		recordDecision: method(
			obj({
				question: str({ min: 1 }),
				choice: str({ min: 1 }),
				reason: opt(str()),
				sourceTaskId: opt(str()),
			}),
			ProjectDecision,
		),
		/** Records the decision that replaces `decisionId`, and answers it. `question` left out: the same one. */
		supersedeDecision: method(
			obj({
				decisionId: str(),
				question: opt(str({ min: 1 })),
				choice: str({ min: 1 }),
				reason: opt(str()),
				sourceTaskId: opt(str()),
			}),
			ProjectDecision,
		),

		/** Attaching one again changes its title and note. */
		attachDoc: method(obj({ thingId: str(), title: str({ min: 1 }), note: opt(str()) }), ProjectDocLink),
		detachDoc: method(obj({ thingId: str() })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["board"], atLeast: viewer },
		start: {
			label: messages.message("tickStart"),
			for: "people",
			gives: ["read", "next", "setNext"],
			atLeast: viewer,
		},
		use: {
			label: messages.message("tickUse"),
			gives: [
				"read",
				"setMode",
				"takeNext",
				"launch",
				"queue",
				"startQueued",
				"reorderQueue",
				"setQueueOptions",
				"deleteQueued",
				"setAutoPull",
				"sendToChild",
				"checkIn",
				"inspectThread",
				"report",
				"answerDecision",
				"undoDecision",
				"accept",
				"undoAccept",
				"returnForFixes",
				"resolve",
				"cancel",
				"claim",
				"holdUpdates",
				"updateTaskMeta",
				"saveMemory",
				"recordDecision",
				"attachDoc",
			],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: [
				"use",
				"setDefaultChildLead",
				"promoteMemory",
				"dismissMemory",
				"deleteMemory",
				"supersedeDecision",
				"detachDoc",
			],
			// A session's agents are Participants of their project.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Chief", input: {} },
});

/** Who a checkpoint's message is from: the agent alone reads it, so the transcript leaves it out. */
export const CHECK_NAME = "Chief checkpoint";

/** The tool that ends a checkpoint's turn with nothing to show, by the name agents call it. */
export const ALL_WELL = agentTool(ChiefKind.name, "all-well");

/** Every board, which the server follows to reconcile it. */
export const ProjectChiefThings = chiefPlugin.selection("project-chief", {
	kinds: [ChiefKind],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
