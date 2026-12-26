// How a task becomes a thread: the board as the server writes it, a worktree and a session for the task, and its brief.
import {
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	type EpochMs,
	epochNow,
	type Host,
	type IdOf,
	idOf,
	invalid,
	type PiRoamPrincipal,
	reportError,
	type Self,
	type SessionId,
	sessionOf,
	ThingPlace,
	ThingsList,
	until,
	uuidv7,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { InputAuthor, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { AgentKind, type ServerInput, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type WorktreeRecord, WorktreesKind } from "../gd-git/contract.ts";
import { hasRoles, type RoleModelsChange, SessionOrchestration } from "../orchestrate/contract.ts";
import {
	type AttemptRecord,
	ChiefBoardData,
	ChiefKind,
	type ChiefSessionState,
	type ChiefTask,
	EMPTY_BOARD,
	type Launch,
	type LaunchTask,
	type QueueTask,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { chiefPlugin } from "./plugin.ts";
import { AT_ONCE, blockerOf, placeInQueue, pullableIn } from "./queue.ts";

/** A new worktree fetches its base and a new session starts a worker. */
const START_WITHIN = 5 * 60_000;
/** A session whose worker is down starts it first. */
export const SEND_WITHIN = 60_000;
/** How long another session's worker, or another plugin, may take over something this one can do without. */
export const ASIDE_WITHIN = 15_000;
const NAME_MAX = 200;

export type Call = Ctx<PiRoamPrincipal>;
export type ChiefThingId = IdOf<typeof ChiefKind>;

export const BoardValue = chiefPlugin.thingValue(ChiefKind, "board-data", {
	version: 3,
	schema: ChiefBoardData,
	empty: EMPTY_BOARD,
	// Version 1 pre-dates the optional queue fields on tasks and `autoPull` on the board, version 2 a task's checkpoint.
	migrate: (old) => old as ChiefBoardData,
});

export type Board = {
	readonly value: Watchable<ChiefBoardData>;
	/** Edits the board in one transaction. Answers a copy of what `edit` returns, as it is after the edit. */
	change<T>(edit: (board: ChiefBoardData) => T, ctx: Call): Promise<T>;
};

/** One board and what the server reaches its threads with. */
export type BoardSide = {
	readonly thing: ChiefThingId;
	readonly board: Board;
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	readonly machines: () => MachineKeep;
};

/** Without the fields that are `undefined`, which no stored value may have, and free of the transaction's draft. */
export const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** In an object factory only. */
export function boardSide(self: Self<PiRoamPrincipal>, thing: ChiefThingId): BoardSide {
	const stored = BoardValue.at(self, thing);
	const runtime = self.registry(ServerRuntime);
	const keep = self.registry(MachineConnections);
	return {
		thing,
		board: {
			value: stored.value,
			change: async <T>(edit: (board: ChiefBoardData) => T, ctx: Call) => {
				let answer: T | undefined;
				await stored.update((board) => {
					const edited = edit(board);
					for (const task of Object.values(board.tasks))
						if (task.checkAt != null && !isUnderWay(task)) task.checkAt = null;
					board.revision += 1;
					answer = plain(edited);
					return board;
				}, ctx);
				return answer!;
			},
		},
		host: { root: (run, context) => runtime.value.host.root(run, context) },
		machines: () => keep.value,
	};
}

type Refusal = Extract<Parameters<typeof messages.message>[0], `error${string}`>;
export const refused = (why: string, message: Refusal) =>
	invalid("args", `chief: ${why}`, { message: messages.message(message) });

export function taskIn(board: ChiefBoardData, id: string): ChiefTask {
	const task = board.tasks[id];
	if (task === undefined) throw refused("there is no such task on this board", "errorNoTask");
	return task;
}

/** A session's Chief state, made where it has none. */
export function chiefIn(board: ChiefBoardData, session: SessionId): ChiefSessionState {
	board.chiefs[session] ??= {
		on: false,
		updatedAt: epochNow(),
		childLeadModel: null,
		holdUntil: null,
		heldTaskIds: [],
		lastWakeAt: null,
		lastDigestBatchId: null,
	};
	return board.chiefs[session]!;
}

/** Puts a task among those its Chief is to be told of; the reconciler does so as soon as no hold is in the way. */
export function hold(board: ChiefBoardData, { id, ownerChief }: ChiefTask): void {
	// A removed session has no state here any more, and nobody is left to tell.
	const chief = board.chiefs[ownerChief];
	if (chief !== undefined && !chief.heldTaskIds.includes(id)) chief.heldTaskIds.push(id);
}

export const latestAttempt = ({ attempts }: ChiefTask): AttemptRecord => attempts[attempts.length - 1]!;
export const isClosed = ({ workState }: ChiefTask) => workState === "resolved" || workState === "cancelled";
/** Started and not reported yet, whatever its thread does. */
export const isUnderWay = ({ workState }: ChiefTask) => workState === "working" || workState === "launching";
export const isAtWork = ({ execution }: Pick<ChiefTask, "execution">) =>
	execution === "busy" || execution === "subagents_working";

/** The fields that say something, each after its label. */
export const labelled = (fields: readonly (readonly [string, string | undefined])[], between: string) =>
	fields.flatMap(([label, text]) => (text?.trim() ? [`${label}: ${text.trim()}`] : [])).join(between);

export const within = (ms: number, context: Context) => withAbortSignal(AbortSignal.timeout(ms), context);

export const CHIEF: InputAuthor = { kind: "plugin", plugin: chiefPlugin.name, name: "Chief" };

export async function presenceOf(session: SessionId, root: Call): Promise<"here" | "archived" | "removed"> {
	const things = await root.get(Things, {});
	// A removed session is left out of the answer.
	const [place] = await things.archivedOf({ workspaces: [session] }, root);
	return place === undefined ? "removed" : place.archived ? "archived" : "here";
}

export const isArchived = async (session: SessionId, root: Call) => (await presenceOf(session, root)) !== "here";

export async function sendTo(
	{ host }: Pick<BoardSide, "host">,
	session: SessionId,
	input: Omit<ServerInput, "author"> & { readonly author?: InputAuthor },
	context: Context,
): Promise<void> {
	await host.root(
		async (root) => {
			if (await isArchived(session, root)) throw invalid("args", "chief: that session is archived or removed");
			const control = await root.get(SessionControl, { session });
			await control.send({ author: CHIEF, whenBusy: "followUp", ...input }, root);
		},
		within(SEND_WITHIN, context),
	);
}

export async function agentOf(session: SessionId, root: Call) {
	const things = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const { rows } = await until(things.list, (list) => list.rows.length > 0, root);
	return root.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
}

/** Where a live session currently works (its main conversation's location, else its session default). */
async function locationOf(session: SessionId, root: Call): Promise<Location | undefined> {
	if (await isArchived(session, root)) return undefined;
	const agent = await agentOf(session, root);
	const [main, settings, fallback] = await Promise.all([
		until(agent.main, () => true, root),
		until(agent.settings, () => true, root),
		until(agent.location, () => true, root),
	]);
	const own = main === null ? undefined : settings.rows.find(({ conversation }) => conversation === main)?.location;
	return own ?? fallback ?? undefined;
}

/** Stops a thread: its subagents first, whose ends would start its main conversation again. */
export async function stopThread(session: SessionId, root: Call): Promise<void> {
	const subagents = await until((await agentOf(session, root)).subagents!, () => true, root);
	const control = await root.get(SessionControl, { session });
	for (const { conversation, run } of subagents.rows)
		if (run.kind === "busy") await control.stop({ conversation }, root);
	await control.stop({}, root);
}

/** Archives a thread, which stops its worker, or restores it. A removed one stays gone. */
export async function archiveThread(
	{ thing }: BoardSide,
	session: SessionId,
	archived: boolean,
	root: Call,
): Promise<void> {
	if ((await presenceOf(session, root)) !== (archived ? "here" : "archived")) return;
	const project = await projectOf(thing, root);
	const place = withTicks(await root.get(Workspace, { workspace: project }), "move")!;
	await place.archiveWorkspace({ workspace: session, archived }, root);
}

/** Has a task's thread archived while the task is closed, and there while it is open. Answers the task as it is then. */
export async function settleThread(side: BoardSide, taskId: string, root: Call): Promise<ChiefTask> {
	for (;;) {
		const task = taskIn(side.board.value.value, taskId);
		const { childSession: session } = task;
		if (session === null) return task;
		const closed = isClosed(task);
		await archiveThread(side, session, closed, root);
		const execution = (await isArchived(session, root)) ? "archived" : "idle";
		const settled = await side.board.change((board) => {
			const now = taskIn(board, taskId);
			// An acceptance undone meanwhile: the thread has to come back.
			if (isClosed(now) !== closed || now.childSession !== session) return null;
			Object.assign(now, { execution, subagentCount: 0 });
			delete now.activityLine;
			return now;
		}, root);
		if (settled !== null) return settled;
	}
}

export async function infoOf(workspace: WorkspaceId, root: Call) {
	return until((await root.get(Workspace, { workspace })).info, () => true, root);
}

export const nameOf = async (session: SessionId, root: Call) => (await infoOf(session, root)).name;

export async function projectOf(thing: ChiefThingId, root: Call): Promise<WorkspaceId> {
	const project = await until((await root.get(ThingPlace, { thing })).workspace, () => true, root);
	if ((await infoOf(project, root)).kind !== Project.name)
		throw refused("this board is in no project", "errorNoProject");
	return project;
}

/** The child lead of the nearest board above the project's own. */
async function inheritedLead(project: WorkspaceId, root: Call): Promise<ModelChoice | null> {
	const things = await root.get(ThingsList, { workspace: project, kind: ChiefKind.name, from: "" });
	const { rows } = await until(things.list, () => true, root);
	const above = rows.findLast(({ from }) => from !== null);
	if (above === undefined) return null;
	const held = await root.get(ChiefKind.contract, { workspace: project, thing: idOf(ChiefKind, above)! });
	return (await until(withTicks(held, "read")!.board, () => true, root)).childLeadModel;
}

/** The project's managed worktrees; `undefined` without the plugin `gdezan.git`. */
async function worktreesOf(project: WorkspaceId, root: Call) {
	const things = await root.get(ThingsList, { workspace: project, kind: WorktreesKind.name, from: "" });
	const { rows } = await until(things.list, () => true, root);
	const nearest = rows.findLast(({ hidden, available }) => available && !hidden);
	if (nearest === undefined) return undefined;
	const held = await root.get(WorktreesKind.contract, { workspace: project, thing: idOf(WorktreesKind, nearest)! });
	return withTicks(held, "edit");
}

/** The branch a task's worktree has now: `gdezan.git` renames the first one after the brief. */
export async function branchNow({ thing }: BoardSide, worktreeId: string, root: Call): Promise<string | undefined> {
	const worktrees = await worktreesOf(await projectOf(thing, root), root);
	if (worktrees === undefined) return undefined;
	const records = await until(worktrees.worktrees, () => true, root);
	return records.find(({ id }) => id === worktreeId)?.branch;
}

export const chiefIsOff = () => invalid("args", "chief: Chief is off in that session, so it starts no threads");

/** The tasks this process is starting: any other one still `launching` was cut off by a restart. */
const starting = new Set<string>();
export const isStarting = (taskId: string) => starting.has(taskId);

/** Starts a thread for each task, one after the other: worktrees of one repository are made one at a time. */
export async function launchTasks(side: BoardSide, { ownerChief, tasks }: Launch, root: Call): Promise<ChiefTask[]> {
	const project = await projectOf(side.thing, root);
	const [ownerChiefName, inherited] = await Promise.all([nameOf(ownerChief, root), inheritedLead(project, root)]);
	const fresh = new Set<string>();
	try {
		const placed = await side.board.change((board) => {
			const chief = board.chiefs[ownerChief];
			if (chief?.on !== true) throw chiefIsOff();
			const model = chief.childLeadModel ?? board.childLeadModel ?? inherited;
			return tasks.map((asked) => {
				const { task, isNew } = placeTask(board, asked, { ownerChief, ownerChiefName, model });
				if (isNew) {
					fresh.add(task.id);
					starting.add(task.id);
				}
				return task;
			});
		}, root);
		const started: ChiefTask[] = [];
		for (const [at, task] of placed.entries()) {
			const isNew = fresh.delete(task.id);
			try {
				started.push(
					isNew ? await start(side, project, task, tasks[at]!) : taskIn(side.board.value.value, task.id),
				);
			} finally {
				if (isNew) starting.delete(task.id);
			}
		}
		return started;
	} finally {
		for (const id of fresh) starting.delete(id);
	}
}

/** Keeps tasks in the queue, each placed by its priority. */
export async function queueTasks(
	side: BoardSide,
	{ ownerChief, tasks }: { readonly ownerChief: SessionId; readonly tasks: readonly QueueTask[] },
	root: Call,
): Promise<ChiefTask[]> {
	await projectOf(side.thing, root);
	const ownerChiefName = await nameOf(ownerChief, root);
	return side.board.change((board) => {
		// Its reports find the Chief by this, also where its mode was never switched.
		chiefIn(board, ownerChief);
		return tasks.map(({ model = null, branch = null, orchestrate, ...asked }) => {
			if (asked.dependsOn !== undefined) checkWaitsOn(board, asked.dependsOn);
			const id = uuidv7();
			const now = epochNow();
			board.tasks[id] = plain<ChiefTask>({
				...NOT_STARTED,
				...asked,
				id,
				ownerChief,
				ownerChiefName,
				createdAt: now,
				updatedAt: now,
				workState: "queued",
				branch,
				model,
				orchestrate: orchestrate ?? asked.useWorktree !== false,
				attempts: [],
			});
			placeInQueue(board, board.tasks[id]!);
			return board.tasks[id]!;
		});
	}, root);
}

/** A task to wait on must be able to be resolved. */
export function checkWaitsOn(board: ChiefBoardData, dependsOn: string): void {
	if (taskIn(board, dependsOn).workState === "cancelled")
		throw refused("a task can't wait on a cancelled one", "errorClosed");
}

type Owner = Pick<ChiefTask, "ownerChief" | "ownerChiefName">;
type Taking = { readonly id: string; readonly owner?: Owner; readonly pulled?: true };

/**
 * Takes the queued task `pick` names out of the queue, as `launching`, and answers what starts it; `undefined` where it
 * names none. `run` never rejects, and must be called.
 */
async function takeQueued(side: BoardSide, pick: (board: ChiefBoardData) => Taking | undefined, root: Call) {
	if (pick(side.board.value.value) === undefined) return undefined;
	const project = await projectOf(side.thing, root);
	const inherited = await inheritedLead(project, root);
	let taken: string | undefined;
	try {
		const placed = await side.board.change((board) => {
			const picked = pick(board);
			if (picked === undefined) return null;
			const task = taskIn(board, picked.id);
			taken = task.id;
			starting.add(task.id);
			const { useWorktree, baseBranch, branch, dependsOn = "" } = task;
			const waitedOn = board.tasks[dependsOn]?.branch ?? undefined;
			const asked = plain({ useWorktree, baseBranch, branch: branch ?? undefined, waitedOn });
			const now = epochNow();
			if (picked.owner !== undefined) {
				delete task.ownerChiefName;
				Object.assign(task, plain(picked.owner));
			}
			Object.assign(task, {
				workState: "launching",
				model: task.model ?? board.chiefs[task.ownerChief]?.childLeadModel ?? board.childLeadModel ?? inherited,
				branch: null,
				updatedAt: now,
				attempts: [...task.attempts, newAttempt(now)],
				...(picked.pulled ? { pulledFromQueue: true } : {}),
			});
			return { task, asked };
		}, root);
		if (placed === null) return undefined;
		const { task, asked } = placed;
		return { run: () => start(side, project, task, asked).finally(() => starting.delete(task.id)) };
	} catch (error) {
		if (taken !== undefined) starting.delete(taken);
		throw error;
	}
}

/** Starts one queued task now. `by`: the Chief whose agent asked; none: a person did. */
export async function startQueued(
	side: BoardSide,
	taskId: string,
	expectedRevision: EpochMs | undefined,
	by: SessionId | undefined,
	root: Call,
): Promise<ChiefTask> {
	const byName = by === undefined ? undefined : await nameOf(by, root);
	const taken = (await takeQueued(
		side,
		(board) => {
			const task = queuedTaskIn(board, taskId, expectedRevision);
			if (by !== undefined && board.chiefs[by]?.on !== true) throw chiefIsOff();
			if (blockerOf(board, task) !== undefined)
				throw refused("the task waits on one that is not resolved", "errorBlocked");
			// Nobody would hear the reports of a removed Chief's thread.
			const orphaned = by !== undefined && board.chiefs[task.ownerChief] === undefined;
			return { id: taskId, ...(orphaned ? { owner: { ownerChief: by, ownerChiefName: byName } } : {}) };
		},
		root,
	))!;
	const task = await taken.run();
	if (task.workState === "failed" && by !== task.ownerChief) await tellOf(side, task.id);
	return task;
}

/**
 * Starts queued tasks until `AT_ONCE` threads are at work, and answers as soon as they are taken. A Chief that is off
 * starts no threads: its task then goes to the Chief of `after`.
 */
export async function pullReady(side: BoardSide, after: string, root: Call): Promise<void> {
	const pick = (board: ChiefBoardData): Taking | undefined => {
		if (Object.values(board.tasks).filter(isUnderWay).length >= AT_ONCE) return undefined;
		const isOn = (chief: SessionId) => board.chiefs[chief]?.on === true;
		const { ownerChief, ownerChiefName } = taskIn(board, after);
		for (const { id, ownerChief: own } of pullableIn(board)) {
			if (isOn(own)) return { id, pulled: true };
			if (isOn(ownerChief)) return { id, pulled: true, owner: { ownerChief, ownerChiefName } };
		}
		return undefined;
	};
	const pulled: NonNullable<Awaited<ReturnType<typeof takeQueued>>>[] = [];
	const failed = (error: unknown) => reportError("chief: starting a queued task", error, BACKGROUND_CONTEXT);
	const runAll = async () => {
		// One after the other, as in `launchTasks`.
		for (const { run } of pulled) {
			const task = await run();
			if (task.workState === "failed") await tellOf(side, task.id).catch(failed);
		}
	};
	try {
		for (let taken = await takeQueued(side, pick, root); taken; taken = await takeQueued(side, pick, root))
			pulled.push(taken);
	} finally {
		runAll().catch(failed);
	}
}

/** Has a task's Chief told of it. */
const tellOf = ({ host, board }: BoardSide, taskId: string) =>
	host.root(
		(root) =>
			board.change((draft) => {
				hold(draft, taskIn(draft, taskId));
				return null;
			}, root),
		BACKGROUND_CONTEXT,
	);

export function queuedTaskIn(board: ChiefBoardData, taskId: string, expectedRevision?: EpochMs): ChiefTask {
	const task = taskIn(board, taskId);
	if (task.workState !== "queued") throw refused("the task is not queued", "errorNotQueued");
	if (expectedRevision !== undefined && task.updatedAt !== expectedRevision)
		throw refused("the ticket changed", "errorTicketChanged");
	return task;
}

const NOT_STARTED = {
	execution: "idle",
	subagentCount: 0,
	childSession: null,
	branch: null,
	worktreeId: null,
	worktreePath: null,
	latestReport: null,
	decisionAnswer: null,
	acceptedAt: null,
	stalledNudges: 0,
} as const satisfies Partial<ChiefTask>;

const newAttempt = (at: EpochMs): AttemptRecord => ({
	id: uuidv7(),
	session: null,
	startedAt: at,
	endedAt: null,
	status: "launching",
});

/** The task asked for, as `launching`. A request seen before answers its task, and a failed one tries again. */
function placeTask(
	board: ChiefBoardData,
	asked: LaunchTask,
	owner: Pick<ChiefTask, "ownerChief" | "ownerChiefName" | "model">,
): { readonly task: ChiefTask; readonly isNew: boolean } {
	const { title, goal, context, constraints, done, proof, requestId } = asked;
	const before =
		requestId === undefined
			? undefined
			: Object.values(board.tasks).find(
					(task) =>
						task.ownerChief === owner.ownerChief &&
						task.requestId === requestId &&
						task.workState !== "cancelled",
				);
	if (before !== undefined && before.workState !== "failed") return { task: before, isNew: false };
	const now = epochNow();
	const id = before?.id ?? uuidv7();
	board.tasks[id] = plain<ChiefTask>({
		...NOT_STARTED,
		id,
		title,
		...owner,
		model: asked.model ?? owner.model,
		createdAt: before?.createdAt ?? now,
		updatedAt: now,
		goal,
		context,
		constraints,
		done,
		proof,
		workState: "launching",
		orchestrate: asked.orchestrate ?? asked.useWorktree !== false,
		attempts: [...(before?.attempts ?? []), newAttempt(now)],
		requestId,
	});
	return { task: board.tasks[id]!, isNew: true };
}

type Placing = Pick<LaunchTask, "useWorktree" | "baseBranch" | "branch"> & {
	/** The branch of the task it waited on, which may be accepted and not merged yet. */
	readonly waitedOn?: string | undefined;
};

/** Runs to its end whoever asked: a stopped tool call must not leave half a thread. */
async function start(side: BoardSide, project: WorkspaceId, task: ChiefTask, asked: Placing): Promise<ChiefTask> {
	try {
		return await side.host.root(
			async (root) => {
				await openThread(side, project, task, asked, root);
				return deliver(side, task.id, root);
			},
			within(START_WITHIN, BACKGROUND_CONTEXT),
		);
	} catch (error) {
		return side.host.root((root) => failLaunch(side, project, task.id, error, root), BACKGROUND_CONTEXT);
	}
}

/** Makes the task's worktree and session, each recorded as soon as it is there. */
async function openThread(
	side: BoardSide,
	project: WorkspaceId,
	{ id, title, model, ownerChief }: ChiefTask,
	asked: Placing,
	root: Call,
): Promise<void> {
	const { board, machines } = side;
	const things = await root.get(Things, {});
	const chiefLocation = await locationOf(ownerChief, root);
	const preset = chiefLocation === undefined ? (await nearestDefaults(project, root)).location : undefined;
	let location = chiefLocation ?? (preset?.kind === "folder" ? preset.location : undefined);
	const worktrees = asked.useWorktree === false ? undefined : await worktreesOf(project, root);
	let worktree: WorktreeRecord | undefined;
	const repo =
		location === undefined || worktrees === undefined ? undefined : await worktrees.branches({ location }, root);
	if (location !== undefined && worktrees !== undefined && repo?.isGitRepo) {
		const { branch } = asked;
		// Once merged it may be gone, and the default branch has its work.
		const waitedOn = asked.baseBranch ? undefined : repo.branches.find(({ name }) => name === asked.waitedOn);
		const baseBranch = asked.baseBranch ?? waitedOn?.name;
		const at = {
			location,
			startFromOrigin: waitedOn?.hasLocal !== true,
			...(baseBranch === undefined ? {} : { baseBranch }),
		};
		worktree = (await worktrees.create(at, root)).worktree;
		const { id: worktreeId, path, machine } = worktree;
		await board.change((now) => {
			Object.assign(taskIn(now, id), { worktreeId, worktreePath: path, branch: worktree!.branch });
			return null;
		}, root);
		if (branch !== undefined) {
			const reached = await reachMachine(things, machines(), project, machine, root);
			if (reached === undefined) throw invalid("args", "chief: the project's machine is not available");
			await renameBranch(reached.env, path, worktree.branch, branch, root);
			await worktrees.markRenamed({ worktreeId, branch }, root);
			await board.change((now) => {
				taskIn(now, id).branch = branch;
				return null;
			}, root);
		}
		location = { machine, folder: path };
	}
	// Cancelled meanwhile: `deliver` answers the task as it is.
	if (taskIn(board.value.value, id).workState !== "launching") {
		await dropWorktree(side, project, id, root);
		return;
	}
	const { workspace } = await makeWorkspace(
		things,
		SessionWorkspace,
		{
			workspace: project,
			name: title.slice(0, NAME_MAX),
			input: {
				shared: true,
				...(model === null ? {} : { model }),
				...(location === undefined ? {} : { location: { kind: "folder", location } as const }),
			},
			by: { kind: "plugin", plugin: chiefPlugin.name },
		},
		root,
	);
	const session = sessionOf(workspace);
	await board.change((now) => {
		const task = taskIn(now, id);
		task.childSession = session;
		latestAttempt(task).session = session;
		return null;
	}, root);
	if (worktree !== undefined) await worktrees!.attachSession({ worktreeId: worktree.id, session }, root);
}

type Env = NonNullable<Awaited<ReturnType<typeof reachMachine>>>["env"];

async function renameBranch(env: Env, cwd: Location["folder"], from: string, to: string, context: Context) {
	let said = "";
	const onOutput = (text: string) => {
		said += text;
	};
	const moved = await env.exec(["git", "branch", "-m", "--", from, to], { cwd, timeout: 30, onOutput }, context);
	if (!moved.ok) throw moved.error;
	if (moved.value.exitCode !== 0) throw invalid("args", `chief: the branch can't be named ${to}: ${said.trim()}`);
}

/** The roles' models a Chief's session chose. One that can't say leaves its threads the defaults. */
const chosenRoles = ({ host }: BoardSide, chief: SessionId, context: Context): Promise<RoleModelsChange> =>
	host
		.root(
			async (root) => {
				const orchestration = withTicks(await root.get(SessionOrchestration, { session: chief }), "read")!;
				return (await until(orchestration.chosen, (chosen) => chosen !== null, root))!.roles;
			},
			within(ASIDE_WITHIN, context),
		)
		.catch((error: unknown) => {
			reportError("chief: reading the roles' models of a Chief's session", error, context);
			return {};
		});

/** Gives a made thread its mode, its roles' models and its brief. Safe to repeat: the brief is placed once per attempt. */
async function deliver(side: BoardSide, taskId: string, root: Call): Promise<ChiefTask> {
	const { board } = side;
	const task = taskIn(board.value.value, taskId);
	const { childSession: session, orchestrate, goal, context, constraints, done, proof } = task;
	if (task.workState !== "launching" || session === null)
		return task.workState === "cancelled" ? settleThread(side, taskId, root) : task;
	const orchestration = withTicks(await root.get(SessionOrchestration, { session }), "send")!;
	const roles = await chosenRoles(side, task.ownerChief, root);
	if (hasRoles(roles)) await orchestration.setRoles(roles, root);
	await orchestration.switch({ on: orchestrate }, root);
	await until(orchestration.chosen, (chosen) => chosen?.on === orchestrate, root);
	const brief = labelled(
		[
			["Goal", goal],
			["Context", context],
			["Constraints", constraints],
			["Done", done],
			["Proof", proof],
		],
		"\n\n",
	);
	await sendTo(side, session, { text: brief, requestId: `chief-launch:${latestAttempt(task).id}` }, root);
	const started = await board.change((now) => {
		const launched = taskIn(now, taskId);
		// Its first report may already be here.
		if (launched.workState !== "launching") return launched;
		Object.assign(launched, { workState: "working", execution: "busy", updatedAt: epochNow() });
		latestAttempt(launched).status = "running";
		return launched;
	}, root);
	return started.workState === "cancelled" ? settleThread(side, taskId, root) : started;
}

/** Marks a launch failed. */
async function failLaunch(
	side: BoardSide,
	project: WorkspaceId,
	taskId: string,
	error: unknown,
	root: Call,
): Promise<ChiefTask> {
	await side.board.change((board) => {
		const task = taskIn(board, taskId);
		if (task.workState === "launching") markFailed(task, error instanceof Error ? error.message : String(error));
		return null;
	}, root);
	return dropWorktree(side, project, taskId, root);
}

/** Removes the worktree of a task whose session was never made. */
async function dropWorktree(side: BoardSide, project: WorkspaceId, taskId: string, root: Call): Promise<ChiefTask> {
	const task = taskIn(side.board.value.value, taskId);
	const { worktreeId, childSession } = task;
	if (worktreeId === null || childSession !== null) return task;
	try {
		await (await worktreesOf(project, root))?.remove({ worktreeId, force: true }, root);
	} catch (left) {
		reportError("chief: removing the worktree of a thread that did not start", left, root);
		return task;
	}
	return side.board.change((board) => {
		const task = taskIn(board, taskId);
		Object.assign(task, { worktreeId: null, worktreePath: null, branch: null });
		return task;
	}, root);
}

function markFailed(task: ChiefTask, outcome: string) {
	const at = epochNow();
	const attempt = latestAttempt(task);
	Object.assign(attempt, { status: "failed", endedAt: at });
	Object.assign(task, { workState: "failed", execution: "failed", updatedAt: at });
	task.latestReport = { attemptId: attempt.id, status: "failed", outcome, at };
}

/** Finishes a launch a restart cut off: a made thread gets its brief, any other one failed, which its Chief is told. */
export async function recoverLaunch(side: BoardSide, taskId: string, root: Call): Promise<void> {
	let why = "Pi restarted before this thread was made. Launch it again.";
	if (taskIn(side.board.value.value, taskId).childSession !== null)
		try {
			await deliver(side, taskId, root);
			return;
		} catch (error) {
			why = error instanceof Error ? error.message : String(error);
		}
	await side.host.root(
		(own) =>
			side.board.change((board) => {
				const task = taskIn(board, taskId);
				if (task.workState !== "launching") return null;
				markFailed(task, why);
				hold(board, task);
				return null;
			}, own),
		BACKGROUND_CONTEXT,
	);
}
