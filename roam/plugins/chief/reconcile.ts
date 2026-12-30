// What keeps a board true while no page is open: it starts and ships what the board says, follows each thread, tells Chief
// what they reported, wakes it at its checkpoints, and asks after a thread that stopped without a report.
import {
	bool,
	type Context,
	type EpochMs,
	epochNow,
	type FacetHost,
	isChordError,
	map,
	method,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	sleep,
	str,
	ThingPlace,
	until,
	uuidv7,
	Workspace,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { effectsOpen } from "@earendil-works/pi-roam/v1/server";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import type { ConversationInfo } from "@earendil-works/pi-roam/v1/sessions";
import { type Condition, SessionConditions, type SessionNow, wholeOf } from "../orchestrate/condition.ts";
import { baseKey, hearsOfBase, tellOfBase } from "./base-news.ts";
import { BLOCKED_MS, BLOCKED_TRIES, blockedNews, lookAtBlocked } from "./blocked.ts";
import { checksOf, heldUpBy, saidOf } from "./checks.ts";
import { isParked, mailToSend, resumingIn } from "./claims.ts";
import { type Activity, conditionOf, isUnexplained, withLive } from "./condition.ts";
import {
	Board,
	CHECK_NAME,
	ChiefKind,
	Live,
	type Rules,
	type Shipped,
	ThreadSnapshot,
	type Ticket,
	type TicketQuestion,
} from "./contract.ts";
import { answerOf, approvedRounds } from "./design-rounds.ts";
import { ChiefCheckpoint, ChiefDigest } from "./entry.ts";
import { nameOf, unpaired } from "./fidelity.ts";
import { conversationOf, tellChief } from "./home.ts";
import { dropWorktree, hasReady, isLeftBehind, pullReady, start } from "./launch.ts";
import { DEFER_MS, ProviderLimits } from "./limits.ts";
import { FRESH_MS, MachineHealth, RETRY_MS } from "./machines.ts";
import { lookAtMachines, machinesKey, tellOfOutages, untoldOutages } from "./outages.ts";
import { chiefPlugin } from "./plugin.ts";
import {
	type BoardSide,
	boardSide,
	type Call,
	CHECK_MS,
	type ChiefThingId,
	handOver,
	isClosed,
	isUnderWay,
	latestAttempt,
	log,
	rulesAt,
	tellOf,
	ticketIn,
} from "./project-board.ts";
import { ProofStore } from "./proof.ts";
import { nextMail, sending, showAgain, undoId, unversioned } from "./questions.ts";
import { isAtWork, outageOf, queuedIn, startableIn } from "./queue.ts";
import { isUnkept, keepFailures } from "./repairs.ts";
import { checkMerge, isLeaving, removeMerged, shipOut } from "./shipping.ts";
import { labelled } from "./short.ts";
import { awaitsMergeCheck, isBlocked, isShipped, isStalled, openQuestions, TOLD } from "./standing.ts";
import { DeployTargets, endedClaims, releaseTarget } from "./targets.ts";
import {
	ARCHIVED,
	agentOf,
	arrived,
	callsOf,
	callsOnBoard,
	type Holds,
	isArchived,
	isLeftOpen,
	putAway,
	questionIn,
	quiesce,
	SEND_WITHIN,
	sendTo,
	snapshotOf,
	type Thread,
	threadOf,
	versionOf,
	within,
} from "./thread.ts";
import { followTracker, syncWithTracker } from "./tickets-sync.ts";

const MINUTE = 60_000;
/** How old a merge check may be when Chief is told of the work: others push to the base too. */
const MERGE_CHECK_MS = MINUTE;
/** How long a thread may rest without a report. */
const STALL_MS = 2 * MINUTE;
/** How often what the threads do now is shown: their tools change many times a minute. */
const LINES_MS = 5_000;
/** How long a call runs before its conversation is read for a question, and how often again: each time is a whole read. */
const ASKS_MS = 10_000;
/** How often a base is asked for what others pushed. What the project ships itself is looked at once. */
const BASE_MS = 5 * MINUTE;
const NUDGE =
	"Chief: you stopped without a report on this task. If work is left, go on with it. Otherwise report it to Chief now, as done, blocked, needs_decision or failed.";

const START_QUEUED = "start what is queued";

/** Server code of this plugin only: it checks no caller. */
export const Reconciler = chiefPlugin.local("reconciler", {
	version: 1,
	params: { thing: str<ChiefThingId>() },
	members: {
		/** As in `BoardSide`. Known here, because whoever reads Pi's board from a project may not ask where it is. */
		isPis: bool(),
		/** What the conversation and the threads do now, for those not at rest. */
		live: map(Live),
		/** The board with the condition of each open ticket and what its thread does now: what pages and tools read. */
		shown: Board,
		inspect: method(obj({ taskId: str() }), ThreadSnapshot),
		/** A session was removed for good. */
		forget: method(obj({ session: SessionId })),
		/** Removes the proof no ticket names and no open upload holds. One that fails is reported and tried again. */
		reclaim: method(obj({})),
	},
});

export function serveReconciler(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Reconciler, ({ thing }, self) => {
		const place = self.get(ThingPlace, { thing }).workspace;
		const pi = self.get(Workspace, { workspace: PI_WORKSPACE }).info;
		const isPis = self.derive([place, pi], ([at, { workspace }]) => at === workspace);
		const side = boardSide(self, thing, isPis);
		const { board } = side;
		const open = effectsOpen(self, ChiefKind.name);
		const { limits } = self.get(ProviderLimits, {});
		const { out } = self.get(MachineHealth, {});
		const { claims } = self.get(DeployTargets, {});
		const paused = (session: SessionId | null) => (session === null ? undefined : limits.value?.sessions[session]);
		const schedule = new CheckSchedule();
		let due = Number.POSITIVE_INFINITY;
		const dueBy = (at: number) => {
			if (at >= due) return;
			due = at;
			schedule.dueAt(at);
		};

		const threads = new Map<SessionId, Thread>();
		const live = self.writable<Record<string, Live>>({});
		const tellLive = () => {
			const now = Object.fromEntries(
				[...threads].flatMap(([session, thread]) => {
					const state = liveOf(thread);
					return state === "rest" ? [] : [[session, state]];
				}),
			);
			if (JSON.stringify(now) !== JSON.stringify(live.value)) live.set(now);
		};
		const followed = new Map<SessionId, () => void>();
		/** What holds up the agents of each ticket's thread; `null`: it can't be read now. None before the first answer. */
		const holds = new Map<SessionId, SessionNow | null>();
		/** Since when a thread rests and nothing explains it. */
		const unexplainedSince = new Map<SessionId, number>();
		const unread = new Set<SessionId>();
		const conditions = self.writable<Record<string, Condition>>({});
		let rules: Rules | undefined;
		const holdOf = (task: Ticket) => (task.childSession === null ? undefined : holds.get(task.childSession));
		const conditionNow = (task: Ticket, of: Board) => {
			const { childSession: session } = task;
			return conditionOf(of, task, {
				now: Date.now(),
				rules,
				providers: limits.value?.providers ?? {},
				providerNames: limits.value?.names ?? {},
				thread: session === null || unread.has(session) ? undefined : threads.get(session),
				session: holdOf(task),
				limited: paused(session) !== undefined,
			});
		};
		/** Whether a thread's session was read, and nothing in it is at work, asks or waits. */
		const restsNow = (task: Ticket) => {
			const session = task.childSession;
			const thread = session === null || unread.has(session) ? undefined : threads.get(session);
			const held = holdOf(task);
			return thread?.execution === "idle" && !thread.asks && held != null && wholeOf(held) === undefined;
		};
		const tellConditions = () => {
			const now = Object.fromEntries(
				Object.values(board.value.value.tasks).flatMap((task) => {
					const condition = conditionNow(task, board.value.value);
					return condition === undefined ? [] : [[task.id, condition]];
				}),
			);
			if (JSON.stringify(now) !== JSON.stringify(conditions.value)) conditions.set(now);
		};
		/** What the ticket says decides on a reminder too. A wait that just ended leaves its thread the usual time to go on. */
		const unexplainedFrom = (task: Ticket, of: Board, now: number): number | undefined => {
			const session = task.childSession!;
			if (!isUnexplained(conditionNow(task, of))) {
				unexplainedSince.delete(session);
				return undefined;
			}
			const since = unexplainedSince.get(session) ?? now;
			unexplainedSince.set(session, since);
			return since;
		};
		const saw = (session: SessionId, thread: Thread) => {
			threads.set(session, thread);
			unread.delete(session);
			tellLive();
			dueBy(0);
		};
		const follow = ({ chief, tasks }: Board, context: Context) => {
			const wanted = new Set(
				Object.values(tasks).flatMap((task) =>
					task.childSession !== null && !isClosed(task) ? [task.childSession] : [],
				),
			);
			if (chief.session !== null) wanted.add(chief.session);
			for (const [session, stop] of followed)
				if (!wanted.has(session)) {
					stop();
					followed.delete(session);
					threads.delete(session);
					holds.delete(session);
					unread.delete(session);
					unexplainedSince.delete(session);
				}
			tellLive();
			for (const session of wanted) {
				if (followed.has(session)) continue;
				const { context: own, cancel } = withCancel(context);
				followed.set(session, cancel);
				const ended = (error: unknown) => {
					if (own.abortSignal?.aborted) return;
					cancel();
					followed.delete(session);
					reportError("chief: following a thread", error, own);
				};
				const lost = () => {
					unread.add(session);
					// Nobody saw whether it rested meanwhile.
					unexplainedSince.delete(session);
					dueBy(0);
				};
				followThread(side, session, (thread) => own.abortSignal?.aborted || saw(session, thread), lost, own).catch(
					ended,
				);
				if (session === chief.session) continue;
				followHolds(
					side,
					session,
					(hold) => {
						if (own.abortSignal?.aborted) return;
						holds.set(session, hold);
						if (hold === null) unexplainedSince.delete(session);
						dueBy(0);
					},
					own,
				).catch(ended);
			}
		};

		const running = new Set<string>();
		const retryAt = new Map<string, number>();
		/** Runs `work` beside the loop, once at a time per `key`. One that fails or answers `false` waits for its next try. */
		const run = (key: string, work: (root: Call) => Promise<unknown>, context: Context) => {
			if (running.has(key) || (retryAt.get(key) ?? 0) > Date.now()) return;
			running.add(key);
			side.host
				.root(work, context)
				.catch((error: unknown) => {
					if (!context.abortSignal?.aborted) reportError(`chief: ${key}`, error, context);
					return false;
				})
				.then((done) => {
					running.delete(key);
					if (done === false) retryAt.set(key, Date.now() + RETRY_MS);
					else retryAt.delete(key);
					dueBy(0);
				});
		};

		/** Also at the start: an upload that ended with the last server left its files. */
		let unclaimed = true;
		const reclaim = async (root: Call) => {
			unclaimed = false;
			try {
				const store = await root.get(ProofStore, {});
				// In this order: an upload that closes after `idle` keeps its files, and one that closed before is on the board.
				const idle = await store.idle({ thing }, root);
				if (idle.length === 0) return;
				const named = await board.files(root);
				const files = idle.filter((file) => !named.has(file));
				if (files.length > 0) await store.remove({ thing, files }, root);
			} catch (error) {
				unclaimed = true;
				throw error;
			}
		};

		/** What stopped because its machine is out. It is tried again when one is back, and at the usual time. */
		const forMachine = new Set<string>();
		/** The machines that were out when that was last looked at. */
		let known: string[] = [];
		/** `run` for work that answers `false` while its machine is out. */
		const runThere = (key: string, work: (root: Call) => Promise<boolean>, context: Context) => {
			const again = retryAt.get(key) ?? 0;
			if (again > Date.now()) dueBy(again);
			run(
				key,
				async (root) => {
					const reached = await work(root);
					if (reached) forMachine.delete(key);
					else {
						forMachine.add(key);
						known = Object.keys(out.value ?? {});
						// So that the ticket says at once what it waits for.
						machinesAt = 0;
					}
					return reached;
				},
				context,
			);
		};
		let machinesAt = 0;
		let machinesFor = "";
		const lookAtTheirMachines = (
			tasks: readonly Ticket[],
			providers: Readonly<Record<string, EpochMs>>,
			context: Context,
		) => {
			const key = machinesKey(tasks);
			const isIdle = key === "" && board.value.value.outages === undefined && !forMachine.has(START_QUEUED);
			if (!isIdle && (key !== machinesFor || machinesAt <= Date.now()))
				run(
					"look at the machines",
					async (root) => {
						machinesFor = key;
						machinesAt = Date.now() + FRESH_MS;
						machinesAt = (await lookAtMachines(side, providers, root)) ?? machinesAt;
					},
					context,
				);
			if (!isIdle && machinesAt > Date.now()) dueBy(machinesAt);
		};

		let baseAt = 0;
		let lookedFor = "";
		/** One that fails waits for the next time, so that a remote out of reach is not asked again and again. */
		const lookAtBase = (tasks: readonly Ticket[], context: Context) => {
			if (!tasks.some((ticket) => hearsOfBase(board.value.value, ticket))) return;
			const key = baseKey(board.value.value);
			if (key !== lookedFor || baseAt <= Date.now())
				run(
					"look at the base",
					(root) => {
						lookedFor = key;
						baseAt = Date.now() + BASE_MS;
						return tellOfBase(side, root);
					},
					context,
				);
			// While one runs, its end looks again.
			if (baseAt > Date.now()) dueBy(baseAt);
		};

		/** When each blocked merge is looked at next; one not looked at yet, also since a restart, at once. */
		const blockedAt = new Map<string, { readonly at: number; readonly failed: number }>();
		const lookAtBlocks = (tasks: readonly Ticket[], context: Context) => {
			const blocked = tasks.filter(isBlocked);
			for (const id of blockedAt.keys()) if (!blocked.some((ticket) => ticket.id === id)) blockedAt.delete(id);
			for (const { id } of blocked) {
				const { at, failed } = blockedAt.get(id) ?? { at: 0, failed: 0 };
				if (at > Date.now()) dueBy(at);
				else
					runThere(
						`look at what blocks ${id}`,
						async (root) => {
							const next = Date.now() + BLOCKED_MS;
							blockedAt.set(id, { at: next, failed: failed + 1 });
							const reached = await lookAtBlocked(side, id, failed + 1 === BLOCKED_TRIES, root);
							blockedAt.set(id, { at: next, failed: 0 });
							return reached;
						},
						context,
					);
			}
		};

		/** What each ticket's thread does now, by session. Never stored: a restart reads the threads again. */
		const activities = self.writable<Record<string, Activity>>({});
		let linesAt = 0;
		const tellActivity = (chief: SessionId | null, hasMoved: boolean) => {
			const now = Object.fromEntries(
				[...threads].flatMap(([session, { line, subagentCount }]) =>
					session === chief
						? []
						: [[session, { subagentCount, ...(line === undefined ? {} : { activityLine: line }) }]],
				),
			);
			if (JSON.stringify(now) === JSON.stringify(activities.value)) return;
			if (!hasMoved && linesAt + LINES_MS > Date.now()) return dueBy(linesAt + LINES_MS);
			linesAt = Date.now();
			activities.set(now);
		};
		/** Writes which threads went to work or stopped, and answers the threads to remind. */
		const settle = async (context: Context): Promise<Ticket[]> => {
			const now = epochNow();
			const stepOf = (task: Ticket, board: Board) => {
				const session = task.childSession;
				const thread = session === null || unread.has(session) ? undefined : threads.get(session);
				if (thread === undefined) return undefined;
				return nextStep(task, thread, now, unexplainedFrom(task, board, now));
			};
			const { tasks, chief } = board.value.value;
			const holdEnds = chief.holdUntil !== null && chief.holdUntil <= now;
			const steps = Object.values(tasks).flatMap((task) => stepOf(task, board.value.value) ?? []);
			tellActivity(
				chief.session,
				steps.some(({ kind }) => kind === "moved"),
			);
			for (const step of steps) if (step.kind === "wait") dueBy(step.until);
			if (!holdEnds && steps.every(({ kind }) => kind === "wait")) return [];
			return side.host.root(
				(root) =>
					board.change((draft) => {
						if (holdEnds) {
							draft.chief.holdUntil = null;
							delete draft.chief.holdReason;
						}
						return Object.values(draft.tasks).filter((task) => {
							const step = stepOf(task, draft);
							if (step === undefined || step.kind === "wait") return false;
							task.updatedAt = now;
							if (step.kind === "moved") {
								const { execution } = step.thread;
								// Told of the last stop: the next one is news again.
								if (isAtWork({ execution }) && task.stalledNudges === TOLD) task.stalledNudges = TOLD - 1;
								task.execution = execution;
								return false;
							}
							task.stalledNudges = step.kind === "nudge" ? 1 : TOLD;
							log(task, step.kind === "nudge" ? "reminded" : "stalled");
							if (step.kind === "tell") tellOf(draft, task);
							return step.kind === "nudge";
						});
					}, root),
				context,
			);
		};

		const pass = async (context: Context) => {
			due = Number.POSITIVE_INFINITY;
			if (open.value && !isPis.value) {
				await side.host
					.root((root) => syncWithTracker(side, root), context)
					.catch((error: unknown) => {
						if (context.abortSignal?.aborted) throw error;
						reportError("chief: syncing with tickets", error, context);
					});
			}
			dueBy(Date.now() + MINUTE);
			tellConditions();
			const usage = limits.value;
			if (!open.value || usage === null) return;
			if (unclaimed) run("reclaim proof", reclaim, context);
			if (startableIn(board.value.value).length + resumingIn(board.value.value).length > 0) {
				for (const reset of Object.values(usage.providers)) if (reset > Date.now()) dueBy(reset);
				if (await side.host.root((root) => hasReady(side, root, usage.providers), context))
					runThere(START_QUEUED, (root) => pullReady(side, root, usage.providers), context);
			}
			follow(board.value.value, context);
			if (queuedIn(board.value.value).length + resumingIn(board.value.value).length > 0) {
				rules = await side.host.root((root) => rulesAt(side, root), context);
				for (const reset of Object.values(usage.providers)) if (reset > Date.now()) dueBy(reset);
			}
			tellConditions();
			const tasks = Object.values(board.value.value.tasks);
			// One after the other: worktrees of one repository are made one at a time.
			const starts = (id: string) => `start ${id}`;
			// A deployment has none, so it waits for no worktree's setup.
			for (const deploys of [true, false]) {
				const lane = tasks.filter(({ deploy }) => (deploy !== undefined) === deploys);
				const [next] = lane
					.filter(({ id, workState }) => workState === "launching" && (retryAt.get(starts(id)) ?? 0) <= Date.now())
					.sort((a, b) => latestAttempt(a).startedAt - latestAttempt(b).startedAt);
				if (next !== undefined && !lane.some(({ id }) => running.has(starts(id))))
					runThere(starts(next.id), (root) => start(side, next.id, root), context);
			}
			for (const task of tasks) {
				if (task.workState === "shipping")
					runThere(`ship ${task.id}`, (root) => shipOut(side, task.id, root), context);
				if (awaitsMergeCheck(task))
					runThere(`check the merge of ${task.id}`, (root) => checkMerge(side, task.id, root), context);
				// First, so that a stop never takes a message along.
				if (!isClosed(task) && task.halt !== undefined)
					run(`halt ${task.id}`, (root) => quiesce(side, task, root), context);
				else if (!isClosed(task) && task.execution !== "archived") {
					for (const { id, conversation } of nextMail(mailToSend(board.value.value, task)))
						run(`tell ${task.id} ${conversation}`, (root) => deliver(side, task, id, root), context);
				}
				const old = unversioned(task);
				if (old !== undefined && !isClosed(task) && task.childSession !== null && task.execution !== "archived")
					run(`show ${task.id} again`, (root) => askAnew(side, task, old, root), context);
				if (isLeftOpen(task)) run(`put away ${task.id}`, (root) => putAway(side, task, root), context);
				if (isLeaving(task))
					runThere(`remove the worktree of ${task.id}`, (root) => removeMerged(side, task.id, root), context);
				if (isLeftBehind(task)) runThere(`drop away ${task.id}`, (root) => dropWorktree(side, task, root), context);
			}
			for (const ended of endedClaims(thing, board.value.value, claims.value ?? {}))
				run(`release ${ended.target}`, (root) => releaseTarget(side, ended, root), context);
			lookAtTheirMachines(tasks, usage.providers, context);
			lookAtBase(tasks, context);
			lookAtBlocks(tasks, context);
			if (isUnkept(board.value.value, restsNow))
				run(
					"pass failures on",
					(root) =>
						board.change((draft) => {
							keepFailures(draft, restsNow);
							return null;
						}, root),
					context,
				);
			for (const { id, checkAt } of tasks) {
				// A thread that waits for its machine gives Chief nothing to look at.
				if (checkAt == null || outageOf(board.value.value, id) !== undefined) continue;
				if (checkAt > Date.now()) dueBy(checkAt);
				else run(`check ${id}`, (root) => checkpoint(side, id, checkAt, root, paused, holdsOf), context);
			}
			for (const task of await settle(context)) {
				const requestId = `chief-nudge:${latestAttempt(task).id}:${task.updatedAt}`;
				run(
					`nudge ${task.id}`,
					(root) => sendTo(side, task.childSession!, { text: NUDGE, requestId }, root),
					context,
				);
			}
			const now = board.value.value;
			if (now.chief.holdUntil !== null) dueBy(now.chief.holdUntil);
			if (untoldOutages(now).length > 0 && paused(now.chief.session) === undefined)
				run("tell Chief of a machine", (root) => tellOfOutages(side, root), context);
			if (now.chief.sending !== undefined || toTell(now).length > 0) {
				const reset = paused(now.chief.session);
				if (reset === undefined) run("wake Chief", (root) => wake(side, lineOf, root), context);
				else dueBy(Math.max(reset, Date.now()) + DEFER_MS);
			}
		};
		const lineOf = ({ childSession }: Ticket) =>
			childSession === null ? undefined : threads.get(childSession)?.line;
		const holdsOf = (task: Ticket): Holds => ({ condition: conditions.value[task.id], session: holdOf(task) });
		self.on(limits, () => dueBy(0));
		self.on(claims, () => {
			// One that lost its target to another board in the same moment looks again.
			for (const { id, deploy } of Object.values(board.value.value.tasks))
				if (deploy !== undefined) retryAt.delete(`start ${id}`);
			dueBy(0);
		});
		self.on(out, () => {
			const now = out.value ?? {};
			const back = known.some((machine) => now[machine] === undefined);
			known = Object.keys(now);
			machinesAt = 0;
			dueBy(0);
			if (!back) return;
			// Only work that stopped for a machine, and never what failed for another reason.
			for (const key of forMachine) retryAt.delete(key);
			forMachine.clear();
		});
		self.onLive(async (context) => {
			const watched = await board.value.watch(context);
			watched.start(async () => dueBy(0));
			const stopTracker = withCancel(context);
			if (!isPis.value) void followTracker(side, () => dueBy(0), stopTracker.context);
			dueBy(0);
			try {
				await schedule.run(async (ctx) => {
					try {
						await pass(ctx);
					} catch (error) {
						if (ctx.abortSignal?.aborted) throw error;
						reportError("chief: reconciling a board", error, ctx);
					}
				}, context);
			} finally {
				stopTracker.cancel();
			}
		});

		return {
			isPis,
			live: self.derive([live], ([now]) => now),
			shown: self.derive([board.value, conditions, activities], ([now, known, doing]) =>
				withLive(now, known, doing),
			),
			inspect: async ({ taskId }, ctx) => {
				const ticket = ticketIn(board.value.value, taskId);
				return snapshotOf(side, ticket, holdsOf(ticket), ctx, { reviews: true });
			},
			reclaim: async (_args, ctx) => {
				try {
					await reclaim(ctx);
				} catch (error) {
					reportError("chief: reclaim proof", error, ctx);
					dueBy(0);
				}
				return null;
			},
			forget: async ({ session }, ctx) => {
				const { chief, tasks } = board.value.value;
				const isKnown =
					chief.session === session ||
					chief.past.some((each) => each.session === session) ||
					Object.values(tasks).some((task) => task.childSession === session);
				if (!isKnown) return null;
				return board.change((draft) => {
					if (draft.chief.session === session) {
						draft.chief.session = null;
						handOver(draft);
					}
					draft.chief.past = draft.chief.past.filter((each) => each.session !== session);
					for (const task of Object.values(draft.tasks))
						if (task.childSession === session) task.execution = "archived";
					return null;
				}, ctx);
			},
		};
	});
}

