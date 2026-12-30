// Deep sync seam between `gdezan.chief` and `gdezan.tickets`:
// 1) One-time lossless migration of legacy Chief tickets + proof files into the project's `TrackerKind`.
// 2) Live watching of `TrackerKind.board` so priority-ordered `todo` pickup and thread stopping on status changes are immediate.
// 3) Watermarked two-way sync: `syncedTicketAt` and `syncedToTrackerAt` say what each side has read of the other, and
//    `syncedTrackerStatus` tells a status change in Tickets from any other change there.
// Tickets holds a ticket's brief, priority and place; Chief holds its run. A person or a session that takes a ticket in
// Tickets keeps it: Chief stops and leaves its status and assignee alone.

import {
	type Context,
	epochNow,
	idOf,
	reportError,
	sleep,
	ThingsList,
	until,
	uuidv7,
	type WithTicks,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	byColumnOrder,
	type ImportTicketInput,
	type TicketAssignee,
	type TicketPriority,
	type TicketStatus,
	type TicketUpdateInput,
	type TrackerBoard,
	TrackerKind,
	type Ticket as TrackerTicket,
} from "../tickets/contract.ts";
import type { StoredBoard } from "./board-document.ts";
import { freeClaims, orderClaims } from "./claim-order.ts";
import type { Ticket, TicketState } from "./contract.ts";
import { type BoardSide, type Call, isClosed, log, plain, projectIfAny, touch } from "./project-board.ts";
import { fileOf } from "./proof.ts";
import { queuedIn, renumber } from "./queue.ts";

type TrackerUse = WithTicks<typeof TrackerKind.contract, ["use"]>;

const CHIEF_ASSIGNEE = { kind: "chief" } as const;
/** Chief works on a ticket only while nobody else has it. */
const isChiefs = (assignee: TicketAssignee): boolean => assignee === null || assignee.kind === "chief";
const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** Maps a Chief ticket's `workState` and what holds it in the queue onto a `gdezan.tickets` status. */
export function statusOfWorkState(workState: TicketState, holdQueue?: boolean, stoppedInTodo?: boolean): TicketStatus {
	switch (workState) {
		case "queued":
			return stoppedInTodo ? "todo" : holdQueue ? "backlog" : "todo";
		case "launching":
		case "working":
		case "needs_you":
		case "failed":
			return "in_progress";
		case "ready":
		case "shipping":
			return "in_review";
		case "resolved":
			return "done";
		case "cancelled":
			return "cancelled";
	}
}

/** Finds (and opens, if still on Pi's seeded tracker) the project's `TrackerKind`. */
async function trackerAt(project: WorkspaceId, root: Call): Promise<TrackerUse | undefined> {
	const list = await root.get(ThingsList, { workspace: project, kind: TrackerKind.name, from: "" });
	const { rows } = await until(list.list, () => true, root);
	const row = rows.at(-1);
	if (row === undefined) return undefined;
	const held = await root.get(TrackerKind.contract, { workspace: project, thing: idOf(TrackerKind, row)! });
	const use = withTicks(held, "use");
	if (use === undefined) return undefined;
	if (row.from !== null) {
		const { thing } = await use.open({}, root);
		return withTicks(await root.get(TrackerKind.contract, { workspace: project, thing }), "use");
	}
	return use;
}

/** The project's tracker; `undefined` where the board is in no project, or the project has none. */
async function trackerOfSide(side: BoardSide, root: Call): Promise<TrackerUse | undefined> {
	if (side.isPis.value) return undefined;
	const project = await projectIfAny(side, root);
	return project === undefined ? undefined : trackerAt(project, root);
}

const readTracker = (tracker: TrackerUse, root: Call): Promise<TrackerBoard> => until(tracker.board, () => true, root);

