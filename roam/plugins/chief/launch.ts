// How a ticket becomes a thread: its place on the board, a worktree and a session of its own, and its brief.
import {
	type EpochMs,
	epochNow,
	idOf,
	reportError,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type WorktreeRecord, WorktreesKind } from "../gd-git/contract.ts";
import { SessionOrchestration } from "../orchestrate/contract.ts";
import { keptChecks } from "./checks.ts";
import type { Board, NewTicket, Rules, Ticket } from "./contract.ts";
import { changeDesignRules, designRulesOf } from "./design-rules.ts";
import { chiefPlugin } from "./plugin.ts";
import {
	type BoardSide,
	type Call,
	checkOffered,
	isClosed,
	isUnderWay,
	latestAttempt,
	log,
	nextRevision,
	plain,
	projectOf,
	putToWork,
	refused,
	rulesAt,
	tellOf,
	ticketIn,
	touch,
} from "./project-board.ts";
import { blockerOf, buildsOnPull, queuedIn, renumber, startableIn } from "./queue.ts";
import { modelOf } from "./rules.ts";
import { locationOf, presenceOf, sendTo, within } from "./thread.ts";

/** A new worktree fetches its base and runs the project's setup, and a new session starts a worker. */
const START_WITHIN = 15 * 60_000;
const NAME_MAX = 200;

/** The fields that say something, each after its label. */
export const labelled = (fields: readonly (readonly [string, string | undefined])[], between: string) =>
	fields.flatMap(([label, text]) => (text?.trim() ? [`${label}: ${text.trim()}`] : [])).join(between);

/** Puts a new ticket behind the queued ones. A request seen before answers its ticket. */
export function addTicket(board: Board, asked: NewTicket): Ticket {
	const { requestId, dependsOn, slot = "lead", mode = "solo", designRules } = asked;
	const before = Object.values(board.tasks).find(
		(each) => requestId !== undefined && each.requestId === requestId && each.workState !== "cancelled",
	);
	if (before !== undefined) return before;
	if (dependsOn !== undefined) checkWaitsOn(board, dependsOn);
	const id = uuidv7();
	const now = epochNow();
	const queue = queuedIn(board);
	board.tasks[id] = plain<Ticket>({
		...asked,
		designRules: changeDesignRules(undefined, designRules ?? {}),
		id,
		slot,
		mode,
		model: asked.model ?? null,
		branch: asked.branch ?? null,
		createdAt: now,
		updatedAt: now,
		workState: "queued",
		execution: "idle",
		subagentCount: 0,
		childSession: null,
		worktreeId: null,
		worktreePath: null,
		attempts: [],
		latestReport: null,
		questions: [],
		mail: [],
		stalledNudges: 0,
	});
	renumber([...queue, board.tasks[id]!]);
	return board.tasks[id]!;
}

/** A ticket to wait on must be able to be resolved. */
export function checkWaitsOn(board: Board, dependsOn: string): void {
	if (ticketIn(board, dependsOn).workState === "cancelled")
		throw refused("a ticket can't wait on a cancelled one", "errorClosed");
}

export function checkRevision({ updatedAt }: Ticket, expected: EpochMs | undefined): void {
	if (expected !== undefined && updatedAt !== expected) throw refused("the ticket changed", "errorTicketChanged");
}

/** No thread has it yet, so everything about it can change. */
export const isNotStarted = ({ workState, childSession }: Ticket) =>
	workState === "queued" || (workState === "failed" && childSession === null);

/** Marks a queued or failed ticket for its start; the reconciler starts it, also after a restart. */
export function take(board: Board, ticket: Ticket, { designRules }: Pick<Rules, "designRules">): void {
	if (ticket.workState !== "queued" && ticket.workState !== "failed")
		throw refused("the ticket is not queued", "errorNotQueued");
	if (blockerOf(board, ticket) !== undefined)
		throw refused("the ticket waits on one that is not resolved", "errorBlocked");
	const checks = keptChecks(ticket);
	if (checks.length > 0) ticket.earlierChecks = checks;
	if (ticket.childSession === null) {
		delete ticket.designAs;
		ticket.designAs = plain(designRulesOf(ticket, designRules));
	}
	Object.assign(ticket, { workState: "launching", execution: "idle", latestReport: null, stalledNudges: 0 });
	ticket.attempts.push({
		id: uuidv7(),
		session: ticket.childSession,
		startedAt: epochNow(),
		endedAt: null,
		status: "launching",
	});
	log(ticket, "started");
	touch(ticket);
}

type Cooldowns = Readonly<Record<string, EpochMs>>;

