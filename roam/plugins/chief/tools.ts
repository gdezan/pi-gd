// The agents' side of everything Chief shows: the mode in the message box's menu, the project's board with its tasks,
// and the memory, decisions and documents its threads share.
import {
	agentTool,
	arr,
	bool,
	type Context,
	type Ctx,
	described,
	EpochMs,
	forbidden,
	idOf,
	int,
	invalid,
	isChordError,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	type Static,
	sessionOf,
	str,
	ThingsList,
	union,
	until,
	type WithTicks,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	type KindToolsDeclaration,
	ROLE_FIX,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	CHECK_MAX,
	ChiefKind,
	ChiefTask,
	ExecutionState,
	LaunchTask,
	MemoryStatus,
	ProjectDecision,
	ProjectDocLink,
	ProjectMemory,
	QueuedTicket,
	QueueOptions,
	QueueTask,
	ReportTask,
	TaskPriority,
	ThreadSnapshot,
	WorkState,
} from "./contract.ts";
import { attemptOf, isClosed, taskOf } from "./instructions.ts";
import { AT_ONCE, autoPulls, queuedIn } from "./queue.ts";

type Here = SessionObjects["here"];
type Scope = Ctx<PiRoamPrincipal>;
type Board = WithTicks<typeof ChiefKind.contract, ["use"]>;

const named = (verb: string) => agentTool(ChiefKind.name, verb);
const TASK = `\`taskId\` is a task's \`id\` from ${named("overview")}.`;
const TICKET = `${TASK} Pass its \`updatedAt\` as \`expectedRevision\` to refuse if it has changed.`;
const MODELS = `\`provider\` and \`model\` from a row of ${agentTool(ModelProvider.name, "models")}`;

const TaskId = obj({ taskId: str() });
const ChildLead = union([ModelChoice, nul()]);

/** What only a task that is or was queued has. */
const QUEUED = {
	priority: opt(TaskPriority),
	queueOrder: opt(described(int(), "Its place in the queue, the lowest first")),
	dependsOn: opt(described(str(), "The task it waits on")),
	holdQueue: opt(described(bool(), "Auto-pull passes it over: the person wants it to wait")),
	useWorktree: opt(bool()),
	pulledFromQueue: opt(described(bool(), "Auto-pull started it")),
};

/** A task after a change, without its brief and report. */
const TaskNow = obj({
	id: str(),
	title: str(),
	workState: WorkState,
	execution: ExecutionState,
	ownerChief: SessionId,
	childSession: union([SessionId, nul()]),
	attemptId: described(str(), "Its current attempt"),
	branch: union([str(), nul()]),
	worktreePath: union([str(), nul()]),
	activityLine: opt(str()),
	resolvedReason: opt(str()),
	...QUEUED,
});

function taskNow(task: ChiefTask): Static<typeof TaskNow> {
	const { id, title, workState, execution, ownerChief, childSession, branch, worktreePath } = task;
	const { activityLine, resolvedReason } = task;
	return {
		...{
			id,
			title,
			workState,
			execution,
			ownerChief,
			childSession,
			attemptId: attemptOf(task),
			branch,
			worktreePath,
		},
		...(activityLine === undefined ? {} : { activityLine }),
		...(resolvedReason === undefined ? {} : { resolvedReason }),
		...Object.fromEntries(
			(Object.keys(QUEUED) as (keyof typeof QUEUED)[]).flatMap((key) =>
				task[key] === undefined ? [] : [[key, task[key]]],
			),
		),
	};
}

/** Writes in the transcript which tasks one launch started. */
type Dispatched = (taskIds: string[], context: Context) => Promise<void>;