/** Watches the project's `TrackerKind.board` and invokes `onChange` whenever tickets change. */
export async function followTracker(side: BoardSide, onChange: () => void, context: Context): Promise<void> {
	while (!context.abortSignal?.aborted) {
		try {
			const project = await side.host.root((root) => projectIfAny(side, root), context);
			if (project === undefined) return;
			await side.host.root(async (root) => {
				const list = await root.get(ThingsList, { workspace: project, kind: TrackerKind.name, from: "" });
				const rows = await until(list.list, ({ rows }) => rows.length > 0, root);
				const nearest = rows.rows.at(-1)!;
				// If still on Pi's seeded tracker, watch ThingsList until the project creates its own tracker.
				if (nearest.from !== null) {
					const watchedList = await list.list.watch(root);
					watchedList.start(async () => onChange());
					await until(list.list, ({ rows: next }) => next.some(({ from }) => from === null), root);
					onChange();
					return;
				}
				const held = await root.get(TrackerKind.contract, {
					workspace: project,
					thing: idOf(TrackerKind, nearest)!,
				});
				const read = withTicks(held, "read");
				if (read === undefined) return;
				const watched = await read.board.watch(root);
				watched.start(async () => onChange());
				onChange();
				await new Promise<void>((_, reject) => {
					root.abortSignal?.addEventListener("abort", () => reject(root.abortSignal!.reason), { once: true });
				});
			}, context);
		} catch (error) {
			if (context.abortSignal?.aborted) return;
			reportError("chief: following project tracker", error, context);
			// Rejects only when the board's reconciler ends, which ends the loop.
			await sleep(2_000, context).catch(() => {});
		}
	}
}

function toImport(task: Ticket): ImportTicketInput {
	return plain<ImportTicketInput>({
		id: task.id,
		title: task.title,
		goal: task.goal,
		context: task.context,
		constraints: task.constraints,
		done: task.done,
		proof: task.proof,
		status: statusOfWorkState(task.workState, task.holdQueue, task.stoppedInTodo),
		priority: task.priority ?? "none",
		order: task.queueOrder,
		assignee: task.workState === "queued" ? null : CHIEF_ASSIGNEE,
		dependsOn: task.dependsOn,
		resolvedReason: task.resolvedReason,
		requestId: task.requestId,
		createdAt: task.createdAt,
		updatedAt: task.updatedAt,
		activity: (task.history ?? []).map(({ kind, at, by, said }) => ({
			kind: "chief",
			at,
			by,
			said: said ? `${kind}: ${said}` : kind,
		})),
	});
}

function chiefTaskFromTracker(ticket: TrackerTicket): Ticket {
	return plain<Ticket>({
		id: ticket.id,
		title: ticket.title,
		goal: ticket.goal,
		context: ticket.context,
		constraints: ticket.constraints,
		done: ticket.done,
		proof: ticket.proof,
		createdAt: ticket.createdAt,
		updatedAt: ticket.updatedAt,
		slot: "lead",
		mode: "solo",
		model: null,
		workState: "queued",
		execution: "idle",
		childSession: null,
		branch: null,
		worktreeId: null,
		worktreePath: null,
		attempts: [],
		latestReport: null,
		questions: [],
		mail: [],
		stalledNudges: 0,
		queueOrder: ticket.order,
		priority: ticket.priority,
		dependsOn: ticket.dependsOn,
		syncedTicketAt: ticket.updatedAt,
		syncedToTrackerAt: ticket.updatedAt,
		syncedTrackerStatus: ticket.status,
		requestId: ticket.requestId,
	});
}

const PROOF_RETRY_MS = 60_000;
/** By file: every pass asks for what is left, and one that failed waits before it is tried and reported again. */
const proofRetryAt = new Map<string, number>();

/** Copies the proof that the tracker's ticket lacks. `false`: some of it is left to copy. */
async function copyMissingProof(
	side: BoardSide,
	tracker: TrackerUse,
	task: Ticket,
	target: TrackerTicket,
	root: Call,
): Promise<boolean> {
	const there = new Set(target.attachments.map(({ file }) => file.id));
	let complete = true;
	for (const visual of task.latestReport?.visuals ?? []) {
		if (there.has(visual.file.id)) continue;
		if ((proofRetryAt.get(visual.file.id) ?? 0) > Date.now()) {
			complete = false;
			continue;
		}
		try {
			const main = await fileOf(task, side.thing, visual.file.id, root);
			const before = visual.before ? await fileOf(task, side.thing, visual.before.id, root) : undefined;
			await tracker.attachRawProof(
				{
					ticket: task.id,
					upload: {
						caption: visual.caption,
						data: main.data,
						fileId: visual.file.id,
						...(before ? { before: before.data, beforeId: visual.before!.id } : {}),
					},
				},
				root,
			);
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			reportError("chief: copying proof to tickets", error, root);
			proofRetryAt.set(visual.file.id, Date.now() + PROOF_RETRY_MS);
			complete = false;
		}
	}
	return complete;
}