/** Queue order among tickets that can run now. A cooling provider does not hold up the others. */
function readyIn(board: Board, rules: Rules, providers: Cooldowns): Ticket[] {
	if (rules.start !== "self") return [];
	const room = rules.threads - Object.values(board.tasks).filter(isUnderWay).length;
	if (room <= 0) return [];
	const now = Date.now();
	return startableIn(board)
		.filter((ticket) => (providers[modelOf(ticket, rules).provider] ?? 0) <= now)
		.slice(0, room);
}

export function takeReady(board: Board, rules: Rules, providers: Cooldowns): void {
	for (const ticket of readyIn(board, rules, providers)) take(board, ticket, rules);
}

export async function pullReady(side: BoardSide, root: Call, providers: Cooldowns): Promise<void> {
	const rules = await rulesAt(side, root);
	if (readyIn(side.board.value.value, rules, providers).length === 0) return;
	await side.board.change((board) => {
		takeReady(board, rules, providers);
		return null;
	}, root);
}

/** Starts a taken ticket's thread. A restart runs it again: each step it finished is recorded and not repeated. */
export async function start(side: BoardSide, id: string, root: Call): Promise<void> {
	try {
		await side.host.root(
			async (own) => {
				await openThread(side, id, own);
				await deliver(side, id, own);
			},
			within(START_WITHIN, root),
		);
	} catch (error) {
		// Pi stops: the next one goes on.
		root.abortSignal?.throwIfAborted();
		const outcome = (error instanceof Error ? error.message : String(error)).replace(/^(chief|git): /, "");
		await side.board.change((board) => {
			const ticket = ticketIn(board, id);
			if (ticket.workState !== "launching") return null;
			const at = epochNow();
			const attempt = latestAttempt(ticket);
			Object.assign(attempt, { status: "failed", endedAt: at });
			Object.assign(ticket, { workState: "failed", execution: "failed" });
			ticket.latestReport = { attemptId: attempt.id, status: "failed", outcome, revision: nextRevision(ticket), at };
			log(ticket, "failed", outcome);
			touch(ticket);
			tellOf(board, ticket);
			return null;
		}, root);
	}
}

/** Makes the ticket's worktree and session, each recorded as soon as it is there. */
async function openThread(side: BoardSide, id: string, root: Call): Promise<void> {
	const { board } = side;
	const ticket = ticketIn(board.value.value, id);
	const { childSession } = ticket;
	if (childSession !== null && (await presenceOf(childSession, root)) !== "removed") return;
	const project = await projectOf(side, root);
	const model = modelOf(ticket, await rulesAt(side, root));
	// Before anything is made for it, and never swapped for another one.
	await checkOffered(side, [model], root);
	const { location, worktree } = await workplaceOf(side, project, ticket, root);
	// Cancelled meanwhile.
	if (ticketIn(board.value.value, id).workState !== "launching") return;
	const { workspace } = await makeWorkspace(
		await root.get(Things, {}),
		SessionWorkspace,
		{
			workspace: project,
			name: ticket.title.slice(0, NAME_MAX),
			input: {
				shared: true,
				model,
				...(location === undefined ? {} : { location: { kind: "folder", location } as const }),
			},
			by: { kind: "plugin", plugin: chiefPlugin.name },
		},
		root,
	);
	const session = sessionOf(workspace);
	await board.change((now) => {
		const started = ticketIn(now, id);
		Object.assign(started, { childSession: session, model });
		// A new thread knows nothing of what the last one was told.
		delete now.baseTold?.[id];
		latestAttempt(started).session = session;
		return null;
	}, root);
	if (worktree !== undefined)
		await (await worktreesAt(project, root))!.attachSession({ worktreeId: worktree.id, session }, root);
}

type Workplace = { readonly location: Location | undefined; readonly worktree?: WorktreeRecord };

/** Where the ticket's thread works: in a worktree of its own where the project is a repository. */
async function workplaceOf(side: BoardSide, project: WorkspaceId, ticket: Ticket, root: Call): Promise<Workplace> {
	const { board } = side;
	const location = await locationIn(side, project, root);
	const worktrees = ticket.useWorktree === false ? undefined : await worktreesAt(project, root);
	if (location === undefined || worktrees === undefined) return { location };
	const inIt = (worktree: WorktreeRecord): Workplace => ({
		location: { machine: worktree.machine, folder: worktree.path },
		worktree,
	});
	const kept = (await until(worktrees.worktrees, () => true, root)).find(({ id }) => id === ticket.worktreeId);
	if (kept !== undefined) return inIt(kept);
	const repo = await worktrees.branches({ location }, root);
	if (!repo.isGitRepo) return { location };
	// Merged work is on the base already, and work that was closed without shipping is not wanted there.
	const pulled = buildsOnPull(board.value.value, ticket) ? board.value.value.tasks[ticket.dependsOn!] : undefined;
	const waitedOn = repo.branches.find(({ name }) => name === pulled?.branch);
	const baseBranch = ticket.baseBranch ?? waitedOn?.name;
	const from = {
		location,
		setUp: true,
		startFromOrigin: waitedOn?.hasLocal !== true,
		...(baseBranch === undefined ? {} : { baseBranch }),
		...(ticket.branch === null ? {} : { branch: ticket.branch }),
	};
	const { worktree } = await worktrees.create(from, root);
	const { id: worktreeId, path: worktreePath, branch } = worktree;
	await board.change((now) => {
		Object.assign(ticketIn(now, ticket.id), { worktreeId, worktreePath, branch });
		return null;
	}, root);
	return inIt(worktree);
}

