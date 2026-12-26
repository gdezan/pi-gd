// Chief on the server: the boards and their methods. `launch.ts` starts the threads, and
// `reconcile.ts` follows them and tells their Chiefs.
import {
	BACKGROUND_CONTEXT,
	type Caller,
	type Ctx,
	contribute,
	defineFacet,
	type EpochMs,
	epochNow,
	type FacetHost,
	forbidden,
	invalid,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	SelectionList,
	type Self,
	type SessionId,
	untilAborted,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	type ChiefBoardData,
	ChiefKind,
	type ChiefTask,
	NextChiefChoices,
	ProjectChiefThings,
	type ProjectDecision,
	type ProjectMemory,
	type WorkState,
} from "./contract.ts";
import {
	ASIDE_WITHIN,
	archiveThread,
	BoardValue,
	boardSide,
	branchNow,
	CHIEF,
	type ChiefThingId,
	checkWaitsOn,
	chiefIn,
	chiefIsOff,
	hold,
	isAtWork,
	isClosed,
	isUnderWay,
	latestAttempt,
	launchTasks,
	nameOf,
	plain,
	queuedTaskIn,
	queueTasks,
	refused,
	SEND_WITHIN,
	sendTo,
	settleThread,
	startQueued,
	stopThread,
	taskIn,
	within,
} from "./launch.ts";
import { chiefPlugin } from "./plugin.ts";
import { boardFor, pruneBoard } from "./project-board.ts";
import { placeInQueue, queuedIn, renumber, wouldCycle } from "./queue.ts";
import { Reconciler, serveReconciler } from "./reconcile.ts";
import { snapshotOf } from "./thread.ts";

type Call = Ctx<PiRoamPrincipal>;

const NextValue = chiefPlugin.thingValue(ChiefKind, "next", { version: 1, schema: NextChiefChoices, empty: {} });

export default defineFacet((host) => {
	thingServer(host, ChiefKind, {
		values: [BoardValue, NextValue],
		implement: ({ thing, caller, self }) => boardMembers(self, thing, caller),
	});
	serveReconciler(host);
	keepBoards(host);
});