export const chiefTools = (dispatched: Dispatched): KindToolsDeclaration => ({
	description:
		"Chief: the project's child threads and their tasks, reports and decisions, and the memory and documents they share; start, answer and review them.",
	tools: ({ here }) => [
		status(here),
		configure(here),
		overview(here),
		launch(here, dispatched),
		queue(here),
		taskTool(here, {
			name: "start-queued",
			description:
				"Starts one queued task's thread now, also one on hold; needs Chief mode on. Refused while the task it " +
				`depends on is not resolved. ${TICKET}`,
			parameters: obj(QueuedTicket),
			act: (board, args, ctx) => board.startQueued(args, ctx),
		}),
		reorderQueue(here),
		taskTool(here, {
			name: "set-queue-options",
			description:
				"Changes a queued task: its title, brief, or how it starts, as `queue` takes them. The fields you give " +
				"change, the others stay; a new `priority` moves it in the queue, null takes away `dependsOn` or `model`. " +
				TICKET,
			parameters: QueueOptions,
			act: async (board, args, ctx) => {
				if (!Object.keys(args).some((key) => key !== "taskId" && key !== "expectedRevision"))
					throw invalid("args", "chief: give at least one field to change");
				await offered(here, [args.model], ctx);
				return board.setQueueOptions(args, ctx);
			},
		}),
		deleteQueued(here),
		setAutoPull(here),
		taskTool(here, {
			name: "send-to-child",
			description:
				"Sends a follow-up or an instruction to a task's existing thread, with its context. A thread at work gets it " +
				`after its turn, or with \`steer: true\` at its next step, inside the turn, once the call it runs has ended. ${TASK}`,
			parameters: obj({ taskId: str(), text: str({ min: 1 }), steer: opt(bool()) }),
			act: (board, args, ctx) => board.sendToChild(args, ctx),
		}),
		checkIn(here),
		inspectThread(here),
		allWell(),
		taskTool(here, {
			name: "report",
			description:
				"Reports on the task your session is the thread of, which wakes its Chief. `taskId` and `attemptId` are in " +
				`your instructions and in ${named("status")}. \`done\`: give \`outcome\`, \`evidence\` and \`notVerified\`. ` +
				"`needs_decision`: also `question`, `options`, `recommendedOption` (an option's `label`), `reason` and " +
				"`holdsUp`. `blocked` or `failed`: say in `outcome` what you tried and what you need.",
			parameters: ReportTask,
			act: (board, args, ctx) => {
				if (args.status === "needs_decision" && args.question === undefined)
					throw invalid("args", "chief: `needs_decision` needs a `question`");
				return board.report(args, ctx);
			},
		}),
		taskTool(here, {
			name: "answer-decision",
			description:
				`Answers the decision a \`needs_you\` task waits for, and tells its thread. ${TASK} \`choice\` is an option's ` +
				"`label` from its `latestReport`, or empty with the whole answer in `customText`. Never give the person's " +
				"approval for them.",
			parameters: obj({ taskId: str(), choice: str(), customText: opt(str()) }),
			act: (board, args, ctx) => board.answerDecision(args, ctx),
		}),
		taskTool(here, {
			name: "undo-decision",
			description: `Takes back the last answer to a task's decision, so that it waits again. ${TASK}`,
			parameters: TaskId,
			act: (board, args, ctx) => board.undoDecision(args, ctx),
		}),
		taskTool(here, {
			name: "accept",
			description: `Accepts a \`ready\` task's report, which resolves the task and archives its thread. Check its evidence first. ${TASK}`,
			parameters: TaskId,
			act: (board, args, ctx) => board.accept(args, ctx),
		}),
		taskTool(here, {
			name: "undo-accept",
			description: `Takes back an acceptance: the task goes back to review, and its thread is restored. ${TASK}`,
			parameters: TaskId,
			act: (board, args, ctx) => board.undoAccept(args, ctx),
		}),
		taskTool(here, {
			name: "return-for-fixes",
			description: `Returns a \`ready\` task to its thread; \`note\` says exactly what to fix. ${TASK}`,
			parameters: obj({ taskId: str(), note: str({ min: 1 }) }),
			act: (board, args, ctx) => board.returnForFixes(args, ctx),
		}),
		taskTool(here, {
			name: "resolve",
			description: `Closes a task without accepting a report, and archives its thread; \`reason\` says why. ${TASK}`,
			parameters: obj({ taskId: str(), reason: str({ min: 1 }) }),
			act: (board, args, ctx) => board.resolve(args, ctx),
		}),
		taskTool(here, {
			name: "cancel",
			description: `Stops and archives a task's thread, and closes the task. ${TASK}`,
			parameters: obj({ taskId: str(), reason: opt(str()) }),
			act: (board, args, ctx) => board.cancel(args, ctx),
		}),
		taskTool(here, {
			name: "claim",
			description:
				"Makes your session the task's Chief, which then gets its reports. For another Chief's task, only when the " +
				`person asks. ${TASK}`,
			parameters: TaskId,
			act: (board, args, ctx) => board.claim({ ...args, session: own(here) }, ctx),
		}),
		taskTool(here, {
			name: "update-task",
			description:
				"Changes a task's title or brief: the fields you give change, the others stay. Its thread is not told: use " +
				`${named("send-to-child")} for that. ${TASK}`,
			parameters: obj({
				taskId: str(),
				title: opt(str({ min: 1 })),
				goal: opt(str({ min: 1 })),
				context: opt(str()),
				constraints: opt(str()),
				done: opt(str()),
				proof: opt(str()),
			}),
			act: (board, args, ctx) => {
				if (Object.keys(args).length === 1) throw invalid("args", "chief: give at least one field to change");
				return board.updateTaskMeta(args, ctx);
			},
		}),
		holdUpdates(here),
		memory(here),
		decisions(here),
		docs(here),
	],
});

