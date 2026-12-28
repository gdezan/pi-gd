// How a ticket becomes a thread: its place on the board, a worktree and a session of its own, and its brief.
import {
	type EpochMs,
	epochNow,
	reportError,
	sessionOf,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { WorktreeRecord } from "../gd-git/contract.ts";
import { SessionOrchestration } from "../orchestrate/contract.ts";
import { keptChecks } from "./checks.ts";
import { namesOf, orderClaims } from "./claim-order.ts";
import { resumingIn, takesPlace } from "./claims.ts";
import type { Board, NewTicket, Rules, Ticket } from "./contract.ts";
import { changeDesignRules, designRulesOf } from "./design-rules.ts";
import { isReached } from "./machines.ts";
import { locationIn, worktreesAt } from "./places.ts";
import { chiefPlugin } from "./plugin.ts";
import {
	type BoardSide,
	type Call,
	checkOffered,
	isClosed,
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
import {
	blockersOf,
	isAtWork,
	isNotStarted,
	pullsBefore,
	queuedIn,
	renumber,
	startableIn,
	wouldCycle,
} from "./queue.ts";
import { cooldownOf, modelOf } from "./rules.ts";
import { openQuestions } from "./standing.ts";
import { presenceOf, sendTo, within } from "./thread.ts";

/** A new worktree fetches its base and runs the project's setup, and a new session starts a worker. */
const START_WITHIN = 15 * 60_000;
const NAME_MAX = 200;

/** The fields that say something, each after its label. */
export const labelled = (fields: readonly (readonly [string, string | undefined])[], between: string) =>
	fields.flatMap(([label, text]) => (text?.trim() ? [`${label}: ${text.trim()}`] : [])).join(between);

/** Puts a new ticket behind the queued ones. A request seen before answers its ticket. */
export function addTicket(board: Board, asked: NewTicket): Ticket {
	const { requestId, dependsOn, claims, slot = "lead", mode = "solo", designRules } = asked;
	const before = Object.values(board.tasks).find(
		(each) => requestId !== undefined && each.requestId === requestId && each.workState !== "cancelled",
	);
	if (before !== undefined) return before;
	const id = uuidv7();
	const waitsOn = checkedWaits(board, { id }, dependsOn);
	const now = epochNow();
	const queue = queuedIn(board);
	board.tasks[id] = plain<Ticket>({
		...asked,
		dependsOn: waitsOn,
		claims: namesOf(claims),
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
	orderClaims(board, board.tasks[id]!);
	return board.tasks[id]!;
}

/** What `ticket` waits on from now on, each once. One it adds must be able to be resolved, and must not wait on it. */
export function checkedWaits(
	board: Board,
	{ id, dependsOn: before = [] }: Pick<Ticket, "id" | "dependsOn">,
	asked: NewTicket["dependsOn"],
): Ticket["dependsOn"] {
	const waitsOn = [...new Set(typeof asked === "string" ? [asked] : asked)];
	for (const each of waitsOn.filter((one) => !before.includes(one))) {
		if (ticketIn(board, each).workState === "cancelled")
			throw refused("a ticket can't wait on a cancelled one", "errorWaitsCancelled");
		if (wouldCycle(board, id, each))
			throw refused("the ticket would wait on itself, at once or through others", "errorCycle");
	}
	return waitsOn.length === 0 ? undefined : waitsOn;
}

export function checkRevision({ updatedAt }: Ticket, expected: EpochMs | undefined): void {
	if (expected !== undefined && updatedAt !== expected) throw refused("the ticket changed", "errorTicketChanged");
}

/** Marks a queued or failed ticket for its start; the reconciler starts it, also after a restart. */
export function take(board: Board, ticket: Ticket, { designRules }: Pick<Rules, "designRules">): void {
	if (ticket.workState !== "queued" && ticket.workState !== "failed")
		throw refused("the ticket is not queued", "errorNotQueued");
	// One that started already keeps what it waited on, also where an older board let it go without that.
	const blockers = blockersOf(board, ticket).filter(
		(id) => isNotStarted(ticket) || (board.tasks[id] !== undefined && board.tasks[id].workState !== "cancelled"),
	);
	if (blockers.length > 0)
		throw refused(`the ticket waits on one that is not resolved: ${blockers.join(", ")}`, "errorBlocked");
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

/**
 * What can run now: first the threads that rested for a claim, then the queue in its order. A cooling provider does not
 * hold up the others.
 */
function readyIn(board: Board, rules: Rules, providers: Cooldowns): Ticket[] {
	const resuming = resumingIn(board);
	// Where a person starts tickets, nothing limits the threads.
	if (rules.start !== "self") return resuming;
	const taken = Object.values(board.tasks).filter((ticket) => takesPlace(board, ticket)).length;
	const now = Date.now();
	const inPlace = resuming.filter(isAtWork);
	const waiting = [...resuming.filter((ticket) => !isAtWork(ticket)), ...startableIn(board)]
		.filter((ticket) => cooldownOf(ticket, rules, providers, now) === undefined)
		.slice(0, Math.max(0, rules.threads - taken));
	return [...inPlace, ...waiting];
}

export function takeReady(board: Board, rules: Rules, providers: Cooldowns): void {
	for (const ticket of readyIn(board, rules, providers))
		if (ticket.resumes === undefined) take(board, ticket, rules);
		else {
			putToWork(ticket);
			touch(ticket);
		}
}

/** Whether a ticket could start or go on now. */
export const hasReady = async (side: BoardSide, root: Call, providers: Cooldowns): Promise<boolean> =>
	readyIn(side.board.value.value, await rulesAt(side, root), providers).length > 0;

/** Starts what can start. `false`: the project's machine is out, so all of it stays queued. */
export async function pullReady(side: BoardSide, root: Call, providers: Cooldowns): Promise<boolean> {
	if (!(await isReached(side, undefined, root))) return false;
	const rules = await rulesAt(side, root);
	await side.board.change((board) => {
		takeReady(board, rules, providers);
		return null;
	}, root);
	return true;
}

const MAYBE_MADE =
	"Its machine was lost while the ticket's worktree was being made there, so nobody knows whether that worktree exists. Pi did not try again. Once the machine is back, start the ticket again: Pi looks for that worktree first and never makes a second one.";

/**
 * Starts a taken ticket's thread. A restart runs it again: each step it finished is recorded and not repeated. `false`:
 * its machine is out, and the ticket goes on from there once that is back.
 */
export async function start(side: BoardSide, id: string, root: Call): Promise<boolean> {
	if (!(await isReached(side, ticketIn(side.board.value.value, id), root))) return false;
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
		const isLost = !(await isReached(side, ticketIn(side.board.value.value, id), root, epochNow()).catch(() => true));
		if (isLost && ticketIn(side.board.value.value, id).making === undefined) return false;
		const said = (error instanceof Error ? error.message : String(error)).replace(/^(chief|git): /, "");
		const outcome = isLost ? MAYBE_MADE : said;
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
	return true;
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

const isSame = (one: Location, other: Location) => one.machine === other.machine && one.folder === other.folder;

type Workplace = { readonly location: Location | undefined; readonly worktree?: WorktreeRecord };

/** Where the ticket's thread works: in a worktree of its own where the project is a repository. */
async function workplaceOf(side: BoardSide, project: WorkspaceId, ticket: Ticket, root: Call): Promise<Workplace> {
	const { board } = side;
	const now = await locationIn(side, project, root);
	const worktrees = ticket.useWorktree === false ? undefined : await worktreesAt(project, root);
	if (now === undefined || worktrees === undefined) return { location: now };
	// An earlier start may have left one where the project was then.
	const asked = ticket.making;
	const isThere = asked !== undefined && !isSame(asked.location, now) && (await worktrees.isBegun(asked, root));
	const location = isThere ? asked.location : now;
	const inIt = (worktree: WorktreeRecord): Workplace => ({
		location: { machine: worktree.machine, folder: worktree.path },
		worktree,
	});
	const kept = (await until(worktrees.worktrees, () => true, root)).find(({ id }) => id === ticket.worktreeId);
	if (kept !== undefined) return inIt(kept);
	const repo = await worktrees.branches({ location }, root);
	if (!repo.isGitRepo) return { location };
	// Merged work is on the base already, and work that was closed without shipping is not wanted there.
	const [waitedOn] = pullsBefore(board.value.value, ticket).flatMap(
		({ branch }) => repo.branches.find(({ name }) => name === branch) ?? [],
	);
	const baseBranch = ticket.baseBranch ?? waitedOn?.name;
	const from = {
		location,
		setUp: true,
		startFromOrigin: waitedOn?.hasLocal !== true,
		...(baseBranch === undefined ? {} : { baseBranch }),
		...(ticket.branch === null ? {} : { branch: ticket.branch }),
	};
	const making = { id: asked?.id ?? uuidv7(), location };
	if (asked === undefined || !isSame(asked.location, location))
		await board.change((now) => {
			ticketIn(now, ticket.id).making = plain(making);
			return null;
		}, root);
	const { worktree } = await worktrees.createOnce({ ...from, id: making.id }, root);
	const { id: worktreeId, path: worktreePath, branch } = worktree;
	await board.change((now) => {
		const made = ticketIn(now, ticket.id);
		Object.assign(made, { worktreeId, worktreePath, branch });
		delete made.making;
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
			["Builds on", worktreeId === null ? undefined : builtOn(side.board.value.value, ticket)],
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
			if (openQuestions(started).length > 0) {
				started.workState = "needs_you";
				tellOf(board, started);
			}
			touch(started);
		}
		return null;
	}, root);
}

/** A branch starts from one place, so what else the work needs is the thread's to merge. */
function builtOn(board: Board, ticket: Ticket): string | undefined {
	const pulls = pullsBefore(board, ticket);
	if (pulls.length === 0 || ticket.dependsOn!.length === 1) return undefined;
	const named = pulls.map(({ title, branch, shipped }) => {
		const url = shipped?.how === "pull" ? shipped.url : "";
		return `- "${title}": branch \`${branch}\`, ${url}`;
	});
	return `This work needs the results of several tickets, and some of them are pull requests that may not be merged yet:\n${named.join("\n")}\nYour branch starts from only one of them. Before you begin, fetch and merge into your branch the others whose branch is still there, and origin's default branch, which has the rest. Your work goes out as a pull request too.`;
}

const SETUP =
	"Where the project's `t3.json` declares a setup (`runOnWorktreeCreate`), Pi ran it in your worktree, unless the worktree starts from work that isn't on origin's default branch yet, or there is no such branch. If dependencies are missing, read what that setup runs here, then run it yourself.";

const REPORT =
	"When the work is done, commit it, run the checks on that commit, and report the commit with each check and its result. Don't push, merge or open a pull request: Chief ships the commit once it passed review. Leave the commit out only if you changed no files.";

/** The branch a ticket's worktree has now: `gdezan.git` renames the first one after the brief. */
export async function branchOf(side: BoardSide, { worktreeId }: Ticket, root: Call): Promise<string | undefined> {
	const worktrees = await worktreesAt(await projectOf(side, root), root);
	if (worktrees === undefined) return undefined;
	const records = await until(worktrees.worktrees, () => true, root);
	return records.find(({ id }) => id === worktreeId)?.branch;
}

/** Whether a closed ticket left a worktree that no thread ever got. */
export const isLeftBehind = (ticket: Ticket) =>
	isClosed(ticket) && ticket.childSession === null && (ticket.worktreeId ?? ticket.making) != null;

/** `false`: the worktree's machine is out. */
export async function dropWorktree(side: BoardSide, ticket: Ticket, root: Call): Promise<boolean> {
	const { id, making } = ticket;
	const worktreeId = ticket.worktreeId ?? making!.id;
	if (!(await isReached(side, ticket, root))) return false;
	const worktrees = await worktreesAt(await projectOf(side, root), root);
	await worktrees
		?.remove({ worktreeId, force: true }, root)
		.catch((error: unknown) => reportError("chief: removing a worktree no thread got", error, root));
	await side.board.change((board) => {
		const dropped = ticketIn(board, id);
		Object.assign(dropped, { worktreeId: null, worktreePath: null, branch: null });
		if (dropped.making?.id === making?.id) delete dropped.making;
		return null;
	}, root);
	return true;
}