/**
 * Creates the Tickets side of Chief's tickets that never had one, all in one call, so that none names a dependency that
 * is not there yet. One that Tickets had and lost was deleted there, and is not made again.
 */
async function importNew(side: BoardSide, tracker: TrackerUse, root: Call): Promise<void> {
	const there = await readTracker(tracker, root);
	const missing = Object.values(side.board.value.value.tasks).filter(
		(task) => task.syncedTicketAt === undefined && there.tickets[task.id] === undefined,
	);
	if (missing.length === 0) return;
	const imported = await tracker.importTickets({ tickets: missing.map(toImport) }, root);
	const byId = new Map(imported.map((each) => [each.id, each]));
	const copied = new Set<string>();
	for (const task of missing)
		if (await copyMissingProof(side, tracker, task, byId.get(task.id)!, root)) copied.add(task.id);
	await side.board.change((draft) => {
		for (const task of missing) {
			const own = draft.tasks[task.id];
			// As imported: what changed there since, the proof included, the next pull reads.
			if (own !== undefined) markRead(own, copied.has(task.id) ? task.updatedAt : undefined, byId.get(task.id)!);
		}
		return null;
	}, root);
}

/** Moves the tickets of a board that had them all to itself into Tickets. It runs until all of their proof is there. */
async function migrate(side: BoardSide, tracker: TrackerUse, root: Call): Promise<void> {
	await importNew(side, tracker, root);
	const tasks = Object.values(side.board.value.value.tasks);
	const there = await readTracker(tracker, root);
	let complete = true;
	for (const task of tasks) {
		const target = there.tickets[task.id];
		if (target !== undefined && !(await copyMissingProof(side, tracker, task, target, root))) complete = false;
	}
	if (complete)
		await side.board.change((draft) => {
			draft.migratedToTickets = true;
			return null;
		}, root);
}

/** Notes what Chief read of Tickets, and `chiefAt`: what Tickets has of Chief, unless some of it is left to write. */
function markRead(task: Ticket, chiefAt: Ticket["updatedAt"] | undefined, there: TrackerTicket): void {
	if (chiefAt !== undefined) task.syncedToTrackerAt = chiefAt;
	task.syncedTicketAt = there.updatedAt;
	task.syncedTrackerStatus = there.status;
}

/** The tickets that some ticket here waits on, which never were here and are done in Tickets. */
const externalDoneOf = (tasks: Readonly<Record<string, Pick<Ticket, "dependsOn">>>, tracker: TrackerBoard) =>
	[...new Set(Object.values(tasks).flatMap(({ dependsOn = [] }) => dependsOn))]
		.filter((id) => tasks[id] === undefined && tracker.tickets[id]?.status === "done")
		.sort();

const isDeletedThere = (task: Ticket, tracker: TrackerBoard) =>
	task.syncedTicketAt !== undefined && task.workState === "queued" && tracker.tickets[task.id] === undefined;

/** Whether Tickets has something that the board does not know yet. */
function hasNews({ tasks, externalDone = [] }: StoredBoard, tracker: TrackerBoard): boolean {
	return (
		Object.values(tracker.tickets).some((there) => {
			const task = tasks[there.id];
			if (task === undefined) return there.status === "todo" && isChiefs(there.assignee);
			return task.syncedTicketAt !== undefined && there.updatedAt > task.syncedTicketAt;
		}) ||
		Object.values(tasks).some((task) => isDeletedThere(task, tracker)) ||
		!same(externalDoneOf(tasks, tracker), externalDone)
	);
}