const Status = obj({
	on: bool(),
	childLeadModel: described(ChildLead, "The model this session's new threads get; null: the default"),
	defaultChildLeadModel: described(ChildLead, "What applies where a session chose none; null: Pi's session default"),
	globalChildLeadModel: described(ChildLead, "The default of every project that chose none"),
	holdUntil: described(union([EpochMs, nul()]), "Until then, finished threads don't wake you"),
	holdReason: opt(str()),
	heldTaskIds: described(arr(str()), "Tasks whose updates wait for the hold's end"),
	task: described(
		union([obj({ taskId: str(), attemptId: str(), title: str() }), nul()]),
		"The task this session is the thread of; null: none",
	),
});

function status(here: Here) {
	return defineTool({
		name: "status",
		description:
			"Reads whether Chief mode is on in your session, the model of its new threads, whether updates are on hold, and the task your session is the thread of.",
		parameters: obj({}),
		structuredOutputSchema: Status,
		replay: "safe",
		execute: async (_args, _api, context) => answered(await chord((ctx) => read(here, ctx), context)),
	});
}

function configure(here: Here) {
	return defineTool({
		name: "configure",
		scope: "main",
		description:
			"Changes Chief as the message box's menu does, and answers the new status. `on` switches your session's mode, " +
			"only when the person asks; Chief and Orchestrate are never on together, and running threads go on when it is " +
			`off. \`childLeadModel\` is the model new threads start with (${MODELS}); null drops the choice.`,
		parameters: obj({
			on: opt(bool()),
			childLeadModel: opt(ChildLead),
			for: opt(
				described(
					oneOf("session", "default", "global"),
					"Whose `childLeadModel`: this session's (when left out), the project's default, or the default of every project",
				),
			),
		}),
		structuredOutputSchema: Status,
		execute: async ({ on, childLeadModel, for: whose = "session" }, _api, context) => {
			if (on === undefined && childLeadModel === undefined)
				throw invalid("args", "chief: give `on` or `childLeadModel`");
			return answered(
				await chord(async (ctx) => {
					await offered(here, [childLeadModel], ctx);
					const chosen = whose === "session" && childLeadModel !== undefined ? { childLeadModel } : undefined;
					const setsDefault = async () => {
						if (childLeadModel === undefined || whose === "session") return;
						const board = await opened(here, "edit", ctx, whose === "global" ? "pi" : "own");
						await board.setDefaultChildLead({ model: childLeadModel }, ctx);
					};
					// Chief coming on may make the project's board, and going off may remove it.
					if (on !== true) await setsDefault();
					if (on !== undefined || chosen !== undefined) {
						const board = await opened(here, "use", ctx, "either");
						const session = own(here);
						const now = board.board.value.chiefs[session]?.on ?? false;
						await board.setMode({ session, on: on ?? now, ...chosen }, ctx);
					}
					if (on === true) await setsDefault();
					return read(here, ctx);
				}, context),
			);
		},
	});
}