function boardMembers(self: Self<PiRoamPrincipal>, thing: ChiefThingId, caller: Caller) {
	const side = boardSide(self, thing);
	const { board, host } = side;
	const next = NextValue.at(self, thing);

	const ownSession = (session: SessionId) => {
		if (caller.kind === "agent" && caller.session !== session)
			throw forbidden("chief: an agent does this for its own session only");
	};
	// A queued ticket's updatedAt doubles as its revision, even for two edits in the same millisecond.
	const touch = (task: ChiefTask) => {
		task.updatedAt = Math.max(epochNow(), task.updatedAt + 1) as EpochMs;
	};
	/** Changes a task for whoever directs it, which its own thread never does. */
	const direct = (taskId: string, ctx: Call, edit: (task: ChiefTask, board: ChiefBoardData) => void) =>
		board.change((draft) => {
			const task = taskIn(draft, taskId);
			if (caller.kind === "agent" && caller.session === task.childSession)
				throw forbidden("chief: a thread can't direct or review its own task");
			edit(task, draft);
			touch(task);
			return task;
		}, ctx);
	/** Tells a task's thread, and takes the change back when that fails. */
	const relay = async (
		task: ChiefTask,
		input: { readonly text: string; readonly author?: InputAuthor },
		undo: (task: ChiefTask, board: ChiefBoardData) => void,
		ctx: Call,
	) => {
		try {
			await sendTo(side, threadOf(task), { ...input, requestId: uuidv7() }, ctx);
			return task;
		} catch (error) {
			await direct(task.id, ctx, undo);
			throw error;
		}
	};

	/** The task's own call is done by then, so nothing here fails it. */
	const pullAfter = (task: ChiefTask) =>
		host
			.root(
				async (root) => (await root.get(Reconciler, { thing })).pull({ after: task.id }, root),
				within(ASIDE_WITHIN, BACKGROUND_CONTEXT),
			)
			.catch((error: unknown) => reportError("chief: pulling queued tasks", error, BACKGROUND_CONTEXT));

	/** The task is closed by then, so a thread that can't be archived does not fail its call. */
	const archiveAfter = (task: ChiefTask) =>
		host
			.root((root) => settleThread(side, task.id, root), within(SEND_WITHIN, BACKGROUND_CONTEXT))
			.catch((error: unknown) => {
				reportError("chief: archiving a closed task's thread", error, BACKGROUND_CONTEXT);
				return task;
			});

	return {
		board: () => board.value,
		next: () => next.value,
		// The session's worker switches Orchestrate off, at once or when it next starts.
		setMode: async ({ session, on, childLeadModel }, ctx) => {
			ownSession(session);
			const home = await boardFor(side, session, on, ctx);
			if (home !== undefined)
				return home.setMode({ session, on, ...(childLeadModel === undefined ? {} : { childLeadModel }) }, ctx);
			const wentOff = await board.change((draft) => {
				const chief = chiefIn(draft, session);
				const wasOn = chief.on;
				Object.assign(chief, { on, updatedAt: epochNow() });
				if (childLeadModel !== undefined) chief.childLeadModel = childLeadModel;
				return wasOn && !on;
			}, ctx);
			// Not waited for: the caller may lose its hold, and with it this call's answer, once the board is gone.
			if (wentOff)
				host
					.root((root) => pruneBoard(side, root), within(ASIDE_WITHIN, BACKGROUND_CONTEXT))
					.catch((error: unknown) => reportError("chief: removing an empty board", error, ctx));
			return null;
		},
		setDefaultChildLead: ({ model }, ctx) =>
			board.change((draft) => {
				draft.childLeadModel = model;
				return null;
			}, ctx),
		setNext: async (chosen, ctx) => {
			const { principal } = ctx;
			if (principal?.kind !== "person") throw forbidden("chief: only a person starts with a choice");
			return next.update(({ [principal.person]: _before, ...others }) => {
				return chosen.on || chosen.childLeadModel !== null ? { ...others, [principal.person]: chosen } : others;
			}, ctx);
		},
		takeNext: async ({ person }, ctx) => {
			const taken = next.value.value[person];
			if (taken === undefined) return null;
			await next.update(({ [person]: _taken, ...others }) => others, ctx);
			return taken;
		},

		launch: async (asked, ctx) => {
			const { ownerChief } = asked;
			ownSession(ownerChief);
			const isOn = board.value.value.chiefs[ownerChief]?.on === true;
			const home = await boardFor(side, ownerChief, isOn, ctx);
			if (home !== undefined) return home.launch(asked, ctx);
			if (!isOn) throw chiefIsOff();
			return host.root((root) => launchTasks(side, asked, root), ctx);
		},
		queue: async (asked, ctx) => {
			ownSession(asked.ownerChief);
			const home = await boardFor(side, asked.ownerChief, true, ctx);
			if (home !== undefined) return home.queue(asked, ctx);
			const queued = await host.root((root) => queueTasks(side, asked, root), ctx);
			// A person's tickets may be rough, and wait until a thread makes room or someone starts them.
			if (caller.kind !== "agent") return queued;
			await pullAfter(queued[0]!);
			return queued.map(({ id }) => taskIn(board.value.value, id));
		},
		startQueued: ({ taskId, expectedRevision }, ctx) =>
			host.root(
				(root) =>
					startQueued(side, taskId, expectedRevision, caller.kind === "agent" ? caller.session : undefined, root),
				ctx,
			),
		reorderQueue: ({ taskIds }, ctx) =>
			board.change((draft) => {
				const queue = queuedIn(draft);
				// One that started or was deleted since the caller looked has no place any more.
				const first = [...new Set(taskIds)].flatMap((id) => queue.find((task) => task.id === id) ?? []);
				renumber([...first, ...queue.filter(({ id }) => !taskIds.includes(id))]);
				return null;
			}, ctx),
		setQueueOptions: ({ taskId, expectedRevision, dependsOn, priority, model, ...fields }, ctx) =>
			direct(taskId, ctx, (task, draft) => {
				queuedTaskIn(draft, taskId, expectedRevision);
				if (dependsOn === null) delete task.dependsOn;
				else if (dependsOn !== undefined) {
					checkWaitsOn(draft, dependsOn);
					if (wouldCycle(draft, taskId, dependsOn))
						throw refused("the task would wait on itself, at once or through others", "errorCycle");
					task.dependsOn = dependsOn;
				}
				Object.assign(task, plain(fields));
				if (model !== undefined) task.model = model;
				if (priority !== undefined && priority !== (task.priority ?? "normal")) {
					task.priority = priority;
					placeInQueue(draft, task);
				}
			}),
		deleteQueued: ({ taskId }, ctx) =>
			board.change((draft) => {
				queuedTaskIn(draft, taskId);
				delete draft.tasks[taskId];
				for (const task of Object.values(draft.tasks)) {
					if (task.dependsOn !== taskId) continue;
					delete task.dependsOn;
					touch(task);
				}
				return null;
			}, ctx),
		setAutoPull: ({ on }, ctx) =>
			board.change((draft) => {
				draft.autoPull = on;
				return null;
			}, ctx),
		sendToChild: async ({ taskId, text, steer = false }, ctx) => {
			const check = (task: ChiefTask) => {
				if (isClosed(task)) throw refused("the task is closed", "errorClosed");
				return threadOf(task);
			};
			const session = check(taskIn(board.value.value, taskId));
			if (caller.kind === "agent" && caller.session === session)
				throw forbidden("chief: a thread can't direct or review its own task");
			const whenBusy = steer ? "steer" : "followUp";
			await sendTo(side, session, { text, author: authorOf(ctx), requestId: uuidv7(), whenBusy }, ctx);
			return direct(taskId, ctx, (task) => {
				if (task.workState === "failed") putToWork(task);
				Object.assign(task, { execution: "busy", stalledNudges: 0 });
			});
		},
		// Not a change of the task itself: its `updatedAt` stays, by which a thread that stopped is found.
		checkIn: ({ taskId, minutes }, ctx) =>
			board.change((draft) => {
				const task = taskIn(draft, taskId);
				if (caller.kind === "agent" && caller.session !== task.ownerChief)
					throw forbidden("chief: only the task's own Chief sets checkpoints on it");
				if (!isUnderWay(task)) throw refused("the task is not at work", "errorNotAtWork");
				const now = epochNow();
				const at = (now + Math.round(minutes * 60_000)) as EpochMs;
				Object.assign(task, { checkAt: at, checkSetAt: now });
				return { at };
			}, ctx),
		inspectThread: ({ taskId }, ctx) =>
			host.root((root) => snapshotOf(side, taskIn(board.value.value, taskId), root), within(ASIDE_WITHIN, ctx)),
		report: async ({ taskId, ...report }, ctx) => {
			const { worktreeId } = taskIn(board.value.value, taskId);
			const branch =
				worktreeId === null
					? undefined
					: await host
							.root((root) => branchNow(side, worktreeId, root), within(ASIDE_WITHIN, ctx))
							.catch((error: unknown) => reportError("chief: reading a thread's branch", error, ctx));
			const reported = await board.change((draft) => {
				const task = taskIn(draft, taskId);
				if (caller.kind === "agent" && caller.session !== task.childSession)
					throw forbidden("chief: a thread reports on its own task only");
				if (isClosed(task)) throw refused("the task is closed", "errorClosed");
				threadOf(task);
				const attempt = latestAttempt(task);
				if (report.attemptId !== attempt.id) {
					if (task.attempts.some(({ id }) => id === report.attemptId)) return task;
					throw invalid("args", "chief: the task has no such attempt");
				}
				const at = epochNow();
				const { status } = report;
				task.latestReport = plain({ ...report, at });
				task.workState = REPORTED[status];
				task.updatedAt = at;
				task.stalledNudges = 0;
				task.decisionAnswer = null;
				delete task.previousWorkState;
				if (branch) task.branch = branch;
				Object.assign(attempt, { status: status === "failed" ? "failed" : "reported", endedAt: at });
				for (const { topic, text } of report.proposedLearnings ?? [])
					if (!draft.memories.some((known) => known.topic === topic && known.text === text))
						draft.memories.push({
							id: uuidv7(),
							topic,
							text,
							sourceTaskId: task.id,
							sourceTitle: task.title,
							status: "proposed",
							at,
						});
				hold(draft, task);
				return task;
			}, ctx);
			await pullAfter(reported);
			return reported;
		},
		answerDecision: async ({ taskId, choice, customText }, ctx) => {
			const words = customText?.trim() ? customText : undefined;
			if (choice === "" && words === undefined) throw refused("the answer is empty", "errorNoAnswer");
			const by = actorOf(ctx);
			const at = epochNow();
			const answered = await direct(taskId, ctx, (task, draft) => {
				if (task.workState !== "needs_you") throw refused("the task waits for no decision", "errorNotWaiting");
				threadOf(task);
				putToWork(task);
				task.previousWorkState = "needs_you";
				task.decisionAnswer = plain({ choice, customText: words, by, at });
				draft.decisions.push({
					id: uuidv7(),
					question: task.latestReport?.question ?? task.latestReport?.outcome ?? task.title,
					choice: [choice, words].filter(Boolean).join(": "),
					sourceTaskId: task.id,
					sourceTitle: task.title,
					by,
					at,
				});
			});
			const text = [
				`Question: ${answered.latestReport?.question ?? answered.latestReport?.outcome ?? answered.title}`,
				...(choice === "" ? [] : [`Answer: ${choice}`]),
				...(words === undefined ? [] : [`In their words: ${words}`]),
				caller.kind === "person"
					? `Decided by ${by}, a person.`
					: "Decided by the Chief agent. No person gave this answer.",
			].join("\n");
			return relay(answered, { text }, takeBackAnswer, ctx);
		},
		undoDecision: async ({ taskId }, ctx) => {
			const before = taskIn(board.value.value, taskId).decisionAnswer;
			const task = await direct(taskId, ctx, (now, draft) => {
				if (now.workState !== "working" || now.previousWorkState !== "needs_you" || now.decisionAnswer === null)
					throw refused("the answer can't be undone", "errorNoUndo");
				takeBackAnswer(now, draft);
			});
			if (task.childSession !== null && task.execution !== "archived") {
				const answer = [before?.choice, before?.customText].filter(Boolean).join(": ");
				const text = `The answer "${answer}" was taken back. Do not act on it, and wait for a new answer.`;
				await sendTo(side, task.childSession, { text, requestId: uuidv7(), whenBusy: "steer" }, ctx).catch(
					(error: unknown) => reportError("chief: telling a thread its answer was taken back", error, ctx),
				);
			}
			return task;
		},
		accept: async ({ taskId }, ctx) => {
			const accepted = await direct(taskId, ctx, (task) => {
				inReview(task);
				Object.assign(task, { previousWorkState: "ready", workState: "resolved", acceptedAt: epochNow() });
			});
			const [archived] = await Promise.all([archiveAfter(accepted), pullAfter(accepted)]);
			return archived;
		},
		undoAccept: async ({ taskId }, ctx) => {
			const check = (task: ChiefTask) => {
				if (task.workState !== "resolved" || task.acceptedAt === null)
					throw refused("the task was not accepted", "errorNoUndo");
				return task.childSession;
			};
			const session = check(taskIn(board.value.value, taskId));
			// First, so that the reconciler, which follows an open task's thread, finds it there.
			if (session !== null)
				await host.root((root) => archiveThread(side, session, false, root), within(SEND_WITHIN, ctx));
			await direct(taskId, ctx, (task) => {
				check(task);
				Object.assign(task, { workState: "ready", acceptedAt: null });
				delete task.previousWorkState;
			});
			return host.root((root) => settleThread(side, taskId, root), within(SEND_WITHIN, ctx));
		},
		returnForFixes: async ({ taskId, note }, ctx) => {
			const returned = await direct(taskId, ctx, (task) => {
				inReview(task);
				threadOf(task);
				putToWork(task);
				task.reviewNote = note;
			});
			const undo = (task: ChiefTask) => {
				task.workState = "ready";
				delete task.reviewNote;
				endAttempt(task, "reported");
			};
			return relay(returned, { text: note, author: authorOf(ctx) }, undo, ctx);
		},
		resolve: async ({ taskId, reason }, ctx) => {
			const resolved = await direct(taskId, ctx, (task) => {
				if (isClosed(task)) throw refused("the task is closed", "errorClosed");
				Object.assign(task, { workState: "resolved", resolvedReason: reason });
				delete task.previousWorkState;
				if (task.attempts.at(-1)?.endedAt === null) endAttempt(task, "stopped");
			});
			const [archived] = await Promise.all([archiveAfter(resolved), pullAfter(resolved)]);
			return archived;
		},
		cancel: async ({ taskId, reason }, ctx) => {
			let started = false;
			let madeRoom = false;
			const task = await direct(taskId, ctx, (now) => {
				if (isClosed(now)) throw refused("the task is closed", "errorClosed");
				started = isAtWork(now) || now.workState === "launching";
				madeRoom = isUnderWay(now);
				now.workState = "cancelled";
				if (reason !== undefined) now.resolvedReason = reason;
				delete now.previousWorkState;
				endAttempt(now, "cancelled");
			});
			const session = task.childSession;
			// Archiving stops the worker too, so one that can't be stopped is archived all the same.
			if (started && session !== null)
				await host
					.root((root) => stopThread(session, root), within(ASIDE_WITHIN, ctx))
					.catch((error: unknown) => reportError("chief: stopping a cancelled task's thread", error, ctx));
			const [archived] = await Promise.all([archiveAfter(task), madeRoom ? pullAfter(task) : undefined]);
			return archived;
		},
		claim: async ({ taskId, session }, ctx) => {
			ownSession(session);
			const name = await host.root((root) => nameOf(session, root), ctx);
			return direct(taskId, ctx, (task, draft) => {
				if (task.childSession === session) throw invalid("args", "chief: a thread can't be its own Chief");
				const before = draft.chiefs[task.ownerChief];
				const isHeld = before?.heldTaskIds.includes(taskId) === true;
				if (before !== undefined) before.heldTaskIds = before.heldTaskIds.filter((id) => id !== taskId);
				Object.assign(task, { ownerChief: session, ownerChiefName: name });
				// It did not start from the new Chief's queue.
				if (task.workState !== "queued") delete task.queueOrder;
				// Its reports find the new Chief by this, also where its mode was never switched.
				chiefIn(draft, session);
				if (isHeld) hold(draft, task);
			});
		},
		holdUpdates: async ({ session, until, reason }, ctx) => {
			ownSession(session);
			const home = await boardFor(side, session, false, ctx);
			if (home !== undefined)
				return home.holdUpdates({ session, until, ...(reason === undefined ? {} : { reason }) }, ctx);
			// The reconciler tells of what was held as soon as the hold ends.
			return board.change((draft) => {
				const chief = chiefIn(draft, session);
				chief.holdUntil = until;
				if (until === null || reason === undefined) delete chief.holdReason;
				else chief.holdReason = reason;
				return null;
			}, ctx);
		},
		updateTaskMeta: ({ taskId, ...fields }, ctx) =>
			direct(taskId, ctx, (task) => {
				Object.assign(task, plain(fields));
			}),

		saveMemory: ({ memoryId, topic, text, sourceTaskId, status = "curated" }, ctx) =>
			board.change((draft) => {
				const known = memoryId === undefined ? undefined : memoryIn(draft, memoryId);
				const memory: ProjectMemory = plain({
					id: known?.id ?? uuidv7(),
					topic,
					text,
					...sourceOf(draft, sourceTaskId ?? known?.sourceTaskId),
					status,
					at: epochNow(),
				});
				if (known === undefined) draft.memories.push(memory);
				else draft.memories = draft.memories.map((each) => (each.id === memory.id ? memory : each));
				return memory;
			}, ctx),
		promoteMemory: ({ memoryId }, ctx) =>
			board.change((draft) => {
				const memory = memoryIn(draft, memoryId);
				memory.status = "curated";
				return memory;
			}, ctx),
		dismissMemory: ({ memoryId }, ctx) =>
			board.change((draft) => {
				if (memoryIn(draft, memoryId).status !== "proposed")
					throw invalid("args", "chief: only a proposed memory is dismissed");
				draft.memories = draft.memories.filter(({ id }) => id !== memoryId);
				return null;
			}, ctx),
		deleteMemory: ({ memoryId }, ctx) =>
			board.change((draft) => {
				memoryIn(draft, memoryId);
				draft.memories = draft.memories.filter(({ id }) => id !== memoryId);
				return null;
			}, ctx),

		recordDecision: ({ sourceTaskId, ...decided }, ctx) =>
			board.change((draft) => {
				const source = sourceOf(draft, sourceTaskId);
				const decision: ProjectDecision = plain({
					id: uuidv7(),
					...decided,
					...source,
					by: actorOf(ctx),
					at: epochNow(),
				});
				draft.decisions.push(decision);
				return decision;
			}, ctx),
		supersedeDecision: ({ decisionId, question, sourceTaskId, ...decided }, ctx) =>
			board.change((draft) => {
				const old = draft.decisions.find(({ id }) => id === decisionId);
				if (old === undefined || old.supersededBy !== undefined)
					throw refused("there is no such decision, or it is replaced already", "errorNoDecision");
				const decision: ProjectDecision = plain({
					id: uuidv7(),
					question: question ?? old.question,
					...decided,
					...sourceOf(draft, sourceTaskId),
					by: actorOf(ctx),
					at: epochNow(),
				});
				old.supersededBy = decision.id;
				draft.decisions.push(decision);
				return decision;
			}, ctx),

		attachDoc: ({ thingId, title, note }, ctx) =>
			board.change((draft) => {
				const known = draft.docs.find((each) => each.thingId === thingId);
				const doc = plain({ thingId, title, note, addedAt: known?.addedAt ?? epochNow() });
				if (known === undefined) draft.docs.push(doc);
				else draft.docs = draft.docs.map((each) => (each.thingId === thingId ? doc : each));
				return doc;
			}, ctx),
		detachDoc: ({ thingId }, ctx) =>
			board.change((draft) => {
				draft.docs = draft.docs.filter((each) => each.thingId !== thingId);
				return null;
			}, ctx),
	} satisfies Members;
}