/** Asks an old question about a prototype again, about the version that is there now. `false`: it can't be read yet. */
async function askAnew(
	{ board }: BoardSide,
	{ id, childSession }: Ticket,
	{ id: questionId, prototype }: TicketQuestion,
	root: Call,
): Promise<boolean> {
	const version = await versionOf(childSession!, prototype!, root);
	if (version === undefined) return false;
	await board.change(({ tasks }) => {
		if (tasks[id] !== undefined) showAgain(tasks[id], questionId, version);
		return null;
	}, root);
	return true;
}

/** Reads a thread for as long as `context` lives, through its archiving and restoring. */
async function followThread(
	{ host, board }: BoardSide,
	session: SessionId,
	saw: (thread: Thread) => void,
	/** It can't be read now. */
	lost: () => void,
	context: Context,
): Promise<void> {
	const onBoard = () =>
		callsOnBoard(
			Object.values(board.value.value.tasks).find((task) => task.childSession === session) ?? { questions: [] },
		);
	for (;;) {
		try {
			await host.root(async (root) => {
				const agent = await agentOf(session, root);
				const lost = until(agent.state, ({ kind }) => kind === "failed" || kind === "ended", root);
				const { context: reading, cancel } = withCancel(root);
				const watching = (async () => {
					const [main, conversations, subagents] = await Promise.all([
						agent.main!.watch(root),
						agent.conversations!.watch(root),
						agent.subagents!.watch(root),
					]);
					const all = (): ConversationInfo[] => {
						const lead = conversations.value.rows.find(({ conversation }) => conversation === main.value);
						return lead === undefined ? [] : [lead, ...subagents.value.rows];
					};
					let asks: { readonly calls: string; readonly question: string | undefined } | undefined;
					const look = async () => {
						const [lead] = all();
						if (asks?.calls !== callsOf(all())) asks = undefined;
						if (lead !== undefined) saw(threadOf(lead, subagents.value.rows, asks?.question));
					};
					main.start(look);
					conversations.start(look);
					subagents.start(look);
					await look();
					for (let before = ""; ; ) {
						await sleep(ASKS_MS, reading);
						const calls = callsOf(all());
						if (calls !== "" && calls === before) {
							asks = { calls, question: await questionIn({ host }, session, all(), onBoard(), root) };
							await look();
						}
						before = calls;
					}
				})();
				await Promise.race([watching, lost]).finally(cancel);
			}, context);
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			// An archived session is given to nobody, the server neither.
			if (!isChordError(error, "forbidden")) reportError("chief: reading a thread", error, context);
		}
		const archived = await host.root((root) => isArchived(session, root), context);
		if (archived) saw(ARCHIVED);
		else lost();
		await sleep(archived ? MINUTE : RETRY_MS, context);
	}
}