async function read(here: Here, ctx: Scope): Promise<Static<typeof Status>> {
	const [{ board }, pi] = await Promise.all([opened(here, "read", ctx), opened(here, "read", ctx, "pi")]);
	const session = own(here);
	const mine = board.value.chiefs[session];
	const task = taskOf(board.value, session);
	const globalChildLeadModel = pi.board.value.childLeadModel;
	return {
		on: mine?.on ?? false,
		childLeadModel: mine?.childLeadModel ?? null,
		defaultChildLeadModel: board.value.childLeadModel ?? globalChildLeadModel,
		globalChildLeadModel,
		holdUntil: mine?.holdUntil ?? null,
		...(mine?.holdReason === undefined ? {} : { holdReason: mine.holdReason }),
		heldTaskIds: mine?.heldTaskIds ?? [],
		task: task === undefined ? null : { taskId: task.id, attemptId: attemptOf(task), title: task.title },
	};
}

const Overview = obj({
	counts: obj({
		needs_you: int(),
		ready: int(),
		working: described(int(), "Starting ones too"),
		queued: int(),
		failed: int(),
		resolved: int(),
		cancelled: int(),
	}),
	tasks: described(
		arr(ChiefTask),
		"Those that need someone first, then by last change; the queued ones by `queueOrder`, in which they start",
	),
	autoPull: described(bool(), `Queued tasks start by themselves while fewer than ${AT_ONCE} threads are at work`),
	chiefs: arr(
		obj({
			session: SessionId,
			on: bool(),
			yours: bool(),
			holdUntil: union([EpochMs, nul()]),
			holdReason: opt(str()),
			lastWakeAt: described(union([EpochMs, nul()]), "When it was last told what its threads did"),
		}),
	),
	decisions: described(arr(ProjectDecision), "One with `supersededBy` is no longer in force"),
	memories: obj({ curated: arr(ProjectMemory), proposed: arr(ProjectMemory) }),
	docs: arr(ProjectDocLink),
});

const ORDER: readonly WorkState[] = [
	"needs_you",
	"ready",
	"failed",
	"working",
	"launching",
	"queued",
	"resolved",
	"cancelled",
];

function overview(here: Here) {
	return defineTool({
		name: "overview",
		description:
			"Reads the project's whole board: every Chief's tasks with their brief, thread, state, subagents, attempts and " +
			"latest report; the queue and whether auto-pull is on; the counts; the Chiefs and their holds; the decisions, memory and linked documents. `closed: false` leaves out resolved and " +
			"cancelled tasks, `workStates` keeps those in these states, `taskId` only that one; the counts stay the board's.",
		parameters: obj({ closed: opt(bool()), workStates: opt(arr(WorkState)), taskId: opt(str()) }),
		structuredOutputSchema: Overview,
		replay: "safe",
		execute: async ({ closed = true, workStates, taskId }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const board = (await opened(here, "read", ctx)).board.value;
					const all = Object.values(board.tasks);
					const queue = queuedIn(board).map(({ id }) => id);
					const count = (...states: WorkState[]) =>
						all.filter(({ workState }) => states.includes(workState)).length;
					return {
						counts: {
							needs_you: count("needs_you"),
							ready: count("ready"),
							working: count("working", "launching"),
							queued: count("queued"),
							failed: count("failed"),
							resolved: count("resolved"),
							cancelled: count("cancelled"),
						},
						tasks: all
							.filter(
								(task) =>
									(closed || !isClosed(task)) &&
									(workStates === undefined || workStates.includes(task.workState)) &&
									(taskId === undefined || task.id === taskId),
							)
							.sort(
								(a, b) =>
									ORDER.indexOf(a.workState) - ORDER.indexOf(b.workState) ||
									queue.indexOf(a.id) - queue.indexOf(b.id) ||
									b.updatedAt - a.updatedAt,
							),
						autoPull: autoPulls(board),
						chiefs: Object.entries(board.chiefs).map(([session, { on, holdUntil, holdReason, lastWakeAt }]) => ({
							session: session as SessionId,
							on,
							yours: session === own(here),
							holdUntil,
							...(holdReason === undefined ? {} : { holdReason }),
							lastWakeAt,
						})),
						decisions: board.decisions,
						memories: {
							curated: board.memories.filter((each) => each.status === "curated"),
							proposed: board.memories.filter((each) => each.status === "proposed"),
						},
						docs: board.docs,
					};
				}, context),
			),
	});
}