/** Takes into the board what Tickets has: new `todo` tickets, briefs, stops, takeovers, closings and deletions. */
function pull(draft: StoredBoard, tracker: TrackerBoard): void {
	for (const there of Object.values(tracker.tickets)) {
		const task = draft.tasks[there.id];
		if (task === undefined) {
			if (there.status === "todo" && isChiefs(there.assignee)) draft.tasks[there.id] = chiefTaskFromTracker(there);
		} else if (task.syncedTicketAt !== undefined && there.updatedAt > task.syncedTicketAt)
			pullTicket(draft, task, there);
	}
	for (const task of Object.values(draft.tasks))
		if (isDeletedThere(task, tracker)) dropDeleted(draft, task, { reason: "deleted in Tickets" });
	const done = externalDoneOf(draft.tasks, tracker);
	if (done.length === 0) delete draft.externalDone;
	else draft.externalDone = done;
	followOrder(draft, tracker);
}

/**
 * Puts the queued tickets that are in Todo in the order they have there. Their places among the held ones stay, and the
 * numbers of the two columns are never compared.
 */
function followOrder({ tasks }: StoredBoard, { tickets }: TrackerBoard): void {
	const queue = queuedIn({ tasks });
	const todo = queue.filter(({ id }) => tickets[id]?.status === "todo");
	const sorted = [...todo].sort((a, b) => byColumnOrder(tickets[a.id]!, tickets[b.id]!));
	let next = 0;
	renumber(queue.map((task) => (todo.includes(task) ? sorted[next++]! : task)));
}

/**
 * Takes a deleted ticket off the board. One that others wait on, or that has a thread or a worktree, stays as
 * cancelled, so that those are put away.
 */
export function dropDeleted(
	draft: StoredBoard,
	task: Ticket,
	{ reason, isWaitedOn = false }: { readonly reason?: string; readonly isWaitedOn?: boolean },
): void {
	if (!isWaitedOn && task.childSession === null && (task.worktreeId ?? task.making) == null) {
		delete draft.tasks[task.id];
		return;
	}
	closeRun(task, "cancelled", reason);
	freeClaims(draft, task);
	touch(task);
}

/** A queued ticket that someone else has: one that never ran leaves the board, the others are held. */
function handOff(draft: StoredBoard, task: Ticket): void {
	if (task.childSession === null && task.attempts.length === 0) delete draft.tasks[task.id];
	else hold(task);
}

function hold(task: Ticket): void {
	task.externallyOwned = true;
	delete task.stoppedInTodo;
	delete task.holdQueue;
}

function release(task: Ticket): void {
	delete task.holdQueue;
	delete task.stoppedInTodo;
	delete task.externallyOwned;
}

function pullTicket(draft: StoredBoard, task: Ticket, there: TrackerTicket): void {
	// What Chief did and Tickets has not heard of yet, such as a report: the push after this still has to carry it.
	const hadUnpushed = task.updatedAt > (task.syncedToTrackerAt ?? 0);
	const statusChanged = there.status !== task.syncedTrackerStatus;
	const isActiveRun =
		task.workState === "launching" ||
		task.workState === "working" ||
		task.workState === "needs_you" ||
		task.workState === "ready";

	task.title = there.title;
	task.goal = there.goal;
	for (const key of ["context", "constraints", "done", "proof"] as const) {
		const text = there[key];
		if (text === undefined) delete task[key];
		else task[key] = text;
	}
	if (there.dependsOn === undefined || there.dependsOn.length === 0) delete task.dependsOn;
	else task.dependsOn = [...there.dependsOn];
	task.priority = there.priority;

	if (!isChiefs(there.assignee)) {
		if (isActiveRun) {
			stopRun(task, "reassigned in Tickets");
			hold(task);
		} else if (task.workState === "queued") handOff(draft, task);
	} else if (task.workState === "queued" && (there.status === "in_progress" || there.status === "in_review"))
		handOff(draft, task);
	else if (there.status === "backlog") {
		if (statusChanged && isActiveRun) stopRun(task, "moved to backlog");
		release(task);
		task.holdQueue = true;
	} else if (there.status === "todo") {
		if (statusChanged && isActiveRun) {
			stopRun(task, "moved back to todo");
			release(task);
			task.stoppedInTodo = true;
		} else if (statusChanged && (task.workState === "failed" || isClosed(task))) reopen(draft, task);
		else if (task.workState === "queued") {
			if (statusChanged) release(task);
			else if (task.externallyOwned) release(task);
			else if (task.stoppedInTodo && isNewlyChiefs(there, task.syncedTicketAt!)) delete task.stoppedInTodo;
		}
	}
	// Handed off before it ever ran, so it left the board.
	if (draft.tasks[task.id] === undefined) return;
	const closed = there.status === "done" ? "resolved" : there.status === "cancelled" ? "cancelled" : undefined;
	if (closed !== undefined && statusChanged && task.workState !== closed) {
		const where = closed === "resolved" ? "marked done in Tickets" : "cancelled in Tickets";
		closeRun(task, closed, there.resolvedReason ?? where);
		release(task);
		freeClaims(draft, task);
	}
	task.syncedTicketAt = there.updatedAt;
	task.syncedTrackerStatus = there.status;
	touch(task);
	// A stopped ticket is nobody's in Tickets, so that assigning Chief there says to go on.
	const owesUnassign = task.stoppedInTodo === true && there.assignee?.kind === "chief";
	if (!hadUnpushed && !owesUnassign) task.syncedToTrackerAt = task.updatedAt;
}