/** Follows what holds up a session's agents for as long as `context` lives. */
async function followHolds(
	{ host }: BoardSide,
	session: SessionId,
	saw: (now: SessionNow | null) => void,
	context: Context,
): Promise<void> {
	for (;;) {
		try {
			await host.root(async (root) => {
				const { now, state } = await root.get(SessionConditions, { session });
				const watched = await now.watch(root);
				let known = false;
				const tell = async () => {
					// `null` at first: it was not read yet, which is no loss.
					if (watched.value === null && !known) return;
					known = true;
					saw(watched.value);
				};
				watched.start(tell);
				await tell();
				await until(state, ({ kind }) => kind === "failed" || kind === "ended", root);
			}, context);
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			reportError("chief: reading what holds up a thread", error, context);
		}
		saw(null);
		await sleep(RETRY_MS, context);
	}
}

function liveOf({ asks, execution }: Thread): Live {
	if (asks) return "asks";
	return execution === "failed" ? "failed" : isAtWork({ execution }) ? "busy" : "rest";
}

type Step =
	| { readonly kind: "moved"; readonly thread: Thread }
	| { readonly kind: "wait"; readonly until: number }
	| { readonly kind: "nudge" | "tell" };

/**
 * What the board has to do about a thread as it is now; `undefined`: nothing. `unexplained`: since when it rests with
 * nothing to explain it; `undefined`: something does, or what could was not read.
 */