function launch(here: Here, dispatched: Dispatched) {
	return defineTool({
		name: "launch",
		scope: "main",
		description:
			"Starts a child thread for each of `tasks`, side by side, with your session as their Chief; needs Chief mode on. " +
			`Check ${named("overview")} first: a follow-up goes to the existing thread. A brief stands alone: \`goal\`, and ` +
			"where there is something to say `context`, `constraints`, `done` (when it is finished) and `proof` (what shows " +
			"it). `title`: 3 to 6 words, a verb first. `useWorktree`: a worktree and branch of its own (when left out: in a " +
			"git repository); `orchestrate`: it delegates to subagents. Both true for coding, both false for read-only or " +
			`tiny work. \`model\` (${MODELS}) only when the person names one. A \`requestId\` sent again starts nothing ` +
			"twice. One that could not start answers `failed`; the others go on.",
		parameters: obj({ tasks: arr(LaunchTask, { min: 1 }) }),
		structuredOutputSchema: obj({ tasks: arr(TaskNow) }),
		execute: async ({ tasks }, _api, context) => {
			const started = await chord(async (ctx) => {
				const board = await opened(here, "use", ctx, "either");
				const ownerChief = own(here);
				if (board.board.value.chiefs[ownerChief]?.on !== true)
					throw invalid("args", "chief: Chief mode is off in your session, so it starts no threads");
				await offered(
					here,
					tasks.map(({ model }) => model),
					ctx,
				);
				return board.launch({ ownerChief, tasks }, ctx);
			}, context);
			// The threads are started whether or not the transcript says so.
			await dispatched(
				started.map(({ id }) => id),
				context,
			).catch((error: unknown) => reportError("chief: writing the dispatch", error, context));
			return answered({ tasks: started.map(taskNow) });
		},
	});
}

function queue(here: Here) {
	return defineTool({
		name: "queue",
		scope: "main",
		description:
			"Puts `tasks` in the queue of the project's board, with your session as their Chief. While auto-pull and your Chief " +
			`mode are on, those that can start do so at once, until ${AT_ONCE} threads are at work in the project (\`launching\` in the answer), ` +
			"and the next ones as threads report or close. A brief is as " +
			`for ${named("launch")}. \`priority\` (normal when left out) places it behind those of the same one; \`dependsOn\` ` +
			"is the `id` of a task that must be resolved first, so queue that one before it: it then starts on that one's " +
			"branch, merged or not, unless `baseBranch` says another. `holdQueue`, only when the person asks for it: only " +
			`${named("start-queued")} starts it.`,
		parameters: obj({ tasks: arr(QueueTask, { min: 1 }) }),
		structuredOutputSchema: obj({ tasks: arr(TaskNow) }),
		execute: async ({ tasks }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const board = await opened(here, "use", ctx, "either");
					await offered(
						here,
						tasks.map(({ model }) => model),
						ctx,
					);
					return { tasks: (await board.queue({ ownerChief: own(here), tasks }, ctx)).map(taskNow) };
				}, context),
			),
	});
}

const QueueNow = obj({ taskIds: described(arr(str()), "The queue as it is then, the first to start first") });

function reorderQueue(here: Here) {
	return defineTool({
		name: "reorder-queue",
		scope: "main",
		description:
			"Puts the queued tasks in the order of `taskIds`; those you leave out come after, in the order they had.",
		parameters: obj({ taskIds: arr(str(), { min: 1 }) }),
		structuredOutputSchema: QueueNow,
		execute: async (args, _api, context) =>
			answered(await chord((ctx) => changeQueue(here, (board) => board.reorderQueue(args, ctx), ctx), context)),
	});
}