/** Whether Chief was assigned since `since`, and not merely left there by its own run. */
const isNewlyChiefs = ({ assignee, activity }: TrackerTicket, since: Ticket["updatedAt"]) =>
	assignee?.kind === "chief" && activity.some(({ kind, at }) => kind === "assigned" && at > since);

/** A failed or closed ticket that went back to `todo` is queued again. */
function reopen(draft: StoredBoard, task: Ticket): void {
	// A closed ticket's thread is archived with it, so a new one takes the ticket.
	if (isClosed(task)) {
		Object.assign(task, { childSession: null, branch: null, worktreeId: null, worktreePath: null, mail: [] });
		task.questions = task.questions.filter(({ answer }) => answer !== undefined);
		delete task.making;
		delete task.halt;
	}
	Object.assign(task, { workState: "queued", execution: "idle", checkAt: null });
	delete task.resolvedReason;
	delete task.shipProblem;
	delete task.shipped;
	delete task.approval;
	delete task.review;
	delete task.mergeCheck;
	delete task.untold;
	release(task);
	orderClaims(draft, task);
	log(task, "returned", "reopened to todo in Tickets");
}

/** Writes to Tickets only what differs, so that what was changed there meanwhile is not written over. */
async function push(side: BoardSide, tracker: TrackerUse, root: Call): Promise<void> {
	const latest = await readTracker(tracker, root);
	const board = side.board.value.value;
	// Queued ones first, in queue order: `latest` does not show which of them this loop already brought into Todo.
	for (const task of new Set([...queuedIn(board), ...Object.values(board.tasks)])) {
		const target = latest.tickets[task.id];
		if (target === undefined || task.updatedAt <= (task.syncedToTrackerAt ?? 0)) continue;
		// Tickets changed since the pull: the next pass reads that first.
		if (task.syncedTicketAt !== undefined && target.updatedAt > task.syncedTicketAt) continue;
		try {
			await pushTicket(side, tracker, task, target, latest, root);
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			const now = await readTracker(tracker, root);
			// One that changed under the write is read and tried again; one failure holds up no other ticket.
			if (now.tickets[task.id]?.updatedAt === target.updatedAt)
				reportError("chief: writing a ticket to tickets", error, root);
		}
	}
}

type Changes = Omit<TicketUpdateInput, "ticket" | "expectedRevision">;

function changesFor(task: Ticket, target: TrackerTicket, tracker: TrackerBoard): Changes {
	const changes: Changes = {};
	if (!task.externallyOwned && isChiefs(target.assignee)) {
		const status = statusOfWorkState(task.workState, task.holdQueue, task.stoppedInTodo);
		if (status !== target.status) changes.status = status;
		const assignee = task.stoppedInTodo ? null : task.workState === "queued" ? target.assignee : CHIEF_ASSIGNEE;
		if (!same(assignee, target.assignee)) changes.assignee = assignee;
	}
	if (task.title.trim() !== target.title) changes.title = task.title;
	if (task.goal.trim() !== target.goal) changes.goal = task.goal;
	for (const key of ["context", "constraints", "done", "proof", "resolvedReason"] as const) {
		const text = task[key]?.trim() || null;
		if (text !== (target[key] ?? null)) changes[key] = text;
	}
	// One that Tickets does not have would have it refuse the whole change.
	const dependsOn = (task.dependsOn ?? []).filter((id) => tracker.tickets[id] !== undefined);
	if (!same(dependsOn, target.dependsOn ?? [])) changes.dependsOn = dependsOn.length === 0 ? null : dependsOn;
	if (task.priority !== undefined && task.priority !== target.priority) changes.priority = task.priority;
	return changes;
}