export function nextStep(
	task: Ticket,
	thread: Thread,
	now: EpochMs,
	unexplained: number | undefined,
): Step | undefined {
	if (task.execution !== thread.execution) return { kind: "moved", thread };
	if (task.workState !== "working" || isAtWork(thread) || task.stalledNudges >= TOLD) return undefined;
	if (unexplained === undefined) return undefined;
	const until = Math.max(task.updatedAt, thread.lastActivityAt, unexplained) + STALL_MS;
	if (until > now) return { kind: "wait", until };
	// A reminder can't help one that failed, and one a person stopped or archived is not to start again.
	return { kind: thread.execution === "idle" && task.stalledNudges === 0 ? "nudge" : "tell" };
}

const isUrgent = (task: Ticket) =>
	task.workState === "needs_you" ||
	task.workState === "failed" ||
	(task.shipProblem !== undefined && (!isBlocked(task) || task.shipProblem.blockedBy !== undefined)) ||
	isStalled(task);
const isNews = (task: Ticket) =>
	isUrgent(task) ||
	(isShipped(task) && task.untold !== undefined) ||
	(task.workState === "ready" && task.review === undefined);
/** When what Chief is told of happened. */
const newsAt = (task: Ticket) =>
	isShipped(task)
		? task.shipped!.at
		: isStalled(task) || task.shipProblem !== undefined
			? task.updatedAt
			: (Math.max(task.latestReport?.at ?? 0, ...openQuestions(task).map(({ at }) => at)) as EpochMs) ||
				task.updatedAt;