function deleteQueued(here: Here) {
	return defineTool({
		name: "delete-queued",
		scope: "main",
		description: `Deletes a queued task for good; what depended on it waits no more. ${TASK}`,
		parameters: TaskId,
		structuredOutputSchema: QueueNow,
		execute: async (args, _api, context) =>
			answered(await chord((ctx) => changeQueue(here, (board) => board.deleteQueued(args, ctx), ctx), context)),
	});
}

async function changeQueue(here: Here, change: (board: Board) => Promise<unknown>, ctx: Scope) {
	const board = await opened(here, "use", ctx);
	const { revision } = board.board.value;
	await change(board);
	const now = await until(board.board, (each) => each.revision > revision, ctx);
	return { taskIds: queuedIn(now).map(({ id }) => id) };
}

function setAutoPull(here: Here) {
	return defineTool({
		name: "set-auto-pull",
		scope: "main",
		description:
			"Switches the project's auto-pull: while it is on, queued tasks that are not blocked or on hold start by " +
			`themselves, up to ${AT_ONCE} threads at work, when a Chief queues them and when a thread reports or closes. Only ` +
			"when the person asks.",
		parameters: obj({ on: bool() }),
		structuredOutputSchema: obj({ autoPull: bool() }),
		execute: async ({ on }, _api, context) => {
			await chord(async (ctx) => (await opened(here, "use", ctx)).setAutoPull({ on }, ctx), context);
			return answered({ autoPull: on });
		},
	});
}

/** A tool that changes one task and answers it as it is then. */
function taskTool<P extends object>(
	here: Here,
	{
		act,
		...tool
	}: {
		readonly name: string;
		readonly description: string;
		readonly parameters: P;
		readonly act: (board: Board, args: Static<P>, ctx: Scope) => Promise<ChiefTask>;
	},
) {
	return defineTool({
		...tool,
		scope: "main",
		structuredOutputSchema: TaskNow,
		execute: async (args, _api, context) =>
			answered(
				await chord(
					async (ctx) => taskNow(await act(await opened(here, "use", ctx), args as Static<P>, ctx)),
					context,
				),
			),
	});
}

function checkIn(here: Here) {
	return defineTool({
		name: "check-in",
		scope: "main",
		description:
			"Sets a checkpoint on one of your tasks at work and answers at once with its time (ms). If the task is still at " +
			"work then, a message with what its thread does wakes you; if it reported before, nothing comes, since its report " +
			"did. Set it, then end your turn: nothing runs meanwhile. A new one for the same task replaces the last. Woken by " +
			`one with all well, set the next and call \`all_well\` in the same script. ${TASK}`,
		parameters: obj({
			taskId: str(),
			minutes: described(num({ min: 0, max: CHECK_MAX }), `Minutes from now, up to ${CHECK_MAX}`),
		}),
		structuredOutputSchema: obj({ at: EpochMs }),
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await opened(here, "use", ctx)).checkIn(args, ctx), context)),
	});
}

function inspectThread(here: Here) {
	return defineTool({
		name: "inspect-thread",
		scope: "main",
		description:
			"What a task's thread does at this moment: the call its main agent runs with the start of its arguments, its " +
			"tool rounds, last activity and the question it waits on, and each subagent with its state (`asks`: it waits for a person), call, question " +
			"and the start of what it last wrote. Times are ms, as `now`; `endedAt` is 0 while a subagent works. Answers at " +
			`once: never call it in a loop. ${TASK}`,
		parameters: TaskId,
		structuredOutputSchema: ThreadSnapshot,
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await opened(here, "use", ctx)).inspectThread(args, ctx), context)),
	});
}

function allWell() {
	return defineTool({
		name: "all-well",
		scope: "main",
		description:
			"Ends a turn that a checkpoint woke you for when all is well and the person needs to know nothing. The turn ends " +
			"after the script, with no answer, and the transcript shows nothing of it. Call it last, and write no text. If " +
			"something is wrong or you changed something, end the turn with an answer instead.",
		parameters: obj({}),
		structuredOutputSchema: obj({}),
		replay: "safe",
		execute: async () => answered({}),
	});
}