type Members = ReturnType<Parameters<typeof thingServer<(typeof ChiefKind)["contract"], unknown>>[2]["implement"]>;

const REPORTED = {
	done: "ready",
	needs_decision: "needs_you",
	blocked: "needs_you",
	failed: "failed",
} as const satisfies Record<string, WorkState>;

function threadOf({ childSession }: ChiefTask): SessionId {
	if (childSession === null) throw invalid("args", "chief: the task has no thread");
	return childSession;
}

function inReview({ workState }: ChiefTask) {
	if (workState !== "ready") throw refused("the task has nothing to review", "errorNotReady");
}

function putToWork(task: ChiefTask) {
	Object.assign(task, { workState: "working", execution: "busy", stalledNudges: 0 });
	delete task.previousWorkState;
	Object.assign(latestAttempt(task), { status: "running", endedAt: null });
}

function endAttempt(task: ChiefTask, status: "reported" | "stopped" | "cancelled") {
	// A queued task has none.
	const attempt = task.attempts.at(-1);
	if (attempt !== undefined) Object.assign(attempt, { status, endedAt: epochNow() });
}

/** The task waits for a decision again, and the project's decisions forget the one taken back. */
function takeBackAnswer(task: ChiefTask, board: ChiefBoardData) {
	const at = task.decisionAnswer?.at;
	board.decisions = board.decisions.filter((each) => each.sourceTaskId !== task.id || each.at !== at);
	Object.assign(task, { workState: "needs_you", decisionAnswer: null });
	delete task.previousWorkState;
	endAttempt(task, "reported");
}

