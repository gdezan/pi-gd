// What keeps a board true while no page is open: it follows each thread, tells Chiefs what their threads reported, wakes
// them at their checkpoints, and asks after a thread that stopped without a report.
import {
	BACKGROUND_CONTEXT,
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
	type Reference,
	reportError,
	SessionId,
	sleep,
	str,
	type ThingListRow,
	ThingsList,
	until,
	untilAborted,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { effectsOpen, ThingKinds } from "@earendil-works/pi-roam/v1/server";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import { CHECK_NAME, type ChiefBoardData, ChiefKind, ChiefSessionState, type ChiefTask } from "./contract.ts";
import { ChiefCheckpoint, ChiefDigest } from "./entry.ts";
import {
	ASIDE_WITHIN,
	agentOf,
	type BoardSide,
	boardSide,
	type Call,
	type ChiefThingId,
	hold,
	isArchived,
	isAtWork,
	isClosed,
	isStarting,
	isUnderWay,
	labelled,
	latestAttempt,
	presenceOf,
	pullReady,
	recoverLaunch,
	SEND_WITHIN,
	sendTo,
	within,
} from "./launch.ts";
import { chiefPlugin } from "./plugin.ts";
import { pruneBoard } from "./project-board.ts";
import { pullableIn } from "./queue.ts";
import { ARCHIVED, snapshotOf, type Thread, threadOf } from "./thread.ts";
import type { ArmedResume, ProviderCooldown, ProviderUsageKind } from "./usage-contract.ts";

const MINUTE = 60_000;
/** How long after a usage limit's reset a paused Chief, checkpoint or pull is tried again. */
const DEFER_MS = 5_000;
/** How long after something that failed it is tried again. */
const RETRY_MS = 30_000;
/** How long a thread may rest without a report. */
const STALL_MS = 2 * MINUTE;
/** A thread's tools change many times a minute, and each write sends the whole board to its readers. */
const LINES_MS = 5_000;
/** `stalledNudges` once the owning Chief knows: one reminder went to the thread before, where one could help. */
const TOLD = 2;

const NUDGE =
	"Chief: you stopped without a report on this task. If work is left, go on with it. Otherwise report it to Chief now, as done, blocked, needs_decision or failed.";

type UsageSnapshot = {
	readonly armed: Readonly<Record<string, ArmedResume>>;
	readonly cooldowns: Readonly<Record<string, ProviderCooldown>>;
};
const EMPTY_USAGE: UsageSnapshot = { armed: {}, cooldowns: {} };
const USAGE_KIND = "gdezan.provider-usage.usage" as typeof ProviderUsageKind.name;
type UsageContract = typeof ProviderUsageKind.contract;
const sameUsage = (a: UsageSnapshot, b: UsageSnapshot) =>
	JSON.stringify(a.armed) === JSON.stringify(b.armed) && JSON.stringify(a.cooldowns) === JSON.stringify(b.cooldowns);

function readUsage(ref: Reference<UsageContract>): UsageSnapshot | undefined {
	try {
		const read = withTicks(ref, "read");
		if (read === undefined) return undefined;
		const armed = read.armed?.value;
		const cooldowns = read.cooldowns?.value;
		if (armed === undefined && cooldowns === undefined) return undefined;
		return {
			armed: (armed ?? {}) as Readonly<Record<string, ArmedResume>>,
			cooldowns: (cooldowns ?? {}) as Readonly<Record<string, ProviderCooldown>>,
		};
	} catch {
		return undefined;
	}
}

/** The provider whose cooldown holds back the next queued task's launch, and when that cooldown resets. */
export function pullCooling(
	board: ChiefBoardData,
	after: string,
	cooldowns: Readonly<Record<string, ProviderCooldown>>,
	now: number,
): { readonly provider: string; readonly resetAt: number } | undefined {
	const anchor = board.tasks[after];
	const queue = pullableIn(board);
	const candidate = queue.find((task) => board.chiefs[task.ownerChief]?.on === true) ?? queue[0] ?? anchor;
	if (candidate === undefined) return undefined;
	const chief =
		board.chiefs[candidate.ownerChief]?.on === true
			? candidate.ownerChief
			: (anchor?.ownerChief ?? candidate.ownerChief);
	const model = candidate.model ?? board.chiefs[chief]?.childLeadModel ?? board.childLeadModel;
	const provider = model?.provider;
	if (provider === undefined) return undefined;
	const cooldown = cooldowns[provider];
	if (cooldown === undefined || cooldown.resetAt <= now) return undefined;
	return { provider, resetAt: cooldown.resetAt };
}

/** Server code of this plugin only: it checks no caller. */
export const Reconciler = chiefPlugin.local("reconciler", {
	version: 1,
	params: { thing: str<ChiefThingId>() },
	members: {
		/** A session was removed for good. */
		forget: method(obj({ session: SessionId })),
		/** Task `after` was queued, reported or closed: starts the queued ones there is room for, where the board does so. */
		pull: method(obj({ after: str() })),
		/** Removes the board where it is a project's and holds nothing. */
		prune: method(obj({})),
		/** Takes over what the sessions of a removed board chose. */
		keep: method(obj({ chiefs: map(ChiefSessionState) })),
	},
});

export function serveReconciler(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Reconciler, ({ thing }, self) => {
		const side = boardSide(self, thing);
		const { board } = side;
		const open = effectsOpen(self, ChiefKind.name);
		const kinds = self.registry(ThingKinds);
		const schedule = new CheckSchedule();
		let due = Number.POSITIVE_INFINITY;
		const dueBy = (at: number) => {
			if (at >= due) return;
			due = at;
			schedule.dueAt(at);
		};
		let usage: UsageSnapshot = EMPTY_USAGE;
		let deferredPull: { readonly after: string; readonly provider: string; readonly until: number } | undefined;
		const publishUsage = (next: UsageSnapshot) => {
			if (sameUsage(usage, next)) return;
			usage = next;
			dueBy(0);
		};
		const pausedOf = (session: SessionId): ArmedResume | undefined => {
			let found: ArmedResume | undefined;
			for (const entry of Object.values(usage.armed)) {
				if (entry.session !== session || entry.blocked === true) continue;
				if (found === undefined || entry.resetAt > found.resetAt) found = entry;
			}
			return found;
		};
		const watchUsage = async (context: Context) => {
			await side.host.root(async (root) => {
				const listed = await root.get(ThingsList, { workspace: PI_WORKSPACE, kind: USAGE_KIND, from: "" });
				const watchedKinds = await kinds.watch(root);
				const watchedRows = await listed.list.watch(root);
				let rows: readonly ThingListRow[] = watchedRows.value.rows;
				let bound:
					| { readonly id: string; readonly contract: UsageContract; readonly ref: Reference<UsageContract> }
					| undefined;
				let stops: (() => void)[] = [];
				let generation = 0;
				const unbind = () => {
					for (const stop of stops) stop();
					stops = [];
					bound?.ref.release();
					bound = undefined;
				};
				const bind = async () => {
					const contract = watchedKinds.value.get(USAGE_KIND)?.value.contract as UsageContract | undefined;
					const row = rows.find(({ available, hidden }) => available && !hidden) ?? rows[0];
					const id = row?.thing;
					if (bound !== undefined && (bound.id !== id || bound.contract !== contract)) {
						generation += 1;
						unbind();
						publishUsage(EMPTY_USAGE);
					}
					if (id === undefined || contract === undefined || bound !== undefined) return;
					const token = ++generation;
					try {
						const ref = await root.get(contract, { workspace: PI_WORKSPACE, thing: id });
						if (token !== generation) {
							ref.release();
							return;
						}
						bound = { id, contract, ref };
						const update = () => {
							if (bound?.ref !== ref) return;
							const next = readUsage(ref);
							if (next !== undefined) publishUsage(next);
						};
						update();
						const read = withTicks(ref, "read");
						if (read === undefined) return;
						for (const member of [read.armed, read.cooldowns]) {
							if (member === undefined) continue;
							try {
								const watch = await member.watch(root);
								if (bound?.ref !== ref) {
									void watch.stop();
									return;
								}
								watch.start(async (call) => {
									if (call.kind === "value") update();
								});
								stops.push(() => void watch.stop());
								update();
							} catch {
								// Unreadable or not yet live: keep the empty fallback.
							}
						}
					} catch {
						// Provider usage is absent or not this caller's to read: keep the empty fallback.
					}
				};
				watchedKinds.start(async (call) => {
					if (call.kind === "value") await bind();
				});
				watchedRows.start(async (call) => {
					if (call.kind === "value") {
						rows = call.value.rows;
						await bind();
					}
				});
				try {
					await bind();
					await untilAborted(context);
				} finally {
					generation += 1;
					unbind();
					void watchedKinds.stop();
					void watchedRows.stop();
					listed.release();
				}
			}, context);
		};

		const threads = new Map<SessionId, Thread>();
		const followed = new Map<SessionId, () => void>();
		const saw = (session: SessionId, thread: Thread) => {
			threads.set(session, thread);
			dueBy(0);
		};
		const follow = (tasks: readonly ChiefTask[], context: Context) => {
			const wanted = new Set(
				tasks.flatMap((task) =>
					task.childSession !== null && (!isClosed(task) || isAtWork(task)) ? [task.childSession] : [],
				),
			);
			for (const [session, stop] of followed)
				if (!wanted.has(session)) {
					stop();
					followed.delete(session);
					threads.delete(session);
				}
			for (const session of wanted) {
				if (followed.has(session)) continue;
				const { context: own, cancel } = withCancel(context);
				followed.set(session, cancel);
				followThread(side, session, (thread) => own.abortSignal?.aborted || saw(session, thread), own).catch(
					(error: unknown) => {
						if (own.abortSignal?.aborted) return;
						followed.delete(session);
						reportError("chief: following a thread", error, own);
					},
				);
			}
		};

		const running = new Set<string>();
		const retryAt = new Map<string, number>();
		/** Runs `work` beside the loop, once at a time per `key`. One that fails or answers `false` waits for its next try. */
		const run = (key: string, work: (root: Call) => Promise<unknown>, context: Context) => {
			if (running.has(key) || (retryAt.get(key) ?? 0) > Date.now()) return;
			running.add(key);
			side.host
				.root(work, within(2 * SEND_WITHIN, context))
				.catch((error: unknown) => {
					if (!context.abortSignal?.aborted) reportError(`chief: ${key}`, error, context);
					return false;
				})
				.then((done) => {
					running.delete(key);
					if (done === false) retryAt.set(key, Date.now() + RETRY_MS);
					else if (typeof done === "number") retryAt.set(key, done);
					else retryAt.delete(key);
					dueBy(0);
				});
		};

		let linesAt = 0;
		/** Writes what the threads do now, and answers the threads to remind. */
		const settle = async (context: Context): Promise<ChiefTask[]> => {
			const now = epochNow();
			const lines = now - linesAt >= LINES_MS;
			const stepOf = (task: ChiefTask) => {
				const thread = task.childSession === null ? undefined : threads.get(task.childSession);
				if (thread === undefined) return undefined;
				const waiting = task.childSession !== null && pausedOf(task.childSession) !== undefined;
				return nextStep(task, thread, now, waiting);
			};
			const { tasks, chiefs } = board.value.value;
			let changes = Object.values(chiefs).some(({ holdUntil }) => holdUntil !== null && holdUntil <= now);
			for (const task of Object.values(tasks)) {
				const step = stepOf(task);
				if (step?.kind === "wait") dueBy(step.until);
				else if (step?.kind === "line" && !lines) dueBy(linesAt + LINES_MS);
				else if (step !== undefined) changes = true;
			}
			if (!changes) return [];
			linesAt = now;
			return side.host.root(
				(root) =>
					board.change((draft) => {
						for (const chief of Object.values(draft.chiefs))
							if (chief.holdUntil !== null && chief.holdUntil <= now) {
								chief.holdUntil = null;
								delete chief.holdReason;
							}
						return Object.values(draft.tasks).filter((task) => {
							const step = stepOf(task);
							if (step === undefined || step.kind === "wait") return false;
							if (step.kind === "moved" || step.kind === "line") {
								const { execution, subagentCount, line } = step.thread;
								if (step.kind === "moved") task.updatedAt = now;
								// Told of the last stop: the next one is news again.
								if (isAtWork(step.thread) && task.stalledNudges === TOLD) task.stalledNudges = TOLD - 1;
								Object.assign(task, { execution, subagentCount });
								if (line === undefined) delete task.activityLine;
								else task.activityLine = line;
								return false;
							}
							task.updatedAt = now;
							task.stalledNudges = step.kind === "nudge" ? 1 : TOLD;
							if (step.kind === "tell") hold(draft, task);
							return step.kind === "nudge";
						});
					}, root),
				context,
			);
		};

		const pass = async (context: Context) => {
			due = Number.POSITIVE_INFINITY;
			dueBy(Date.now() + MINUTE);
			if (!open.value) return;
			const tasks = Object.values(board.value.value.tasks);
			follow(tasks, context);
			for (const { id, workState } of tasks)
				if (workState === "launching" && !isStarting(id))
					run(`launch ${id}`, (root) => recoverLaunch(side, id, root), context);
			for (const { id, checkAt } of tasks) {
				if (checkAt == null) continue;
				if (checkAt > Date.now()) dueBy(checkAt);
				else run(`check ${id}`, (root) => checkpoint(side, id, checkAt, root, pausedOf), context);
			}
			if (deferredPull !== undefined) {
				const now = Date.now();
				const cooldown = usage.cooldowns[deferredPull.provider];
				if (cooldown !== undefined && cooldown.resetAt > now) {
					const until = cooldown.resetAt + DEFER_MS;
					if (until !== deferredPull.until) deferredPull = { ...deferredPull, until };
				}
				if (now >= deferredPull.until) {
					const { after } = deferredPull;
					deferredPull = undefined;
					run("pull", (root) => pullReady(side, after, root), context);
				} else dueBy(deferredPull.until);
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
			for (const [key, { holdUntil }] of Object.entries(now.chiefs)) {
				const chief = key as SessionId;
				if (holdUntil !== null) dueBy(holdUntil);
				if (toTell(now, chief).length === 0) continue;
				const paused = pausedOf(chief);
				if (paused !== undefined) {
					dueBy(Math.max(paused.resetAt + DEFER_MS, Date.now() + DEFER_MS));
					continue;
				}
				run(`wake ${chief}`, (root) => wake(side, chief, root, pausedOf), context);
			}
		};
		self.onLive(async (context) => {
			const watched = await board.value.watch(context);
			watched.start(async () => dueBy(0));
			watchUsage(context).catch((error: unknown) => {
				if (!context.abortSignal?.aborted) reportError("chief: following provider usage", error, context);
			});
			dueBy(0);
			await schedule.run(async (ctx) => {
				try {
					await pass(ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) throw error;
					reportError("chief: reconciling a board", error, ctx);
				}
			}, context);
		});

		return {
			pull: async ({ after }, ctx) => {
				if (!open.value) return null;
				const cooling = pullCooling(board.value.value, after, usage.cooldowns, Date.now());
				if (cooling !== undefined) {
					const until = cooling.resetAt + DEFER_MS;
					deferredPull = { after, provider: cooling.provider, until };
					dueBy(until);
					return null;
				}
				deferredPull = undefined;
				await side.host.root((root) => pullReady(side, after, root), ctx);
				return null;
			},
			prune: async (_args, ctx) => {
				await until(open, (isOpen) => isOpen, ctx);
				// Not waited for: this object ends with its board.
				side.host
					.root((root) => pruneBoard(side, root), within(ASIDE_WITHIN, BACKGROUND_CONTEXT))
					.catch((error: unknown) => reportError("chief: removing an empty board", error, BACKGROUND_CONTEXT));
				return null;
			},
			keep: ({ chiefs }, ctx) =>
				board.change((draft) => {
					Object.assign(draft.chiefs, chiefs);
					return null;
				}, ctx),
			forget: async ({ session }, ctx) => {
				const { chiefs, tasks } = board.value.value;
				const isKnown = session in chiefs || Object.values(tasks).some((task) => task.childSession === session);
				if (!isKnown) return null;
				return board.change((draft) => {
					delete draft.chiefs[session];
					for (const task of Object.values(draft.tasks))
						if (task.childSession === session) Object.assign(task, { execution: "archived", subagentCount: 0 });
					return null;
				}, ctx);
			},
		};
	});
}

/** Reads a thread for as long as `context` lives, through its archiving and restoring. */
async function followThread(
	{ host }: BoardSide,
	session: SessionId,
	saw: (thread: Thread) => void,
	context: Context,
): Promise<void> {
	for (;;) {
		try {
			await host.root(async (root) => {
				const agent = await agentOf(session, root);
				const lost = until(agent.state, ({ kind }) => kind === "failed" || kind === "ended", root);
				const watching = (async () => {
					const [main, conversations, subagents] = await Promise.all([
						agent.main!.watch(root),
						agent.conversations!.watch(root),
						agent.subagents!.watch(root),
					]);
					const look = async () => {
						const lead = conversations.value.rows.find(({ conversation }) => conversation === main.value);
						if (lead !== undefined) saw(threadOf(lead, subagents.value.rows));
					};
					main.start(look);
					conversations.start(look);
					subagents.start(look);
					await look();
					await lost;
				})();
				await Promise.race([watching, lost]);
			}, context);
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			// An archived session is given to nobody, the server neither.
			if (!isChordError(error, "forbidden")) reportError("chief: reading a thread", error, context);
		}
		const archived = await host.root((root) => isArchived(session, root), context);
		if (archived) saw(ARCHIVED);
		await sleep(archived ? MINUTE : RETRY_MS, context);
	}
}

type Step =
	| { readonly kind: "moved" | "line"; readonly thread: Thread }
	| { readonly kind: "wait"; readonly until: number }
	| { readonly kind: "nudge" | "tell" };

/** What the board has to do about a thread as it is now; `undefined`: nothing. */
export function nextStep(task: ChiefTask, thread: Thread, now: EpochMs, isWaitingForReset = false): Step | undefined {
	if (task.execution !== thread.execution || task.subagentCount !== thread.subagentCount)
		return { kind: "moved", thread };
	if (task.activityLine !== thread.line) return { kind: "line", thread };
	if (task.workState !== "working" || isAtWork(thread) || task.stalledNudges >= TOLD) return undefined;
	// A limit stopped it and it resumes by itself: waiting is not a stall.
	if (thread.execution === "failed" && isWaitingForReset) return undefined;
	const until = Math.max(task.updatedAt, thread.lastActivityAt) + STALL_MS;
	if (until > now) return { kind: "wait", until };
	// A reminder can't help one that failed, and one a person stopped or archived is not to start again.
	return { kind: thread.execution === "idle" && task.stalledNudges === 0 ? "nudge" : "tell" };
}

const stalled = ({ workState, stalledNudges }: ChiefTask) => workState === "working" && stalledNudges >= TOLD;
const isUrgent = (task: ChiefTask) => task.workState === "needs_you" || task.workState === "failed" || stalled(task);
/** When what its Chief is told of happened. */
const newsAt = (task: ChiefTask) => (stalled(task) ? task.updatedAt : (task.latestReport?.at ?? task.updatedAt));

/** The held tasks a Chief is told of now: what is urgent never waits for the end of a hold. */
function toTell({ chiefs, tasks }: ChiefBoardData, chief: SessionId): string[] {
	const state = chiefs[chief];
	if (state === undefined) return [];
	const { holdUntil, heldTaskIds } = state;
	const onHold = holdUntil !== null && holdUntil > Date.now();
	return heldTaskIds.filter((id) => !onHold || tasks[id] === undefined || isUrgent(tasks[id]));
}

/** Tells a Chief what happened, in one message. Answers `false` while its session is archived. */
async function wake(
	side: BoardSide,
	chief: SessionId,
	root: Call,
	pausedOf: (session: SessionId) => ArmedResume | undefined,
): Promise<boolean | number> {
	const { board } = side;
	const now = board.value.value;
	const told = new Set(toTell(now, chief));
	const paused = pausedOf(chief);
	if (paused !== undefined) return Math.max(paused.resetAt + DEFER_MS, Date.now() + DEFER_MS);
	const news = [...told].flatMap((id) => {
		const task = now.tasks[id];
		const isNews = task?.ownerChief === chief && (isUrgent(task) || task.workState === "ready");
		return isNews ? [task] : [];
	});
	let batchId: string | undefined;
	if (news.length > 0) {
		const presence = await presenceOf(chief, root);
		if (presence === "archived") return false;
		if (presence === "removed") {
			await board.change((draft) => {
				delete draft.chiefs[chief];
				return null;
			}, root);
			return true;
		}
		const newest = news.reduce((a, b) => (newsAt(b) > newsAt(a) ? b : a));
		// The same news has the same id, so one sent just before a restart is not placed again.
		batchId = `chief-wake:${newest.id}:${newsAt(newest)}${news.length === 1 ? "" : `:${news.length}`}`;
		const summary = news.map(({ title }) => title).join(", ");
		await sendTo(
			side,
			chief,
			{
				text: news.map(newsOf).join("\n\n"),
				entry: { kind: ChiefDigest.kind, data: { batchId, summary } },
				requestId: batchId,
				whenBusy: news.some(isUrgent) ? "steer" : "followUp",
			},
			root,
		);
	}
	const at = new Map(news.map((task) => [task.id, newsAt(task)]));
	await board.change((draft) => {
		const state = draft.chiefs[chief];
		if (state === undefined) return null;
		// A task that reported again while this was sent stays.
		state.heldTaskIds = state.heldTaskIds.filter((id) => {
			const task = draft.tasks[id];
			return !told.has(id) || (task !== undefined && at.has(id) && newsAt(task) !== at.get(id));
		});
		if (batchId !== undefined) Object.assign(state, { lastWakeAt: epochNow(), lastDigestBatchId: batchId });
		return null;
	}, root);
	return true;
}

/** Wakes a task's Chief at the checkpoint it set for `dueAt`, unless the task has ended or the Chief is off by then. */
async function checkpoint(
	side: BoardSide,
	taskId: string,
	dueAt: EpochMs,
	root: Call,
	pausedOf: (session: SessionId) => ArmedResume | undefined,
): Promise<void> {
	const { board } = side;
	const awaited = ({ chiefs }: ChiefBoardData, task: ChiefTask) =>
		isUnderWay(task) && chiefs[task.ownerChief]?.on === true;
	const defer = (draft: ChiefBoardData, resetAt: number) => {
		const due = draft.tasks[taskId];
		if (due === undefined || due.checkAt !== dueAt) return;
		const until = Math.max(dueAt, resetAt + DEFER_MS);
		due.checkAt = (until > Date.now() ? until : Date.now() + DEFER_MS) as EpochMs;
	};
	const now = board.value.value;
	const asked = now.tasks[taskId];
	if (asked === undefined) return;
	const paused = pausedOf(asked.ownerChief);
	if (paused !== undefined) {
		await board.change((draft) => {
			defer(draft, paused.resetAt);
			return null;
		}, root);
		return;
	}
	// Read before the checkpoint is taken, so that a report meanwhile still stands in its place.
	const isHeard = awaited(now, asked) && (await presenceOf(asked.ownerChief, root)) === "here";
	const snapshot = isHeard ? await snapshotOf(side, asked, root) : undefined;
	let deferred = false;
	const task = await board.change((draft) => {
		const due = draft.tasks[taskId];
		if (due?.checkAt !== dueAt) return null;
		const pause = pausedOf(due.ownerChief);
		if (pause !== undefined) {
			deferred = true;
			defer(draft, pause.resetAt);
			return null;
		}
		due.checkAt = null;
		return awaited(draft, due) && due.ownerChief === asked.ownerChief ? due : null;
	}, root);
	if (task === null || snapshot === undefined || deferred) return;
	const { id, title, ownerChief, checkSetAt = dueAt } = task;
	const text =
		`Checkpoint: "${title}" (${id}) is still at work, ${minutesOf(epochNow() - checkSetAt)} after your check-in was set. What it does now:\n` +
		`${JSON.stringify({ ...snapshot, checkAt: null })}\n` +
		"If all is well, set the next check_in and call all_well last in the same script, and write nothing: your turn ends " +
		"there and the person sees nothing of it. If it is off course, steer it with send_to_child (steer: true reaches its " +
		"turn at the next step). If it hangs on a command or subagent, no message gets through until that ends: cancel it and " +
		"launch it again. Tell the person if they need to know.";
	try {
		await sendTo(
			side,
			ownerChief,
			{
				text,
				author: { kind: "plugin", plugin: chiefPlugin.name, name: CHECK_NAME },
				entry: { kind: ChiefCheckpoint.kind, data: { taskId: id, title } },
				requestId: `chief-check:${id}:${dueAt}`,
				whenBusy: "followUp",
			},
			root,
		);
	} catch (error) {
		await board.change((draft) => {
			const missed = draft.tasks[taskId];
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

function newsOf(task: ChiefTask): string {
	const { id, title, latestReport: report, execution, activityLine } = task;
	const named = `"${title}" (task ${id})`;
	if (stalled(task))
		return labelled(
			[
				["Stopped without a report", named],
				["Its thread now", activityLine === undefined ? execution : `${execution}, ${activityLine}`],
			],
			"\n",
		);
	const heads = { done: "Ready for review", blocked: "Blocked", needs_decision: "Needs a decision", failed: "Failed" };
	return labelled(
		[
			[heads[report?.status ?? "failed"], named],
			["Outcome", report?.outcome],
			["Evidence", report?.evidence],
			["Not verified", report?.notVerified],
			["Follow-ups", report?.followUps?.join("; ")],
			["Question", report?.question],
			["Detail", report?.questionDetail],
			[
				"Options",
				report?.options
					?.map(({ label, detail, recommended }) =>
						[label, detail && `(${detail})`, recommended && "[recommended]"].filter(Boolean).join(" "),
					)
					.join("; "),
			],
			["Recommended", report?.recommendedOption],
			["Reason", report?.reason],
			["Holds up", report?.holdsUp],
		],
		"\n",
	);
}