function holdUpdates(here: Here) {
	return defineTool({
		name: "hold-updates",
		scope: "main",
		description:
			"Collects your threads' completions for `minutes`, so that they come together instead of waking you one by one; " +
			"null ends the hold now. Answers when it ends.",
		parameters: obj({ minutes: union([int({ min: 1, max: 1_440 }), nul()]), reason: opt(str()) }),
		structuredOutputSchema: obj({ holdUntil: union([EpochMs, nul()]) }),
		execute: async ({ minutes, ...reason }, _api, context) => {
			const until = minutes === null ? null : ((Date.now() + minutes * 60_000) as EpochMs);
			await chord(
				async (ctx) => (await opened(here, "use", ctx)).holdUpdates({ session: own(here), until, ...reason }, ctx),
				context,
			);
			return answered({ holdUntil: until });
		},
	});
}

function memory(here: Here) {
	return defineTool({
		name: "memory",
		description:
			"The project's memory, which every thread is given. `list` (when left out) answers all of it: `curated`, and " +
			"`proposed` by threads. `save` takes `topic` and `text`, and with `memoryId` changes that one; `promote` makes a " +
			"proposed one curated, `dismiss` drops a proposed one, `delete` any. A change answers the memory as it is then, " +
			"none once it is gone. Save only lasting facts that a fresh thread would have to ask the person for.",
		parameters: obj({
			action: opt(oneOf("list", "save", "promote", "dismiss", "delete")),
			memoryId: opt(described(str(), "The `id` of a listed one")),
			topic: opt(str({ min: 1 })),
			text: opt(str({ min: 1 })),
			sourceTaskId: opt(described(str(), "For `save`: the task it was learned in")),
			status: opt(described(MemoryStatus, "For `save`; `curated` when left out")),
		}),
		structuredOutputSchema: obj({ memories: arr(ProjectMemory) }),
		execute: async ({ action = "list", memoryId, topic, text, ...source }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					if (action === "list") return { memories: (await opened(here, "read", ctx)).board.value.memories };
					if (action === "save") {
						const what = { topic: needed({ topic }), text: needed({ text }), ...source };
						const board = await opened(here, "use", ctx);
						return {
							memories: [
								await board.saveMemory({ ...what, ...(memoryId === undefined ? {} : { memoryId }) }, ctx),
							],
						};
					}
					const which = { memoryId: needed({ memoryId }) };
					const board = await opened(here, "edit", ctx);
					if (action === "promote") return { memories: [await board.promoteMemory(which, ctx)] };
					await (action === "dismiss" ? board.dismissMemory(which, ctx) : board.deleteMemory(which, ctx));
					return { memories: [] };
				}, context),
			),
	});
}

function decisions(here: Here) {
	return defineTool({
		name: "decisions",
		description:
			"The project's decisions, which every thread is given. `list` (when left out) answers all of them; one with " +
			"`supersededBy` is no longer in force. `record` takes `question` and `choice`; `supersede` replaces `decisionId` " +
			"with a new `choice` (and `question`, when it changed). Both answer the new decision. Record only what was " +
			"really decided, by the person or inside your authority.",
		parameters: obj({
			action: opt(oneOf("list", "record", "supersede")),
			decisionId: opt(described(str(), "The `id` of a listed one")),
			question: opt(str({ min: 1 })),
			choice: opt(str({ min: 1 })),
			reason: opt(str()),
			sourceTaskId: opt(described(str(), "The task it was decided in")),
		}),
		structuredOutputSchema: obj({ decisions: arr(ProjectDecision) }),
		execute: async ({ action = "list", decisionId, question, choice, ...about }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					if (action === "list") return { decisions: (await opened(here, "read", ctx)).board.value.decisions };
					const chosen = { choice: needed({ choice }), ...about };
					if (action === "record") {
						const what = { question: needed({ question }), ...chosen };
						return { decisions: [await (await opened(here, "use", ctx)).recordDecision(what, ctx)] };
					}
					const what = {
						decisionId: needed({ decisionId }),
						...chosen,
						...(question === undefined ? {} : { question }),
					};
					return { decisions: [await (await opened(here, "edit", ctx)).supersedeDecision(what, ctx)] };
				}, context),
			),
	});
}