function memoryIn({ memories }: ChiefBoardData, memoryId: string): ProjectMemory {
	const memory = memories.find(({ id }) => id === memoryId);
	if (memory === undefined) throw refused("there is no such memory", "errorNoMemory");
	return memory;
}

const sourceOf = (board: ChiefBoardData, sourceTaskId: string | undefined) =>
	sourceTaskId === undefined ? {} : { sourceTaskId, sourceTitle: taskIn(board, sourceTaskId).title };

const actorOf = ({ principal }: Call) => (principal?.kind === "person" ? principal.name : "Chief");

/** A person's own words reach the thread as theirs. */
const authorOf = ({ principal }: Call): InputAuthor =>
	principal?.kind === "person" ? { kind: "person", person: principal.person, name: principal.name } : CHIEF;

/** Each board's reconciler, held for as long as the server runs. */
function keepBoards(host: FacetHost<PiRoamPrincipal>) {
	serveSelections(host, [ProjectChiefThings]);
	contribute(host, chiefPlugin.id("keeper"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const held = new Map<ChiefThingId, Reference<typeof Reconciler>>();

		self.contribute(SessionRemoved, async (session, ctx) => {
			for (const reconciler of held.values()) await reconciler.forget({ session }, ctx);
		});

		self.onLive(async (life) => {
			await runtime.value.host
				.root(async (ctx) => {
					const list = await ctx.get(SelectionList, {
						screen: chiefPlugin.id("boards"),
						selection: ProjectChiefThings.name,
						workspace: PI_WORKSPACE,
					});
					const watched = await list.list.watch(ctx);
					let atStart = true;
					const keep = async ({ rows, moreAfter }: typeof watched.value) => {
						if (moreAfter) return void (await list.more(ctx));
						const listed = new Set(rows.map(({ row }) => row as ChiefThingId));
						for (const [thing, reconciler] of held)
							if (!listed.has(thing)) {
								held.delete(thing);
								reconciler.release();
							}
						for (const thing of listed)
							if (!held.has(thing)) held.set(thing, await ctx.get(Reconciler, { thing }));
						if (!atStart) return;
						// Only then: a board made since is empty until the call that made it goes on.
						atStart = false;
						for (const reconciler of held.values())
							reconciler.prune({}, ctx).catch((error: unknown) => {
								if (life.abortSignal?.aborted !== true)
									reportError("chief: removing an empty board", error, ctx);
							});
					};
					await keep(watched.value);
					watched.start(async (call) => {
						if (call.kind === "value") await keep(call.value);
					});
					try {
						await untilAborted(ctx);
					} finally {
						held.clear();
					}
				}, life)
				.catch((error: unknown) => {
					if (life.abortSignal?.aborted !== true) throw error;
				});
		});
	});
}