/** One instruction for all of a message's news: what to do, in order, and how the turn ends. */
function whatToDo(news: readonly Ticket[]): string {
	const urgent = news.some(isUrgent);
	const outcomes = news.some(isShipped);
	const routine = news.some((task) => !isUrgent(task) && !isShipped(task));
	const steps = [
		...(urgent
			? [
					"See to what stopped. Settle yourself what the brief, a ticket's answers or a retry settles. What only the person can settle goes into this turn's answer.",
				]
			: []),
		...(routine
			? [
					urgent || outcomes
						? "Review what is ready. The review is routine: leave it out of the answer."
						: "Review what is ready. That is routine: the person hears the outcome once it shipped.",
				]
			: []),
		outcomes
			? `End the turn with one answer${urgent ? ": first what you need from the person, if anything, then" : " that says"} what came of the shipped work, with what is different for them and what is not verified or still open. If this turn stops before that, say it in your next answer.`
			: `If the person has to decide or know something${routine ? ", such as a yes to work that waits for it" : ""}, end the turn with one answer that says so. If nothing is left to say, call all_well last and write no text.`,
	];
	return ["What to do now:", ...steps.map((step, at) => `${at + 1}. ${step}`)].join("\n");
}

/** The held tickets Chief is told of now: what is urgent never waits for the end of a hold, and no work comes unchecked. */
function toTell({ chief: { holdUntil, heldTaskIds }, tasks }: Board): string[] {
	const onHold = holdUntil !== null && holdUntil > Date.now();
	return heldTaskIds.filter((id) => {
		const task = tasks[id];
		return task === undefined || isUrgent(task) || (!onHold && !awaitsMergeCheck(task));
	});
}