/** Gives a made thread its mode, the project's own models and its brief. Safe to repeat: the brief is placed once per attempt. */
async function deliver(side: BoardSide, id: string, root: Call): Promise<void> {
	const ticket = ticketIn(side.board.value.value, id);
	const { workState, childSession: session, mode, worktreeId, goal, context, constraints, done, proof } = ticket;
	if (workState !== "launching" || session === null) return;
	const { models } = await rulesAt(side, root);
	const orchestration = withTicks(await root.get(SessionOrchestration, { session }), "send")!;
	await orchestration.choose({ mode, models }, root);
	await until(orchestration.chosen, (chosen) => chosen?.mode === mode, root);
	const brief = labelled(
		[
			["Goal", goal],
			["Context", context],
			["Constraints", constraints],
			["Done", done],
			["Proof", proof],
			["Setup", worktreeId === null ? undefined : SETUP],
			["Report", worktreeId === null ? undefined : REPORT],
		],
		"\n\n",
	);
	await sendTo(side, session, { text: brief, requestId: `chief-launch:${latestAttempt(ticket).id}` }, root);
	await side.board.change((board) => {
		const started = ticketIn(board, id);
		// Its first report may already be here.
		if (started.workState === "launching") {
			putToWork(started);
			touch(started);
		}
		return null;
	}, root);
}

const SETUP =
	"Where the project's `t3.json` declares a setup (`runOnWorktreeCreate`), Pi ran it in your worktree, unless the worktree starts from work that isn't on origin's default branch yet, or there is no such branch. If dependencies are missing, read what that setup runs here, then run it yourself.";

const REPORT =
	"When the work is done, commit it, run the checks on that commit, and report the commit with each check and its result. Don't push, merge or open a pull request: Chief ships the commit once it passed review. Leave the commit out only if you changed no files.";

/** Where the project's work happens: with its Chief, which a person may have moved, else where new sessions start. */
export async function locationIn(side: BoardSide, project: WorkspaceId, root: Call): Promise<Location | undefined> {
	const { session } = side.board.value.value.chief;
	const chiefs = session === null ? undefined : await locationOf(session, root);
	if (chiefs !== undefined) return chiefs;
	const { location } = await nearestDefaults(project, root);
	return location?.kind === "folder" ? location.location : undefined;
}

/** The project's managed worktrees; `undefined` without the plugin `gdezan.git`. */
export async function worktreesAt(project: WorkspaceId, root: Call) {
	const things = await root.get(ThingsList, { workspace: project, kind: WorktreesKind.name, from: "" });
	const { rows } = await until(things.list, () => true, root);
	const nearest = rows.findLast(({ hidden, available }) => available && !hidden);
	if (nearest === undefined) return undefined;
	const held = await root.get(WorktreesKind.contract, { workspace: project, thing: idOf(WorktreesKind, nearest)! });
	return withTicks(held, "edit");
}

/** The branch a ticket's worktree has now: `gdezan.git` renames the first one after the brief. */
export async function branchOf(side: BoardSide, { worktreeId }: Ticket, root: Call): Promise<string | undefined> {
	const worktrees = await worktreesAt(await projectOf(side, root), root);
	if (worktrees === undefined) return undefined;
	const records = await until(worktrees.worktrees, () => true, root);
	return records.find(({ id }) => id === worktreeId)?.branch;
}

/** Whether a closed ticket left a worktree that no thread ever got. */
export const isLeftBehind = (ticket: Ticket) =>
	isClosed(ticket) && ticket.childSession === null && ticket.worktreeId !== null;

export async function dropWorktree(side: BoardSide, { id, worktreeId }: Ticket, root: Call): Promise<void> {
	const worktrees = await worktreesAt(await projectOf(side, root), root);
	await worktrees
		?.remove({ worktreeId: worktreeId!, force: true }, root)
		.catch((error: unknown) => reportError("chief: removing a worktree no thread got", error, root));
	await side.board.change((board) => {
		Object.assign(ticketIn(board, id), { worktreeId: null, worktreePath: null, branch: null });
		return null;
	}, root);
}