function shippedNote({ shipped }: Ticket): string | undefined {
	if (shipped === undefined) return undefined;
	if (shipped.how === "merge") return `shipped merge ${shipped.commit.slice(0, 7)} into ${shipped.base}`;
	return shipped.how === "pull" ? `opened PR #${shipped.number}` : "resolved by Chief";
}

async function pushTicket(
	side: BoardSide,
	tracker: TrackerUse,
	task: Ticket,
	target: TrackerTicket,
	latest: TrackerBoard,
	root: Call,
): Promise<void> {
	const changes = changesFor(task, target, latest);
	let written = target;
	if (Object.keys(changes).length > 0) {
		const said = changes.status === "done" ? shippedNote(task) : undefined;
		written = await tracker.update(
			{
				ticket: task.id,
				expectedRevision: target.updatedAt,
				...changes,
				...(said === undefined ? {} : { activity: { kind: "chief", said } }),
			},
			root,
		);
	}
	// One that comes into Todo keeps its place in the queue, not the end that Tickets gives it.
	const queue = changes.status === "todo" ? queuedIn(side.board.value.value) : [];
	const behind = queue
		.slice(queue.findIndex(({ id }) => id === task.id) + 1)
		.find(({ id }) => latest.tickets[id]?.status === "todo");
	if (behind !== undefined)
		await tracker.reorder({ status: "todo", move: { ticket: task.id, before: behind.id } }, root);
	// `written` stays what was read: the next pull reads the proof, and what changed in Tickets while it was copied.
	const complete = await copyMissingProof(side, tracker, task, written, root);
	// A board change starts the next pass, so a failed copy with nothing else to note must not make one.
	if (!complete && side.board.value.value.tasks[task.id]?.syncedTicketAt === written.updatedAt) return;
	await side.board.change((draft) => {
		const own = draft.tasks[task.id];
		if (own !== undefined) markRead(own, complete ? task.updatedAt : undefined, written);
		return null;
	}, root);
}

/**
 * Runs one idempotent synchronization pass between Chief's board and the project's `TrackerKind`: migrates a legacy
 * board, pulls what changed in `gdezan.tickets`, and pushes what Chief's tickets went through since.
 */
export async function syncWithTracker(side: BoardSide, root: Call): Promise<void> {
	const tracker = await trackerOfSide(side, root);
	if (tracker === undefined) return;
	if (!side.board.value.value.migratedToTickets) await migrate(side, tracker, root);
	const there = await readTracker(tracker, root);
	if (hasNews(side.board.value.value, there))
		await side.board.change((draft) => {
			pull(draft, there);
			return null;
		}, root);
	await importNew(side, tracker, root);
	await push(side, tracker, root);
}

/**
 * The queued tickets that Chief must not pick up as Tickets is now, also before a pass read that: not in Todo, with a
 * person or a session, or deleted.
 */
export async function unclaimableInTracker(side: BoardSide, root: Call): Promise<ReadonlySet<string>> {
	const tracker = await trackerOfSide(side, root);
	if (tracker === undefined) return new Set();
	const { tickets } = await readTracker(tracker, root);
	const taken = Object.values(tickets)
		.filter(({ status, assignee }) => status !== "todo" || !isChiefs(assignee))
		.map(({ id }) => id);
	const deleted = Object.values(side.board.value.value.tasks)
		.filter((task) => isDeletedThere(task, { tickets } as TrackerBoard))
		.map(({ id }) => id);
	return new Set([...taken, ...deleted]);
}