type Sending = NonNullable<Board["chief"]["sending"]>;

const isOldCheck = ({ mergeCheck }: Ticket) => mergeCheck !== undefined && mergeCheck.at < Date.now() - MERGE_CHECK_MS;

/** What a ticket's thread does now. */
type LineOf = (ticket: Ticket) => string | undefined;

function messageOf(batchId: string, news: readonly Ticket[], lineOf: LineOf): Sending {
	return {
		batchId,
		text: [...news.map((task) => newsOf(task, lineOf(task))), whatToDo(news)].join("\n\n"),
		urgent: news.some(isUrgent),
		news: news.map((task) => ({ id: task.id, title: task.title, at: newsAt(task), shipped: isShipped(task) })),
	};
}

/** The tickets of a message that was not sent yet whose news still is what it was, and has no merge to be tried. */
const stillNews = ({ tasks }: Board, { news }: Sending): Ticket[] =>
	news.flatMap(({ id, at }) => {
		const task = tasks[id];
		return task !== undefined && isNews(task) && newsAt(task) === at && !awaitsMergeCheck(task) ? [task] : [];
	});

/** Whether a message that was not sent yet would say something else now. */
const isOutdated = (board: Board, sending: Sending, lineOf: LineOf) => {
	const news = stillNews(board, sending);
	return news.some(isOldCheck) || messageOf(sending.batchId, news, lineOf).text !== sending.text;
};

/**
 * Puts what Chief is to be told now into one message, and keeps that until it was sent. One that was not sent yet loses
 * what is no longer so and gets no other ticket, so under its old id nothing is missed where it arrived after all. What
 * it loses is told in a later one, if it still is news.
 */
function gather(draft: Board, lineOf: LineOf): Sending | undefined {
	const { chief, tasks } = draft;
	for (const id of [...toTell(draft), ...(chief.sending?.news ?? []).map((each) => each.id)])
		if (tasks[id] !== undefined && isOldCheck(tasks[id])) delete tasks[id].mergeCheck;
	if (chief.sending !== undefined) {
		const kept = stillNews(draft, chief.sending);
		if (kept.length > 0) {
			chief.sending = messageOf(chief.sending.batchId, kept, lineOf);
			return chief.sending;
		}
		delete chief.sending;
	}
	const told = toTell(draft);
	const news = told.flatMap((id) => (tasks[id] !== undefined && isNews(tasks[id]) ? [tasks[id]] : []));
	const passed = told.filter((id) => !news.some((task) => task.id === id));
	chief.heldTaskIds = chief.heldTaskIds.filter((id) => !passed.includes(id));
	if (news.length === 0) return undefined;
	chief.sending = messageOf(`chief-wake:${uuidv7()}`, news, lineOf);
	for (const task of news) if (isShipped(task)) task.untold = { batchId: chief.sending.batchId };
	return chief.sending;
}