function docs(here: Here) {
	return defineTool({
		name: "docs",
		description:
			"The documents linked to the project, which every thread is told of. `list` (when left out) answers them. " +
			"`attach` takes `thingId`, `title` and a `note` on when to read it; attaching one again changes its title and " +
			"note. `detach` unlinks `thingId`; the document itself stays.",
		parameters: obj({
			action: opt(oneOf("list", "attach", "detach")),
			thingId: opt(described(str(), `A document's id, from ${agentTool(Workspace.name, "things")}`)),
			title: opt(str({ min: 1 })),
			note: opt(str()),
		}),
		structuredOutputSchema: obj({ docs: arr(ProjectDocLink) }),
		execute: async ({ action = "list", thingId, title, ...note }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					if (action === "list") return { docs: (await opened(here, "read", ctx)).board.value.docs };
					const which = { thingId: needed({ thingId }) };
					if (action === "attach") {
						const what = { ...which, title: needed({ title }), ...note };
						return { docs: [await (await opened(here, "use", ctx)).attachDoc(what, ctx)] };
					}
					await (await opened(here, "edit", ctx)).detachDoc(which, ctx);
					return { docs: [] };
				}, context),
			),
	});
}

/** The one field of `field`, which the action can't do without. */
function needed(field: Readonly<Record<string, string | undefined>>): string {
	const [[name, value]] = Object.entries(field) as [[string, string | undefined]];
	if (value === undefined) throw invalid("args", `chief: this action needs \`${name}\``);
	return value;
}

const own = (here: Here): SessionId => sessionOf(here.info.value.workspace);

/**
 * The board in effect. A project has none of its own until Chief is first used there, and Pi's is in effect. Only what
 * makes the project's may then change something through it (`either`): the rest would be written for every project.
 * `pi`: Pi's own.
 */
async function opened<T extends "read" | "use" | "edit">(
	here: Here,
	tick: T,
	ctx: Scope,
	whose: "own" | "either" | "pi" = "own",
) {
	const { workspace, parent } = here.info.value;
	const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "" });
	const look = async () => {
		const listed = await things.list.watch(ctx);
		const { rows } = listed.value;
		await listed.stop();
		const [pis] = rows;
		const row = whose === "pi" ? pis : rows.findLast(({ hidden }) => !hidden);
		if (whose === "own" && tick !== "read" && row !== undefined && row === pis && row.from !== parent)
			throw invalid(
				"args",
				`chief: this project has no Chief yet. Turn Chief mode on first, with ${named("configure")}, when the person asks for it`,
			);
		const thing = row === undefined ? undefined : idOf(ChiefKind, row);
		return thing === undefined ? undefined : ctx.get(ChiefKind.contract, { workspace, thing });
	};
	const held = await look().catch((error: unknown) => {
		// A project's empty board may be removed between the two reads.
		if (isChordError(error, "forbidden")) return look();
		throw error;
	});
	const given = held === undefined ? undefined : withTicks(held, tick);
	if (given === undefined) throw forbidden(`chief: you may not ${tick} this project's board (${ROLE_FIX})`);
	return given;
}

async function offered(here: Here, choices: readonly (ModelChoice | null | undefined)[], ctx: Scope): Promise<void> {
	const chosen = choices.filter((choice) => choice != null);
	if (chosen.length === 0) return;
	const models = await ctx.get(SessionModels, { workspace: here.info.value.workspace, agents: "own" });
	await until(models.complete, (complete) => complete, ctx);
	const rows = await withTicks(models, "worker")!.list({}, ctx);
	for (const choice of chosen) {
		const row = rows.find(({ provider }) => provider === choice.provider);
		if (!row?.models.some(({ model }) => model === choice.model))
			throw invalid("args", `chief: ${choice.model} is not offered here (${MODELS})`);
	}
}