/**
 * Whether Tickets gave a ticket to someone else after Chief took it and before its thread was made. Unlike a pickup it
 * may be in another status than `todo`: Chief's own `in_progress`, or what Chief saw when a person started it here.
 */
export async function takenInTracker(side: BoardSide, task: Ticket, root: Call): Promise<boolean> {
	const tracker = await trackerOfSide(side, root);
	if (tracker === undefined) return false;
	const there = (await readTracker(tracker, root)).tickets[task.id];
	if (there === undefined || !isChiefs(there.assignee)) return true;
	if (there.status === "todo" || there.status === task.syncedTrackerStatus) return false;
	return !(there.status === "in_progress" && there.assignee?.kind === "chief");
}

/** Whether a person or a session has the ticket in Tickets now, also before a pass read that. */
export async function isOwnedInTracker(side: BoardSide, taskId: string, root: Call): Promise<boolean> {
	const tracker = await trackerOfSide(side, root);
	const there = tracker && (await readTracker(tracker, root)).tickets[taskId];
	return there !== undefined && !isChiefs(there.assignee);
}

/**
 * Deletes a ticket that Chief's board deletes, so that no pass brings it back. One that another ticket depends on is
 * cancelled there instead, and one that a person or a session has stays theirs.
 */
export async function deleteInTracker(side: BoardSide, taskId: string, root: Call): Promise<void> {
	const tracker = await trackerOfSide(side, root);
	if (tracker === undefined) return;
	const there = (await readTracker(tracker, root)).tickets[taskId];
	if (there === undefined || !isChiefs(there.assignee)) return;
	try {
		await tracker.delete({ ticket: taskId }, root);
	} catch {
		root.abortSignal?.throwIfAborted();
		await tracker.update({ ticket: taskId, status: "cancelled", resolvedReason: "deleted in Chief" }, root);
	}
}

/** Gives Todo in Tickets the order that Chief's queue was put in, and a ticket the priority that moved it first. */
export async function syncQueueOrderToTracker(
	side: BoardSide,
	orderedIds: readonly string[],
	promoted: { readonly id: string; readonly priority: TicketPriority } | undefined,
	root: Call,
): Promise<void> {
	const tracker = await trackerOfSide(side, root);
	if (tracker === undefined) return;
	// One that was added just now would otherwise come in later, at the end of its column.
	await importNew(side, tracker, root);
	const before = await readTracker(tracker, root);
	if (promoted !== undefined && before.tickets[promoted.id] !== undefined)
		await tracker.update({ ticket: promoted.id, priority: promoted.priority }, root);
	const todo = orderedIds.filter((id) => before.tickets[id]?.status === "todo");
	if (todo.length > 0) await tracker.reorder({ status: "todo", ticketIds: todo }, root);
	const after = await readTracker(tracker, root);
	await side.board.change((draft) => {
		// A pull between the two changes of the order would have taken the old one.
		followOrder(draft, after);
		for (const task of Object.values(draft.tasks)) {
			const there = after.tickets[task.id];
			// Only where Tickets had nothing unread before: the next pull reads the rest.
			if (there !== undefined && before.tickets[task.id]?.updatedAt === task.syncedTicketAt)
				task.syncedTicketAt = there.updatedAt;
		}
		return null;
	}, root);
}

function stopRun(task: Ticket, reason: string): void {
	if (task.childSession !== null && task.execution !== "archived") {
		task.halt = { id: uuidv7(), who: "all" };
	}
	const attempt = task.attempts.at(-1);
	if (attempt?.endedAt === null) {
		Object.assign(attempt, { status: "stopped", endedAt: epochNow() });
	}
	task.workState = "queued";
	task.execution = "stopped";
	task.checkAt = null;
	delete task.resumes;
	log(task, "closed", reason);
}

function closeRun(task: Ticket, workState: "resolved" | "cancelled", reason: string | undefined): void {
	task.workState = workState;
	if (reason !== undefined) task.resolvedReason = reason;
	const attempt = task.attempts.at(-1);
	if (attempt?.endedAt === null) {
		Object.assign(attempt, { status: workState === "cancelled" ? "cancelled" : "stopped", endedAt: epochNow() });
	}
	delete task.shipProblem;
	log(task, "closed", reason);
}