/** Tells Chief what happened, in one message. */
async function wake(side: BoardSide, lineOf: LineOf, root: Call): Promise<void> {
	const { board } = side;
	const last = board.value.value.chief.sending;
	if (last !== undefined && isOutdated(board.value.value, last, lineOf)) {
		const session = await conversationOf(side, { kind: "plugin", plugin: chiefPlugin.name });
		if (await arrived(side, session, undefined, [last.text, last.text], root)) return wasSent(side, last, root);
	}
	const sending = await board.change((draft) => gather(draft, lineOf) ?? null, root);
	if (sending === null) return;
	const { batchId, text, urgent, news } = sending;
	const data = {
		batchId,
		summary: news.map(({ title }) => title).join(", "),
		taskIds: news.map(({ id }) => id),
		outcomes: news.filter(({ shipped }) => shipped).map(({ id }) => id),
	};
	await tellChief(
		side,
		{
			text,
			entry: { kind: ChiefDigest.kind, data },
			// The same news has the same id, so one sent just before a restart is not placed again.
			requestId: batchId,
			whenBusy: urgent ? "steer" : "followUp",
		},
		root,
	);
	await wasSent(side, sending, root);
}

async function wasSent({ board }: BoardSide, { batchId, news }: Sending, root: Call): Promise<void> {
	await board.change(({ chief, tasks }) => {
		// Started fresh meanwhile: the next conversation is told.
		if (chief.sending?.batchId !== batchId) return null;
		delete chief.sending;
		// A ticket that has other news since stays.
		chief.heldTaskIds = chief.heldTaskIds.filter((id) => {
			const sent = news.find((each) => each.id === id);
			return sent === undefined || (tasks[id] !== undefined && newsAt(tasks[id]) !== sent.at);
		});
		Object.assign(chief, { lastWakeAt: epochNow(), lastDigestBatchId: batchId });
		return null;
	}, root);
}

/**
 * Sends one letter to a ticket's thread. A restart sends it again with the same id, which the session takes once. One
 * that takes an answer back goes again under an id of its own where the session had taken the answer.
 */
async function deliver(
	{ board, host }: BoardSide,
	{ id, childSession }: Ticket,
	mail: string,
	root: Call,
): Promise<void> {
	const letter = await board.change((draft) => sending(draft, draft.tasks[id]!, mail) ?? null, root);
	if (letter === null) return;
	const { conversation, text, insteadOf } = letter;
	// Steering keeps their order: a follow-up would come after what takes it back.
	const input = { text, requestId: mail, whenBusy: "steer", ...(conversation === undefined ? {} : { conversation }) };
	await sendTo({ host }, childSession!, input as Parameters<typeof sendTo>[2], root);
	if (insteadOf !== undefined && !(await arrived({ host }, childSession!, conversation, [text, insteadOf], root)))
		await sendTo(
			{ host },
			childSession!,
			{ ...input, requestId: undoId(mail) } as Parameters<typeof sendTo>[2],
			root,
		);
	await board.change(({ tasks }) => {
		const ticket = tasks[id];
		// Taken back while it was on its way, it has another text now, and goes again.
		if (ticket !== undefined) ticket.mail = ticket.mail.filter((each) => each.id !== mail || each.text !== text);
		return null;
	}, root);
}

/** Wakes Chief at the checkpoint it set for `dueAt`, unless the ticket is no longer at work by then. */
async function checkpoint(
	side: BoardSide,
	id: string,
	dueAt: EpochMs,
	root: Call,
	paused: (session: SessionId | null) => EpochMs | undefined,
	holdsOf: (task: Ticket) => Holds,
): Promise<void> {
	const { board } = side;
	const asked = board.value.value.tasks[id];
	if (asked === undefined) return;
	// Read before the checkpoint is taken, so that a report meanwhile still stands in its place.
	const resetOf = (ticket: Ticket) =>
		Math.max(paused(board.value.value.chief.session) ?? 0, paused(ticket.childSession) ?? 0);
	const snapshot =
		isUnderWay(asked) && !resetOf(asked)
			? await side.host.root((own) => snapshotOf(side, asked, holdsOf(asked), own), within(SEND_WITHIN, root))
			: undefined;
	const task = await board.change((draft) => {
		const due = draft.tasks[id];
		if (due?.checkAt !== dueAt) return null;
		if (!isUnderWay(due)) {
			due.checkAt = null;
			return null;
		}
		if (isParked(draft, due)) {
			due.checkAt = (Date.now() + CHECK_MS) as EpochMs;
			return null;
		}
		const reset = resetOf(due);
		if (reset) {
			due.checkAt = (Math.max(reset, Date.now()) + DEFER_MS) as EpochMs;
			return null;
		}
		if (snapshot === undefined) return null;
		due.checkAt = null;
		return due;
	}, root);
	if (task === null) return;
	const { title, checkSetAt = dueAt } = task;
	const text =
		`Checkpoint: "${title}" (${id}) is still at work, ${minutesOf(epochNow() - checkSetAt)} after its check-in was set. What it does now:\n` +
		`${JSON.stringify({ ...snapshot, checkAt: null })}\n` +
		"If all is well, set the next check_in and call all_well last in the same script, and write nothing: your turn ends " +
		"there and the person sees nothing of it. If it is off course, steer it with send_to_child, which reaches its " +
		"turn at the next step. If it hangs on a command or subagent, no message gets through until that ends: add its work " +
		"again with queue, then cancel it. Tell the person if they need to know.";
	try {
		await tellChief(
			side,
			{
				text,
				author: { kind: "plugin", plugin: chiefPlugin.name, name: CHECK_NAME },
				entry: { kind: ChiefCheckpoint.kind, data: { taskId: id, title } },
				requestId: `chief-check:${id}:${dueAt}`,
			},
			root,
		);
	} catch (error) {
		await board.change(({ tasks }) => {
			const missed = tasks[id];
			if (missed !== undefined && isUnderWay(missed)) missed.checkAt ??= dueAt;
			return null;
		}, root);
		throw error;
	}
}

function minutesOf(ms: number): string {
	const minutes = Math.round(ms / MINUTE);
	return minutes < 1 ? "less than a minute" : minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function shippedAs(shipped: Shipped): string {
	if (shipped.how === "merge") return `merged into ${shipped.base}`;
	if (shipped.how === "pull")
		return `pull request #${shipped.number}, which a person still has to merge: ${shipped.url}`;
	return "closed, with nothing to merge";
}

function newsOf(task: Ticket, line: string | undefined): string {
	const { id, title, execution, shipProblem } = task;
	const open = openQuestions(task);
	const asked = open.map((question) => `\n\n${askedOf(question)}`).join("");
	// Chief knows the last report where only a call asked since.
	const isReport = open.every(({ at }) => at <= (task.latestReport?.at ?? 0));
	const report = isReport ? task.latestReport : null;
	const named = `"${title}" (ticket ${id})`;
	if (shipProblem?.blockedBy !== undefined) return blockedNews(named, shipProblem);
	if (shipProblem !== undefined)
		return labelled(
			[
				["Passed review, but could not ship", named],
				["Why", shipProblem.reason],
				["Said", shipProblem.said],
			],
			"\n",
		);
	if (isShipped(task))
		return labelled(
			[
				["Shipped", named],
				["How", shippedAs(task.shipped!)],
				["Briefing for the person", report?.briefing],
				["Outcome", report?.outcome],
				["Evidence", report?.evidence],
				["Not verified", report?.notVerified],
				["Follow-ups", report?.followUps?.join("; ")],
			],
			"\n",
		);
	if (isStalled(task))
		return labelled(
			[
				["Stopped without a report", named],
				["Its thread now", line === undefined ? execution : `${execution}, ${line}`],
			],
			"\n",
		);
	if (!isReport) return `Needs a decision: ${named}${asked}`;
	const besideOf = (id: string) => {
		const round = approvedRounds(task).find((each) => each.id === id);
		return round === undefined ? `the design of round ${id}` : nameOf(round);
	};
	const heads = { done: "Ready for review", blocked: "Blocked", needs_decision: "Needs a decision", failed: "Failed" };
	return labelled(
		[
			[heads[report?.status ?? "failed"], named],
			["Briefing for the person", report?.briefing],
			[
				"Approved design",
				report?.status === "done"
					? approvedRounds(task)
							.map((round) => `"${answerOf(round)!.choice}" (round ${round.id}), which \`save_design\` gets`)
							.join("; ")
					: undefined,
			],
			[
				"Visual proof",
				report?.visuals
					?.map(
						({ caption, file, before, design }) =>
							`${caption} (${file.kind}${before === undefined ? "" : ", with before"}${design === undefined ? "" : `, beside ${besideOf(design.round)}`})`,
					)
					.join("; "),
			],
			["Outcome", report?.outcome],
			["Commit", report?.commit],
			["Merge check", report?.status === "done" ? mergeSaid(task) : undefined],
			["Report revision", report?.revision?.toString()],
			["Checks", report ? checksSaid(task) : undefined],
			[
				"Keeps it from passing review",
				report?.status === "done"
					? [heldUpBy(task), ...unpaired(task)].filter(Boolean).join("; ") || undefined
					: undefined,
			],
			["Evidence", report?.evidence],
			["Not verified", report?.notVerified],
			["Follow-ups", report?.followUps?.join("; ")],
		],
		"\n",
	).concat(asked);
}

function mergeSaid({ mergeCheck }: Ticket): string | undefined {
	if (mergeCheck === undefined) return undefined;
	return mergeCheck.result === "clean"
		? `merges into ${mergeCheck.base} as it is now (${mergeCheck.tip.slice(0, 7)})`
		: `not known whether it merges (${mergeCheck.reason}): ${mergeCheck.said}. Review it all the same: Pi tries again when it ships`;
}

function checksSaid(task: Ticket): string | undefined {
	const { current, replacedBy } = checksOf(task);
	const commit = task.latestReport?.commit;
	const said = current.map((check) =>
		[saidOf(check, commit), ...replacedBy(check.id).map((run) => `superseded: ${saidOf(run, commit)}`)].join(", "),
	);
	return said.join("; ") || undefined;
}

const askedOf = ({
	id,
	waitsFor,
	from,
	question,
	questionDetail,
	options,
	prototype,
	...asked
}: TicketQuestion): string =>
	labelled(
		[
			["Question", question],
			["Its `questionId`", id],
			["Waits for", waitsFor === "chief" ? "you" : "the person, who sees it"],
			["Asked by its subagent", from],
			["Detail", questionDetail],
			[
				"Options",
				options
					?.map(({ label, detail, recommended }) =>
						[label, detail && `(${detail})`, recommended && "[recommended]"].filter(Boolean).join(" "),
					)
					.join("; "),
			],
			[
				"Prototype",
				prototype &&
					`${prototype}, ${waitsFor === "chief" ? "whose directions are the options, for you to choose from" : "where the person tries the options on the ticket"}`,
			],
			["Recommended", asked.recommendedOption],
			["Reason", asked.reason],
			["Holds up", asked.holdsUp],
		],
		"\n",
	);
