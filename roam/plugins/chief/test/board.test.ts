// One Chief per project on a real server: its conversation, its tickets' threads, and shipping their work through the
// real Git plugin to a real remote.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	truncateSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	epochNow,
	isChordError,
	type JsonObject,
	type Reference,
	type SessionId,
	sleep,
	until,
} from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, callsAnswer, ids, person as newPerson } from "@earendil-works/pi-roam/v1/testing";
import { directionsIn, prototypePage } from "../../orchestrate/prototype-page.ts";
import { ASK_TOOL } from "../../questions/contract.ts";
import { linkChecks } from "../checks.ts";
import {
	type DesignVerdict,
	type DesignWish,
	type NewTicket,
	REVIEW_CHECK,
	type ReportedCheck,
	type ReportTask,
	type ReviewTask,
	type StillApplies,
	type Ticket,
} from "../contract.ts";
import { PAGE_FRAME } from "../design-page.ts";
import { answerOf, approvedRounds, placeOf } from "../design-rounds.ts";
import { CHANGE_OPTIONS, unfounded } from "../fidelity.ts";
import { threadInstructions } from "../instructions.ts";
import { EMPTY_OLD_BOARD, type OldChief, type OldTask } from "../migrate.ts";
import { ProofStore } from "../proof.ts";
import { Reconciler } from "../reconcile.ts";
import { reviewedIn } from "../reviews.ts";
import { choosesNow } from "../standing.ts";
import { agentOf, within } from "../thread.ts";
import { type World, world } from "./board-world.ts";
import { asKept, earlierChief } from "./copied.ts";
import { onWindows, SIMULATED } from "./hosts/windows.ts";

let w: World;
beforeEach(async () => {
	w = await world();
});
afterEach(() => w.close());

const isAtWork = ({ workState }: Ticket) => workState === "working";
const isReady = ({ workState }: Ticket) => workState === "ready";
const refusal = (key: string) => (error: unknown) =>
	isChordError(error, "invalid") && JSON.stringify(error).includes(key);
const PASSED: readonly ReportedCheck[] = [{ command: "npm test", result: "passed" }];

/** A picture of `width` by `height`, as far as its first bytes say. `of`: what is in it. */
function png(width: number, height: number, of: string): Buffer {
	const head = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
	const size = Buffer.alloc(8);
	size.writeUInt32BE(width, 0);
	size.writeUInt32BE(height, 4);
	return Buffer.concat([head, size, Buffer.from(of)]);
}
/** A view of the work beside its design, taken in the thread's folder. */
function beside(folder: string, steps?: string) {
	writeFileSync(join(folder, "../design.png"), png(390, 844, "design"));
	writeFileSync(join(folder, "../built.png"), png(390, 844, "built"));
	const how = { width: 390, height: 844, state: "Closed", ...(steps === undefined ? {} : { steps }) };
	return { caption: "The list on a phone", path: "../built.png", design: { path: "../design.png", ...how } };
}
const alike = (round: string): DesignVerdict => ({
	round,
	sizes: { result: "matches", note: "390 × 844" },
	states: { result: "matches", note: "Closed and open" },
	interactions: { result: "matches", note: "Press a row" },
});

/** A ticket with a thread at work on it. Simple work, unless `asked` says otherwise: Chief reads that itself. */
async function started(asked: Partial<NewTicket> = {}): Promise<Ticket> {
	const ticket = { title: "Water the plants", goal: "Say how often.", ...w.olderTicket(), ...asked };
	const [made] = await w.person((board, ctx) => board.add({ tickets: [ticket] }, ctx));
	return w.ticket(made!.id, isAtWork);
}
const isChecked = ({ mergeCheck }: Ticket) => mergeCheck !== undefined;
/** Commits `text` as the thread's work and reports it. */
async function reported(
	{ id }: Ticket,
	text: string,
	checks = PASSED,
	stillApplies: readonly StillApplies[] = [],
): Promise<string> {
	const { childSession, worktreePath, attempts, designChoice } = await w.ticket(id, isAtWork);
	const commit = w.save(worktreePath!, "care.txt", text);
	const visuals = designChoice === undefined ? [] : [beside(worktreePath!, "Press a row")];
	const report = {
		taskId: id,
		attemptId: attempts.at(-1)!.id,
		status: "done",
		outcome: "Done.",
		commit,
		checks: checks.map((each) => ({ ...each })),
		stillApplies: stillApplies.map((each) => ({ ...each })),
		visuals,
	} as const;
	await w.agent(childSession!, (board, ctx) => board.report(report, ctx));
	return commit;
}
const revisionNow = async (id: string) => (await w.ticket(id, () => true)).latestReport?.revision ?? null;
/** Chief's verdict on the latest report. */
const verdictOf = async (verdict: Omit<ReviewTask, "revision">) => {
	const revision = await revisionNow(verdict.taskId);
	return w.asChief((board, ctx) => board.review({ ...verdict, revision }, ctx));
};
/** Chief passes it, also as what its approved designs show. */
const passed = async ({ id }: Ticket, commit: string | null) => {
	const designs = approvedRounds(await w.ticket(id, () => true)).map((round) => alike(round.id));
	return verdictOf({ taskId: id, commit, pass: true, designs });
};
const onRemote = (...args: string[]) => w.git(w.remote, ...args);

/** What the plugin before one Chief per project stored. */
const oldChief = (lastWakeAt: number): OldChief => ({
	on: true,
	updatedAt: epochNow(),
	childLeadModel: null,
	holdUntil: null,
	heldTaskIds: [],
	lastWakeAt: lastWakeAt as EpochMs,
	lastDigestBatchId: null,
});
const oldTask = (id: string, more: Partial<OldTask> & Pick<OldTask, "ownerChief">): OldTask => ({
	id,
	title: `Old ${id}`,
	createdAt: epochNow(),
	updatedAt: epochNow(),
	goal: "Do it.",
	workState: "working",
	execution: "busy",
	subagentCount: 0,
	childSession: null,
	branch: null,
	worktreeId: null,
	worktreePath: null,
	model: null,
	orchestrate: false,
	attempts: [],
	latestReport: null,
	decisionAnswer: null,
	acceptedAt: null,
	stalledNudges: 0,
	...more,
});

it("makes one board and one conversation of two first messages sent at once", async () => {
	const [one, two] = await Promise.all(
		["First words", "Second words"].map((text) => w.person((board, ctx) => board.tell({ text }, ctx))),
	);
	assert.equal(one!.session, two!.session);
	assert.equal(await w.chief(), one!.session);
	await w.heard(one!.session, "First words");
	await w.heard(one!.session, "Second words");
});

it("goes on with two old Chiefs and their running thread as one Chief", async () => {
	const [first, second, thread] = [await w.session("One"), await w.session("Two"), await w.session("Plants")];
	const attempts = [{ id: "a1", session: thread, startedAt: epochNow(), endedAt: null, status: "running" } as const];
	await w.oldBoard({
		...EMPTY_OLD_BOARD,
		chiefs: { [first]: oldChief(1), [second]: oldChief(2) },
		tasks: {
			running: oldTask("running", { ownerChief: first, childSession: thread, attempts }),
			next: oldTask("next", { workState: "queued", execution: "idle", ownerChief: second }),
		},
	});
	assert.equal(await w.chief(), second);
	await w.ticket("next", isAtWork);
	const report = { taskId: "running", attemptId: "a1", status: "done", outcome: "All watered." } as const;
	await w.agent(thread, (board, ctx) => board.report(report, ctx));
	await w.heard(second, "All watered.");
	await passed(await w.ticket("running", isReady), null);
	await w.ticket("running", ({ workState }) => workState === "resolved");
});

it("leaves the old tickets of sessions in no project where they are, and shows them in none", async () => {
	const [chief, thread] = [await w.session("Lead", w.pi), await w.session("Loose", w.pi)];
	const attempts = [{ id: "a1", session: thread, startedAt: epochNow(), endedAt: null, status: "running" } as const];
	const mine = { ownerChief: chief, attempts };
	await w.oldBoard(
		{
			...EMPTY_OLD_BOARD,
			chiefs: { [chief]: oldChief(1) },
			tasks: {
				running: oldTask("running", { ...mine, childSession: thread }),
				next: oldTask("next", { ...mine, workState: "queued", execution: "idle", attempts: [] }),
				asks: oldTask("asks", { ...mine, workState: "failed", execution: "failed" }),
			},
		},
		w.pi,
	);
	const { used, waiting, threads } = await w.lead(() => true);
	assert.deepEqual([used, waiting, threads], [false, 0, []]);
	await assert.rejects(
		w.person((board, ctx) => board.setTicket({ taskId: "next", title: "Changed" }, ctx), w.pi),
		refusal("errorNoProject"),
	);
	const rules = await w.person((board, ctx) => board.setRules({ threads: 2 }, ctx), w.pi);
	assert.equal(rules.threads, 2);
	// The reconciler looks at a board as soon as it changed.
	await sleep(1_000, context);
	assert.deepEqual(w.errors(), []);
	assert.deepEqual(await w.storedTickets(w.pi), ["running", "next", "asks"]);
});

it("never swaps a model it lacks, starts that ticket again, and fills the room its rules leave", async () => {
	await w.person((board, ctx) => board.setRules({ defaultModel: null }, ctx), w.pi);
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads: 1 }, ctx));
	const goal = "Do it.";
	const [light] = await w.person((board, ctx) => board.add({ tickets: [{ title: "Light", goal }] }, ctx));
	const failed = await w.ticket(light!.id, ({ workState }) => workState === "failed");
	assert.deepEqual([failed.childSession, failed.worktreeId], [null, null]);

	await w.person((board, ctx) => board.setRules({ defaultModel: w.quiet }, ctx), w.pi);
	await w.person((board, ctx) => board.setTicket({ taskId: light!.id, model: w.quiet }, ctx));
	await w.person((board, ctx) => board.startQueued({ taskId: light!.id }, ctx));
	const { childSession } = await w.ticket(light!.id, isAtWork);
	const [next, now] = await w.person((board, ctx) =>
		board.add(
			{
				tickets: [
					{ title: "Next", goal },
					{ title: "Now", goal },
				],
			},
			ctx,
		),
	);
	// Above the limit, because a person asks for it.
	await w.person((board, ctx) => board.startQueued({ taskId: now!.id }, ctx));
	await w.ticket(now!.id, isAtWork);
	assert.equal((await w.ticket(next!.id, () => true)).workState, "queued");

	for (const taskId of [light!.id, now!.id])
		await w.person((board, ctx) => board.resolve({ taskId, reason: "Enough." }, ctx));
	await w.ticket(next!.id, isAtWork);
	await w.ticket(light!.id, ({ execution }) => execution === "archived");
	assert.equal(await w.isArchived(childSession!), true);
});

for (const order of [
	["Left", "Right"],
	["Right", "Left"],
] as const)
	it(`starts each ticket of a diamond once, past restarts, where ${order[0]} is done first`, async () => {
		await w.person((board, ctx) => board.open({}, ctx));
		await w.person((board, ctx) => board.setRules({ threads: 2, ship: "merge" }, ctx));
		const byTitle = async () =>
			Object.fromEntries(Object.values((await w.board()).tasks).map((ticket) => [ticket.title, ticket]));
		const states = async () =>
			Object.fromEntries(Object.entries(await byTitle()).map(([title, { workState }]) => [title, workState]));
		const add = async (title: string, dependsOn?: string | string[]) => {
			const asked = {
				title,
				goal: `${title}.`,
				...(dependsOn === undefined ? {} : { dependsOn }),
			};
			return (await w.person((board, ctx) => board.add({ tickets: [asked] }, ctx)))[0]!.id;
		};
		const ship = async (id: string, file: string) => {
			const { childSession, worktreePath, attempts } = await w.ticket(id, isAtWork);
			const commit = w.save(worktreePath!, file, file);
			const report = { taskId: id, attemptId: attempts[0]!.id, status: "done", outcome: "Done.", commit } as const;
			const checks = PASSED.map((each) => ({ ...each }));
			await w.agent(childSession!, (board, ctx) => board.report({ ...report, checks }, ctx));
			await w.ticket(id, isChecked);
			await passed(await w.ticket(id, isReady), commit);
			await w.ticket(id, ({ workState }) => workState === "resolved");
		};
		const root = await add("Root");
		const ids = { Left: await add("Left", root), Right: await add("Right", root) };
		const join_ = await add("Join", [ids.Left, ids.Right]);
		const alone = await add("Alone");
		await w.ticket(alone, isAtWork);
		await w.ticket(root, isAtWork);
		assert.deepEqual(
			await states(),
			{ Root: "working", Left: "queued", Right: "queued", Join: "queued", Alone: "working" },
			"what waits holds up nothing behind it",
		);

		await ship(root, "root.txt");
		await w.ticket(ids.Left, isAtWork);
		assert.partialDeepStrictEqual(await states(), { Right: "queued", Join: "queued" }, "there is room for one");
		await w.restart();
		await w.person((board, ctx) => board.resolve({ taskId: alone, reason: "Enough." }, ctx));
		await w.ticket(ids.Right, isAtWork);

		await ship(ids[order[0]], `${order[0]}.txt`);
		const after = await add("After");
		await w.ticket(after, isAtWork);
		assert.equal((await states()).Join, "queued", "one of two is not enough");
		await w.restart();
		assert.equal((await states()).Join, "queued");
		await ship(ids[order[1]], `${order[1]}.txt`);
		const { worktreePath } = await w.ticket(join_, isAtWork);
		for (const file of ["root.txt", "Left.txt", "Right.txt"]) assert.ok(existsSync(join(worktreePath!, file)), file);

		await w.restart();
		const all = Object.values(await byTitle());
		assert.deepEqual(
			all.map(({ title, attempts, history = [] }) => [
				title,
				attempts.length,
				history.filter(({ kind }) => kind === "started").length,
			]),
			all.map(({ title }) => [title, 1, 1]),
		);
		assert.equal(new Set(all.map(({ childSession }) => childSession)).size, all.length);
		for (const { title, childSession } of all.filter(({ workState }) => workState === "working"))
			assert.equal((await w.heard(childSession!, `Goal: ${title}.`)).length, 1);
	});

it("starts nothing whose prerequisite was cancelled or deleted, on hold or by hand, until that is settled", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads: 6 }, ctx));
	const goal = "Do it.";
	const add = async (title: string, more: Partial<NewTicket> = {}) =>
		(await w.person((board, ctx) => board.add({ tickets: [{ title, goal, useWorktree: false, ...more }] }, ctx)))[0]!
			.id;
	const set = (taskId: string, change: { dependsOn?: string | string[] | null; holdQueue?: boolean }) =>
		w.person((board, ctx) => board.setTicket({ taskId, ...change }, ctx));
	const start = (taskId: string) => w.person((board, ctx) => board.startQueued({ taskId }, ctx));
	const resolve = (taskId: string) => w.person((board, ctx) => board.resolve({ taskId, reason: "Enough." }, ctx));
	/** A ticket behind all others starts, so each one before it was passed over. */
	const passedOver = async (...waiting: string[]) => {
		await resolve(await w.ticket(await add("Behind"), isAtWork).then(({ id }) => id));
		const { tasks } = await w.board();
		for (const id of waiting) assert.deepEqual([tasks[id]!.workState, tasks[id]!.attempts], ["queued", []], id);
	};
	const [one, two] = [await add("One"), await add("Two")];
	const both = await add("Both", { dependsOn: [one, two] });
	const held = await add("Held", { dependsOn: [one, two], holdQueue: true });
	const single = await add("Single", { dependsOn: one });
	const later = await add("Later", { dependsOn: both });

	await assert.rejects(set(both, { dependsOn: [two, later] }), refusal("errorCycle"));
	await assert.rejects(set(both, { dependsOn: [both] }), refusal("errorCycle"));
	assert.deepEqual((await w.ticket(both, () => true)).dependsOn, [one, two], "a refused change changes nothing");

	await w.person((board, ctx) => board.cancel({ taskId: one }, ctx));
	await w.ticket(two, isAtWork);
	await resolve(two);
	await passedOver(both, held, single, later);
	await w.restart();
	await passedOver(both, held, single, later);
	await assert.rejects(start(both), refusal("errorBlocked"));
	await assert.rejects(add("New", { dependsOn: [two, one] }), refusal("errorWaitsCancelled"));

	await set(held, { dependsOn: [two] });
	await passedOver(held);
	await set(held, { holdQueue: false });
	await w.ticket(held, isAtWork);
	await set(single, { dependsOn: null });
	await w.ticket(single, isAtWork);

	// Deleted, it can bring no result either.
	await w.person((board, ctx) => board.deleteQueued({ taskId: both }, ctx));
	assert.equal((await w.ticket(both, () => true)).workState, "cancelled");
	await passedOver(later);
	await w.person((board, ctx) => board.deleteQueued({ taskId: later }, ctx));
	assert.equal((await w.board()).tasks[later], undefined, "nothing waited on it");

	await w.person((board, ctx) => board.setRules({ start: "hand" }, ctx));
	const byHand = await add("By hand", { dependsOn: [held, single] });
	await resolve(single);
	await assert.rejects(start(byHand), refusal("errorBlocked"));
	await resolve(held);
	await w.ticket(held, ({ execution }) => execution === "archived");
	assert.equal((await w.ticket(byHand, () => true)).workState, "queued", "the person starts it");
	await start(byHand);
	const { attempts } = await w.ticket(byHand, isAtWork);
	assert.equal(attempts.length, 1);
});

it("sets a ticket's worktree up before its thread starts, and leaves nothing of one whose setup fails", async () => {
	const declare = (command: string) => {
		const scripts = [
			{ name: "Test", command: "false" },
			{ name: "Setup", command, runOnWorktreeCreate: true },
		];
		w.save(w.repo, "t3.json", JSON.stringify({ scripts }));
		w.git(w.repo, "push", "--quiet", "origin", "main");
	};
	const before = w.git(w.repo, "worktree", "list");
	declare("echo half > made.txt; echo 'oxlint is missing: run npm ci' >&2; exit 3");
	await w.person((board, ctx) => board.open({}, ctx));
	const [asked] = await w.person((board, ctx) =>
		board.add({ tickets: [{ title: "Prune", goal: "Do it.", branch: "prune" }] }, ctx),
	);
	const { id } = asked!;
	const failed = await w.ticket(id, ({ workState }) => workState === "failed");
	assert.deepEqual([failed.childSession, failed.worktreeId, failed.branch], [null, null, "prune"]);
	assert.match(
		failed.latestReport!.outcome,
		/^the worktree.s setup \(echo half.*failed: oxlint is missing: run npm ci/s,
	);
	assert.equal(w.git(w.repo, "worktree", "list").split("\n").length, before.split("\n").length);
	assert.equal(w.git(w.repo, "branch", "--list", "prune"), "");

	declare('test "$PWD" = "$T3CODE_WORKTREE_PATH" && git -C "$T3CODE_PROJECT_ROOT" rev-parse HEAD > made.txt');
	await w.person((board, ctx) => board.startQueued({ taskId: id }, ctx));
	const { worktreePath } = await w.ticket(id, isAtWork);
	assert.equal(readFileSync(join(worktreePath!, "made.txt"), "utf8").trim(), w.git(w.repo, "rev-parse", "HEAD"));
	assert.equal(existsSync(join(w.repo, "made.txt")), false);
	assert.equal(w.git(w.repo, "status", "--porcelain"), "");
});

it("hands a question Chief left open to the conversation started fresh", async () => {
	const { session: before } = await w.person((board, ctx) => board.open({}, ctx));
	const { questionId } = await asks(await started({ useWorktree: false }), "Mail or phone?");
	await w.heard(before, questionId);
	await w.board(({ chief }) => chief.sending === undefined && chief.heldTaskIds.length === 0);
	await w.person((board, ctx) => board.startFresh({}, ctx));
	const after = (await w.board(({ chief }) => chief.session !== null)).chief.session!;
	assert.notEqual(after, before);
	assert.equal((await w.heard(after, questionId)).filter((each) => each.includes(questionId)).length, 1);
});

it("tells the conversation started fresh of what a thread reports later", async () => {
	const { session: before } = await w.person((board, ctx) => board.tell({ text: "Hello" }, ctx));
	const ticket = await started();
	await w.person((board, ctx) => board.startFresh({}, ctx));
	assert.equal((await w.board()).chief.session, null);
	await reported(ticket, "water daily\n");
	const after = await w.chief();
	assert.notEqual(after, before);
	await w.heard(after, "Ready for review");
	const { past, used } = await w.lead(({ session }) => session === after);
	assert.deepEqual([past, used], [[before], true]);
});

it("ships only what Chief reviewed, and takes it back from the remote", async () => {
	const ticket = await started({ ship: "merge" });
	const { id: taskId } = ticket;
	const own = ticket.childSession!;
	const from = onRemote("rev-parse", "main");
	const review = (commit: string | null) => verdictOf({ taskId, commit, pass: true });
	await w.person((board, ctx) => board.open({}, ctx));

	const unchecked = await reported(ticket, "water\nsun daily\nsoil\n", [{ command: "npm test", result: "failed" }]);
	await assert.rejects(review(from), refusal("errorOtherCommit"));
	await assert.rejects(review(unchecked), refusal("errorChecks"));
	await assert.rejects(
		w.agent(own, (board, ctx) => board.review({ taskId, revision: 1, commit: unchecked, pass: true }, ctx)),
		(error) => isChordError(error, "forbidden"),
	);
	await assert.rejects(
		w.agent(own, (board, ctx) => board.accept({ taskId, words: "Yes" }, ctx)),
		(error) => isChordError(error, "forbidden"),
	);
	await assert.rejects(
		w.asChief((board, ctx) => board.accept({ taskId }, ctx)),
		refusal("errorNoWords"),
	);
	// It says it changed nothing, while its commit is in the worktree.
	const attemptId = ticket.attempts.at(-1)!.id;
	const nothing = { taskId, attemptId, status: "done", outcome: "Nothing to do." } as const;
	await w.agent(own, (board, ctx) => board.report(nothing, ctx));
	await assert.rejects(review(null), refusal("errorChecks"));
	await w.agent(own, (board, ctx) => board.report({ ...nothing, checks: [...PASSED] }, ctx));
	await assert.rejects(review(null), refusal("errorUnreported"));
	assert.equal(onRemote("rev-parse", "main"), from);

	await w.asChief((board, ctx) => board.returnForFixes({ taskId, note: "Run the checks." }, ctx));
	await w.heard(own, "Run the checks.");
	const commit = await reported(ticket, "water\nsun twice a day\nsoil\n");
	await review(commit);
	const { shipped } = await w.ticket(taskId, ({ workState }) => workState === "resolved");
	assert.ok(shipped?.how === "merge");
	assert.equal(onRemote("rev-parse", "main"), shipped.commit);
	assert.equal(onRemote("show", "main:care.txt"), "water\nsun twice a day\nsoil");

	const back = await w.person((board, ctx) => board.takeBack({ taskId }, ctx));
	assert.ok(back.shipped?.how === "merge" && back.shipped.takenBack !== undefined);
	assert.equal(onRemote("rev-parse", "main"), back.shipped.takenBack.commit);
	assert.equal(onRemote("show", "main:care.txt"), "water\nsun\nsoil");
});

it("removes the worktree of a merged ticket with its packages, and leaves every other one and the ticket's history", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads: 6 }, ctx));
	const own = join(w.base, "own");
	w.git(w.repo, "worktree", "add", "--quiet", "-b", "own", own);
	writeFileSync(join(w.repo, ".git/info/exclude"), "node_modules\n");
	const packages = "node_modules/dep/index.js";
	const command = `mkdir -p node_modules/dep && echo 1 > ${packages}`;
	w.save(w.repo, "t3.json", JSON.stringify({ scripts: [{ name: "Setup", command, runOnWorktreeCreate: true }] }));
	w.git(w.repo, "push", "--quiet", "origin", "main");
	execFileSync("sh", ["-c", command], { cwd: own });
	const [ships, notes, asks, works] = [
		await started({ ship: "merge" }),
		await started({ ship: "merge", title: "Feed the plants" }),
		await started({ ship: "ask", title: "Prune the plants" }),
		await started({ ship: "merge", title: "Pot the plants" }),
	];
	assert.ok(existsSync(join(ships.worktreePath!, packages)));
	writeFileSync(join(notes.worktreePath!, "node_modules/dep/notes.txt"), "mine\n");
	const finish = async (ticket: Ticket, text: string) => {
		const commit = await reported(ticket, text);
		await passed(ticket, commit);
		return commit;
	};
	const settled = ({ shipped }: Ticket) =>
		shipped?.how === "merge" && shipped.worktree !== undefined && shipped.worktree.state !== "leaving";

	const commit = await finish(ships, "water daily\nsun\nsoil\n");
	const gone = await w.ticket(ships.id, settled);
	assert.ok(gone.shipped?.how === "merge");
	assert.deepEqual(gone.shipped.worktree, { state: "removed" });
	assert.equal(existsSync(ships.worktreePath!), false);
	assert.equal(w.git(w.repo, "rev-parse", ships.branch!), commit);
	assert.equal(await w.isArchived(ships.childSession!), true);
	assert.equal(gone.latestReport!.commit, commit);

	await finish(asks, "water\nsun\nsoil\nprune\n");
	await finish(notes, "water\nsun\nsoil\nfeed\n");
	const { shipped } = await w.ticket(notes.id, settled);
	assert.match(JSON.stringify(shipped), /"kept".*node_modules\/dep\/notes\.txt/);
	await w.restart();
	const listed = w.git(w.repo, "worktree", "list");
	for (const folder of [notes.worktreePath!, asks.worktreePath!, works.worktreePath!, own]) {
		assert.ok(existsSync(join(folder, packages)), folder);
		assert.ok(listed.includes(folder), folder);
	}

	const back = await w.person((board, ctx) => board.takeBack({ taskId: ships.id }, ctx));
	assert.ok(back.shipped?.how === "merge" && back.shipped.takenBack !== undefined);
	assert.deepEqual(back.shipped.worktree, { state: "removed" });
	assert.equal(w.git(w.repo, "rev-parse", ships.branch!), commit);
});

for (const withCommit of [true, false])
	it(`counts a verdict for the report it read alone, ${withCommit ? "also where a newer one has the same commit" : "also for work without a commit"}`, async () => {
		const { id: taskId, childSession, worktreePath, attempts } = await started({ ship: "merge" });
		await w.person((board, ctx) => board.open({}, ctx));
		const main = onRemote("rev-parse", "main");
		const commit = withCommit ? w.save(worktreePath!, "care.txt", "water daily\n") : null;
		const send = (outcome: string, command: string) => {
			const report = {
				taskId,
				attemptId: attempts.at(-1)!.id,
				status: "done",
				outcome,
				...(commit === null ? {} : { commit }),
				checks: [{ command, result: "passed" }],
			} satisfies ReportTask;
			return w.agent(childSession!, (board, ctx) => board.report(report, ctx));
		};
		const read = async () => {
			const { latestReport } = await w.ticket(taskId, () => true);
			return { revision: latestReport!.revision!, commit: latestReport!.commit ?? null };
		};
		const review = (seen: Awaited<ReturnType<typeof read>>, pass = true) =>
			w.asChief((board, ctx) => board.review({ taskId, ...seen, pass }, ctx));
		const isUntouched = async (outcome: string) => {
			const { workState, review, shipped, latestReport, history } = await w.ticket(taskId, () => true);
			assert.deepEqual(
				[workState, review, shipped, latestReport?.outcome],
				["ready", undefined, undefined, outcome],
			);
			assert.equal(history!.at(-1)!.kind, "reported");
			assert.equal(onRemote("rev-parse", "main"), main);
		};

		await send("A", "npm test");
		const a = await read();
		await send("B", "npm run check");
		const b = await read();
		assert.deepEqual([a.commit, b.commit], [commit, commit]);
		for (const pass of [true, false]) await assert.rejects(review(a, pass), refusal("errorOtherReport"));
		const none = { revision: null, commit } as never;
		await assert.rejects(review(none), refusal("errorOtherReport"), "a verdict that names no report");
		await isUntouched("B");

		// The next report comes in while the verdict on B is under way.
		const upload = w.holdUpload("review");
		const late = assert.rejects(review(b), refusal("errorOtherReport"));
		await upload.begun();
		await send("C", "npm run lint");
		upload.goOn();
		await late;
		await isUntouched("C");

		await review(await read());
		const { shipped, review: verdict } = await w.ticket(taskId, ({ workState }) => workState === "resolved");
		assert.partialDeepStrictEqual(verdict, { pass: true, commit });
		assert.equal(shipped!.how, commit === null ? "none" : "merge");
		assert.equal(onRemote("rev-parse", "main") === main, commit === null);
	});

it("holds work up on required checks alone, also of an earlier report, and links each rerun to what it replaced", async () => {
	const ticket = await started({ ship: "ask" });
	const { id: taskId } = ticket;
	const { session: chief } = await w.person((board, ctx) => board.open({}, ctx));
	const again = () => w.asChief((board, ctx) => board.returnForFixes({ taskId, note: "Run it again." }, ctx));
	const now = () => w.ticket(taskId, () => true);

	const failed = await reported(ticket, "one\n", [
		{ command: "npm test", result: "failed", detail: "An old fixture" },
		{ command: "live check", result: "skipped", purpose: "optional", detail: "Nobody signed in" },
		{ command: "compare sizes", result: "failed", purpose: "informational", detail: "2 kB more" },
	]);
	await assert.rejects(passed(ticket, failed), refusal("errorChecks"));
	const news = (await w.heard(chief, "Keeps it from passing review")).at(-1)!;
	assert.match(news, /Keeps it from passing review: npm test failed \(An old fixture\)/);

	// Leaving it out settles nothing, nor does a lesser check in its place.
	await again();
	const without = await reported(ticket, "two\n", [
		{ command: "npm run check", result: "passed" },
		{ command: "npm test", result: "passed", purpose: "informational" },
	]);
	await assert.rejects(passed(ticket, without), refusal("errorChecks"));
	await again();
	for (const [check, why] of [
		[{ command: "npm test -- one", result: "passed", purpose: "optional", rerunOf: "npm test" }, /is required/],
		[{ command: "npm test -- one", result: "passed", rerunOf: "npm tset" }, /names no check/],
	] as const)
		await assert.rejects(reported(ticket, `${check.rerunOf}\n`, [check]), why);
	assert.equal((await now()).workState, "working");

	const rerun = await reported(ticket, "three\n", [
		{ command: "npm run check", result: "failed" },
		{ command: "npm run check", result: "passed", rerunOf: "npm run check" },
		{ command: "npm test -- new-fixture", result: "skipped", rerunOf: "npm test" },
	]);
	await assert.rejects(passed(ticket, rerun), refusal("errorChecks"));
	await again();
	const fixed = [{ command: "npm test -- new-fixture", result: "passed", rerunOf: "npm test" }] as const;
	const good = await reported(ticket, "four\n", fixed, [{ command: "npm run check", why: "Only a fixture changed" }]);
	await passed(ticket, good);
	const { review, earlierChecks = [], latestReport } = await now();
	assert.equal(review?.pass, true);
	const all = [...earlierChecks, ...latestReport!.checks!];
	const replacing = (id?: string) => {
		const by = all.find((each) => each.id === id);
		return by && `${by.command} ${by.result}`;
	};
	assert.deepEqual(
		all.map(({ command, result, commit, supersededBy }) => [command, result, commit, replacing(supersededBy)]),
		[
			["npm test", "failed", failed, "npm test -- new-fixture skipped"],
			["live check", "skipped", failed, undefined],
			["compare sizes", "failed", failed, undefined],
			["npm run check", "passed", without, "npm run check failed"],
			["npm test", "passed", without, undefined],
			["npm run check", "failed", rerun, "npm run check passed"],
			["npm run check", "passed", rerun, undefined],
			["npm test -- new-fixture", "skipped", rerun, "npm test -- new-fixture passed"],
			["npm test -- new-fixture", "passed", good, undefined],
		],
	);
});

it("refuses a commit without a required check, and keeps an earlier attempt's checks without holding on to them", async () => {
	const ticket = await started({ ship: "ask" });
	const { id: taskId } = ticket;
	const again = () => w.asChief((board, ctx) => board.returnForFixes({ taskId, note: "Run the checks." }, ctx));
	for (const checks of [[], [{ command: "live check", result: "passed", purpose: "optional" }]] as const) {
		const commit = await reported(ticket, `${checks.length}\n`, checks);
		await assert.rejects(passed(ticket, commit), refusal("errorChecks"));
		await again();
	}
	const { childSession, attempts } = await w.ticket(taskId, isAtWork);
	const gaveUp = { taskId, attemptId: attempts.at(-1)!.id, status: "failed", outcome: "It hangs." } as const;
	const checks = [{ command: "slow test", result: "failed" }] as const;
	await w.agent(childSession!, (board, ctx) => board.report({ ...gaveUp, checks: [...checks] }, ctx));
	await w.person((board, ctx) => board.startQueued({ taskId }, ctx));
	const commit = await reported(ticket, "new\n");
	await passed(ticket, commit);
	const { review, earlierChecks } = await w.ticket(taskId, () => true);
	assert.equal(review?.pass, true);
	assert.partialDeepStrictEqual(earlierChecks?.at(-1), { command: "slow test", result: "failed" });
});

it("takes one run for one required check, and only of the same attempt", async () => {
	const ticket = await started({ ship: "ask" });
	const { id: taskId } = ticket;
	const again = () => w.asChief((board, ctx) => board.returnForFixes({ taskId, note: "Run them again." }, ctx));
	const linked = async () => {
		const { earlierChecks = [], latestReport } = await w.ticket(taskId, () => true);
		const all = [...earlierChecks, ...(latestReport?.checks ?? [])];
		assert.equal(new Set(all.map(({ id }) => id)).size, all.length);
		return all.map(({ command, result, supersededBy }) => [
			command,
			result,
			all.findIndex(({ id }) => id === supersededBy),
		]);
	};
	const failing = ["A", "B"].map((command) => ({ command, result: "failed" }) as const);
	await reported(ticket, "one\n", failing);
	await again();
	const one = await reported(ticket, "two\n", [{ command: "B", result: "passed", rerunOf: "A" }]);
	await assert.rejects(
		passed(ticket, one),
		(error) => refusal("errorChecks")(error) && /B failed/.test(String(error)),
	);
	assert.deepEqual(await linked(), [
		["A", "failed", 2],
		["B", "failed", -1],
		["B", "passed", -1],
	]);
	await again();
	const both = await reported(ticket, "three\n", [
		{ command: "B", result: "passed", rerunOf: "A" },
		{ command: "B", result: "passed" },
	]);
	await passed(ticket, both);
	assert.deepEqual(await linked(), [
		["A", "failed", 2],
		["B", "failed", 4],
		["B", "passed", 3],
		["B", "passed", -1],
		["B", "passed", -1],
	]);
	await again();
	const { attempts, childSession } = await w.ticket(taskId, isAtWork);
	const gaveUp = { taskId, attemptId: attempts.at(-1)!.id, status: "failed", outcome: "It hangs." } as const;
	await w.agent(childSession!, (board, ctx) => board.report({ ...gaveUp, checks: failing }, ctx));
	const before = await linked();

	await w.person((board, ctx) => board.startQueued({ taskId }, ctx));
	await assert.rejects(
		reported(ticket, "four\n", [{ command: "C", result: "passed", rerunOf: "A" }]),
		/names no check/,
	);
	const commit = await reported(ticket, "five\n", [{ command: "A", result: "passed" }]);
	await passed(ticket, commit);
	assert.deepEqual(await linked(), [...before, ["A", "passed", -1]]);
});

it("passes a code change only with a review of the very commit, and asks none of read-only work", async () => {
	const REVIEW = { command: REVIEW_CHECK, result: "passed" } as const;
	const TEST = PASSED[0]!;
	await w.close();
	w = await world({ reviews: true });
	await w.person((board, ctx) => board.setRules({ threads: 4 }, ctx));
	const asked = join(w.base, "reviewer.json");
	const lead = await w.model(
		"Lead",
		// Whatever wakes it, it starts the one the test asks for; a second of that name is refused.
		Array.from({ length: 80 }, (_, at) =>
			at % 2 === 0
				? callAnswer("codemode", {
						code: `return tools.pi__subagents__tools__spawn(JSON.parse(await tools.bash({ command: "cat ${asked}" }).then(({ output }) => output)));`,
					})
				: "It reads.",
		),
	);
	const [ticket, orchestrating, read] = await Promise.all([
		started({ ship: "ask", model: lead }),
		started({ orchestrate: true, ship: "ask" }),
		started({ useWorktree: false }),
	]);
	const { id: taskId, childSession, worktreePath } = ticket!;
	let [{ id: attemptId }] = ticket!.attempts as [Ticket["attempts"][number]];
	const instructions = async ({ id }: Ticket) => {
		const board = await w.board();
		return threadInstructions(board.tasks[id]!, board);
	};
	const save = (text: string) => w.save(worktreePath!, "care.txt", text);
	const report = (commit: string, checks: readonly ReportedCheck[], stillApplies: readonly StillApplies[] = []) =>
		w.agent(childSession!, (board, ctx) =>
			board.report(
				{
					...{ taskId, attemptId, status: "done", outcome: "Done.", commit },
					checks: checks.map((each) => ({ ...each })),
					stillApplies: stillApplies.map((each) => ({ ...each })),
				},
				ctx,
			),
		);
	const again = () => w.asChief((board, ctx) => board.returnForFixes({ taskId, note: "Have it reviewed." }, ctx));
	const refused = async (
		commit: string,
		why: RegExp,
		checks: readonly ReportedCheck[],
		stillApplies?: readonly StillApplies[],
	) => {
		await report(commit, checks, stillApplies);
		await assert.rejects(passed(ticket!, commit), why);
		await again();
	};
	/** Has a subagent `name` of the thread say `answer`. */
	const answers = async (name: string, answer: string) => {
		writeFileSync(asked, JSON.stringify({ name, task: "Review it.", model: await w.model(name, [answer]) }));
		await w.person((board, ctx) => board.sendToChild({ taskId, text: `Start ${name}.` }, ctx));
		const shows = (isDone: (row: SubagentRow) => boolean) =>
			w.person(async (_board, ctx) => {
				const { subagents } = await agentOf(childSession!, ctx);
				await until(
					subagents!,
					({ rows }) => rows.some((row) => row.name === name && isDone(row)),
					within(30_000, ctx),
				);
			});
		await shows(() => true);
		await w.heard(childSession!, answer.split("\n")[0]!, "assistant", name);
		await shows(({ run }) => run.kind === "idle");
	};
	const verdictOn = (commit: string) => `VERDICT: APPROVE, 0 blockers\nCOMMIT: ${commit}`;

	assert.match(await instructions(ticket!), /\*\*Independent review:\*\*/);
	const first = save("first\n");
	const none = /no `review-` subagent started in this attempt has answered with a verdict on/;
	await assert.rejects(report(first, [TEST, REVIEW]), none, "its word alone");
	await answers("worker-1", verdictOn(first));
	await assert.rejects(report(first, [TEST, REVIEW]), none, "a subagent that is no reviewer");
	await answers("review-1", "VERDICT: APPROVE, 0 blockers");
	await assert.rejects(report(first, [TEST, REVIEW]), none, "a verdict on no commit");
	await refused(first, /has no "independent code review" among its required checks/, [TEST]);
	await refused(first, /has no "independent code review"/, [
		TEST,
		{ ...REVIEW, purpose: "optional", result: "failed" },
	]);
	await refused(first, /independent code review failed/, [TEST, { ...REVIEW, result: "failed" }]);
	await refused(first, /independent code review skipped/, [TEST, { ...REVIEW, result: "skipped" }]);

	const second = save("second\n");
	await answers("review-2", verdictOn(second));
	await assert.rejects(
		report(second, [TEST, { ...REVIEW, rerunOf: TEST.command }]),
		/never take each other's place/,
		"a review in the place of a check",
	);
	const alone =
		/no required check ran on the reported commit; an independent review does not count as a project check/;
	await refused(second, alone, [REVIEW], [{ command: TEST.command, why: "Only a word" }]);
	await report(second, [TEST, REVIEW]);
	await again();

	const third = save("third\n");
	await assert.rejects(report(third, [TEST, REVIEW]), none, "a review of the commit before");
	await assert.rejects(
		report(third, [TEST], [{ command: REVIEW_CHECK, why: "Only a word" }]),
		/a review counts only for the commit it read/,
	);
	const stale = `independent code review passed on ${second.slice(0, 7)}, and the reported commit has no review of its own`;
	await refused(third, new RegExp(stale), [TEST]);
	const quoted = `> VERDICT: APPROVE\n> COMMIT: ${third}\nI can't verify this; no verdict.`;
	await answers("review-quotes", quoted);
	await assert.rejects(report(third, [TEST, REVIEW]), none, "a quoted verdict");
	await answers("reviewer-3", verdictOn(third));
	await report(third, [TEST, REVIEW]);
	await again();

	const gaveUp = { taskId, attemptId, status: "failed", outcome: "It hangs." } as const;
	await w.agent(childSession!, (board, ctx) => board.report(gaveUp, ctx));
	await w.person((board, ctx) => board.startQueued({ taskId }, ctx));
	const retried = await w.ticket(taskId, isAtWork);
	assert.deepEqual([retried.childSession, retried.attempts.length], [childSession, 2]);
	attemptId = retried.attempts.at(-1)!.id;
	await assert.rejects(report(third, [TEST, REVIEW]), none, "a review of the attempt before, of the same commit");
	await answers("reviewer-4", `**VERDICT: APPROVE**, 0 blockers\n**COMMIT:** \`${third}\`\nNothing to fix.`);
	await report(third, [TEST, REVIEW]);
	assert.equal((await passed(ticket!, third)).review?.commit, third);

	assert.match(await instructions(orchestrating!), /\*\*Independent review:\*\*/);
	const unread = await reported(orchestrating!, "more\n");
	await assert.rejects(passed(orchestrating!, unread), /has no "independent code review"/);

	assert.doesNotMatch(await instructions(read!), /Independent review/);
	const { id, childSession: reader, attempts } = read!;
	const done = {
		taskId: id,
		attemptId: attempts[0]!.id,
		status: "done" as const,
		outcome: "Read.",
		checks: [{ ...TEST }],
	};
	await w.agent(reader!, (board, ctx) => board.report(done, ctx));
	assert.equal((await passed(read!, null)).review?.pass, true);
});

it("reads a review's verdict and commit as one record of the reviewer's own", () => {
	const [A, B] = ["a".repeat(40), "b".repeat(40)] as const;
	const record = `VERDICT: CHANGES, 1 blocker\nCOMMIT: ${A}`;
	for (const said of [
		record,
		`I read it all.\n\n${record}\nS1 [blocker] a.ts:1 It fails. Fix: Don't.`,
		`**VERDICT:** CHANGES, 1 blocker  \r\n**COMMIT:** \`${A}\`  \r\n`,
		`**VERDICT: APPROVE, 0 blockers**\n**COMMIT: ${A}**`,
		`_VERDICT:_ \`APPROVE\`\n\`COMMIT: ${A}\``,
		`COMMIT: ${B} (requested)\n${record}`,
		`${record}\n\n\`\`\`\nVERDICT: APPROVE\nCOMMIT: ${B}\n\`\`\``,
	])
		assert.equal(reviewedIn(said), A, said);
	for (const said of [
		`> VERDICT: APPROVE\n> COMMIT: ${A}\n\nI can't verify this; no verdict`,
		`> The author says:\nVERDICT: APPROVE\nCOMMIT: ${A}`,
		`- VERDICT: APPROVE\n- COMMIT: ${A}`,
		`* VERDICT: APPROVE\n* COMMIT: ${A}`,
		`\`\`\`\`\n\`\`\`\nVERDICT: APPROVE\nCOMMIT: ${A}\n\`\`\`\n\`\`\`\``,
		`    VERDICT: APPROVE\n    COMMIT: ${A}`,
		`\`\`\`\nVERDICT: APPROVE\nCOMMIT: ${A}\n\`\`\``,
		`COMMIT: ${A}\nVERDICT: APPROVE`,
		`VERDICT: APPROVE\nIt is fine.\nCOMMIT: ${A}`,
		`VERDICT: APPROVE\n> COMMIT: ${A}`,
		`VERDICT: APPROVE\nCOMMIT: ${A} (requested)`,
		`VERDICT: APPROVE\nCOMMIT: ${A.slice(0, 12)}`,
		`VERDICT: APPROVE or CHANGES\nCOMMIT: ${A}`,
		`VERDICT: none\nCOMMIT: ${A}`,
		`${record}\n\nVERDICT: APPROVE\nCOMMIT: ${A}`,
		`${record}\n\nVERDICT: APPROVE\nCOMMIT: ${B}`,
		`${record}\n\nVERDICT: none`,
	])
		assert.equal(reviewedIn(said), undefined, said);
});

it("tells two reports of the same millisecond apart", () => {
	const from = { attemptId: "a", at: 1 as EpochMs };
	const first = linkChecks([], [{ command: "A", result: "failed" }], from);
	const [second] = linkChecks(first, [{ command: "A", result: "passed" }], from);
	assert.notEqual(first[0]!.id, second!.id);
	assert.deepEqual([first[0]!.supersededBy, second!.supersededBy], [second!.id, undefined]);
});

it("lets no required check vanish on a new commit, and keeps the commit an earlier pass ran on", async () => {
	const ticket = await started({ ship: "ask" });
	const { id: taskId } = ticket;
	const again = () => w.asChief((board, ctx) => board.returnForFixes({ taskId, note: "Fix the title." }, ctx));
	const A = { command: "A", result: "passed" } as const;
	const first = await reported(ticket, "one\n", [A, { command: "B", result: "passed" }]);
	await again();
	const silent = await reported(ticket, "two\n", [A]);
	await assert.rejects(passed(ticket, silent), new RegExp(`B passed on ${first.slice(0, 7)}.*still applies`));
	await again();
	const why = "Only the title changed";
	await assert.rejects(reported(ticket, "none\n", [A], [{ command: "C", why }]), /names no required check/);
	const unrun = await reported(
		ticket,
		"three\n",
		[],
		["A", "B"].map((command) => ({ command, why })),
	);
	await assert.rejects(passed(ticket, unrun), /no required check ran/);
	await again();
	const commit = await reported(ticket, "four\n", [A], [{ command: "B", why }]);
	await passed(ticket, commit);
	const { review, earlierChecks = [] } = await w.ticket(taskId, () => true);
	assert.equal(review?.pass, true);
	const kept = earlierChecks.filter(({ command }) => command === "B");
	assert.equal(kept.length, 1, "a word that it applies is no run");
	assert.partialDeepStrictEqual(kept[0], { commit: first, applies: [{ commit: unrun }, { commit, why }] });
	assert.equal(kept[0]!.supersededBy, undefined);
});

it("carries no earlier pass to a commit when it does not say which commit it ran on", async () => {
	const ticket = await started({ ship: "ask" });
	const { id: taskId, childSession, attempts } = ticket;
	const again = () => w.asChief((board, ctx) => board.returnForFixes({ taskId, note: "Commit it." }, ctx));
	const loose = { taskId, attemptId: attempts.at(-1)!.id, status: "done", outcome: "Looks right." } as const;
	const [A, B] = (["A", "B"] as const).map((command) => ({ command, result: "passed" }) as const);
	await w.agent(childSession!, (board, ctx) => board.report({ ...loose, checks: [B!] }, ctx));
	await again();
	const claim = [{ command: "B", why: "Nothing changed" }];
	await assert.rejects(reported(ticket, "one\n", [A!], claim), /"B" passed without a commit/);
	const silent = await reported(ticket, "two\n", [A!]);
	await assert.rejects(passed(ticket, silent), /B passed without a commit/);
	await again();
	const commit = await reported(ticket, "three\n", [A!, B!]);
	await passed(ticket, commit);
	assert.equal((await w.ticket(taskId, () => true)).review?.pass, true);
});

it("merges once when Pi stops while it ships", async () => {
	const ticket = await started({ ship: "merge" });
	const commit = await reported(ticket, "water daily\n");
	const asked = join(w.base, "asked");
	w.beforePush(`echo x >> ${asked}\nsleep 3`);
	await w.person((board, ctx) => board.open({}, ctx));
	await passed(ticket, commit);
	await w.exists(asked);
	assert.equal((await w.ticket(ticket.id, () => true)).workState, "shipping");
	await w.restart();
	const { shipped } = await w.ticket(ticket.id, ({ workState }) => workState !== "shipping");
	assert.ok(shipped?.how === "merge");
	assert.equal(onRemote("rev-parse", "main"), shipped.commit);
	assert.equal(onRemote("rev-list", "--count", "main"), "2");
});

it("has a thread resolve a conflict before Chief reviews its work, and stops one that comes after the review", async () => {
	const [first, second, waiting] = await Promise.all(
		["Water", "Feed", "Prune"].map((title) => started({ title, ship: title === "Water" ? "merge" : "ask" })),
	);
	const session = (await w.person((board, ctx) => board.open({}, ctx))).session;
	// It is ready and clean when the first one merges.
	await reported(waiting!, "prune\n");
	assert.equal((await w.ticket(waiting!.id, isChecked)).mergeCheck?.result, "clean");
	await passed(first!, await reported(first!, "water daily\n"));
	await w.ticket(first!.id, ({ workState }) => workState === "resolved");
	const again = await w.ticket(waiting!.id, isAtWork);
	assert.deepEqual([again.review, again.history?.at(-1)?.kind], [undefined, "conflict"]);

	const { id: taskId, childSession, worktreePath } = second!;
	const landed = onRemote("rev-parse", "main");
	const clashes = await reported(second!, "feed weekly\n");
	const back = await w.ticket(taskId, isAtWork);
	assert.deepEqual(
		back.history?.map(({ kind }) => kind),
		["started", "reported", "conflict"],
	);
	assert.equal(onRemote("rev-parse", "main"), landed);
	const told = (await w.heard(childSession!, "care.txt")).at(-1)!;
	assert.match(told, /not reviewed yet.*care\.txt.*report it/s);
	await assert.rejects(passed(second!, clashes), refusal("errorNotReady"));

	const resolve = () => {
		w.git(worktreePath!, "fetch", "--quiet");
		w.git(worktreePath!, "merge", "--quiet", "-X", "ours", "origin/main");
	};
	resolve();
	const commit = await reported(second!, "water daily, feed weekly\n");
	const { mergeCheck } = await w.ticket(taskId, isChecked);
	assert.partialDeepStrictEqual(mergeCheck, { result: "clean", base: "main", tip: onRemote("rev-parse", "main") });
	const news = (await w.heard(session, commit)).filter((text) => text.includes(taskId));
	assert.equal(news.length, 1, "Chief hears only of the work that merges");
	assert.match(news[0]!, /Merge check: merges into main/);
	assert.ok(!news[0]!.includes(clashes));
	await assert.rejects(passed(second!, clashes), refusal("errorOtherCommit"));
	assert.equal((await passed(second!, commit)).review?.commit, commit);

	// The base moves once more, after the review.
	w.git(w.other, "pull", "--quiet");
	const theirs = w.save(w.other, "care.txt", "never water\n");
	w.git(w.other, "push", "--quiet", "origin", "main");
	await w.person((board, ctx) => board.accept({ taskId }, ctx));
	const stopped = await w.ticket(taskId, isAtWork);
	assert.deepEqual([stopped.review, stopped.mergeCheck, stopped.shipped], [undefined, undefined, undefined]);
	assert.equal(onRemote("rev-parse", "main"), theirs);
	await w.heard(childSession!, "Your work passed review, but it can't merge");

	resolve();
	const last = await reported(second!, "water, feed\n");
	assert.equal((await w.ticket(taskId, isChecked)).workState, "ready", "a yes ships nothing without a new review");
	await passed(second!, last);
	const { shipped } = await w.ticket(taskId, ({ workState }) => workState === "resolved");
	assert.ok(shipped?.how === "merge");
	assert.equal(onRemote("show", "main:care.txt"), "water, feed");
});

describe("a merge that changes in the base's own checkout keep out", () => {
	const DIRTY = "water, half written\n";
	/** A reviewed ticket whose merge is kept out by changes that nobody committed, in a project without a remote. */
	async function blocked(
		options: Parameters<typeof world>[0] = {},
		{ base = "main", isRead = true, turns = false, hook = false } = {},
	) {
		await w.close();
		w = await world({ blockedMs: 300, ...options });
		w.git(w.repo, "remote", "remove", "origin");
		w.git(w.repo, "branch", "-m", base);
		w.save(w.repo, "notes.txt", "one\n");
		const gardener = await w.session("Gardener");
		await w.person((board, ctx) => board.setRules({ threads: 1 }, ctx));
		const ticket = await started({ ship: "merge" });
		if (!isRead) w.git(w.repo, "remote", "add", "origin", join(w.base, "nowhere.git"));
		const commit = await reported(ticket, "water daily\n");
		const { mergeCheck } = await w.ticket(ticket.id, isChecked);
		assert.equal(mergeCheck!.result, isRead ? "clean" : "unknown");
		if (!isRead) w.git(w.repo, "remote", "remove", "origin");
		if (turns) w.git(w.repo, "switch", "--quiet", "-c", "side");
		if (hook)
			writeFileSync(
				join(w.repo, ".git/hooks/pre-receive"),
				`#!/bin/sh\necho x >> '${join(w.base, "calls")}'\nexit 1\n`,
				{ mode: 0o755 },
			);
		else {
			writeFileSync(join(w.repo, "care.txt"), DIRTY);
			writeFileSync(join(w.repo, "notes.txt"), "two\n");
		}
		const head = w.git(w.repo, "rev-parse", base);
		await passed(ticket, commit);
		return { id: ticket.id, thread: ticket.childSession!, worktree: ticket.worktreePath!, commit, gardener, head };
	}
	const isFound = ({ shipProblem }: Ticket) => shipProblem?.blockedBy !== undefined;
	const isShippedNow = ({ workState }: Ticket) => workState === "resolved";
	/** How often the ticket's work is on the base. */
	const landings = (id: string) =>
		w.git(w.repo, "log", "--format=%H", `--grep=Ticket: ${id}`, "main").split("\n").filter(Boolean);
	const toldOf = async (words: string) =>
		(await w.heard(await w.chief(), words)).filter((text) => text.includes(words)).length;

	it("is Chief's to look into, takes no thread's place, and lands once when they are gone, also past a restart", async () => {
		const { id, commit, gardener, head, worktree } = await blocked();
		const found = await w.ticket(id, isFound);
		assert.equal(w.git(worktree, "status", "--short"), "", "its own worktree is clean");
		assert.deepEqual(found.shipProblem, {
			reason: "base-in-use",
			said: found.shipProblem!.said,
			blockedBy: {
				...{ path: w.repo, base: "main", count: 1, overlapping: 1 },
				...{ overlaps: ["care.txt"], others: [] },
			},
			sessions: [{ session: gardener, name: "Gardener", busy: false }],
		});
		assert.deepEqual([found.workState, found.condition], ["ready", { kind: "waiting", on: "chief" }]);
		assert.equal((await w.lead(() => true)).waiting, 0, "nothing asks the person");
		const [news] = (await w.heard(await w.chief(), "waits to merge")).filter((text) =>
			text.includes("waits to merge"),
		);
		assert.ok(!news!.includes("notes.txt"), "a file that the ticket leaves alone is in nobody's way");
		for (const words of [w.repo, "care.txt", "Gardener", gardener, "The person was not asked"])
			assert.ok(news!.includes(words), words);
		await started({ title: "Next" });

		// Their work goes on, and nobody is woken for it.
		w.git(w.repo, "add", "care.txt");
		await w.restart();
		await sleep(1_500, context);
		assert.deepEqual([w.git(w.repo, "rev-parse", "main"), landings(id)], [head, []]);
		assert.equal(readFileSync(join(w.repo, "care.txt"), "utf8"), DIRTY);
		assert.equal(w.git(w.repo, "status", "--short"), "M  care.txt\n M notes.txt");
		assert.equal(await toldOf("waits to merge"), 1);

		// The base is another one than at the review, and then only a bisect is in the way.
		const theirs = w.git(w.repo, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "Theirs");
		w.git(w.repo, "update-ref", "refs/heads/main", theirs);
		w.git(w.repo, "bisect", "start");
		w.git(w.repo, "switch", "--quiet", "--detach");
		w.git(w.repo, "restore", "--staged", "--worktree", "care.txt");
		const later = await w.ticket(id, ({ shipProblem }) => shipProblem?.blockedBy?.count === 0);
		assert.equal(later.updatedAt, found.updatedAt);
		w.git(w.repo, "bisect", "reset");
		const { shipped, shipProblem, history } = await w.ticket(id, isShippedNow);
		assert.ok(shipped?.how === "merge");
		assert.equal(shipProblem, undefined);
		assert.deepEqual(landings(id), [shipped.commit]);
		assert.equal(w.git(w.repo, "rev-parse", "main^"), theirs);
		assert.equal(w.git(w.repo, "status", "--short"), "M notes.txt", "their other change is still theirs");
		assert.deepEqual(
			["care.txt", "notes.txt"].map((file) => readFileSync(join(w.repo, file), "utf8")),
			["water daily\n", "two\n"],
		);
		assert.equal(history!.filter(({ kind }) => kind === "refused").length, 1, "it was tried only when it could work");
		assert.equal(await toldOf("Shipped: "), 1);
		await w.restart();
		await sleep(1_000, context);
		assert.equal(landings(id).length, 1);
		assert.equal(w.git(w.repo, "log", "-1", "--format=%B").includes(commit), true);
		assert.deepEqual(w.errors(), []);
	});

	it("asks the person only what Chief asks, and gives a new conflict to the thread", async () => {
		const { id, thread, gardener } = await blocked();
		await w.ticket(id, isFound);
		const question = "Nobody knows the half-written care plan in the project folder. Should it stay?";
		const asks = { taskId: id, question };
		await assert.rejects(
			w.agent(gardener, (board, ctx) => board.askAboutMerge(asks, ctx)),
			(error) => isChordError(error, "forbidden"),
		);
		await w.asChief((board, ctx) => board.askAboutMerge(asks, ctx));
		assert.equal((await w.lead(({ waiting }) => waiting === 1)).waiting, 1);
		await assert.rejects(
			w.asChief((board, ctx) => board.askAboutMerge(asks, ctx)),
			refusal("errorAsked"),
		);
		await assert.rejects(
			w.asChief((board, ctx) => board.shipAs({ taskId: id, how: "merge" }, ctx)),
			refusal("errorNotReady"),
		);
		await w.person((board, ctx) => board.askAboutMerge({ taskId: id, question: null }, ctx));
		await w.lead(({ waiting }) => waiting === 0);
		await sleep(1_000, context);
		const settled = await w.ticket(id, () => true);
		assert.ok(isFound(settled) && settled.shipProblem!.decision === undefined, "it waits on");
		assert.equal(await toldOf("waits to merge"), 1, "and nobody hears of the same changes again");
		await w.asChief((board, ctx) => board.askAboutMerge(asks, ctx));
		await sleep(1_000, context);
		const asked = await w.ticket(id, () => true);
		assert.deepEqual([asked.shipProblem?.decision, asked.condition], [question, { kind: "waiting", on: "person" }]);
		assert.equal(readFileSync(join(w.repo, "care.txt"), "utf8"), DIRTY);

		w.git(w.repo, "commit", "--quiet", "-m", "My care plan", "care.txt");
		const back = await w.ticket(id, isAtWork);
		assert.deepEqual([back.shipProblem, back.review], [undefined, undefined]);
		await w.heard(thread, "Your work passed review, but it can't merge");
		await w.lead(({ waiting }) => waiting === 0);
		assert.equal(w.git(w.repo, "show", "main:care.txt"), DIRTY.trim());
		assert.equal(w.git(w.repo, "status", "--short"), "M notes.txt");
		await assert.rejects(
			w.asChief((board, ctx) => board.askAboutMerge(asks, ctx)),
			refusal("errorNotReady"),
		);
	});

	it("lands on the branch it was reviewed for, also when the project's folder went to another one", async () => {
		const { id, head } = await blocked({}, { base: "trunk" });
		await w.ticket(id, isFound);
		w.git(w.repo, "switch", "--quiet", "-c", "side");
		const { shipped } = await w.ticket(id, isShippedNow);
		assert.ok(shipped?.how === "merge" && shipped.base === "trunk", JSON.stringify(shipped));
		assert.equal(w.git(w.repo, "show", "trunk:care.txt"), "water daily");
		assert.deepEqual(
			[w.git(w.repo, "rev-parse", "side"), w.git(w.repo, "status", "--short")],
			[head, "M care.txt\n M notes.txt"],
		);
		assert.equal(readFileSync(join(w.repo, "care.txt"), "utf8"), DIRTY);
	});

	it("never goes to a remote that came up meanwhile, and says so once the wait can't end", async () => {
		const { id, head } = await blocked();
		await w.ticket(id, isFound);
		w.git(w.repo, "remote", "add", "origin", w.remote);
		const before = onRemote("rev-parse", "main");
		const over = await w.ticket(id, ({ shipProblem }) => shipProblem?.reason === "failed");
		assert.match(over.shipProblem!.said, /has a remote now/);
		assert.deepEqual([over.shipProblem!.blockedBy, over.landsOn], [undefined, "main"]);
		await w.heard(await w.chief(), "could not ship");
		await w.lead(({ waiting }) => waiting === 1);
		await sleep(1_000, context);
		assert.deepEqual([onRemote("rev-parse", "main"), w.git(w.repo, "rev-parse", "main")], [before, head]);
		assert.equal(await toldOf("could not ship"), 1);
		assert.equal(readFileSync(join(w.repo, "care.txt"), "utf8"), DIRTY);
	});

	it("is no wait where git refuses for another reason: the person hears at once", async () => {
		const hook = join(w.repo, ".git/hooks/reference-transaction");
		w.git(w.repo, "remote", "remove", "origin");
		writeFileSync(hook, '#!/bin/sh\n[ "$1" = prepared ] && grep -q refs/heads/main && exit 1\nexit 0\n', {
			mode: 0o755,
		});
		const ticket = await started({ ship: "merge" });
		await passed(ticket, await reported(ticket, "water daily\n"));
		const stuck = await w.ticket(
			ticket.id,
			({ condition }) => condition?.kind === "waiting" && condition.on === "person",
		);
		assert.deepEqual([stuck.shipProblem!.reason, stuck.condition], ["failed", { kind: "waiting", on: "person" }]);
		await w.heard(await w.chief(), "could not ship");
	});

	const SHIPPED = "ad94a1265076ca4725f384cb73e57574c8ea9b69";
	const [last, lastGit] = [earlierChief(SHIPPED), earlierChief(SHIPPED, "gd-git")];
	const lastOrchestrate = earlierChief(SHIPPED, "orchestrate");
	/** `blocked` in an installation as it was before this could wait; `upgrade` updates it. */
	async function blockedBefore(how: Parameters<typeof blocked>[1] = {}) {
		const [from, fromGit, fromOrchestrate] = [last!(), lastGit!(), lastOrchestrate!()];
		try {
			return await blocked({ from, fromGit, fromOrchestrate }, how);
		} finally {
			for (const folder of [from, fromGit, fromOrchestrate]) rmSync(folder, { recursive: true });
		}
	}
	it("goes on by itself where the last Chief had put it before the person", { skip: !last }, async () => {
		const { id } = await blockedBefore();
		const old = await w.ticket(id, ({ condition }) => condition?.kind === "waiting" && condition.on === "person");
		assert.deepEqual([old.shipProblem!.reason, old.condition], ["base-in-use", { kind: "waiting", on: "person" }]);
		await w.lead(({ waiting }) => waiting === 1);

		await w.upgrade();
		await w.ticket(id, isFound);
		await w.lead(({ waiting }) => waiting === 0);
		assert.equal(await toldOf("waits to merge"), 1);
		assert.equal(readFileSync(join(w.repo, "care.txt"), "utf8"), DIRTY);
		w.git(w.repo, "restore", ".");
		await w.ticket(id, isShippedNow);
		assert.equal(landings(id).length, 1);
		assert.deepEqual(w.errors(), []);
	});

	it(
		"keeps a new refusal's branch, and guesses none where the last Chief's refusal was on another one than its review",
		{ skip: !last },
		async () => {
			const now = await blocked({}, { base: "trunk", isRead: false });
			assert.equal((await w.ticket(now.id, isFound)).landsOn, "trunk");
			w.git(w.repo, "switch", "--quiet", "-c", "side");
			const { shipped } = await w.ticket(now.id, isShippedNow);
			assert.ok(shipped?.how === "merge" && shipped.base === "trunk", JSON.stringify(shipped));

			const { id, head } = await blockedBefore({ base: "trunk", turns: true });
			await w.ticket(id, ({ shipProblem }) => shipProblem !== undefined);
			w.git(w.repo, "restore", ".");
			await w.upgrade();
			const over = await w.ticket(id, ({ shipProblem }) => shipProblem?.reason === "failed");
			assert.match(over.shipProblem!.said, /can't tell that this may merge/);
			await w.heard(await w.chief(), "could not ship");
			await w.restart();
			await sleep(1_000, context);
			assert.deepEqual(
				["trunk", "side"].map((branch) => w.git(w.repo, "rev-parse", branch)),
				[head, head],
			);
		},
	);

	it("asks no hook again that the last Chief took for changes in the way", { skip: !last }, async () => {
		const { id, head } = await blockedBefore({ isRead: false, hook: true });
		const old = await w.ticket(id, ({ shipProblem }) => shipProblem !== undefined);
		assert.equal(old.shipProblem!.reason, "base-in-use");
		await w.upgrade();
		const over = await w.ticket(id, ({ shipProblem }) => shipProblem?.reason === "failed");
		assert.match(over.shipProblem!.said, /pre-receive hook declined/);
		await sleep(1_000, context);
		assert.equal(w.git(w.repo, "rev-parse", "main"), head);
		assert.equal(readFileSync(join(w.base, "calls"), "utf8"), "x\n");
	});

	it(
		"holds what the last Chief had stopped to its own branch, also where nothing is in the way any more",
		{ skip: !last },
		async () => {
			const { id } = await blockedBefore({ isRead: false });
			await w.ticket(id, ({ shipProblem }) => shipProblem !== undefined);
			w.git(w.repo, "restore", ".");
			await w.upgrade();
			assert.equal((await w.ticket(id, isShippedNow)).landsOn, "main");
			assert.equal(landings(id).length, 1);
			const told = await w.heard(await w.chief(), "Shipped: ");
			assert.ok(!told.some((text) => text.includes("waits to merge")), "nothing was left to look into");
		},
	);
});

it("tries the merge again before it tells Chief of work that waited out a hold", async () => {
	w.ageMergeChecks();
	const ticket = await started({ ship: "merge" });
	const { session } = await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.hold({ until: (Date.now() + 600_000) as EpochMs }, ctx));
	const commit = await reported(ticket, "water daily\n");
	const { mergeCheck } = await w.ticket(ticket.id, isChecked);
	assert.equal(mergeCheck?.result, "clean");
	w.save(w.other, "care.txt", "never water\n");
	w.git(w.other, "push", "--quiet", "origin", "main");
	await sleep(mergeCheck!.at + 1_600 - Date.now(), context);
	await w.person((board, ctx) => board.hold({ until: null }, ctx));
	assert.equal((await w.ticket(ticket.id, isAtWork)).history?.at(-1)?.kind, "conflict");
	await w.person((board, ctx) => board.tell({ text: "Anything new?" }, ctx));
	assert.ok(!(await w.heard(session, "Anything new?")).some((text) => text.includes(commit)));
});

it("refuses a report whose commit is a name or a short id, which other folders can read as another commit", async () => {
	const { id: taskId, childSession, worktreePath, attempts } = await started();
	const commit = w.save(worktreePath!, "care.txt", "water daily\n");
	const report = (named: string) =>
		w.agent(childSession!, (board, ctx) =>
			board.report({ taskId, attemptId: attempts.at(-1)!.id, status: "done", outcome: "Done.", commit: named }, ctx),
		);
	for (const name of ["HEAD", w.git(worktreePath!, "branch", "--show-current"), commit.slice(0, 7)])
		await assert.rejects(report(name), /full id of your commit/);
	assert.equal((await w.ticket(taskId, () => true)).latestReport, null);
	assert.equal((await report(commit)).latestReport?.commit, commit);
});

it("leaves out of a message that never reached Chief the work that was replaced or conflicts since", async () => {
	w.ageMergeChecks();
	const [replaced, clashing, kept] = await Promise.all([
		started({ title: "Replaced" }),
		started({ title: "Clashing" }),
		started({ title: "Kept", useWorktree: false }),
	]);
	const { session } = await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.hold({ until: (Date.now() + 600_000) as EpochMs }, ctx));
	const gone = [await reported(replaced, "water daily\n"), await reported(clashing, "feed weekly\n")];
	const done = { taskId: kept.id, attemptId: kept.attempts.at(-1)!.id, status: "done", outcome: "Kept." } as const;
	await w.agent(kept.childSession!, (board, ctx) => board.report(done, ctx));
	for (const { id } of [replaced, clashing]) await w.ticket(id, isChecked);
	w.stopBeforeChief();
	await w.person((board, ctx) => board.hold({ until: null }, ctx));
	const { chief } = await w.board((now) => now.chief.sending?.news.length === 3);
	for (const commit of gone) assert.ok(chief.sending!.text.includes(commit));

	w.save(w.other, "care.txt", "never water\n");
	w.git(w.other, "push", "--quiet", "origin", "main");
	w.git(replaced.worktreePath!, "fetch", "--quiet");
	w.git(replaced.worktreePath!, "merge", "--quiet", "-X", "ours", "origin/main");
	writeFileSync(join(replaced.worktreePath!, "care.txt"), "water twice\n");
	w.git(replaced.worktreePath!, "commit", "--quiet", "-am", "Water twice");
	const commit = w.git(replaced.worktreePath!, "rev-parse", "HEAD");
	const again = {
		taskId: replaced.id,
		attemptId: replaced.attempts.at(-1)!.id,
		status: "done",
		outcome: "Twice.",
	} as const;
	await w.agent(replaced.childSession!, (board, ctx) => board.report({ ...again, commit }, ctx));
	await sleep(1_600, context);

	await w.restart();
	assert.equal((await w.ticket(clashing.id, isAtWork)).history?.at(-1)?.kind, "conflict");
	await w.heard(session, commit);
	await w.board((now) => now.chief.sending === undefined && now.chief.heldTaskIds.length === 0);
	const told = await w.heard(session, 'Ready for review: \\"Kept');
	const naming = (words: string) => told.filter((text) => text.includes(words)).length;
	assert.deepEqual([naming('Ready for review: \\"Kept'), naming(commit), ...gone.map(naming)], [1, 1, 0, 0]);
	assert.equal(naming('Ready for review: \\"Clashing'), 0);
});

it("tells Chief of ready work once where Pi stops after the message arrived, also when its base moved since", async () => {
	w.ageMergeChecks();
	const ticket = await started();
	const { session } = await w.person((board, ctx) => board.open({}, ctx));
	w.stopOnceSent();
	const commit = await reported(ticket, "water daily\n");
	await w.heard(session, commit);
	w.save(w.other, "pests.txt", "aphids\n");
	w.git(w.other, "push", "--quiet", "origin", "main");
	await sleep(1_600, context);
	await w.restart();
	await w.board(({ chief }) => chief.sending === undefined && chief.heldTaskIds.length === 0);
	await w.person((board, ctx) => board.tell({ text: "Anything new?" }, ctx));
	const told = await w.heard(session, "Anything new?");
	assert.equal(told.filter((text) => text.includes('Ready for review: \\"Water the plants')).length, 1);
});

it("tells Chief that a base could not be read, and tries it again when the work ships", async () => {
	const ticket = await started({ ship: "merge" });
	const { session } = await w.person((board, ctx) => board.open({}, ctx));
	w.git(w.repo, "remote", "set-url", "origin", join(w.base, "nowhere.git"));
	const commit = await reported(ticket, "water daily\n");
	const { mergeCheck, workState, history } = await w.ticket(ticket.id, isChecked);
	assert.partialDeepStrictEqual(mergeCheck, { result: "unknown", reason: "failed" });
	assert.deepEqual([workState, history?.at(-1)?.kind], ["ready", "mergeUnknown"]);
	await w.heard(session, "Merge check: not known whether it merges");
	await passed(ticket, commit);
	assert.equal((await w.ticket(ticket.id, ({ shipProblem }) => shipProblem !== undefined)).shipped, undefined);

	w.git(w.repo, "remote", "set-url", "origin", w.remote);
	await w.person((board, ctx) => board.shipAs({ taskId: ticket.id, how: "merge" }, ctx));
	assert.equal((await w.ticket(ticket.id, ({ workState }) => workState === "resolved")).shipped?.how, "merge");
});

/** What the ticket's thread is told before each request, of itself and of the project. */
const promptOf = async (taskId: string) => {
	const board = await w.board();
	return threadInstructions(board.tasks[taskId]!, board);
};
/** Which answers it is told are in force on its ticket, in any order. */
const toldNow = async (taskId: string, answers: readonly string[]) => {
	const [, list = ""] = /Answers on this ticket so far:\*\*((?:\n {2}- .*)*)/.exec(await promptOf(taskId)) ?? [];
	const told = [...list.matchAll(/^ {2}- (.*? → .*?)(?: \(.*)?$/gm)].map(([, line]) => line);
	assert.deepEqual(told.toSorted(), answers.toSorted());
};

it("holds a design ticket until a person chooses, gives its place to another, and still asks before it ships", async () => {
	const { session: chief } = await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads: 1, ship: "ask" }, ctx));
	const ticket = await started({ title: "Redesign the list", design: { first: true, why: "Tabs or columns" } });
	const { id: taskId, childSession, worktreePath } = ticket;
	const own = childSession!;
	const [other] = await w.person((board, ctx) =>
		board.add({ tickets: [{ title: "Fix a typo", goal: "Fix it." }] }, ctx),
	);
	const attemptId = ticket.attempts.at(-1)!.id;
	const prototype = await w.widget(own);
	const options = [{ label: "Tabs" }, { label: "Columns" }];
	const ask = {
		...{ taskId, attemptId, status: "needs_decision", outcome: "Both work." },
		...{ question: "Which direction?", options, prototype },
	} as const;
	const report = (said: object) =>
		w.agent(own, (board, ctx) => board.report(JSON.parse(JSON.stringify({ ...ask, ...said })), ctx));
	const done = { status: "done", question: undefined, options: undefined, prototype: undefined };
	const asksNow = async () => (await w.ticket(taskId, () => true)).questions.at(-1)!;
	const answer = async (choice: string, customText?: string, questionId?: string) => {
		const from = { taskId, choice, questionId: questionId ?? (await asksNow()).id };
		return w.person((board, ctx) =>
			board.answerDecision({ ...from, ...(customText === undefined ? {} : { customText }) }, ctx),
		);
	};
	const settled = { first: false, why: "Columns fit" };

	await assert.rejects(report(done), refusal("errorDesignChoice"));
	await assert.rejects(report({ options: [] }), /directions/);
	assert.equal((await w.ticket(other!.id, () => true)).workState, "queued");
	await report({});
	await w.ticket(other!.id, isAtWork);

	// Nobody but a person chooses, however the ticket is asked to go on.
	await w.restart();
	const first = (await asksNow()).id;
	for (const session of [chief, own, await w.session("Another")])
		await assert.rejects(
			w.agent(session, (board, ctx) => board.answerDecision({ taskId, questionId: first, choice: "Tabs" }, ctx)),
			(error) => refusal("errorPersons")(error) || isChordError(error, "forbidden"),
		);
	await assert.rejects(report(done), refusal("errorDesignChoice"));
	for (const design of [settled, { ...settled, asked: true }])
		await assert.rejects(
			w.agent(chief, (board, ctx) => board.setTicket({ taskId, design }, ctx)),
			refusal("errorDesignChoice"),
		);
	// No other report takes the question away, and with it the choice.
	for (const said of [{ status: "blocked" }, { status: "failed" }, { question: "Which icons?" }]) {
		const { questions } = await report({ options: undefined, ...said, prototype: undefined });
		assert.partialDeepStrictEqual(questions[0], { id: first, waitsFor: "person", options, prototype, version: 1 });
		assert.equal(questions[0]!.answer, undefined);
		await assert.rejects(
			w.agent(chief, (board, ctx) => board.setTicket({ taskId, design: { ...settled, asked: true } }, ctx)),
			refusal("errorDesignChoice"),
		);
	}
	await assert.rejects(answer("Drawer", undefined, first), refusal("errorNoDirection"));
	assert.equal((await w.ticket(taskId, () => true)).workState, "needs_you");
	assert.deepEqual((await w.lead(() => true)).waiting, 1);

	// A choice is of what they saw: neither of an earlier round, nor of a prototype that changed under it.
	assert.equal((await report({})).questions.at(-1)!.id, first, "the same directions are the same question");
	await w.rewrite(own, prototype);
	await assert.rejects(answer("Tabs", undefined, first), refusal("errorPrototypeChanged"));
	await report({});
	assert.partialDeepStrictEqual(await asksNow(), { prototype, version: 2 });
	await assert.rejects(answer("Tabs", undefined, first), refusal("errorNotWaiting"));
	await assert.rejects(answer("", "Wider", first), refusal("errorNotWaiting"));

	// Words ask for another round, and what was chosen of an earlier one doesn't count for it.
	const icons = await report({ question: "Which icons?", options: undefined, prototype: undefined });
	await w.asChief((board, ctx) =>
		board.answerDecision(
			{ taskId, questionId: questionIn(icons, "Which icons?").id, choice: "", customText: "Material" },
			ctx,
		),
	);
	const LASTING = ["Which icons? → Material"];
	await toldNow(taskId, LASTING);
	const wide = await w.ticket(taskId, () => true);
	await answer("", "Wider columns", questionIn(wide, "Which direction?").id);
	await toldNow(taskId, LASTING);
	const WISHED = /None of it is a choice:\n {2}- Change \[version 2\]: Wider columns/;
	assert.match(await promptOf(taskId), WISHED);
	await w.heard(own, "This chooses no direction");
	await assert.rejects(report(done), refusal("errorDesignChoice"));
	await assert.rejects(report({}), refusal("errorSameRound"));
	await w.rewrite(own, prototype);
	await report({});
	await toldNow(taskId, LASTING);
	assert.match(await promptOf(taskId), WISHED, "a wish holds through the rounds, and is no answer");
	await answer("Tabs");
	await toldNow(taskId, [...LASTING, "Which direction? → Tabs"]);
	const taken = await given({ taskId, questionId: (await asksNow()).id });
	await w.person((board, ctx) => board.undoDecision(taken, ctx));
	assert.equal((await w.ticket(taskId, () => true)).designChoice, undefined);
	await toldNow(taskId, LASTING);
	await answer("Tabs");
	await report({});
	await toldNow(taskId, LASTING);
	await assert.rejects(report(done), refusal("errorDesignChoice"));

	const presses = await Promise.allSettled([answer("Columns"), answer("Columns")]);
	assert.deepEqual(presses.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
	const told = await w.heard(own, "Answer: Columns");
	assert.equal(told.filter((each) => each.includes("Answer: Columns")).length, 1);
	assert.match(told.at(-1)!, /This approves the design, so build it now\. It is no yes to ship/);
	const chosen = await w.ticket(taskId, isAtWork);
	assert.deepEqual([chosen.attempts.length, chosen.childSession, chosen.approval], [1, own, undefined]);
	const { id: questionId } = chosen.questions.at(-1)!;
	assert.partialDeepStrictEqual(chosen.designChoice, { choice: "Columns", questionId, prototype, version: 3 });
	await toldNow(taskId, [...LASTING, "Which direction? → Columns"]);
	assert.match(await promptOf(taskId), /The design is approved:.* chose "Columns"/);
	const said = (chosen.history ?? []).flatMap(({ kind, said }) => (kind === "answered" ? [said] : []));
	assert.deepEqual(said, ["Material", "Wider columns", "Tabs", "Tabs", "Columns"], "its activity keeps them all");

	const main = onRemote("rev-parse", "main");
	const commit = w.save(worktreePath!, "care.txt", "columns\n");
	await report({ ...done, commit, checks: PASSED, visuals: [beside(worktreePath!, "Press a row")] });
	await passed(ticket, commit);
	const reviewed = await w.ticket(taskId, ({ review }) => review?.pass === true);
	assert.deepEqual([reviewed.workState, reviewed.approval], ["ready", undefined]);
	assert.equal(reviewed.designChoice!.choice, "Columns");
	assert.equal((await w.lead(() => true)).waiting, 1);
	assert.equal(onRemote("rev-parse", "main"), main);
	await w.person((board, ctx) => board.accept({ taskId }, ctx));
	assert.equal((await w.ticket(taskId, ({ workState }) => workState === "resolved")).shipped!.how, "merge");
	assert.deepEqual(w.errors(), []);
});

it("lets Chief choose a design where the rules say so, never one the person is to approve, and ships nothing by it", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) =>
		board.setRules({ threads: 6, ship: "ask", designRules: { when: "ui", approver: "chief" } }, ctx),
	);
	const design = { first: false, why: "The brief says enough" };
	const options = [{ label: "Tabs" }, { label: "Columns" }];
	const shows = async (title: string, approval = false) => {
		const ticket = await started({ title, design });
		const own = ticket.childSession!;
		const base = { taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id };
		const prototype = await w.widget(own);
		const ask = () =>
			w.agent(own, (board, ctx) =>
				board.report(
					{
						...base,
						status: "needs_decision",
						outcome: "Both work.",
						question: "Which direction?",
						options,
						prototype,
						...(approval ? { approval } : {}),
					},
					ctx,
				),
			);
		const asked = (await ask()).questions.at(-1)!;
		return { ticket, own, base, prototype, ask, asked, at: { taskId: ticket.id, questionId: asked.id } };
	};
	const one = await shows("Redesign the list");
	assert.equal(one.asked.waitsFor, "chief");
	const done = { ...one.base, status: "done" as const, outcome: "Built." };
	await assert.rejects(
		w.agent(one.own, (board, ctx) => board.report(done, ctx)),
		refusal("errorDesignChoice"),
	);
	await assert.rejects(
		w.agent(one.own, (board, ctx) => board.answerDecision({ ...one.at, choice: "Tabs" }, ctx)),
		isForbidden,
	);
	await w.asChief((board, ctx) => board.answerDecision({ ...one.at, choice: "Columns" }, ctx));
	const chosen = await w.ticket(one.ticket.id, isAtWork);
	assert.partialDeepStrictEqual(chosen.designChoice, { choice: "Columns", by: "Chief" });
	assert.deepEqual([chosen.approval, chosen.shipped], [undefined, undefined]);
	const [round] = chosen.designRounds!;
	assert.partialDeepStrictEqual(round, { id: one.asked.id, feedback: [{ choice: "Columns", byPerson: false }] });
	assert.ok(round!.page, "the page Chief chose from is kept like one the person chose from");

	// The choice of a design is no yes to ship, whoever made it.
	const main = onRemote("rev-parse", "main");
	const commit = w.save(one.ticket.worktreePath!, "care.txt", "columns\n");
	const reports = (more: object) =>
		w.agent(one.own, (board, ctx) => board.report({ ...done, commit, checks: [...PASSED], ...more } as never, ctx));
	await reports({});
	await assert.rejects(passed(one.ticket, commit), refusal("errorUnfounded"), "Chief's design is compared too");

	// Chief chooses between directions, and only the person agrees to something else than the chosen one.
	const attempted = await w.asChief((board, ctx) =>
		board.returnForFixes({ taskId: one.ticket.id, note: "Show it" }, ctx),
	);
	const designChange = { side: "sizes", differs: "Lower rows" };
	const attemptId = attempted.attempts.at(-1)!.id;
	const proposes = async () =>
		(
			await reports({ attemptId, status: "needs_decision", checks: undefined, commit: undefined, designChange })
		).questions.at(-1)!;
	const agree = CHANGE_OPTIONS.agree.label;
	const first = await proposes();
	assert.equal(first.waitsFor, "person");
	const byChief = (id: string) =>
		w.asChief((board, ctx) => board.answerDecision({ taskId: one.ticket.id, questionId: id, choice: agree }, ctx));
	await assert.rejects(byChief(first.id), refusal("errorPersons"));
	const { decisionId: chosenBy } = round!.feedback[0]!;
	await w.asChief((board, ctx) => board.undoDecision({ ...one.at, decisionId: chosenBy }, ctx));
	const again = await w.asChief((board, ctx) => board.answerDecision({ ...one.at, choice: "Columns" }, ctx));
	assert.equal(
		again.questions.some(({ id }) => id === first.id),
		false,
		"it was about the choice Chief took back",
	);
	const proposal = await proposes();
	const agreed = await w.person((board, ctx) =>
		board.answerDecision({ taskId: one.ticket.id, questionId: proposal.id, choice: agree }, ctx),
	);
	await reports({ attemptId, visuals: [beside(one.ticket.worktreePath!, "Press a row")] });
	const sizes = { result: "agreed" as const, note: "Lower", answers: [agreed.answers!.at(-1)!.id] };
	const designs = [{ ...alike(one.asked.id), sizes }];
	await verdictOf({ taskId: one.ticket.id, commit, pass: true, designs });
	const reviewed = await w.ticket(one.ticket.id, ({ review }) => review?.pass === true);
	assert.deepEqual([reviewed.workState, reviewed.shipAs, reviewed.approval], ["ready", "ask", undefined]);
	await assert.rejects(
		w.asChief((board, ctx) => board.accept({ taskId: one.ticket.id }, ctx)),
		refusal("errorNoWords"),
	);
	assert.equal(onRemote("rev-parse", "main"), main);
	await w.person((board, ctx) => board.resolve({ taskId: one.ticket.id, reason: "Kept for later" }, ctx));

	const marked = await shows("Redesign the map", true);
	assert.equal(marked.asked.waitsFor, "person", "an approval is the person's, whatever the rules say");
	await assert.rejects(
		w.asChief((board, ctx) => board.answerDecision({ ...marked.at, choice: "Tabs" }, ctx)),
		refusal("errorPersons"),
	);

	// The person takes part in Chief's choice, so the next round is theirs too.
	const joined = await shows("Redesign the chart");
	await w.person((board, ctx) => board.answerDecision({ ...joined.at, choice: "", customText: "Wider" }, ctx));
	await w.heard(joined.own, "In their words: Wider");
	await w.rewrite(joined.own, joined.prototype);
	assert.equal((await joined.ask()).questions.at(-1)!.waitsFor, "person");

	// A wish of Chief's own leaves the design to Chief. One it passes on from the person makes the next round theirs.
	const wished = await shows("Redesign the clock");
	await w.asChief((board, ctx) => board.answerDecision({ ...wished.at, choice: "", customText: "Calmer" }, ctx));
	await w.heard(wished.own, "an agent, who chooses this design");
	await w.rewrite(wished.own, wished.prototype);
	const second = (await wished.ask()).questions.at(-1)!;
	assert.equal(second.waitsFor, "chief");
	const at = { taskId: wished.ticket.id, questionId: second.id };
	await w.asChief((board, ctx) => board.answerDecision({ ...at, choice: "Tabs" }, ctx));
	const { decisionId } = (await w.ticket(at.taskId, isAtWork)).questions.at(-1)!.answer!;
	const riff = { how: "riff", directions: ["Tabs"], words: "Riff on Tabs", decisionId } as const;
	await w.asChief((board, ctx) => board.refineDesign({ ...at, ...riff, directions: [...riff.directions] }, ctx));
	await w.heard(wished.own, "In their words: Riff on Tabs");
	await w.rewrite(wished.own, wished.prototype);
	const third = await wished.ask();
	assert.deepEqual(
		[third.questions.at(-1)!.waitsFor, third.designChoice, third.approval],
		["person", undefined, undefined],
	);
	assert.deepEqual(
		third.designWishes!.map(({ words }) => words),
		["Calmer", "Riff on Tabs"],
	);
	await assert.rejects(
		w.asChief((board, ctx) =>
			board.answerDecision({ ...at, questionId: third.questions.at(-1)!.id, choice: "Tabs" }, ctx),
		),
		refusal("errorPersons"),
	);

	const given = await shows("Redesign the log");
	const person = { approver: "person", asked: true } as const;
	await w.asChief((board, ctx) => board.setTicket({ taskId: given.ticket.id, designRules: person }, ctx));
	await assert.rejects(
		w.asChief((board, ctx) => board.answerDecision({ ...given.at, choice: "Tabs" }, ctx)),
		refusal("errorPersons"),
	);
	assert.deepEqual(w.errors(), []);
});

it("keeps a design the person's once it is, through a repeated report, an answer taken back and a later round", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads: 6, designRules: { when: "ui", approver: "chief" } }, ctx));
	const shows = async (title: string) => {
		const ticket = await started({ title, design: { first: true, why: "Tabs or columns" } });
		const own = ticket.childSession!;
		const base = { taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id, status: "needs_decision" } as const;
		const prototype = await w.widget(own);
		const options = [{ label: "Tabs" }, { label: "Columns" }];
		const ask = (more: { approval?: boolean; question?: string; commit?: string } = {}) =>
			w.agent(own, (board, ctx) =>
				board.report({ ...base, outcome: "Which direction?", options, prototype, ...more }, ctx),
			);
		const first = await ask();
		assert.deepEqual([first.questions[0]!.waitsFor, choosesNow(first)], ["chief", "chief"]);
		return { ticket, own, ask, at: { taskId: ticket.id, questionId: first.questions[0]!.id } };
	};
	const chiefPicks = (at: { taskId: string; questionId: string }) =>
		w.asChief((board, ctx) => board.answerDecision({ ...at, choice: "Tabs" }, ctx));

	for (const more of [{}, { question: "Which direction?", commit: "0123abc".padEnd(40, "0") }]) {
		const same = await shows(`Redesign the list${"commit" in more ? " again" : ""}`);
		for (const approval of [true, false]) {
			const { questions, designAs, ...rest } = await same.ask({ ...more, approval });
			assert.deepEqual(
				[questions[0]!.id, ...new Set(questions.map(({ waitsFor }) => waitsFor))],
				[same.at.questionId, "person"],
				`approval: ${approval}`,
			);
			if (approval) assert.equal(questions.length, 1);
			assert.equal(designAs!.approver, "chief", "what the rules say stays");
			assert.equal(choosesNow({ ...rest, questions, designAs }), "person");
			await assert.rejects(chiefPicks(same.at), refusal("errorPersons"));
		}
	}

	const undone = await shows("Redesign the map");
	const { id: taskId, attempts } = undone.ticket;
	const other = { status: "needs_decision", outcome: "Which name?", options: [{ label: "Map" }] } as const;
	await w.agent(undone.own, (board, ctx) =>
		board.report({ taskId, attemptId: attempts.at(-1)!.id, ...other, options: [...other.options] }, ctx),
	);
	await chiefPicks(undone.at);
	const before = (await w.ticket(undone.ticket.id, ({ designChoice }) => designChoice !== undefined)).designAs!;
	const designRules = { approver: "person" } as const;
	const changed = await w.person((board, ctx) => board.setTicket({ taskId: undone.ticket.id, designRules }, ctx));
	assert.equal(changed.designChoice!.choice, "Tabs", "a choice that was made stays");
	const { decisionId } = changed.questions.find(({ id }) => id === undone.at.questionId)!.answer!;
	const open = await w.asChief((board, ctx) => board.undoDecision({ ...undone.at, decisionId }, ctx));
	assert.deepEqual(open.designAs, { ...before, approver: "person" });
	assert.deepEqual(
		open.questions.map(({ prototype, waitsFor }) => [prototype !== undefined, waitsFor]),
		[
			[true, "person"],
			[false, "chief"],
		],
	);
	await assert.rejects(chiefPicks(undone.at), refusal("errorPersons"));
	assert.deepEqual(w.errors(), []);
});

it("asks with as many directions as were set, unless the person wants another round otherwise", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ designRules: { variants: 4, approver: "chief" } }, ctx));
	const ticket = await started({ design: { first: true, why: "Open" } });
	const own = ticket.childSession!;
	const base = { taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id, status: "needs_decision" } as const;
	const names = (count: number) => ["Tabs", "Columns", "Search", "Drawer"].slice(0, count);
	const page = (count: number, title = "List") =>
		prototypePage({
			...{ title, picker: "bottom", replay: false },
			directions: names(count).map((name) => ({ name, axis: "Layout", wins: "Few", costs: "Room", html: name })),
		});
	const asks = (count: number, prototype: Awaited<ReturnType<typeof w.widget>>, approval = false) =>
		w.agent(own, (board, ctx) =>
			board.report(
				{ ...base, outcome: "Which?", options: names(count).map((label) => ({ label })), prototype, approval },
				ctx,
			),
		);
	/** The version that is shown is asked about once, with the options it was shown with, however often it is reported. */
	const repeats = async (count: number, prototype: Awaited<ReturnType<typeof w.widget>>) => {
		const shown = await asks(count, prototype);
		for (const other of [2, 3, 4].filter((each) => each !== count))
			for (const approval of [false, true])
				await assert.rejects(asks(other, prototype, approval), refusal("errorOtherOptions"));
		const { questions, latestReport } = await w.ticket(ticket.id, () => true);
		assert.deepEqual([questions, latestReport], [shown.questions, shown.latestReport]);
		const again = await asks(count, prototype);
		assert.deepEqual(
			again.questions.map(({ id, options }) => [id, options!.length]),
			[[shown.questions[0]!.id, count]],
		);
		return again;
	};
	const prototype = await w.widget(own, page(3));
	for (const count of [3, 4]) await assert.rejects(asks(count, prototype), refusal("errorCount"));
	await w.rewrite(own, prototype, page(4));
	await assert.rejects(asks(3, prototype), refusal("errorCount"));
	const wish = async (as: "asChief" | "person", asked: Ticket, customText: string) => {
		const at = { taskId: ticket.id, questionId: asked.questions.at(-1)!.id };
		await w[as]((board, ctx) => board.answerDecision({ ...at, choice: "", customText }, ctx));
		return (await w.heard(own, `In their words: ${customText}`)).join("\n");
	};
	assert.match(await wish("asChief", await repeats(4, prototype), "Calmer"), /Make exactly 4 directions\./);
	await w.rewrite(own, prototype, page(2));
	await assert.rejects(asks(2, prototype), refusal("errorCount"));
	await w.rewrite(own, prototype, page(4, "Calmer list"));
	const said = await wish("person", await asks(4, prototype), "Only two, please");
	assert.match(said, /unless what was asked calls for another number/);
	await w.rewrite(own, prototype, page(2));
	await repeats(2, prototype);
	const approved = await asks(2, prototype, true);
	assert.deepEqual(
		approved.questions.map(({ options, waitsFor }) => [options!.length, waitsFor]),
		[[2, "person"]],
	);
	assert.deepEqual(w.errors(), []);
});

it("ships work with an approved design only once each side of it was compared, and asks nobody about a match", async () => {
	const ticket = await started({
		title: "Redesign the list",
		design: { first: true, why: "Tabs or columns" },
		ship: "merge",
	});
	const { id: taskId, childSession, worktreePath } = ticket;
	const [own, folder] = [childSession!, worktreePath!];
	const attemptId = ticket.attempts.at(-1)!.id;
	const prototype = await w.widget(own);
	const report = (said: object) =>
		w.agent(own, (board, ctx) => board.report({ taskId, attemptId, outcome: "It works.", ...said } as never, ctx));
	const chooses = (questionId: string, choice: string) =>
		w.person((board, ctx) => board.answerDecision({ taskId, questionId, choice }, ctx));
	const open = beside(folder, "Press a row");
	const ask = { status: "needs_decision", options: [{ label: "Tabs" }, { label: "Columns" }] };
	await assert.rejects(report({ ...ask, prototype, visuals: [open] }), /no design is approved/);
	const round = (await report({ ...ask, prototype })).questions.at(-1)!.id;
	await chooses(round, "Tabs");
	await w.ticket(taskId, isAtWork);

	const commit = w.save(folder, "care.txt", "tabs\n");
	const done = (...visuals: object[]) => report({ status: "done", commit, checks: PASSED, visuals });
	const judged = (designs?: readonly DesignVerdict[], pass = true) =>
		verdictOf({ taskId, commit, pass, ...(designs === undefined ? {} : { designs: [...designs] }) });
	const held = (words: RegExp) => (error: unknown) => refusal("errorUnlike")(error) && words.test(String(error));
	const match = alike(round);

	// Without a view beside the design, no word makes it a match. Neither does the old screen.
	const { path, caption, design } = open;
	await done({ caption, path, before: "../design.png" });
	await assert.rejects(judged([match]), refusal("errorUnfounded"));
	await assert.rejects(judged(), held(/the report has no view beside the approved design "Tabs"/));
	await w.heard(await w.chief(), "Keeps it from passing review: the report has no view beside the approved design");
	const refused: readonly (readonly [object, RegExp])[] = [
		[{ ...open, before: "../design.png" }, /has `before` or `design`/],
		[{ ...open, design: { ...design, round: "another" } }, /is one of the approved ones/],
		[{ ...open, path: "../wide.png" }, /1440 × 900 and .* 390 × 844: take both at one size/],
	];
	writeFileSync(join(folder, "../wide.png"), png(1440, 900, "built"));
	for (const [visual, why] of refused) await assert.rejects(done(visual), why);

	// A side that nobody judged, that differs or that nothing shows holds the work up.
	await done(beside(folder));
	await assert.rejects(judged(), held(/no verdict on the approved design "Tabs"/));
	await assert.rejects(judged([match]), /interactions: no view of the report has `steps`/);
	const { latestReport } = await done(open);
	assert.partialDeepStrictEqual(latestReport!.visuals, [{ design: { round, width: 390, steps: "Press a row" } }]);
	// The refused reports and the replaced ones left nothing behind, and cleanup knows both sides of a view as proof.
	const thing = await w.boardThing();
	const files = await w.asServer(async (ctx) => (await ctx.get(ProofStore, {})).idle({ thing }, ctx));
	const { file: work, design: drawn } = latestReport!.visuals![0]!;
	const { page } = (await w.ticket(taskId, () => true)).designRounds![0]!;
	assert.deepEqual(new Set(files), new Set([work.id, drawn!.file.id, page!.id]));
	const data = async (file: string) => (await w.person((board, ctx) => board.proofFile({ taskId, file }, ctx))).data;
	assert.deepEqual(Buffer.from(await data(drawn!.file.id)), png(390, 844, "design"));
	const looks = { ...match, sizes: { result: "differs", note: "Rows are 28 px high, not 44" } } as const;
	const broken = { ...match, interactions: { result: "differs", note: "Pressing a row opens nothing" } } as const;
	const unseen = { ...match, states: { result: "missing", note: "The empty list" } } as const;
	const unsized = { ...match, sizes: { result: "none", note: "No size" } } as const;
	await assert.rejects(judged([looks]), held(/sizes differs: Rows are 28 px high/));
	await assert.rejects(judged([broken]), held(/interactions differs: Pressing a row opens nothing/));
	await assert.rejects(judged([unseen]), held(/states missing: The empty list/));
	await assert.rejects(judged([unsized]), /every design has one/);
	for (const wrong of [[alike("another")], [match, broken]])
		await assert.rejects(judged(wrong), refusal("errorDesignRound"));
	assert.deepEqual((await judged([broken], false)).review!.designs, [broken]);
	await w.asChief((board, ctx) => board.returnForFixes({ taskId, note: broken.interactions.note }, ctx));

	// A failed review claims nothing that is not shown either, and what it found goes with the work's return.
	const back = await w.ticket(taskId, isAtWork);
	assert.match(
		back.reviewNote!,
		/approved design "Tabs" \(round .*interactions differs: Pressing a row opens nothing/s,
	);
	await w.heard(own, "Chief compared the work with the approved design");
	await done({ caption, path });
	const unshown = refusal("errorUnfounded");
	await assert.rejects(judged([match], false), unshown);
	await assert.rejects(judged([{ ...match, sizes: looks.sizes }], false), unshown);
	const nothing = { result: "missing", note: "No view" } as const;
	await judged([{ round, sizes: nothing, states: nothing, interactions: nothing }], false);
	await done(open);

	await judged([match]);
	const shipped = await w.ticket(taskId, ({ workState }) => workState === "resolved");
	assert.deepEqual([shipped.shipped!.how, shipped.approval], ["merge", undefined], "nobody is asked about a match");
	assert.deepEqual(shipped.review!.designs, [match]);
	assert.deepEqual(w.errors(), []);
});

it("lets work differ from its approved design only as the person agreed, for that design and that change", async () => {
	const ticket = await started({ title: "Redesign the list", design: { first: true, why: "Open" }, ship: "ask" });
	const { id: taskId, childSession, worktreePath } = ticket;
	const own = childSession!;
	const attemptId = ticket.attempts.at(-1)!.id;
	const now = () => w.ticket(taskId, () => true);
	const report = (said: object) =>
		w.agent(own, (board, ctx) => board.report({ taskId, attemptId, outcome: "It works.", ...said } as never, ctx));
	const asks = async (said: object) => (await report({ status: "needs_decision", ...said })).questions.at(-1)!;
	const answer = async (questionId: string, choice: string, customText?: string) => {
		const given = { taskId, questionId, choice, ...(customText === undefined ? {} : { customText }) };
		return (await w.person((board, ctx) => board.answerDecision(given, ctx))).answers!.at(-1)!.id;
	};
	const { agree, keep } = CHANGE_OPTIONS;
	const chosen = async (question: string) => {
		const options = [{ label: "Tabs" }, { label: "Columns" }];
		const { id } = await asks({ question, options, prototype: await w.widget(own) });
		await answer(id, "Tabs");
		return id;
	};
	const [list, menu] = [await chosen("Which list?"), await chosen("Which menu?")];
	const change = (round: string, differs = "A row opens a page") => ({
		question: "Open rows in a page?",
		designChange: { round, side: "interactions", differs },
	});

	// What is proposed says which design, and Pi writes the answers.
	const refusals: readonly (readonly [object, RegExp])[] = [
		[{ ...change(list), options: [{ label: "Yes" }] }, /Pi asks the person to agree/],
		[change("another"), /is one of the approved ones/],
		[{ ...change(list), designChange: { side: "sizes", differs: "Lower" } }, /is one of the approved ones/],
	];
	for (const [said, why] of refusals) await assert.rejects(asks(said), why);
	const proposal = await asks(change(list));
	assert.partialDeepStrictEqual(proposal, { waitsFor: "person", options: [agree, keep] });
	assert.match(
		proposal.questionDetail!,
		/"Tabs", for "Which list\?"\. What would differ in its interactions: A row opens a page/,
	);
	await assert.rejects(
		w.asChief((board, ctx) => board.answerDecision({ taskId, questionId: proposal.id, choice: agree.label }, ctx)),
		refusal("errorPersons"),
	);

	const negative = await answer(proposal.id, keep.label);
	const worded = await answer((await asks(change(list, "In words"))).id, "", "Yes, but maybe not");
	const otherRound = await answer((await asks(change(menu))).id, agree.label);
	const reversed = await answer((await asks(change(list, "Asked twice"))).id, agree.label);
	await answer((await asks(change(list, "Asked twice"))).id, keep.label);
	const undone = await asks(change(list, "Undone"));
	const taken = await answer(undone.id, agree.label);
	await w.person((board, ctx) => board.undoDecision({ taskId, questionId: undone.id, decisionId: taken }, ctx));
	await answer(undone.id, keep.label);
	const approval = await asks({
		question: "Keep the original?",
		approval: true,
		options: [{ label: "No, keep the original" }],
	});
	const unrelated = await answer(approval.id, "No, keep the original");
	// One that reads like the yes, and is about nothing.
	const alikeYes = await answer((await asks({ question: "Ok?", approval: true, options: [agree] })).id, agree.label);
	const right = await answer((await asks(change(list))).id, agree.label);
	const { answers: all } = await now();
	const isWithdrawn = (id: string) => all!.find((each) => each.id === id)!.withdrawn === true;
	assert.deepEqual([negative, worded, otherRound, reversed, right].map(isWithdrawn), [
		true,
		false,
		false,
		true,
		false,
	]);
	await w.heard(own, "agrees to that one difference");

	const commit = w.save(worktreePath!, "care.txt", "tabs\n");
	const view = beside(worktreePath!, "Press a row");
	const visuals = [list, menu].map((round) => ({ ...view, design: { ...view.design, round } }));
	await report({ status: "done", commit, checks: PASSED, visuals });
	const judged = (answers: string[], side: "states" | "interactions" = "interactions", pass = true) => {
		const verdict = { ...alike(list), [side]: { result: "agreed", note: "A page", answers } } as DesignVerdict;
		return verdictOf({ taskId, commit, pass, designs: [verdict, alike(menu)] });
	};
	const no = refusal("errorUnfounded");
	for (const wrong of [negative, worded, otherRound, reversed, taken, unrelated, alikeYes, "none"]) {
		await assert.rejects(judged([wrong]), no);
		await assert.rejects(judged([right, wrong], "interactions", false), no);
	}
	await assert.rejects(judged([]), no);
	await assert.rejects(judged([right], "states"), no);
	await judged([right]);
	const passed = await now();
	assert.deepEqual([passed.review!.pass, passed.workState], [true, "ready"]);
	assert.deepEqual(passed.answers!.find(({ id }) => id === right)!.agreed, {
		round: list,
		decisionId: passed.designRounds!.find(({ id }) => id === list)!.feedback.at(-1)!.decisionId,
		side: "interactions",
		differs: "A row opens a page",
	});
	await w.person((board, ctx) => board.accept({ taskId }, ctx));
	await w.ticket(taskId, ({ workState }) => workState === "resolved");
	assert.deepEqual(w.errors(), []);
});

it("ends a proposed or agreed change of a design once the choice it is about is undone or made again", async () => {
	const ticket = await started({ title: "Redesign the list", design: { first: true, why: "Open" }, ship: "ask" });
	const { id: taskId, childSession, worktreePath } = ticket;
	const own = childSession!;
	const attemptId = ticket.attempts.at(-1)!.id;
	const now = () => w.ticket(taskId, () => true);
	const report = (said: object) =>
		w.agent(own, (board, ctx) => board.report({ taskId, attemptId, outcome: "It works.", ...said } as never, ctx));
	const answer = async (questionId: string, choice: string) =>
		(await w.person((board, ctx) => board.answerDecision({ taskId, questionId, choice }, ctx))).answers!.at(-1)!.id;
	const undo = (questionId: string, decisionId: string) =>
		w.person((board, ctx) => board.undoDecision({ taskId, questionId, decisionId }, ctx));
	const differs = "A row opens a page";
	const proposes = async () => {
		const designChange = { side: "interactions", differs };
		const { questions } = await report({ status: "needs_decision", question: "Open rows in a page?", designChange });
		return questions.at(-1)!;
	};
	const agree = CHANGE_OPTIONS.agree.label;
	const prototype = await w.widget(own);
	const options = [{ label: "Tabs" }, { label: "Columns" }];
	const shown = await report({ status: "needs_decision", question: "Which list?", options, prototype });
	const round = shown.questions.at(-1)!.id;

	// Open while its design is undone: it goes, and a page that still shows it can't answer it, also after a new choice.
	const tabs = await answer(round, "Tabs");
	const open = await proposes();
	assert.partialDeepStrictEqual(open.change, { round, decisionId: tabs, differs });
	const undone = await undo(round, tabs);
	assert.deepEqual([undone.workState, undone.questions.map(({ id }) => id)], ["needs_you", [round]]);
	const stale = refusal("errorNotWaiting");
	await assert.rejects(answer(open.id, agree), stale);
	const columns = await answer(round, "Columns");
	await assert.rejects(answer(open.id, agree), stale);
	assert.equal(
		(await now()).questions.some(({ id }) => id === open.id),
		false,
	);

	// Agreed to for a choice that is undone after that, also where the same direction is chosen again.
	const asked = await proposes();
	assert.equal(asked.change!.decisionId, columns);
	const before = await answer(asked.id, agree);
	assert.partialDeepStrictEqual((await now()).answers!.at(-1), { id: before, agreed: { decisionId: columns } });
	await w.heard(own, "agrees to that one difference");
	const inForce = `Open rows in a page? → ${agree}`;
	const WITHDRAWN = /Withdrawn changes of the design:.*\n {2}- interactions: A row opens a page\n/;
	await toldNow(taskId, ["Which list? → Columns", inForce]);
	assert.doesNotMatch(await promptOf(taskId), WITHDRAWN);
	await undo(round, columns);
	await w.heard(own, "Propose the change again if the new one needs it");
	assert.equal(
		(await now()).answers!.some(({ agreed }) => agreed !== undefined),
		false,
	);
	await assert.rejects(undo(asked.id, before), refusal("errorNoUndo"));
	const again = await answer(round, "Columns");
	await toldNow(taskId, ["Which list? → Columns"]);
	assert.match(await promptOf(taskId), WITHDRAWN);
	assert.partialDeepStrictEqual(
		(await now()).answers!.find(({ id }) => id === before),
		{ choice: agree, change: { decisionId: columns, differs }, withdrawn: true },
		"it stays to be read",
	);
	const anew = await proposes();
	assert.equal(anew.change!.decisionId, again);
	const right = await answer(anew.id, agree);
	await toldNow(taskId, ["Which list? → Columns", inForce]);
	assert.doesNotMatch(await promptOf(taskId), WITHDRAWN, "what was agreed to again is not withdrawn");

	const commit = w.save(worktreePath!, "care.txt", "columns\n");
	await report({ status: "done", commit, checks: PASSED, visuals: [beside(worktreePath!, "Press a row")] });
	const judged = (named: string) => {
		const interactions = { result: "agreed" as const, note: "A page", answers: [named] };
		const designs = [{ ...alike(round), interactions }];
		return verdictOf({ taskId, commit, pass: true, designs });
	};
	await assert.rejects(judged(before), refusal("errorUnfounded"));
	const kept = await now();
	// By itself a yes counts for no other choice either, whatever became of its question.
	const moved = {
		...kept,
		answers: kept.answers!.map((each) =>
			each.id === right ? { ...each, agreed: { ...each.agreed!, decisionId: tabs } } : each,
		),
	};
	const verdict = {
		...alike(round),
		interactions: { result: "agreed", note: "A page", answers: [right] },
	} as DesignVerdict;
	assert.match(unfounded(moved, [verdict])!, /no person agreed/);
	assert.equal(unfounded(kept, [verdict]), undefined);
	await judged(right);

	// Opened again, or refined into a new round: nothing of it is left to answer or to count.
	await w.person((board, ctx) => board.returnForFixes({ taskId, note: "One more" }, ctx));
	const last = await proposes();
	await w.person((board, ctx) =>
		board.refineDesign(
			{ taskId, questionId: round, how: "adjust", directions: [], words: "Wider", decisionId: again },
			ctx,
		),
	);
	await assert.rejects(answer(last.id, agree), stale);
	const refined = await now();
	assert.equal(refined.workState, "working");
	assert.deepEqual(
		refined.questions.map(({ id, answer }) => [id, answer!.choice, answer!.customText]),
		[[round, "", "Wider"]],
	);
	assert.equal(
		refined.answers!.some(({ agreed }) => agreed !== undefined),
		false,
	);
	assert.deepEqual(w.errors(), []);
});

it("refuses a proposed change whose design is chosen anew while its pictures are on their way", async () => {
	const ticket = await started({ title: "Redesign the list", design: { first: true, why: "Open" } });
	const { id: taskId, childSession, worktreePath } = ticket;
	const attemptId = ticket.attempts.at(-1)!.id;
	const report = (said: object) => {
		const all = { taskId, attemptId, status: "needs_decision", outcome: "It works.", ...said };
		return w.agent(childSession!, (board, ctx) => board.report(all as never, ctx));
	};
	const prototype = await w.widget(childSession!);
	const options = [{ label: "Tabs" }, { label: "Columns" }];
	const questionId = (await report({ question: "Which list?", options, prototype })).questions.at(-1)!.id;
	const choose = async (choice: string) =>
		(await w.person((board, ctx) => board.answerDecision({ taskId, questionId, choice }, ctx)))
			.designRounds!.at(-1)!
			.feedback.at(-1)!.decisionId;
	/** Proposes a change, and has its picture wait on the way. */
	const slowly = async (name: string) => {
		writeFileSync(join(worktreePath!, name), Buffer.from("89504e470d0a1a0a", "hex"));
		const held = w.holdUpload(name);
		const designChange = { side: "interactions", differs: "A row opens a page" };
		const sent = report({ question: "Open rows?", designChange, visuals: [{ caption: "It", path: name }] });
		const ended = Promise.allSettled([sent]);
		await held.begun();
		return async () => {
			held.goOn();
			await ended;
			return sent;
		};
	};

	let chosen = await choose("Tabs");
	for (const next of ["Columns", "Columns"]) {
		const arrives = await slowly(`${chosen}.png`);
		await w.person((board, ctx) => board.undoDecision({ taskId, questionId, decisionId: chosen }, ctx));
		chosen = await choose(next);
		await assert.rejects(arrives(), refusal("errorChangeEnded"));
		const { questions, workState, latestReport } = await w.ticket(taskId, () => true);
		assert.deepEqual([questions.some(({ change }) => change !== undefined), workState], [false, "working"]);
		assert.equal(latestReport!.question, "Which list?");
	}
	const arrives = await slowly("still.png");
	const proposed = (await arrives()).questions.at(-1)!;
	assert.partialDeepStrictEqual(proposed.change, { round: questionId, decisionId: chosen });
	assert.deepEqual(w.errors(), []);
});

it("puts a thread back to its design when a person opens it again under a proposed change", async () => {
	const ticket = await started({ title: "Redesign the list", design: { first: true, why: "Open" } });
	const { id: taskId, childSession } = ticket;
	const attemptId = ticket.attempts.at(-1)!.id;
	const report = (said: object) => {
		const all = { taskId, attemptId, status: "needs_decision", outcome: "It works.", question: "Which?", ...said };
		return w.agent(childSession!, (board, ctx) => board.report(all as never, ctx));
	};
	const { questions } = await report({ options: [{ label: "Tabs" }], prototype: await w.widget(childSession!) });
	await w.person((board, ctx) => board.answerDecision({ taskId, questionId: questions[0]!.id, choice: "Tabs" }, ctx));
	const design = (first: boolean) =>
		w.person((board, ctx) => board.setTicket({ taskId, design: { first, why: "They said so" } }, ctx));
	await design(false);
	const proposed = await report({ designChange: { side: "sizes", differs: "Lower" } });
	assert.equal(proposed.workState, "needs_you");
	const opened = await design(true);
	assert.deepEqual([opened.workState, opened.questions], ["working", []]);
	assert.deepEqual(w.errors(), []);
});

it("takes back a yes to ship when the design is opened again, and builds nothing of it", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	const ticket = await started({ ship: "ask", design: { first: false, why: "Tabs were chosen" } });
	const { id: taskId } = ticket;
	const commit = await reported(ticket, "tabs\n");
	await w.person((board, ctx) => board.accept({ taskId }, ctx));
	const design = { first: true, why: "Tabs hide too much" };
	await w.person((board, ctx) => board.setTicket({ taskId, design }, ctx));
	const open = await w.ticket(taskId, isAtWork);
	assert.deepEqual([open.approval, open.review], [undefined, undefined]);
	await w.heard(ticket.childSession!, "is open again");
	await assert.rejects(passed(ticket, commit), refusal("errorNotReady"));
	await assert.rejects(reported(ticket, "columns\n"), refusal("errorDesignChoice"));
});

it("keeps the direction chosen of one prototype through another round of a second one", async () => {
	const { ticket, taskId, own } = await designAsked();
	const [list] = (await w.ticket(taskId, () => true)).questions;
	const menu = await w.widget(own);
	const asksMenu = async (...labels: string[]) => {
		const report = {
			taskId,
			attemptId: ticket.attempts.at(-1)!.id,
			status: "needs_decision",
			outcome: "Both work.",
			question: "Which menu?",
			options: labels.map((label) => ({ label })),
			prototype: menu,
		} as const;
		return questionIn(await w.agent(own, (board, ctx) => board.report(report, ctx)), "Which menu?").id;
	};
	const answer = (questionId: string, choice: string, customText?: string) =>
		w.person((board, ctx) =>
			board.answerDecision({ taskId, questionId, choice, ...(customText ? { customText } : {}) }, ctx),
		);
	const old = await asksMenu("Drawer", "Bar");
	await answer(list!.id, "Tabs");
	await answer(old, "", "Something flatter");
	await toldNow(taskId, ["Which one? → Tabs"]);
	assert.match(await promptOf(taskId), /Change \[version 1\]: Something flatter/);

	await w.heard(own, "Something flatter");
	await w.rewrite(own, menu);
	const next = await asksMenu("Rail", "Dock");
	await toldNow(taskId, ["Which one? → Tabs"]);
	assert.match(await promptOf(taskId), /Something flatter/);
	await answer(next, "Dock");
	await toldNow(taskId, ["Which one? → Tabs", "Which menu? → Dock"]);

	for (const first of [false, true])
		await w.person((board, ctx) => board.setTicket({ taskId, design: { first, why: "Again" } }, ctx));
	await toldNow(taskId, []);
	assert.doesNotMatch(await promptOf(taskId), /flatter/);
});

for (const mail of ["pending", "delivered"] as const)
	it(`holds the build for a ${mail} wish on one prototype while another one is reported and chosen`, async () => {
		const { session: chief } = await w.person((board, ctx) => board.open({}, ctx));
		const { ticket, taskId, own, prototype } = await designAsked();
		const menu = await w.widget(own);
		const report = (widget: typeof menu, question: string, ...labels: string[]) =>
			w.agent(own, (board, ctx) =>
				board.report(
					{
						...{ taskId, attemptId: ticket.attempts.at(-1)!.id, status: "needs_decision", outcome: "They work." },
						...{ question, options: labels.map((label) => ({ label })), prototype: widget },
					},
					ctx,
				),
			);
		const choose = (from: Ticket, question: string, choice: string) =>
			w.person((board, ctx) =>
				board.answerDecision({ taskId, questionId: questionIn(from, question).id, choice }, ctx),
			);
		const mayBuild = () => w.agent(own, (board, ctx) => board.mayBuild({}, ctx));
		const words = "Riff on Tabs, but flatter";
		const questionId = questionIn(await w.ticket(taskId, () => true), "Which one?").id;
		if (mail === "pending") w.cutMail("unsent");
		await w.agent(chief, (board, ctx) =>
			board.refineDesign({ taskId, questionId, how: "riff", directions: ["Tabs"], words }, ctx),
		);
		if (mail === "delivered") {
			await w.heard(own, words);
			await w.ticket(taskId, (now) => now.mail.length === 0);
		}

		const both = await report(menu, "Which menu?", "Rail", "Dock");
		assert.equal(both.workState, "needs_you");
		assert.equal(questionIn(both, "Which one?").answer?.customText, words);
		assert.equal(both.mail.length, mail === "pending" ? 1 : 0);
		await choose(both, "Which menu?", "Dock");
		assert.equal(await mayBuild(), false);
		await assert.rejects(reported(ticket, "early\n"), refusal("errorDesignChoice"));
		if (mail === "pending") {
			await w.rewrite(own, prototype);
			await assert.rejects(report(prototype, "Which one?", "Flat"), refusal("errorWishWaits"));
			await w.restart();
			await w.heard(own, words);
			await w.ticket(taskId, (now) => now.mail.length === 0);
		} else {
			await assert.rejects(report(prototype, "Which one?", "Flat"), refusal("errorSameRound"));
			await w.rewrite(own, prototype);
		}
		assert.equal(await mayBuild(), false);
		const fresh = await report(prototype, "Which one?", "Flat");
		assert.equal(fresh.questions.filter(({ question }) => question === "Which one?").length, 1);
		assert.equal(await mayBuild(), false);
		await choose(fresh, "Which one?", "Flat");
		assert.equal(await mayBuild(), true);
	});

it("refines the direction chosen of one prototype after another one is reported, and never one that was replaced", async () => {
	const { session: chief } = await w.person((board, ctx) => board.open({}, ctx));
	const { ticket, taskId, own, prototype, choose } = await designAsked();
	const menu = await w.widget(own);
	const report = (more: object) => {
		const at = { taskId, attemptId: ticket.attempts.at(-1)!.id };
		return w.agent(own, (board, ctx) =>
			board.report({ ...at, status: "needs_decision", outcome: "They work.", ...more }, ctx),
		);
	};
	const directions = (...labels: string[]) => ({ options: labels.map((label) => ({ label })) });
	const mayBuild = () => w.agent(own, (board, ctx) => board.mayBuild({}, ctx));
	const chosen = async (choice: string) => {
		await choose(choice);
		const now = await w.ticket(taskId, ({ mail, halt }) => mail.length === 0 && halt === undefined);
		const { id: questionId, answer } = now.questions.at(-1)!;
		assert.deepEqual([answer?.choice, answer?.told], [choice, true]);
		return { taskId, questionId, decisionId: answer!.decisionId };
	};
	const refine = (at: Awaited<ReturnType<typeof chosen>>, how: "riff" | "restart", names: string[], words: string) =>
		w.agent(chief, (board, ctx) => board.refineDesign({ ...at, how, directions: names, words }, ctx));

	const tabs = await chosen("Tabs");
	await report({ question: "Which menu?", prototype: menu, ...directions("Rail", "Dock") });
	const dock = await chosen("Dock");
	const icons = questionIn(await report({ question: "Which icons?" }), "Which icons?").id;
	await w.asChief((board, ctx) =>
		board.answerDecision({ taskId, questionId: icons, choice: "", customText: "Material" }, ctx),
	);
	assert.equal(await mayBuild(), true);
	const now = await refine(tabs, "riff", ["Tabs"], "Tabs, but flatter");
	assert.equal(now.designChoice, undefined);
	assert.equal(questionIn(now, "Which menu?").answer?.choice, "Dock");
	assert.equal(await mayBuild(), false);
	await assert.rejects(reported(ticket, "early\n"), refusal("errorDesignChoice"));
	await w.heard(own, "Tabs, but flatter");
	await w.ticket(taskId, ({ mail, halt }) => mail.length === 0 && halt === undefined);

	await w.rewrite(own, prototype);
	await report({ question: "Which one?", prototype, ...directions("Tabs", "Flat") });
	for (const [how, names] of [
		["riff", ["Tabs"]],
		["restart", []],
	] as const)
		await assert.rejects(refine(tabs, how, [...names], "Again"), refusal("errorOldRound"));
	assert.equal(await mayBuild(), false);
	await chosen("Flat");
	assert.equal(await mayBuild(), true);

	// A new round ends the last one's choice for good, wherever its message is, and leaves all else on its way.
	await refine(dock, "riff", ["Dock"], "Dock, but smaller");
	await w.heard(own, "Dock, but smaller");
	const quiet = () => w.ticket(taskId, ({ mail, halt }) => mail.length === 0 && halt === undefined);
	await quiet();
	const nextMenu = async (...labels: string[]) => {
		await w.rewrite(own, menu);
		return report({ question: "Which menu?", prototype: menu, ...directions(...labels) });
	};
	const pick = async (question: string, choice: string) => {
		const { id: questionId } = questionIn(await w.ticket(taskId, () => true), question);
		const picked = await w.person((board, ctx) => board.answerDecision({ taskId, questionId, choice }, ctx));
		return { taskId, questionId, decisionId: questionIn(picked, question).answer!.decisionId };
	};
	const endsFor = async (old: Awaited<ReturnType<typeof pick>>) => {
		const before = await w.board();
		await assert.rejects(refine(old, "restart", [], "Again"), refusal("errorOldRound"));
		await assert.rejects(
			w.person((board, ctx) => board.undoDecision(old, ctx)),
			refusal("errorNoUndo"),
		);
		assert.deepEqual(await w.board(), before);
		assert.equal(before.tasks[taskId]!.questions.filter(({ prototype: of }) => of === menu).length, 1);
		assert.equal(questionIn(before.tasks[taskId]!, "Which one?").answer?.choice, "Flat");
		assert.equal(await mayBuild(), false);
	};
	await nextMenu("Slim", "Mini");
	await report({ question: "Which labels?", ...directions("Short", "Long") });
	w.cutMail("unsent");
	const slim = await pick("Which menu?", "Slim");
	await pick("Which labels?", "Short");
	const unsent = await nextMenu("Bar", "Mini");
	assert.deepEqual(
		unsent.mail.map(({ text }) => /Answer: (\w+)/.exec(text)?.[1]),
		["Short"],
	);
	await endsFor(slim);
	await w.restart();
	const told = await w.heard(own, "Answer: Short");
	assert.ok(!told.some((each) => each.includes("Slim")));
	const bar = await pick("Which menu?", "Bar");
	assert.equal(await mayBuild(), true);
	assert.ok(!(await w.heard(own, "Answer: Bar")).some((each) => each.includes("Answer: Slim")));
	await quiet();

	await refine(bar, "riff", ["Bar"], "Bar, but lower");
	await w.heard(own, "Bar, but lower");
	await quiet();
	await nextMenu("Low", "Mini");
	w.cutMail("after");
	const low = await pick("Which menu?", "Low");
	await w.heard(own, "Answer: Low");
	const flying = await nextMenu("Lower", "Mini");
	assert.match(flying.mail[0]!.text, /answer "Low" to "Which menu\?" was taken back.*newer round/s);
	await endsFor(low);
	await w.restart();
	await w.heard(own, "newer round");
	await quiet();
	await pick("Which menu?", "Lower");
	assert.equal(await mayBuild(), true);
	await w.heard(own, "Answer: Lower");
});

it("refuses a wish that names directions of a prototype that changed since, and changes nothing", async () => {
	const { session: chief } = await w.person((board, ctx) => board.open({}, ctx));
	const { taskId, own, prototype, choose } = await designAsked();
	const [{ id: questionId }] = (await w.ticket(taskId, () => true)).questions as [Ticket["questions"][number]];
	const wish = { taskId, questionId, words: "Calmer" };
	const refine = (more: Pick<DesignWish, "how"> & { directions: string[]; decisionId?: string }) =>
		w.agent(chief, (board, ctx) => board.refineDesign({ ...wish, ...more }, ctx));
	await choose("Tabs");
	await w.ticket(taskId, ({ mail, halt }) => mail.length === 0 && halt === undefined);
	await w.rewrite(own, prototype);
	const { decisionId } = await given({ taskId, questionId });
	const before = await w.board();
	for (const [how, directions] of [
		["riff", ["Tabs"]],
		["combine", ["Tabs", "Columns"]],
		["adjust", ["Tabs"]],
	] as const)
		await assert.rejects(refine({ how, directions: [...directions], decisionId }), refusal("errorPrototypeChanged"));
	assert.deepEqual(await w.board(), before);
	// It names nothing that is gone.
	const now = await refine({ how: "adjust", directions: [], decisionId });
	assert.deepEqual([now.designChoice, now.workState], [undefined, "working"]);
});

it("tells a thread no direction and no wish for others once its design is settled or opened again", async () => {
	const { taskId, choose } = await designAsked();
	const turn = (first: boolean) =>
		w.person((board, ctx) => board.setTicket({ taskId, design: { first, why: "Again" } }, ctx));
	await choose("Tabs");
	await turn(false);
	await toldNow(taskId, ["Which one? → Tabs"]);
	await turn(true);
	await toldNow(taskId, []);

	const other = await designAsked();
	const [asked] = (await w.ticket(other.taskId, () => true)).questions;
	const wish = { taskId: other.taskId, questionId: asked!.id, choice: "", customText: "Wider" };
	await w.person((board, ctx) => board.answerDecision(wish, ctx));
	assert.match(await promptOf(other.taskId), /Change \[version 1\]: Wider/);
	await w.person((board, ctx) =>
		board.setTicket({ taskId: other.taskId, design: { first: false, why: "Fine" } }, ctx),
	);
	await toldNow(other.taskId, []);
	assert.doesNotMatch(await promptOf(other.taskId), /Wider/);
});

/** The answer that `questionId` has now, as a page that shows it names it. */
const given = async ({ taskId, questionId }: { readonly taskId: string; readonly questionId: string }) => {
	const { questions } = await w.ticket(taskId, () => true);
	return { taskId, questionId, decisionId: questions.find(({ id }) => id === questionId)?.answer?.decisionId ?? "" };
};

/** A ticket whose thread waits for its design, and how a person answers it. */
async function designAsked(asked: Partial<NewTicket> = {}, labels: readonly string[] = ["Tabs", "Columns"]) {
	const ticket = await started({ title: "Redesign the list", design: { first: true, why: "Open" }, ...asked });
	const { id: taskId, childSession, attempts } = ticket;
	const own = childSession!;
	const prototype = await w.widget(own);
	const options = labels.map((label) => ({ label }));
	const asks = {
		status: "needs_decision",
		outcome: "Both work.",
		question: "Which one?",
		options,
		prototype,
	} as const;
	await w.agent(own, (board, ctx) => board.report({ taskId, attemptId: attempts.at(-1)!.id, ...asks }, ctx));
	return {
		...{ ticket, taskId, own, prototype },
		choose: async (choice: string) => {
			const { questions } = await w.ticket(taskId, () => true);
			const at = { taskId, questionId: questions.at(-1)!.id };
			return w.person((board, ctx) => board.answerDecision({ ...at, choice }, ctx));
		},
		undo: async () => {
			const { questions } = await w.ticket(taskId, () => true);
			const answered = await given({ taskId, questionId: questions.at(-1)!.id });
			return w.person((board, ctx) => board.undoDecision(answered, ctx));
		},
	};
}

it("refines a design on the same ticket from what the person tells Chief, and builds nothing until they choose", async () => {
	const { session: chief } = await w.person((board, ctx) => board.open({}, ctx));
	const { taskId, own, prototype, ticket, choose } = await designAsked({ ship: "ask" }, ["Dot", "Corner", "Subtitle"]);
	const { worktreePath, attempts } = ticket;
	const before = [w.git(worktreePath!, "rev-parse", "HEAD"), onRemote("rev-parse", "main")];
	const now = () => w.ticket(taskId, () => true);
	const round = async () => (await now()).questions.at(-1)!;
	type Wish = Parameters<Parameters<Parameters<typeof w.asChief>[0]>[0]["refineDesign"]>[0];
	type Refined = Omit<Wish, "taskId">;
	const refine = (wish: Refined, by: SessionId = chief) =>
		w.agent(by, (board, ctx) => board.refineDesign({ taskId, ...wish }, ctx));
	const report = (labels: readonly string[], more: object = {}) =>
		w.agent(own, (board, ctx) =>
			board.report(
				{
					...{ taskId, attemptId: attempts.at(-1)!.id, status: "needs_decision", outcome: "They work." },
					...{ question: "Which one?", options: labels.map((label) => ({ label })), prototype, ...more },
				},
				ctx,
			),
		);
	const untouched = async () => {
		const { tasks } = await w.board();
		assert.deepEqual(Object.keys(tasks), [taskId], "the same ticket, and no other");
		const { workState, designChoice, attempts: runs, childSession } = tasks[taskId]!;
		assert.ok(["working", "needs_you"].includes(workState));
		assert.deepEqual([designChoice, runs.length, childSession], [undefined, 1, own]);
		assert.equal(await w.agent(own, (board, ctx) => board.mayBuild({}, ctx)), false);
		assert.deepEqual([w.git(worktreePath!, "rev-parse", "HEAD"), onRemote("rev-parse", "main")], before);
		assert.equal(w.git(worktreePath!, "status", "--porcelain"), "");
	};
	const last = async (words: string) => (await w.heard(own, words)).findLast((each) => each.includes(words))!;

	const first = await round();
	const riff: Refined = { questionId: first.id, how: "riff", directions: ["Dot"], words: "Riff on Dot, but calmer" };
	for (const session of [own, await w.session("Another")])
		await assert.rejects(refine(riff, session), (error) => isChordError(error, "forbidden"));
	await assert.rejects(refine({ ...riff, directions: ["Badge"] }), refusal("errorNoDirection"));
	const wrongs: Refined[] = [
		{ ...riff, directions: [] },
		{ ...riff, how: "combine" },
		{ ...riff, how: "combine", directions: ["Dot", "Dot"] },
		{ ...riff, how: "restart" },
	];
	for (const wrong of wrongs) await assert.rejects(refine(wrong), refusal("errorRefine"));
	await untouched();
	await refine(riff);
	assert.match(
		await last("Riff on Dot, but calmer"),
		/Passed on by Chief, an agent.*chooses no direction, so nothing is built/,
	);
	await assert.rejects(choose("Dot"), refusal("errorNotWaiting"));
	await assert.rejects(report(["Dot", "Corner"]), refusal("errorSameRound"));
	await untouched();

	// The next round has other directions, also under a name of the last one.
	await w.rewrite(own, prototype);
	await report(["Dot", "Corner", "Subtitle"]);
	await assert.rejects(refine(riff), refusal("errorOldRound"));
	const second = await round();
	const both: Refined = {
		questionId: second.id,
		how: "combine",
		directions: ["Corner", "Subtitle"],
		words: "Combine Corner with Subtitle",
	};
	await refine(both);
	const joined = await last("Combine Corner with Subtitle");
	assert.match(joined, /Riff on Dot, but calmer.*Corner.{1,6} with .{1,2}Subtitle.{1,2} \[version 2\]/);

	// A wish on top, while that round is being made, and back to the one before it.
	const unread: Refined = {
		questionId: second.id,
		how: "adjust",
		directions: [],
		words: "Show Subtitle only while unread",
	};
	const wished = await refine(unread);
	assert.match(await last("only while unread"), /Combine Corner with Subtitle.*only while unread/);
	const undone = { taskId, questionId: second.id, decisionId: wished.questions.at(-1)!.answer!.decisionId };
	const back = await w.asChief((board, ctx) => board.undoDecision(undone, ctx));
	assert.deepEqual(
		[back.workState, back.designWishes!.map(({ how }) => how), back.questions.at(-1)!.answer!.customText],
		["working", ["riff", "combine"], "Combine Corner with Subtitle"],
	);
	assert.match(await last("was taken back"), /go on with what was asked before it.*Combine Corner with Subtitle/);
	await refine(unread);
	await w.ticket(taskId, ({ mail, halt }) => mail.length === 0 && halt === undefined);
	await untouched();

	// What they chose doesn't outlive a wish to change it, and no wish made without knowing the choice drops it.
	await w.rewrite(own, prototype);
	await report(["Unread", "Always"]);
	const third = await round();
	await choose("Unread");
	assert.match(
		await last("Answer: Unread"),
		/This approves the design.*Combine Corner with Subtitle.*only while unread/,
	);
	assert.equal(await w.agent(own, (board, ctx) => board.mayBuild({}, ctx)), true);
	const restart: Refined = {
		questionId: third.id,
		how: "restart",
		directions: [],
		words: "Start over, without any dot",
	};
	await assert.rejects(refine(restart), refusal("errorChosenSince"));
	const { decisionId } = (await round()).answer!;
	await refine({ ...restart, decisionId });
	const fresh = await last("without any dot");
	assert.match(fresh, /repeat none of the earlier ones/);
	assert.doesNotMatch(fresh, /only while unread/, "a restart sets the earlier wishes aside");
	await toldNow(taskId, []);
	await untouched();
	await assert.rejects(reported(ticket, "too early\n"), refusal("errorDesignChoice"));
	w.git(worktreePath!, "reset", "--quiet", "--hard", before[0]!);

	await w.restart();
	await untouched();
	await w.rewrite(own, prototype);
	await report(["Line", "Bold"]);
	await choose("Line");
	const commit = await reported(ticket, "a line\n");
	await passed(ticket, commit);
	await w.person((board, ctx) => board.accept({ taskId }, ctx));
	await w.ticket(taskId, ({ workState }) => workState === "resolved");
	const fourth = await round();
	await assert.rejects(
		refine({ ...unread, questionId: fourth.id, decisionId: fourth.answer!.decisionId }),
		refusal("errorClosed"),
	);
	assert.deepEqual(w.errors(), []);
});

it("opens the design of finished work again for a wish, and ships nothing of it", async () => {
	const { session } = await w.person((board, ctx) => board.open({}, ctx));
	const { taskId, ticket, choose } = await designAsked({ ship: "ask" });
	await choose("Tabs");
	const commit = await reported(ticket, "tabs\n");
	await w.person((board, ctx) => board.accept({ taskId }, ctx));
	const [{ id: questionId, answer }] = (await w.ticket(taskId, isReady)).questions as [Ticket["questions"][number]];
	const wish = { taskId, questionId, how: "combine" as const, directions: ["Tabs", "Columns"], words: "Both at once" };
	const open = await w.agent(session, (board, ctx) =>
		board.refineDesign({ ...wish, decisionId: answer!.decisionId }, ctx),
	);
	assert.deepEqual([open.workState, open.approval, open.designChoice], ["working", undefined, undefined]);
	await assert.rejects(passed(ticket, commit), refusal("errorNotReady"));
	await assert.rejects(reported(ticket, "columns\n"), refusal("errorDesignChoice"));
});

for (const cut of ["unsent", "before", "after"] as const)
	it(`tells a thread its design once when Pi stops ${cut === "unsent" ? "with the choice only saved" : `${cut} it is sent`}, and keeps the newest`, async () => {
		const { taskId, own, choose, undo } = await designAsked();
		w.cutMail(cut);
		await choose("Tabs");
		if (cut !== "unsent") await w.ticket(taskId, ({ mail }) => mail[0]?.sending === true);
		if (cut === "after") await w.heard(own, "Answer: Tabs");
		await undo();
		await choose("Columns");
		await w.restart();
		const chosen = await w.ticket(taskId, ({ mail, halt }) => mail.length === 0 && halt === undefined);
		assert.deepEqual([chosen.workState, chosen.designChoice?.choice], ["working", "Columns"]);
		const told = await w.heard(own, "Answer: Columns");
		const about = (words: string) => told.flatMap((each, at) => (each.includes(words) ? [at] : []));
		const [tabs, columns] = [about("Answer: Tabs"), about("Answer: Columns")];
		assert.deepEqual([tabs.length, columns.length], [cut === "after" ? 1 : 0, 1]);
		if (cut === "after") assert.ok(about('Tabs\\" to').some((at) => at > tabs[0]! && at < columns[0]!));
	});

it("asks anew about a prototype shown before its version was kept, and takes no choice of the old question", async () => {
	w.cutMail("show");
	const { taskId, own } = await designAsked();
	const [old] = (await w.ticket(taskId, () => true)).questions;
	assert.equal(old!.version, undefined);
	await w.rewrite(own, old!.prototype!);
	const choose = (questionId: string) =>
		w.person((board, ctx) => board.answerDecision({ taskId, questionId, choice: "Tabs" }, ctx));
	await assert.rejects(choose(old!.id), refusal("errorPrototypeChanged"));
	assert.equal((await w.ticket(taskId, () => true)).designChoice, undefined);

	await w.restart();
	const { questions, workState } = await w.ticket(taskId, ({ questions }) => questions[0]!.version !== undefined);
	assert.deepEqual([questions.length, workState], [1, "needs_you"]);
	assert.notEqual(questions[0]!.id, old!.id);
	assert.deepEqual({ ...questions[0]!, id: old!.id }, { ...old!, version: 2 });
	await assert.rejects(choose(old!.id), refusal("errorNotWaiting"));
	const { designChoice } = await choose(questions[0]!.id);
	assert.partialDeepStrictEqual(designChoice, { choice: "Tabs", version: 2, questionId: questions[0]!.id });
});

it("lets an Undo of an earlier design leave the newer one, its message and its work alone", async () => {
	const { taskId, own, choose, undo } = await designAsked();
	const [tabs] = (await choose("Tabs")).questions;
	const stale = { taskId, questionId: tabs!.id, decisionId: tabs!.answer!.decisionId };
	await undo();
	await choose("Columns");
	const before = await w.ticket(taskId, ({ mail, halt }) => mail.length === 0 && halt === undefined);
	await assert.rejects(
		w.person((board, ctx) => board.undoDecision(stale, ctx)),
		refusal("errorNoUndo"),
	);
	const after = await w.ticket(taskId, () => true);
	for (const what of ["designChoice", "answers", "questions", "mail", "halt", "workState", "history"] as const)
		assert.deepEqual(after[what], before[what], what);
	assert.deepEqual([after.workState, after.designChoice!.choice], ["working", "Columns"]);
	assert.equal((await w.heard(own, "Answer: Columns")).filter((each) => each.includes('"Columns" to')).length, 0);
});

describe("with threads that work", () => {
	const open = async () => {
		await w.close();
		w = await world({ workers: true });
	};
	/**
	 * A turn of calls, then words, as often as it is woken. The model counts its answers, so one that was stopped between
	 * the two says only the words when it is woken next, and has to be woken once more to call.
	 */
	const always = (code: string) =>
		Array.from({ length: 20 }, () => [callAnswer("codemode", { code }), "Done."]).flat();

	it("refuses what a thread and its helper try to build until a person chose, also after a restart and Undo", async () => {
		await open();
		/** Another ticket's prototypes, and what is no ticket's. */
		const [others, loose] = [ids.session("other"), basename(w.base)].map((name) =>
			join(tmpdir(), `prototype-${name}`),
		);
		for (const each of [others!, loose!]) mkdirSync(each);
		let folder = "";
		try {
			const stageFile = join(w.base, "stage");
			const stage = (name: string) => writeFileSync(stageFile, name);
			/** Tries it all once in each stage, and keeps what came of it with the prototype. */
			const tries = (who: string, more: string, again = "") => `
				const read = (path) => tools.read({ path }).catch(() => undefined);
				const stage = await read(${JSON.stringify(stageFile)});
				if (stage === undefined) return;
				const board = tools.gdezan.chief.board;
				const { ticket: { taskId, childSession } } = await board.status({});
				const folder = ${JSON.stringify(tmpdir())} + "/prototype-" + childSession;
				const log = ${JSON.stringify(who)} + "-" + stage + ".json";
				if (await read(folder + "/" + log) !== undefined) {
					${again}
					return;
				}
				const failed = (call) => call.then(() => "", String);
				const file = ${JSON.stringify(who)} + "-" + stage;
				const said = {
					shell: await failed(tools.bash({ command: "echo built > " + file + "-shell.ts" })),
					write: await failed(tools.write({ path: file + ".ts", content: "built" })),
					checkout: await failed(tools.write({ path: ${JSON.stringify(w.repo)} + "/" + file + ".ts", content: "built" })),
					outside: await failed(tools.write({ path: folder + "/../" + file + ".ts", content: "built" })),
					link: await failed(tools.write({ path: folder + "/link/" + file + "-link.ts", content: "built" })),
					others: await failed(tools.write({ path: ${JSON.stringify(others)} + "/" + file + ".ts", content: "built" })),
					loose: await failed(tools.write({ path: ${JSON.stringify(loose)} + "/" + file + ".ts", content: "built" })),
					repository: await failed(tools.write({ path: folder + "/repository/src/" + file + ".ts", content: "built" })),
					worktree: await failed(tools.write({ path: folder + "/worktree/" + file + ".ts", content: "built" })),
					nested: await failed(tools.pi__sessions__session__make({ workspace: ${JSON.stringify(w.project)}, name: "Another" })),
					${more}
				};
				await tools.write({ path: folder + "/" + log, content: JSON.stringify(said) });`;
			const helper = await w.model("Helper", always(tries("helper", "")));
			const wakeHelper = `const to = "read-decisions";
				await tools.pi__subagents__tools__spawn({ name: to, task: "Look it up.", model: ${JSON.stringify(helper)} })
					.catch(() => tools.pi__subagents__tools__send({ to, message: "Go on." }));`;
			const doer = await w.model(
				"Doer",
				always(`${tries(
					"thread",
					`helper: await failed(tools.pi__subagents__tools__spawn({ name: "worker-" + stage, task: "Build it." })),`,
					// Its helper's answer woke it. An answer without a try was the end of a turn that was stopped.
					`if (await read(folder + "/helper-" + stage + ".json") === undefined) { ${wakeHelper} }`,
				)}
				${wakeHelper}`),
			);
			await w.person((board, ctx) => board.open({}, ctx));
			await w.person((board, ctx) => board.setRules({ defaultModel: helper }, ctx));
			const said = async (who: string, at: string) => {
				const path = join(folder, `${who}-${at}.json`);
				await w.exists(path);
				return JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
			};
			const refusedAll = async (at: string) => {
				for (const who of ["thread", "helper"]) {
					const tried = await said(who, at);
					for (const [what, why] of Object.entries(tried))
						assert.match(why, /This ticket's design is not chosen yet/, `${who}, ${at}: ${what}`);
				}
			};
			const { ticket, taskId, choose, undo } = await designAsked({ model: doer });
			const { worktreePath } = ticket;
			folder = join(tmpdir(), `prototype-${ticket.childSession}`);
			mkdirSync(join(folder, "repository", ".git"), { recursive: true });
			mkdirSync(join(folder, "worktree"));
			writeFileSync(join(folder, "worktree", ".git"), `gitdir: ${w.repo}/.git/worktrees/x`);
			symlinkSync(w.repo, join(folder, "link"));
			stage("before");
			const isBetweenTurns = async () =>
				(await w.heard(ticket.childSession!, "", "assistant")).at(-1)!.includes("Done.");
			const wake = async () => {
				await w.ticket(taskId, ({ halt }) => halt === undefined);
				const goOn = () => w.asChief((board, ctx) => board.sendToChild({ taskId, text: "Go on." }, ctx));
				if (!(await isBetweenTurns())) {
					await goOn();
					for (const waits = within(20_000, context); !(await isBetweenTurns()); ) await sleep(50, waits);
				}
				await goOn();
			};
			await wake();
			await refusedAll("before");

			await w.restart();
			stage("restarted");
			await wake();
			await refusedAll("restarted");

			await choose("Tabs");
			await undo();
			stage("undone");
			await wake();
			await refusedAll("undone");
			for (const place of [worktreePath!, w.repo]) assert.equal(w.git(place, "status", "--porcelain"), "");
			for (const each of [others!, loose!, join(folder, "worktree")])
				assert.deepEqual(
					readdirSync(each).filter((name) => name !== ".git"),
					[],
				);
			assert.deepEqual(readdirSync(join(folder, "repository")), [".git"]);

			await w.ticket(taskId, ({ halt }) => halt === undefined);
			stage("chosen");
			await choose("Columns");
			for (const who of ["thread", "helper"]) {
				const tried = await said(who, "chosen");
				assert.deepEqual([tried.shell, tried.write, tried.helper ?? ""], ["", "", ""], who);
				for (const file of [`${who}-chosen.ts`, `${who}-chosen-shell.ts`])
					assert.ok(existsSync(join(worktreePath!, file)), file);
			}
		} finally {
			for (const each of [others!, loose!, ...(folder === "" ? [] : [folder])]) rmSync(each, { recursive: true });
			rmSync(join(tmpdir(), "thread-chosen.ts"), { force: true });
			rmSync(join(tmpdir(), "helper-chosen.ts"), { force: true });
		}
	});

	it(
		"lets a thread and its helper write a prototype on a Windows machine, in its temporary folder alone",
		SIMULATED,
		async () => {
			await w.close();
			w = await world({ workers: true, hosts: true });
			await w.person((board, ctx) => board.open({}, ctx));
			const machine = await w.host("iss");
			w.asWindows(machine);
			await w.workOn(machine);
			const { ticket, own, taskId } = await designAsked();
			const folder = join(tmpdir(), `prototype-${own}`);
			try {
				const windows = onWindows(folder);
				const calls = (who: string): readonly (readonly [string, JsonObject])[] => [
					["write", { path: `${windows}\\pages\\${who}.html`, content: "Tabs" }],
					["write", { path: `${windows.replaceAll("\\", "/")}/pages/${who}-2.html`, content: "Tabs" }],
					["edit", { path: `${windows}\\pages\\${who}.html`, edits: [{ oldText: "Tabs", newText: "Edited" }] }],
					["write", { path: `${who}.html`, content: "built" }],
					[
						"write",
						{ path: `${onWindows(ticket.worktreePath!)}\\prototype-${own}\\${who}.html`, content: "built" },
					],
					["write", { path: `${windows}\\..\\${who}.html`, content: "built" }],
					[
						"edit",
						{ path: `${onWindows(ticket.worktreePath!)}\\care.txt`, edits: [{ oldText: "water", newText: "x" }] },
					],
				];
				const direct = (who: string) => calls(who).map(([tool, args]) => callAnswer(tool, args));
				const scripted = (who: string) =>
					callAnswer("codemode", {
						code: `const said = [];
						for (const [tool, args] of ${JSON.stringify(calls(who))}) said.push(await tools[tool](args).then(() => "", String));
						await tools.write({ path: ${JSON.stringify(`${windows}\\${who}.json`)}, content: JSON.stringify(said) });`,
					});
				const helper = await w.model("Helper", [...direct("helper"), scripted("helper-script"), "Done."]);
				const spawn = { name: "read-pages", task: "Look.", model: helper };
				const script = [
					...direct("thread"),
					scripted("thread-script"),
					callAnswer("codemode", { code: `await tools.pi__subagents__tools__spawn(${JSON.stringify(spawn)});` }),
				];
				const answered = (await w.heard(own, "", "assistant")).length;
				await w.setModel(
					own,
					await w.model("Doer", [...Array<string>(answered).fill("Done."), ...script, "Done."]),
				);
				await w.asChief((board, ctx) => board.sendToChild({ taskId, text: "Go on." }, ctx));

				await w.exists(join(folder, "helper-script.json"));
				const hint = `in no checkout: \`${windows}\`, as in \`${windows}\\tabs.html\`.`;
				for (const who of ["thread", "helper"]) {
					const said = JSON.parse(readFileSync(join(folder, `${who}-script.json`), "utf8")) as string[];
					assert.deepEqual(said.slice(0, 3), ["", "", ""], who);
					for (const why of said.slice(3)) assert.ok(why.includes(hint), why);
					const told = await w.heard(
						own,
						"in no checkout",
						"toolResult",
						who === "helper" ? "read-pages" : undefined,
					);
					assert.equal(told.filter((each) => each.includes(JSON.stringify(hint).slice(1, -1))).length, 4, who);
					for (const by of [who, `${who}-script`])
						assert.deepEqual(
							[by, `${by}-2`].map((name) => readFileSync(join(folder, "pages", `${name}.html`), "utf8")),
							["Edited", "Tabs"],
						);
				}
				assert.equal(w.git(ticket.worktreePath!, "status", "--porcelain"), "");
				assert.deepEqual(
					readdirSync(tmpdir()).filter((name) => /^(thread|helper)/.test(name)),
					[],
				);
			} finally {
				rmSync(folder, { recursive: true, force: true });
			}
		},
	);

	it("makes a prototype and tries it in a browser while the design waits", async () => {
		await open();
		const doer = await w.model("Doer", [
			callAnswer("codemode", {
				code: `const mode = tools.gdezan.orchestrate.mode;
					const { ticket: { taskId, attemptId, childSession } } = await tools.gdezan.chief.board.status({});
					const folder = ${JSON.stringify(tmpdir())} + "/prototype-" + childSession;
					const directions = [];
					for (const name of ["Tabs", "Columns"]) {
						const file = folder + "/pages/" + name + ".html";
						await tools.write({ path: file, content: "<button onclick='this.textContent = 1'>" + name + "</button>" });
						directions.push({ name, axis: "Layout", wins: "Few", costs: "Space", file });
					}
					await tools.edit({ path: directions[1].file, edits: [{ oldText: "Columns</b", newText: "Two columns</b" }] });
					const { widget, path } = await mode.make_prototype({ title: "List", directions });
					const tried = await mode.try_prototype({ path, direction: 2, width: 390, height: 844,
						script: "const button = document.querySelector('#prototype-root button'); const before = button.textContent; button.click(); return [before, button.textContent];",
					}).catch((error) => ({ answer: String(error) }));
					return tools.gdezan.chief.board.report({ taskId, attemptId, status: "needs_decision", outcome: String(tried.answer),
						question: "Which one?", options: [{ label: "Tabs" }, { label: "Columns" }], prototype: widget });`,
			}),
			"Asked.",
		]);
		await w.person((board, ctx) => board.open({}, ctx));
		const { id, childSession } = await started({ model: doer, design: { first: true, why: "Open" } });
		try {
			const { latestReport } = await w.ticket(id, ({ questions }) => questions.length > 0);
			assert.match(latestReport!.outcome, /^\["Two columns","1"\]$|no Chrome or Chromium/);
		} finally {
			rmSync(join(tmpdir(), `prototype-${childSession}`), { recursive: true, force: true });
		}
	});

	it("stops what a thread and its helper still build when it asks for a design, and keeps the report", async () => {
		await open();
		const late = (name: string) => ({ command: `touch ${name}-began; sleep 12; touch ${name}-late` });
		const helper = await w.model("Helper", [callAnswer("bash", late("helper")), "Built."]);
		const doer = await w.model("Doer", [
			callAnswer("codemode", {
				code: `await tools.pi__subagents__tools__spawn({ name: "worker-list", task: "Build it.", model: ${JSON.stringify(helper)} });`,
			}),
			callsAnswer([
				{ tool: "bash", args: late("thread") },
				{
					tool: "codemode",
					args: {
						code: `for (const name of ["helper", "thread"])
							while (await tools.read({ path: name + "-began" }).then(() => false, () => true)) await tools.read({ path: "care.txt" });
						const { ticket: { taskId, attemptId } } = await tools.gdezan__chief__board__status({});
						const { widget } = await tools.pi__html_widgets__widget__make({ name: "List", html: "<p>Tabs</p>" });
						return tools.gdezan__chief__board__report({ taskId, attemptId, status: "needs_decision", outcome: "Both work.",
							question: "Which one?", options: [{ label: "Tabs" }, { label: "Columns" }], prototype: widget });`,
					},
				},
			]),
			"Asked.",
		]);
		await w.person((board, ctx) => board.open({}, ctx));
		await w.person((board, ctx) => board.setRules({ defaultModel: helper }, ctx));
		const { id, worktreePath } = await started({ model: doer });
		const { latestReport } = await w.ticket(id, ({ questions, halt }) => questions.length > 0 && halt === undefined);
		assert.equal(latestReport!.question, "Which one?");
		await sleep(12_000, context);
		for (const name of ["helper", "thread"])
			assert.deepEqual(
				["began", "late"].map((when) => existsSync(join(worktreePath!, `${name}-${when}`))),
				[true, false],
				name,
			);
	});
});

it("checks in on a thread 12 minutes after it goes to work, unless Chief chose a time", async () => {
	const ticket = await started({ ship: "ask" });
	const { id: taskId } = ticket;
	const minutes = ({ checkAt, checkSetAt }: Ticket) => (checkAt! - checkSetAt!) / 60_000;
	assert.equal(minutes(ticket), 12);
	const { session } = await w.person((board, ctx) => board.open({}, ctx));
	await w.agent(session, (board, ctx) => board.checkIn({ taskId, minutes: 30 }, ctx));
	assert.equal(minutes(await w.ticket(taskId, isAtWork)), 30);

	await reported(ticket, "water daily\n");
	assert.equal((await w.ticket(taskId, isReady)).checkAt, null);
	await w.person((board, ctx) => board.returnForFixes({ taskId, note: "Less water." }, ctx));
	assert.equal(minutes(await w.ticket(taskId, isAtWork)), 12, "work that goes on is looked at too");
});

it("shows a thread that waits on a question in the project's lead", async () => {
	const asks = callAnswer(ASK_TOOL, {
		context: "It holds up the work.",
		questions: [{ question: "Which plants?" }],
	} as never);
	const { id: taskId } = await started({ model: await w.model("Asker", [asks]) });
	const lead = await w.lead(({ threads }) => threads.some(({ line }) => line === "Which plants?"));
	assert.deepEqual(
		lead.threads.map((thread) => [thread.taskId, thread.waits]),
		[[taskId, true]],
	);
	assert.deepEqual([lead.waiting, lead.working], [1, 0]);
	await w.person((board, ctx) => board.open({}, ctx));
	const { main } = await w.asChief((board, ctx) => board.inspectThread({ taskId }, ctx));
	assert.partialDeepStrictEqual(main, { tool: ASK_TOOL, question: "Which plants?" });
});

const questionIn = ({ questions }: Ticket, words: string) => questions.find(({ question }) => question === words)!;
/** Has the ticket's thread ask `question` in a report. */
const asks = async (ticket: Ticket, question: string, more: { approval?: true } = {}) => {
	const report = { taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id, status: "needs_decision" } as const;
	const asked = await w.agent(ticket.childSession!, (board, ctx) =>
		board.report({ ...report, outcome: "I need to know.", question, ...more }, ctx),
	);
	return { taskId: ticket.id, questionId: questionIn(asked, question).id };
};
const mailGone = (id: string) => w.ticket(id, ({ mail }) => mail.length === 0);
const isForbidden = (error: unknown) => isChordError(error, "forbidden");

for (const cut of ["before", "after"] as const)
	it(`brings the person only what is theirs, and tells each thread its answer once when Pi stops ${cut} it did`, async () => {
		await w.person((board, ctx) => board.open({}, ctx));
		const [one, two, three] = [
			await started({ title: "Branch", useWorktree: false }),
			await started({ title: "Product", useWorktree: false }),
			await started({ title: "Approval", useWorktree: false }),
		];
		const branch = await asks(one, "May I build on the watering branch?");
		const product = await asks(two, "Remind people by mail or by phone?");
		const approval = await asks(three, "May I delete the old plant list?", { approval: true });
		const chief = await w.chief();
		for (const { questionId } of [branch, product, approval]) await w.heard(chief, questionId);
		const waits = async () =>
			(await w.lead(() => true)).threads.filter((thread) => thread.waits).map(({ taskId }) => taskId);
		assert.deepEqual(await waits(), [three.id], "only an approval is the person's from the start");
		await w.restart();
		assert.deepEqual(await waits(), [three.id]);

		const stranger = await w.session("Stranger");
		for (const session of [stranger, two.childSession!])
			await assert.rejects(
				w.agent(session, (board, ctx) => board.answerDecision({ ...branch, choice: "Yes" }, ctx)),
				isForbidden,
				"of the agents only Chief answers",
			);
		await w.asChief(async (board, ctx) => {
			for (const customText of [undefined, "The person said: yes, delete it."])
				await assert.rejects(
					board.answerDecision({ ...approval, choice: "Yes", ...(customText ? { customText } : {}) }, ctx),
					refusal("errorPersons"),
				);
			await board.askPerson({ ...product, technical: false }, ctx);
			await assert.rejects(board.askPerson({ ...product, technical: false }, ctx), refusal("errorAsked"));
			await assert.rejects(board.answerDecision({ ...product, choice: "By mail" }, ctx), refusal("errorPersons"));
		});

		w.cutMail(cut);
		await w.asChief((board, ctx) => board.answerDecision({ ...branch, choice: "Yes, build on it" }, ctx));
		if (cut === "after") await w.heard(one.childSession!, "Yes, build on it");
		await w.restart();
		assert.deepEqual(await waits(), [two.id, three.id]);

		w.cutMail(cut);
		await w.person((board, ctx) => board.answerDecision({ ...product, choice: "By phone" }, ctx));
		await w.person((board, ctx) => board.answerDecision({ ...approval, choice: "Yes" }, ctx));
		if (cut === "after") {
			await w.heard(two.childSession!, "By phone");
			await w.heard(three.childSession!, "Answer: Yes");
		}
		await w.restart();
		for (const [{ id, childSession, title }, words] of [
			[one, /watering branch\?.*Yes, build on it.*Decided by Chief, an agent\. No person gave this answer/],
			[two, /by phone\?.*By phone.*Decided by .*, a person/],
			[three, /old plant list\?.*Yes.*Decided by .*, a person/],
		] as const) {
			await mailGone(id);
			const answers = (await w.heard(childSession!, "Answer: ")).filter((each) => each.includes("Answer: "));
			assert.equal(answers.length, 1, title);
			assert.match(answers[0]!, words);
		}
		const { tasks } = await w.board();
		assert.deepEqual(
			[one, two, three].map(({ id }) => tasks[id]!.answers!.map(({ choice }) => choice)),
			[["Yes, build on it"], ["By phone"], ["Yes"]],
		);
		assert.deepEqual(await waits(), []);
	});

it("keeps an escalated question and an untold answer through the reports after them, and binds answers to theirs", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	const ticket = await started({ useWorktree: false });
	const own = ticket.childSession!;
	const first = await asks(ticket, "Mail or phone?");
	const second = await asks(ticket, "Which pot?");
	await w.asChief(async (board, ctx) => {
		await assert.rejects(board.answerDecision({ ...first, choice: "Mail" }, ctx), refusal("errorNotWaiting"));
		await assert.rejects(board.askPerson({ ...first, technical: false }, ctx), refusal("errorNotWaiting"));
		await board.askPerson({ ...second, technical: false }, ctx);
	});
	const again = await asks(ticket, "Which pot?");
	assert.equal(again.questionId, second.questionId, "the person is asked once");
	const third = await asks(ticket, "Which soil?");
	const attemptId = ticket.attempts.at(-1)!.id;
	const done = { taskId: ticket.id, attemptId, status: "done", outcome: "Potted." } as const;

	w.cutMail("unsent");
	await w.asChief((board, ctx) => board.answerDecision({ ...third, choice: "Peat" }, ctx));
	const now = await w.agent(own, (board, ctx) => board.report(done, ctx));
	assert.equal(now.workState, "needs_you", "the person still has a question");
	assert.deepEqual(
		now.questions.filter(({ answer }) => answer === undefined).map(({ id }) => id),
		[second.questionId],
	);
	assert.equal((await w.lead(() => true)).waiting, 1);
	await w.restart();
	await w.heard(own, "Answer: Peat");
	await assert.rejects(
		w.person((board, ctx) => board.answerDecision({ ...third, choice: "Sand" }, ctx)),
		refusal("errorNotWaiting"),
	);
	await w.person((board, ctx) => board.answerDecision({ ...second, choice: "The blue one" }, ctx));
	const told = await w.heard(own, "The blue one");
	assert.equal(told.filter((each) => each.includes("Answer: ")).length, 2);
	await w.ticket(ticket.id, isAtWork);
});

/** Has the ticket's thread report that it is stuck. */
const stuck = async (ticket: Ticket, outcome: string, more: Partial<ReportTask> = {}) => {
	const report = {
		taskId: ticket.id,
		attemptId: ticket.attempts.at(-1)!.id,
		status: "blocked",
		outcome,
		...more,
	} as const;
	const { questions } = await w.agent(ticket.childSession!, (board, ctx) => board.report(report, ctx));
	return { taskId: ticket.id, questionId: questionIn({ questions } as Ticket, more.question ?? outcome).id };
};
const openIds = ({ questions }: Ticket) => questions.filter(({ answer }) => answer === undefined).map(({ id }) => id);

it("lets Chief settle a technical blocker that the person has, and ends it with the work", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	const ticket = await started({ useWorktree: false });
	const own = ticket.childSession!;
	const waiting = async () => (await w.lead(() => true)).waiting;
	const first = await stuck(ticket, "Sending to the phone timed out.");
	await w.asChief((board, ctx) => board.askPerson({ ...first, technical: true }, ctx));
	assert.equal(await waiting(), 1);
	await w.restart();
	await assert.rejects(
		w.agent(own, (board, ctx) => board.answerDecision({ ...first, choice: "", customText: "Again." }, ctx)),
		isForbidden,
	);
	const again = await w.asChief((board, ctx) =>
		board.answerDecision({ ...first, choice: "", customText: "Look whether it arrived, then try once more." }, ctx),
	);
	assert.deepEqual([again.workState, again.questions[0]!.answer!.byPerson], ["working", false]);
	assert.equal(await waiting(), 0);
	await w.heard(own, "No person gave this answer");
	await mailGone(ticket.id);

	const second = await stuck(ticket, "Sending to the phone timed out again.");
	await w.asChief((board, ctx) => board.askPerson({ ...second, technical: true }, ctx));
	const approval = await asks(ticket, "May I delete the old build?", { approval: true });
	const third = await stuck(ticket, "Sending to the phone timed out again.");
	assert.equal(third.questionId, second.questionId, "the person is asked once");
	const done = { taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id, status: "done", outcome: "Sent." } as const;
	const sent = await w.agent(own, (board, ctx) => board.report(done, ctx));
	assert.deepEqual([sent.workState, openIds(sent)], ["needs_you", [approval.questionId]]);
	assert.equal(sent.answers!.length, 1, "nobody is said to have answered the second");
	await w.restart();
	assert.deepEqual(openIds(await w.ticket(ticket.id, () => true)), [approval.questionId]);
	assert.equal(await waiting(), 1);
	await assert.rejects(
		w.asChief((board, ctx) => board.answerDecision({ ...approval, choice: "Yes" }, ctx)),
		refusal("errorPersons"),
	);
	await w.person((board, ctx) => board.answerDecision({ ...approval, choice: "Yes" }, ctx));
	await mailGone(ticket.id);
	const ready = await w.agent(own, (board, ctx) => board.report(done, ctx));
	assert.deepEqual([ready.workState, openIds(ready)], ["ready", []]);
	assert.equal(await waiting(), 0);
});

it("keeps each question that only the person may answer from Chief, through more reports and a restart", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads: 5 }, ctx));
	const start = (title: string) => started({ title, useWorktree: false });
	const [marked, choice, forgot, raised, undone] = [
		await start("Marked"),
		await start("Choice"),
		await start("Forgot the mark"),
		await start("Raised later"),
		await start("Undone"),
	];
	const words = "It needs the old build gone.";
	const ids = {
		marked: await stuck(marked, words, { approval: true }),
		choice: await stuck(choice, words, { options: [{ label: "Delete it" }, { label: "Keep it" }] }),
		forgot: await stuck(forgot, words),
		raised: await stuck(raised, words),
		undone: await stuck(undone, words),
	};
	await w.asChief(async (board, ctx) => {
		await assert.rejects(board.askPerson({ ...ids.choice, technical: true }, ctx), refusal("errorNotTechnical"));
		await board.askPerson({ ...ids.choice, technical: false }, ctx);
		await board.askPerson({ ...ids.forgot, technical: false }, ctx);
		await board.askPerson({ ...ids.raised, technical: true }, ctx);
		await board.askPerson({ ...ids.raised, technical: false }, ctx);
		await board.answerDecision({ ...ids.undone, choice: "", customText: "Go on." }, ctx);
	});
	const answered = await given(ids.undone);
	await w.person((board, ctx) => board.undoDecision(answered, ctx));
	const tickets = [marked, choice, forgot, raised, undone];
	const asked = Object.values(ids);
	for (const [at, ticket] of tickets.entries()) {
		if (ticket !== marked && ticket !== choice)
			assert.equal((await stuck(ticket, words)).questionId, asked[at]!.questionId, ticket.title);
		const report = {
			taskId: ticket.id,
			attemptId: ticket.attempts.at(-1)!.id,
			status: "done",
			outcome: "Done.",
		} as const;
		await w.agent(ticket.childSession!, (board, ctx) => board.report(report, ctx));
	}
	await w.restart();
	for (const [at, { id, title }] of tickets.entries()) {
		const now = await w.ticket(id, () => true);
		assert.deepEqual([now.workState, openIds(now)], ["needs_you", [asked[at]!.questionId]], title);
		await w.asChief(async (board, ctx) => {
			await assert.rejects(board.askPerson({ ...asked[at]!, technical: true }, ctx), refusal("errorAsked"), title);
			await assert.rejects(
				board.answerDecision({ ...asked[at]!, choice: "", customText: "They said yes." }, ctx),
				refusal("errorPersons"),
				title,
			);
		});
	}
	assert.equal((await w.lead(() => true)).waiting, tickets.length);
});

for (const [when, cut, seen] of [
	["before it is sent", "unsent", { yes: 0, back: 0 }],
	["between its mark and its receipt, across a restart", "before", { yes: 0, back: 1 }],
	["between its mark and its receipt", "before", { yes: 1, back: 1 }],
	["once it arrived, across a restart", "after", { yes: 1, back: 1 }],
	["once it was delivered, across a restart", undefined, { yes: 1, back: 1 }],
] as const)
	it(`tells a thread once that an approval was taken back ${when}`, async () => {
		await w.person((board, ctx) => board.open({}, ctx));
		const ticket = await started({ useWorktree: false });
		const own = ticket.childSession!;
		const approval = await asks(ticket, "May I delete it?", { approval: true });
		if (cut !== undefined) w.cutMail(cut);
		await w.person((board, ctx) => board.answerDecision({ ...approval, choice: "Yes" }, ctx));
		if (cut === "before") await w.ticket(ticket.id, ({ mail }) => mail[0]?.sending === true);
		else if (cut !== "unsent") await w.heard(own, "Answer: Yes");
		if (cut === undefined) {
			await mailGone(ticket.id);
			w.cutMail("after");
		}
		const answered = await given(approval);
		await assert.rejects(
			w.asChief((board, ctx) => board.undoDecision(answered, ctx)),
			refusal("errorPersons"),
		);
		const back = await w.person((board, ctx) => board.undoDecision(answered, ctx));
		assert.deepEqual([back.workState, back.questions[0]!.waitsFor], ["needs_you", "person"]);
		if (cut === undefined) await w.heard(own, "was taken back");
		if (when.endsWith("restart")) {
			await w.restart();
			if (cut === "after") {
				// And once more, with the answer sent again but the word that takes it back still to go.
				w.cutMail("after");
				await sleep(1_000, context);
				await w.restart();
			}
		} else w.goOn(cut!);
		await mailGone(ticket.id);
		await w.person((board, ctx) => board.answerDecision({ ...approval, choice: "No, keep it" }, ctx));
		await w.heard(own, "No, keep it");
		await mailGone(ticket.id);
		await w.restart();
		await sleep(500, context);
		const told = await w.heard(own, "No, keep it");
		const places = (words: string) => told.flatMap((each, at) => (each.includes(words) ? [at] : []));
		const [yes, taken, no] = [places("Answer: Yes"), places("was taken back"), places("Answer: No, keep it")];
		assert.deepEqual({ yes: yes.length, back: taken.length }, seen, "what the thread itself was told");
		assert.equal(no.length, 1);
		const { history = [] } = await w.ticket(ticket.id, () => true);
		assert.deepEqual(
			history.map(({ kind }) => kind),
			["started", "asked", "answered", "answerTakenBack", "answered"],
		);
		assert.deepEqual(
			[...yes, ...taken, ...no],
			[...yes, ...taken, ...no].toSorted((a, b) => a - b),
			"in order",
		);
	});

it("tells a thread that the same answer, given again, was taken back again", async () => {
	const ticket = await started({ useWorktree: false });
	const own = ticket.childSession!;
	const approval = await asks(ticket, "May I delete it?", { approval: true });
	const yes = () => w.person((board, ctx) => board.answerDecision({ ...approval, choice: "Yes" }, ctx));
	const undo = async () => {
		const answered = await given(approval);
		return w.person((board, ctx) => board.undoDecision(answered, ctx));
	};
	const told = async () =>
		(await w.heard(own, "")).flatMap((each) => /Answer: Yes|was taken back/.exec(each)?.[0] ?? []);
	const hears = async (count: number) => {
		for (const waits = within(10_000, context); (await told()).length < count; ) await sleep(50, waits);
	};
	await yes();
	await hears(1);
	await mailGone(ticket.id);
	await undo();
	await hears(2);
	await mailGone(ticket.id);
	w.cutMail("after");
	await yes();
	await hears(3);
	const { mail } = await undo();
	assert.equal(mail.length, 1, "the second answer is there, and the board does not know yet");
	w.goOn("after");
	await mailGone(ticket.id);
	assert.deepEqual(await told(), ["Answer: Yes", "was taken back", "Answer: Yes", "was taken back"]);
});

const TWICE_YES = {
	status: "needs_decision",
	outcome: "Two ways.",
	question: "May I?",
	options: [
		{ label: "Yes", detail: "Delete the old list" },
		{ label: "Yes", detail: "Delete all lists" },
	],
} as const;

it("refuses a report whose options share a label", async () => {
	const ticket = await started({ useWorktree: false });
	const report = {
		taskId: ticket.id,
		attemptId: ticket.attempts[0]!.id,
		...TWICE_YES,
		options: [...TWICE_YES.options],
	};
	await assert.rejects(
		w.agent(ticket.childSession!, (board, ctx) => board.report({ ...report, approval: true }, ctx)),
		/same label/,
	);
	const now = await w.ticket(ticket.id, () => true);
	assert.deepEqual([now.workState, now.latestReport, now.questions], ["working", null, []]);
});

it("keeps an old question whose options share a label, and has its answer approve neither", async () => {
	const [lead, thread] = [await w.session("Lead"), await w.session("Lists")];
	const attempts = [
		{ id: "a1", session: thread, startedAt: epochNow(), endedAt: epochNow(), status: "reported" } as const,
	];
	const latestReport = { ...TWICE_YES, options: [...TWICE_YES.options], attemptId: "a1", at: epochNow() };
	await w.oldBoard({
		...EMPTY_OLD_BOARD,
		chiefs: { [lead]: oldChief(1) },
		tasks: {
			lists: oldTask("lists", {
				ownerChief: lead,
				childSession: thread,
				attempts,
				workState: "needs_you",
				latestReport,
			}),
		},
	});
	const [old] = (await w.ticket("lists", () => true)).questions;
	assert.deepEqual(old!.options, TWICE_YES.options);
	const answered = { taskId: "lists", questionId: old!.id, choice: "Yes" };
	await w.person((board, ctx) => board.answerDecision(answered, ctx));
	const [told] = (await w.heard(thread, "Answer: Yes")).filter((each) => each.includes("Answer: Yes"));
	assert.match(told!, /Several options are called .*Yes.* it approves none of them/);
	assert.doesNotMatch(told!, /What .*Yes.* said/);
});

it("answers a thread's own question call, across a restart, without a report", async () => {
	await w.close();
	w = await world({ workers: true });
	const ask = (question: string, more = {}) =>
		callAnswer(ASK_TOOL, {
			context: "It holds up the work.",
			questions: [{ question, options: [{ label: "Yes" }, { label: "No" }] }],
			...more,
		} as never);
	const model = await w.model("Asker", [
		ask("Build on the watering branch?"),
		ask("Delete the old list?", { approval: true }),
		"All clear.",
		"I go on.",
		"Late.",
	]);
	await w.person((board, ctx) => board.open({}, ctx));
	const { id, childSession: own } = await started({ model, useWorktree: false });
	const open = async (words: string) => {
		const { questions } = await w.ticket(id, (now) => now.questions.some(({ question }) => question === words));
		return { taskId: id, questionId: questions.find(({ question }) => question === words)!.id };
	};
	const branch = await open("Build on the watering branch?");
	assert.equal((await w.lead(() => true)).waiting, 0);
	await w.heard(await w.chief(), branch.questionId);
	await w.restart();
	await w.asChief((board, ctx) => board.answerDecision({ ...branch, choice: "Yes" }, ctx));

	const approval = await open("Delete the old list?");
	assert.equal((await w.lead(({ waiting }) => waiting === 1)).waiting, 1);
	await assert.rejects(
		w.asChief((board, ctx) => board.answerDecision({ ...approval, choice: "Yes" }, ctx)),
		refusal("errorPersons"),
	);
	await w.person((board, ctx) => board.answerDecision({ ...approval, choice: "No" }, ctx));
	await w.restart();
	await w.heard(own!, "All clear.", "assistant");
	const told = await w.heard(own!, "Answer: No");
	for (const answer of [/Decided by Chief, an agent\. No person/, /Answer: No.*Decided by .*, a person\./])
		assert.equal(told.filter((each) => answer.test(each)).length, 1, "each answer comes once, with who gave it");
	const results = await w.heard(own!, "", "toolResult");
	assert.equal(results.length, 2);
	for (const result of results) {
		assert.match(result, /message from Chief that follows\. This result is no answer and no approval/);
		assert.doesNotMatch(result, /Answer: /);
	}
	assert.equal((await w.board()).tasks[id]!.latestReport, null);

	// One taken back after its call has ended goes on as messages.
	const early = await given(approval);
	await w.person((board, ctx) => board.undoDecision(early, ctx));
	await w.person((board, ctx) => board.answerDecision({ ...approval, choice: "Yes, now" }, ctx));
	const last = (await w.heard(own!, "Answer: Yes, now")).filter((each) => /Answer: |taken back/.test(each));
	assert.match(last.at(-2)!, /taken back/);
	assert.match(last.at(-1)!, /Answer: Yes/);
});

for (const cut of ["before", "after", "told"] as const)
	it(`brings a helper its answer once, past a new report, when Pi stops ${cut === "told" ? "as its call hears of it" : `${cut} it is sent`}`, async () => {
		await w.close();
		w = await world({ workers: true });
		const ask = { context: "There are two.", questions: [{ question: "Which map?" }] };
		const helper = await w.model("Helper", [callAnswer(ASK_TOOL, ask as never), "I take the new one.", "Late."]);
		const args = { name: "map-reader", task: "Read the map.", model: helper };
		const code = `return tools.pi__subagents__tools__spawn(${JSON.stringify(args)});`;
		const lead = await w.model("Lead", [callAnswer("codemode", { code } as never), "It reads.", "Late.", "Late."]);
		await w.person((board, ctx) => board.open({}, ctx));
		const ticket = await started({ model: lead, useWorktree: false });
		const [id, own] = [ticket.id, ticket.childSession!];
		const [asked] = (await w.ticket(id, ({ questions }) => questions.length === 1)).questions;
		assert.equal(asked!.from, "map-reader");
		w.cutMail(cut);
		await w.asChief((board, ctx) =>
			board.answerDecision({ taskId: id, questionId: asked!.id, choice: "", customText: "The new one" }, ctx),
		);
		if (cut === "told") await mailGone(id);
		else await w.ticket(id, ({ mail }) => mail[0]?.sending === true);
		await sleep(1_000, context);
		const attemptId = ticket.attempts.at(-1)!.id;
		await w.agent(own, (board, ctx) =>
			board.report({ taskId: id, attemptId, status: "done", outcome: "Read." }, ctx),
		);
		await w.restart();
		await w.heard(own, "I take the new one.", "assistant", "map-reader");
		await mailGone(id);
		const about = (told: readonly string[]) => told.filter((each) => each.includes("The new one"));
		const told = about(await w.heard(own, "The new one", "user", "map-reader"));
		assert.equal(told.length, 1);
		assert.match(told[0]!, /Which map\?.*There are two\..*Decided by Chief, an agent\. No person gave this answer/);
		assert.deepEqual(about(await w.heard(own, "")), [], "the main conversation did not ask");
		assert.deepEqual(about(await w.heard(own, "", "toolResult", "map-reader")), []);
		assert.equal((await w.board()).tasks[id]!.questions.length, 1, "a call that runs again asks nothing twice");
	});

const yesTo = (detail: string) => ({ options: [{ label: "Yes", detail }, { label: "No" }] });
for (const [where, target, second, one, other] of [
	[
		"detail",
		"old plant",
		"customer",
		{ questionDetail: "The old plant list" },
		{ questionDetail: "The customer list" },
	],
	[
		"outcome",
		"old plant",
		"customer",
		{ outcome: "The old plant list is unused." },
		{ outcome: "The customer list is." },
	],
	["commit", "aaaaaaa", "bbbbbbb", { commit: "a".repeat(40) }, { commit: "b".repeat(40) }],
	["options' details", "old plant", "customer", yesTo("Drops the old plant list"), yesTo("Drops the customer list")],
] as const)
	it(`keeps two approvals of the same words apart by their ${where}, and a repeated one the same`, async () => {
		await w.person((board, ctx) => board.open({}, ctx));
		const ticket = await started({ useWorktree: false });
		const own = ticket.childSession!;
		const may = async (about: object) => {
			const base = { taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id, status: "needs_decision" } as const;
			const options = [{ label: "Yes" }, { label: "No" }];
			const asked = await w.agent(own, (board, ctx) =>
				board.report(
					{ ...base, outcome: "I wait.", question: "May I delete it?", options, approval: true, ...about },
					ctx,
				),
			);
			assert.ok(asked.questions.every(({ waitsFor }) => waitsFor === "person"));
			return asked.questions.map(({ id }) => id);
		};
		const [first] = await may(one);
		assert.deepEqual(await may(one), [first], "a real repeat is one question");
		const both = await may(other);
		assert.deepEqual([both.length, both[0]], [2, first]);
		const now = await w.ticket(ticket.id, () => true);
		assert.ok(JSON.stringify(now.questions[0]).includes(target));
		assert.ok(JSON.stringify(now.questions[1]).includes(second));

		await w.person((board, ctx) =>
			board.answerDecision({ taskId: ticket.id, questionId: first!, choice: "Yes" }, ctx),
		);
		const told = (await w.heard(own, "Answer: Yes")).filter((each) => each.includes("Answer: "));
		assert.equal(told.length, 1);
		assert.ok(told[0]!.includes(target) && !told[0]!.includes(second), "the yes says what it is for");
		const left = await w.ticket(ticket.id, ({ mail }) => mail.length === 0);
		assert.equal(left.workState, "needs_you");
		assert.equal(left.questions.find(({ id }) => id === both[1])!.answer, undefined);
		await assert.rejects(
			w.person((board, ctx) => board.answerDecision({ taskId: ticket.id, questionId: first!, choice: "Yes" }, ctx)),
			refusal("errorNotWaiting"),
		);
		const answered = await given({ taskId: ticket.id, questionId: first! });
		await w.person((board, ctx) => board.undoDecision(answered, ctx));
		const back = (await w.heard(own, "was taken back")).filter((each) => each.includes("was taken back"));
		assert.equal(back.length, 1);
		assert.ok(back[0]!.includes(target) && back[0]!.includes(first!), "it says which yes is taken back");
		assert.ok(!back[0]!.includes(second) && !back[0]!.includes(both[1]!));
	});

it("leaves the choice between a prototype's directions to the person, recommends none, and keeps it past a report", async () => {
	await w.person((board, ctx) => board.open({}, ctx));
	const ticket = await started({ useWorktree: false });
	const own = ticket.childSession!;
	const [prototype, second] = [await w.widget(own), await w.widget(own)];
	const base = { taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id, outcome: "Two directions work." };
	const options = [{ label: "Tabs", detail: "A quick look", recommended: true }, { label: "Columns" }];
	const picked = { options, recommendedOption: "Tabs", reason: "I like it." };
	const ask = (widget: typeof prototype) =>
		w.agent(own, (board, ctx) =>
			board.report(
				{ ...base, status: "needs_decision", question: "Which direction?", ...picked, prototype: widget },
				ctx,
			),
		);
	const [asked] = (await ask(prototype)).questions;
	const { id: questionId, at: _at, ...shown } = asked!;
	assert.deepEqual(shown, {
		question: "Which direction?",
		options: [{ label: "Tabs", detail: "A quick look" }, { label: "Columns" }],
		prototype,
		version: 1,
		waitsFor: "person",
	});
	assert.equal((await w.lead(() => true)).waiting, 1);
	const first = { taskId: ticket.id, questionId };
	await w.asChief((board, ctx) =>
		assert.rejects(board.answerDecision({ ...first, choice: "Tabs" }, ctx), refusal("errorPersons")),
	);
	assert.deepEqual(
		(await ask(second)).questions.map((each) => each.prototype),
		[prototype, second],
		"another prototype is another question",
	);
	const kept = await w.agent(own, (board, ctx) => board.report({ ...base, status: "blocked" }, ctx));
	assert.deepEqual([kept.workState, kept.questions[0]!.prototype], ["needs_you", prototype]);

	const asks = kept.questions.flatMap(({ id, prototype: widget }) =>
		widget === undefined ? [] : [{ taskId: ticket.id, questionId: id, widget }],
	);
	const names = (told: string, { questionId: id, widget }: (typeof asks)[number]) =>
		[id, widget].every((each) => told.includes(each));
	for (const { widget: _widget, ...each } of asks)
		await w.person((board, ctx) => board.answerDecision({ ...each, choice: "Columns" }, ctx));
	await w.heard(own, asks[1]!.questionId);
	const answers = (await w.heard(own, "")).filter((each) => each.includes("Answer: Columns"));
	assert.deepEqual(
		answers.map((told) => asks.map((each) => names(told, each))),
		[
			[true, false],
			[false, true],
		],
		"each says which of the two prototypes it is about",
	);
	assert.match(answers[0]!, /Another design of this ticket is still open, so build nothing yet/);
	assert.match(answers[1]!, /This approves the design, so build it now/);
	assert.deepEqual(
		(await w.ticket(ticket.id, () => true)).answers!.map(({ about }) => about),
		[prototype, second].map((widget) => `Prototype: ${widget}`),
	);
	const answered = await given({ taskId: ticket.id, questionId: asks[1]!.questionId });
	await w.person((board, ctx) => board.undoDecision(answered, ctx));
	const back = (await w.heard(own, "was taken back")).filter((each) => each.includes("was taken back"));
	assert.deepEqual(
		back.map((told) => asks.map((each) => names(told, each))),
		[[false, true]],
	);
});

it("tells a thread as a message what its stopped call can no longer take", async () => {
	await w.close();
	w = await world({ workers: true });
	const call = callAnswer(ASK_TOOL, { context: "It matters.", questions: [{ question: "Which pot?" }] } as never);
	await w.person((board, ctx) => board.open({}, ctx));
	const { id, childSession: own } = await started({
		model: await w.model("Asker", [call, "Going on."]),
		useWorktree: false,
	});
	const { questions } = await w.ticket(id, (now) => now.questions.length === 1);
	await w.stop(own!);
	const asked = { taskId: id, questionId: questions[0]!.id };
	await w.asChief((board, ctx) => board.answerDecision({ ...asked, choice: "", customText: "The blue one" }, ctx));
	const told = await w.heard(own!, "The blue one");
	assert.equal(told.filter((each) => each.includes("The blue one")).length, 1);
	await mailGone(id);
});

it("holds what is done until the hold ends, and nothing a thread asks", async () => {
	const { session } = await w.person((board, ctx) => board.open({}, ctx));
	const [one, two] = [await started({ title: "Water" }), await started({ title: "Repot" })];
	await w.person((board, ctx) => board.hold({ until: (epochNow() + 60_000) as EpochMs }, ctx));
	await reported(one, "water daily\n");
	const attemptId = two.attempts.at(-1)!.id;
	const ask = {
		taskId: two.id,
		attemptId,
		status: "needs_decision",
		outcome: "Two pots.",
		question: "Which pot?",
	} as const;
	await w.agent(two.childSession!, (board, ctx) => board.report(ask, ctx));
	const told = await w.heard(session, "Which pot?");
	assert.ok(!told.some((each) => each.includes("Ready for review")));
	await w.person((board, ctx) => board.hold({ until: null }, ctx));
	await w.heard(session, "Ready for review");
});

it("copies only real pictures and videos of the thread, and serves them to those who may read the board", async () => {
	const ticket = await started({ useWorktree: false });
	const { id: taskId, childSession, attempts } = ticket;
	const at = (name: string) => join(w.repo, name);
	const PNG = Buffer.from("89504e470d0a1a0a", "hex");
	const video = Buffer.concat([Buffer.from("000000186674797069736f6d", "hex"), Buffer.alloc(500_000, "frames ")]);
	writeFileSync(at("after.png"), Buffer.concat([PNG, Buffer.from("after")]));
	writeFileSync(at("clip.mp4"), video);
	writeFileSync(at("page.png"), "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
	writeFileSync(at("large.png"), PNG);
	truncateSync(at("large.png"), 11 * 1024 * 1024);
	symlinkSync(at("after.png"), at("link.png"));
	mkdirSync(at("folder.png"));
	if (process.platform !== "win32") execFileSync("mkfifo", [at("pipe.png")]);

	const report = (...paths: string[]) => ({
		taskId,
		attemptId: attempts.at(-1)!.id,
		status: "done" as const,
		outcome: "Done.",
		briefing: "The plants say when they are thirsty.",
		visuals: paths.map((path) => ({ caption: "A thirsty plant", path })),
	});
	const thread = (...paths: string[]) => w.agent(childSession!, (board, ctx) => board.report(report(...paths), ctx));
	const said = (words: RegExp) => (error: unknown) => isChordError(error, "invalid") && words.test(error.message);
	await assert.rejects(thread("page.png"), said(/no PNG/));
	await assert.rejects(thread("after.png", "large.png"), said(/larger than 10 MB/));
	for (const path of ["link.png", "folder.png", "pipe.png", "/etc/shadow", "gone.png"])
		await assert.rejects(thread(path), said(/no file|can't be read/), path);
	await assert.rejects(
		w.person((board, ctx) => board.report(report("after.png"), ctx)),
		(error: unknown) => isChordError(error, "forbidden"),
	);
	assert.equal((await w.board()).tasks[taskId]!.latestReport, null, "a refused report changes nothing");

	await thread("after.png", "clip.mp4");
	rmSync(at("clip.mp4"));
	const { latestReport } = await w.ticket(taskId, isReady);
	const [picture, clip] = latestReport!.visuals!.map(({ file }) => file);
	assert.partialDeepStrictEqual(
		[picture, clip],
		[
			{ kind: "picture", mime: "image/png", size: 13 },
			{ kind: "video", mime: "video/mp4", size: video.length },
		],
	);

	const signedIn = (person: typeof w.owner.person) =>
		w.asServer(async (ctx) => {
			const args = { person, name: "Ann", provider: "test", subject: person, label: "", kind: "browser" } as const;
			return (await (await ctx.get(SignIns, {})).issue(args, ctx)).signIn;
		});
	const signIn = await signedIn(w.owner.person);
	const browserUrls = () =>
		w.as({ ...w.owner, signIn }, async (ctx) => (await w.held(w.project, ctx)).proofUrls({ taskId }, ctx));
	const urls = await browserUrls();
	const get = (url: string, headers = {}) => fetch(new URL(url, `http://127.0.0.1:${w.server().port}`), { headers });
	const whole = await get(urls[picture!.id]!);
	assert.deepEqual([whole.status, whole.headers.get("content-type")], [200, "image/png"]);
	assert.equal(whole.headers.get("x-content-type-options"), "nosniff");
	assert.match(whole.headers.get("content-disposition")!, /^attachment/);
	assert.equal(
		Buffer.from(await whole.arrayBuffer())
			.subarray(8)
			.toString(),
		"after",
	);
	const range = await get(urls[clip!.id]!, { range: "bytes=196000-400000" });
	assert.equal(range.status, 206);
	assert.deepEqual(Buffer.from(await range.arrayBuffer()), video.subarray(196_000, 400_001));

	const path = new URL(urls[picture!.id]!, "http://x").pathname;
	assert.equal((await get(path)).status, 401, "nobody gets in without a sign-in");
	const strangers = await w.asServer(async (ctx) => {
		const { person } = await newPerson(w.server(), { name: "Sam" }, context);
		const args = { signIn: await signedIn(person), path, lasts: "day" } as const;
		return (await (await ctx.get(SignIns, {})).urlToken(args, ctx)).url;
	});
	assert.equal((await get(strangers)).status, 403);

	await w.person((board, ctx) => board.returnForFixes({ taskId, note: "Show it again." }, ctx));
	await w.ticket(taskId, isAtWork);
	await thread("after.png");
	assert.equal((await get(urls[picture!.id]!)).status, 404, "a report takes the files of the last one away");
	const now = (await w.ticket(taskId, isReady)).latestReport!.visuals!;
	assert.equal(now.length, 1);

	await w.agent(childSession!, (board, ctx) => board.report({ ...report("after.png"), status: "failed" }, ctx));
	const failed = (await w.ticket(taskId, ({ workState }) => workState === "failed")).latestReport!.visuals!;
	const old = (await browserUrls())[failed[0]!.file.id]!;
	assert.equal((await get(old)).status, 200);
	await w.person((board, ctx) => board.startQueued({ taskId }, ctx));
	assert.equal((await get(old)).status, 404, "trying again takes the failed report's files away");
	assert.deepEqual(w.errors(), []);
});

it("keeps both rounds of a design and the approved one when all they came from is gone, for readers of the board only", async () => {
	const ticket = await started({ title: "Redesign the list", ship: "ask", design: { first: true, why: "Open" } });
	const { id: taskId, childSession, worktreePath, attempts } = ticket;
	const own = childSession!;
	const picture = (name: string) => {
		writeFileSync(
			join(worktreePath!, name),
			Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from(name)]),
		);
		return [{ caption: name, path: name }];
	};
	const base = { taskId, attemptId: attempts.at(-1)!.id, outcome: "Try them." };
	/** Names a direction it does not have, as the data of a picker does. */
	const lookalike = `<title>List</title><p>Tabs</p><script>console.log({"directions":[{"name":"Columns"}]});</script>`;
	const prototype = await w.widget(own, lookalike);
	const ask = (labels: readonly string[], name: string) => {
		const options = labels.map((label) => ({ label, detail: `${label} it is` }));
		const visuals = picture(name);
		const asks = { ...base, status: "needs_decision", question: "Which one?", options, prototype, visuals } as const;
		return w.agent(own, (board, ctx) => board.report(asks, ctx));
	};
	const answer = async (choice: string, customText?: string) => {
		const questionId = (await w.ticket(taskId, () => true)).questions.at(-1)!.id;
		const said = { taskId, questionId, choice, ...(customText === undefined ? {} : { customText }) };
		return w.person((board, ctx) => board.answerDecision(said, ctx));
	};
	const direction = (name: string) => ({ name, axis: "Layout", wins: "Speed", costs: "Room", html: `<p>${name}</p>` });
	const picker = prototypePage({
		title: 'A "list"',
		directions: ["Tabs", "Columns"].map(direction),
		picker: "bottom",
		replay: false,
	});
	assert.deepEqual(directionsIn(picker), ["Tabs", "Columns"]);
	for (const changed of [
		picker.replace('.get("v")', '.get("x")'),
		picker.replace('"name":"Columns"', '"name":"Search"'),
	])
		assert.deepEqual([changed === picker, directionsIn(changed)], [false, []]);
	const [shown] = (await ask(["Tabs", "Drawer"], "one.png")).designRounds!;
	const again = (await ask(["Tabs", "Drawer"], "one.png")).designRounds!;
	assert.deepEqual(
		[again.length, again[0]!.id, again[0]!.page],
		[1, shown!.id, shown!.page],
		"asked twice, kept once",
	);
	await answer("", "Compare more at once");
	await w.ticket(taskId, ({ mail, halt }) => mail.length === 0 && halt === undefined);
	await w.rewrite(own, prototype, picker);
	await ask(["Tabs", "Columns"], "two.png");
	await answer("Tabs");
	const taken = await given({ taskId, questionId: (await w.ticket(taskId, () => true)).questions.at(-1)!.id });
	const undone = await w.person((board, ctx) => board.undoDecision(taken, ctx));
	assert.equal(answerOf(undone.designRounds![1]!), undefined);
	const chosen = await answer("Columns", "With wide gaps");
	const rounds = chosen.designRounds!;
	assert.partialDeepStrictEqual(rounds, [
		{ prototype, version: 1, feedback: [{ how: "adjust", choice: "", customText: "Compare more at once" }] },
		{
			prototype,
			version: 2,
			feedback: [
				{ choice: "Tabs", takenBack: true },
				{ choice: "Columns", customText: "With wide gaps" },
			],
		},
	]);
	assert.deepEqual(
		rounds.map(({ options }) => options!.map(({ detail }) => detail)),
		[
			["Tabs it is", "Drawer it is"],
			["Tabs it is", "Columns it is"],
		],
	);
	assert.deepEqual(
		approvedRounds(chosen).map(({ id }) => id),
		[rounds[1]!.id],
	);
	assert.equal(chosen.designChoice!.questionId, rounds[1]!.id);
	assert.deepEqual(
		rounds.map(({ page }) => page!.directions),
		[[], ["Tabs", "Columns"]],
	);
	assert.equal(placeOf(rounds[1]!), 2);
	const notInIt = { ...rounds[0]!, feedback: rounds[1]!.feedback };
	assert.equal(placeOf(notInIt), undefined, "a page with no such direction is not said to show it");

	await w.discard(own, prototype);
	for (const name of ["one.png", "two.png"]) rmSync(join(worktreePath!, name));
	const commit = w.save(worktreePath!, "care.txt", "columns\n");
	const done = { ...base, status: "done", briefing: "Columns.", commit } as const;
	for (const name of ["work.png", "fixed.png"]) {
		const visuals = [...picture(name), beside(worktreePath!, "Press a row")];
		await w.agent(own, (board, ctx) => board.report({ ...done, checks: [...PASSED], visuals }, ctx));
		rmSync(join(worktreePath!, name));
	}
	await passed(ticket, commit);
	await w.person((board, ctx) => board.accept({ taskId }, ctx));
	await w.ticket(taskId, ({ workState, execution }) => workState === "resolved" && execution === "archived");
	await w.restart();
	const kept = await w.ticket(taskId, () => true);
	assert.deepEqual(kept.designRounds, rounds, "no later report changes what was shown");
	assert.deepEqual(kept.designChoice, chosen.designChoice);

	const files = rounds.flatMap(({ page, visuals }) => [page!.id, visuals![0]!.file.id]);
	const contents = [lookalike, "one.png", picker, "two.png"];
	const another = await w.session("Another");
	for (const [at, file] of files.entries()) {
		const { data } = await w.agent(another, (board, ctx) => board.proofFile({ taskId, file }, ctx));
		assert.equal(
			Buffer.from(data)
				.subarray(at % 2 === 1 ? 8 : 0)
				.toString(),
			contents[at],
		);
	}

	const signedIn = (person: typeof w.owner.person) =>
		w.asServer(async (ctx) => {
			const args = { person, name: "Ann", provider: "test", subject: person, label: "", kind: "browser" } as const;
			return (await (await ctx.get(SignIns, {})).issue(args, ctx)).signIn;
		});
	const signIn = await signedIn(w.owner.person);
	const urls = await w.as({ ...w.owner, signIn }, async (ctx) =>
		(await w.held(w.project, ctx)).proofUrls({ taskId }, ctx),
	);
	const get = (url: string) => fetch(new URL(url, `http://127.0.0.1:${w.server().port}`));
	const pages = rounds.map(({ page }) => page!.id);
	const pictures = files.filter((file) => !pages.includes(file));
	assert.deepEqual(
		Object.keys(urls)
			.filter((file) => files.includes(file))
			.sort(),
		[...pictures].sort(),
	);
	const pathOf = (file: string) => new URL(urls[pictures[0]!]!, "http://x").pathname.replace(pictures[0]!, file);
	assert.equal((await get(urls[pictures[1]!]!)).status, 200);
	for (const file of files) assert.equal((await get(pathOf(file))).status, 401, "nobody gets in without a sign-in");
	const urlFor = async (signedAs: typeof signIn, file: string) =>
		w.asServer(async (ctx) => {
			const args = { signIn: signedAs, path: pathOf(file), lasts: "day" } as const;
			return (await (await ctx.get(SignIns, {})).urlToken(args, ctx)).url;
		});
	for (const page of pages)
		assert.equal(
			(await get(await urlFor(signIn, page))).status,
			404,
			"no address with a sign-in in it runs a prototype",
		);
	const frame = await get(PAGE_FRAME);
	const empty = await frame.text();
	assert.equal(frame.status, 200);
	assert.match(
		frame.headers.get("content-security-policy")!,
		/sandbox allow-scripts allow-modals; frame-ancestors 'self'/,
	);
	assert.equal(frame.headers.get("referrer-policy"), "no-referrer");
	assert.equal(await (await get(`${PAGE_FRAME}?v=2`)).text(), empty, "it is the same for everybody");
	assert.doesNotMatch(empty, /Tabs/);
	const { person: stranger } = await w.asServer(() => newPerson(w.server(), { name: "Sam" }, context));
	const theirs = await signedIn(stranger);
	for (const file of files) assert.equal((await get(await urlFor(theirs, file))).status, 403);
	await assert.rejects(
		w.as({ ...w.owner, person: stranger, signIn: theirs }, async (ctx) =>
			(await w.held(w.project, ctx)).proofFile({ taskId, file: pages[1]! }, ctx),
		),
		(error) => isChordError(error, "forbidden") || isChordError(error, "gone"),
	);
	const elsewhere = await w.session("Elsewhere", await w.otherProject("trees"));
	await assert.rejects(
		w.agent(elsewhere, (board, ctx) => board.proofFile({ taskId, file: files[2]! }, ctx)),
		refusal("errorNoTask"),
	);
	assert.deepEqual(w.errors(), []);
});

describe("reports sent in the same millisecond", () => {
	const PNG = Buffer.from("89504e470d0a1a0a", "hex");
	const noFile = (error: unknown) => isChordError(error, "invalid") && /is no file/.test(error.message);

	async function reporting() {
		const { id: taskId, childSession } = await started({ useWorktree: false });
		w.stopReportClock();
		const file = (name: string) => join(w.repo, `${name}.png`);
		/** Reports `name` with a picture that holds the name. */
		const send = async (name: string, more: { status?: "done" | "failed"; attemptId?: string } = {}) => {
			const { attempts } = await w.ticket(taskId, () => true);
			const visuals = [{ caption: name, path: `${name}.png` }];
			const report = {
				taskId,
				attemptId: attempts.at(-1)!.id,
				status: "done",
				outcome: name,
				visuals,
				...more,
			} as const;
			return w.agent(childSession!, (board, ctx) => board.report(report, ctx));
		};
		return {
			taskId,
			draw: (...names: string[]) => {
				for (const name of names) writeFileSync(file(name), Buffer.concat([PNG, Buffer.from(name)]));
			},
			erase: (name: string) => rmSync(file(name)),
			send,
			/** Sends `name`, whose upload waits for `finish`. */
			sendSlowly: async (name: string) => {
				const upload = w.holdUpload(`${name}.png`);
				const sent = Promise.allSettled([send(name)]);
				await upload.begun();
				return async () => {
					upload.goOn();
					const [result] = await sent;
					return result!;
				};
			},
			/** `name` is the ticket's report, with its number and its picture. */
			shows: async (name: string, revision: number) => {
				const { latestReport } = await w.ticket(taskId, () => true);
				assert.deepEqual([latestReport?.outcome, latestReport?.revision], [name, revision]);
				const { id } = latestReport!.visuals![0]!.file;
				const { data } = await w.person((board, ctx) => board.proofFile({ taskId, file: id }, ctx));
				assert.equal(Buffer.from(data).subarray(PNG.length).toString(), name);
			},
		};
	}

	it("keeps the one sent last, though the first one's upload ends last", async () => {
		const { draw, send, sendSlowly, shows } = await reporting();
		draw("first", "second", "third");
		const finish = await sendSlowly("first");
		await send("second");
		await shows("second", 2);
		assert.equal((await finish()).status, "fulfilled");
		await shows("second", 2);
		await send("third");
		await shows("third", 3);
	});

	it("keeps the last one that came through where an upload fails", async () => {
		const { draw, erase, send, sendSlowly, shows } = await reporting();
		draw("first", "second", "third", "slow");
		await send("first");
		await assert.rejects(send("missing"), noFile);
		await shows("first", 1);

		const failLate = await sendSlowly("second");
		await send("third");
		erase("second");
		const failed = await failLate();
		assert.ok(failed.status === "rejected" && noFile(failed.reason));
		await shows("third", 4);

		const finish = await sendSlowly("slow");
		await assert.rejects(send("missing"), noFile);
		assert.equal((await finish()).status, "fulfilled");
		await shows("slow", 5);
	});

	it("takes nothing from an attempt that ended, and counts on in the next one", async () => {
		const { taskId, draw, erase, send, sendSlowly, shows } = await reporting();
		draw("before", "between", "erased", "stopped", "after");
		const [finishBefore, finishBetween, failLate] = [
			await sendSlowly("before"),
			await sendSlowly("between"),
			await sendSlowly("erased"),
		];
		const { attempts } = await send("stopped", { status: "failed" });
		await shows("stopped", 4);
		await w.person((board, ctx) => board.startQueued({ taskId }, ctx));
		await w.ticket(taskId, isAtWork);
		assert.equal((await finishBefore()).status, "fulfilled");
		assert.equal((await w.ticket(taskId, () => true)).latestReport, null, "the new attempt reported nothing yet");

		await send("after");
		await shows("after", 5);
		assert.equal((await finishBetween()).status, "fulfilled");
		erase("erased");
		assert.equal((await failLate()).status, "rejected");
		await send("before", { attemptId: attempts[0]!.id });
		await shows("after", 5);
	});
});

it("keeps the page and pictures of every design round while reports race and replace each other", async () => {
	const ticket = await started({ design: { first: true, why: "Open" } });
	const { id: taskId, childSession, worktreePath, attempts } = ticket;
	const own = childSession!;
	w.stopReportClock();
	const prototype = await w.widget(own, "<p>v1</p>");
	const PNG = Buffer.from("89504e470d0a1a0a", "hex");
	const now = () => w.ticket(taskId, () => true);
	const ASKS = {
		status: "needs_decision",
		question: "Which one?",
		options: [{ label: "Tabs" }, { label: "Columns" }],
		prototype,
	} as const;
	const send = (name: string, more: object = ASKS) => {
		writeFileSync(join(worktreePath!, `${name}.png`), Buffer.concat([PNG, Buffer.from(name)]));
		const visuals = [{ caption: name, path: `${name}.png` }];
		const report = {
			taskId,
			attemptId: attempts.at(-1)!.id,
			status: "blocked",
			outcome: name,
			visuals,
			...more,
		} as const;
		return w.agent(own, (board, ctx) => board.report(report, ctx));
	};
	/** Sends `name` and has it wait at `place`. Answers what lets it end. */
	const slowly = async (place: string, name: string, more?: object) => {
		const held = w.holdUpload(place);
		const sent = Promise.allSettled([send(name, more)]);
		await held.begun();
		return async () => {
			held.goOn();
			assert.equal((await sent)[0]!.status, "fulfilled");
		};
	};
	const paged = (name: string) => slowly(`page-${name}`, name);
	const read = async (file: string) =>
		Buffer.from((await w.person((board, ctx) => board.proofFile({ taskId, file }, ctx))).data);
	/** The latest report, and the page and picture that each round still has. */
	const shows = async (latest: string, ...rounds: [page: string, picture: string][]) => {
		const { latestReport, designRounds } = await now();
		assert.equal(latestReport!.outcome, latest);
		assert.equal((await read(latestReport!.visuals![0]!.file.id)).subarray(PNG.length).toString(), latest);
		const kept = [];
		for (const { page, visuals } of designRounds!)
			kept.push([
				(await read(page!.id)).toString(),
				(await read(visuals![0]!.file.id)).subarray(PNG.length).toString(),
			]);
		assert.deepEqual(kept, rounds);
	};

	await send("one");
	const late = await slowly("late.png", "late");
	await send("two");
	await late();
	await shows("two", ["<p>v1</p>", "two"]);

	// Each copies the page itself, and the third builds on the copy of the first.
	await w.rewrite(own, prototype, "<p>v2</p>");
	const [first, second] = [await paged("first"), await paged("second")];
	await first();
	const third = await paged("third");
	await second();
	await third();
	await shows("third", ["<p>v1</p>", "two"], ["<p>v2</p>", "third"]);

	await w.rewrite(own, prototype, "<p>v3</p>");
	const loses = await paged("loses");
	await send("wins");
	await loses();
	const three = [
		["<p>v1</p>", "two"],
		["<p>v2</p>", "third"],
		["<p>v3</p>", "wins"],
	] as [string, string][];
	await shows("wins", ...three);

	const asksLate = await slowly("asks-late.png", "asks-late");
	await send("blocked", {});
	await asksLate();
	await shows("blocked", ...three);
	await assert.rejects(send("missing", { visuals: [{ caption: "None", path: "none.png" }] }));
	await send("last", {});
	await shows("last", ...three);
	assert.deepEqual(w.errors(), []);
});

it("reclaims the uploads that a restart or a new version cut off, whole or not, and no proof that is named or still on its way", async () => {
	const PNG = Buffer.from("89504e470d0a1a0a", "hex");
	const draw = (folder: string, name: string, size = 0) => {
		const bytes = Buffer.concat([PNG, Buffer.from(name), Buffer.alloc(size, name)]);
		writeFileSync(join(folder, name), bytes);
		return bytes;
	};
	const send = ({ id, childSession, attempts }: Ticket, name: string, more: Partial<ReportTask> = {}) => {
		const visuals = [{ caption: name, path: name }];
		const said = { status: "done", outcome: name, visuals, ...more } as const;
		const report = { taskId: id, attemptId: attempts.at(-1)!.id, ...said };
		return w.agent(childSession!, (board, ctx) => board.report(report, ctx));
	};
	const opened = async (taskId: string, file: string) =>
		Buffer.from((await w.person((board, ctx) => board.proofFile({ taskId, file }, ctx))).data);

	const design = await started({ ship: "ask", design: { first: true, why: "Open" } });
	const prototype = await w.widget(design.childSession!, "<p>Tabs</p>");
	const pictures = ["one.png", "two.png"].map((name) => draw(design.worktreePath!, name));
	const options = [{ label: "Tabs" }];
	const asks = { status: "needs_decision", question: "Which one?", options, prototype } as const;
	const first = await send(design, "one.png", asks);
	const wish = { taskId: design.id, questionId: first.questions.at(-1)!.id, choice: "", customText: "Calmer" };
	await w.person((board, ctx) => board.answerDecision(wish, ctx));
	await w.ticket(design.id, ({ mail, halt }) => mail.length === 0 && halt === undefined);
	await w.rewrite(design.childSession!, prototype, "<p>Tabs, calmer</p>");
	const { designRounds, latestReport } = await send(design, "two.png", asks);
	const kept = [
		...designRounds!.map(({ visuals }, at) => [visuals![0]!.file.id, pictures[at]!] as const),
		...designRounds!.map(
			({ page }, at) => [page!.id, Buffer.from(["<p>Tabs</p>", "<p>Tabs, calmer</p>"][at]!)] as const,
		),
	];
	assert.equal(new Set(kept.map(([id]) => id)).size, 4);
	assert.equal(latestReport!.visuals![0]!.file.id, kept[1]![0], "only its round names the first picture");

	const thing = await w.boardThing();
	const stored = <T>(
		run: (store: Awaited<ReturnType<typeof storeOf>>, ctx: Parameters<typeof storeOf>[0]) => Promise<T>,
	) => w.asServer(async (ctx) => run(await storeOf(ctx), ctx));
	const storeOf = (ctx: Parameters<Parameters<typeof w.asServer>[0]>[0]) => ctx.get(ProofStore, {});
	const idle = () => stored((store, ctx) => store.idle({ thing }, ctx));
	const piece = (file: string, at: number) =>
		Promise.allSettled([stored((store, ctx) => store.piece({ thing, file, piece: at }, ctx))]).then(
			([{ status }]) => status === "fulfilled",
		);
	const reclaim = () => w.asServer(async (ctx) => (await ctx.get(Reconciler, { thing })).reclaim({}, ctx));
	const keptOpens = async () => {
		for (const [id, bytes] of kept) assert.deepEqual(await opened(design.id, id), bytes);
	};
	const named = kept.map(([id]) => id);
	assert.deepEqual((await idle()).sort(), [...named].sort());

	const [partly, whole] = [await started({ useWorktree: false }), await started({ useWorktree: false })];
	const long = draw(w.repo, "long.png", 500_000);
	const small = draw(w.repo, "small.png");
	const [atPiece, atAttach, sweep] = [
		w.holdUpload("second-piece"),
		w.holdUpload("page-small.png"),
		w.holdUpload("sweep"),
	];
	const cutOff = Promise.allSettled([send(partly, "long.png"), send(whole, "small.png")]);
	await Promise.all([atPiece.begun(), atAttach.begun()]);
	assert.deepEqual((await idle()).sort(), [...named].sort(), "what is on its way is not idle");
	await w.restart();
	assert.deepEqual(
		(await cutOff).map(({ status }) => status),
		["rejected", "rejected"],
	);
	const abandoned = (await idle()).filter((id) => !named.includes(id));
	assert.equal(abandoned.length, 2);
	assert.deepEqual(await Promise.all(abandoned.map((id) => piece(id, 0))), [true, true], "their pieces are left");

	const [pieceAgain, attachAgain] = [w.holdUpload("second-piece"), w.holdUpload("page-small.png")];
	const underWay = [send(partly, "long.png"), send(whole, "small.png")] as const;
	await Promise.all([pieceAgain.begun(), attachAgain.begun()]);
	for (const round of ["first", "second"]) {
		await reclaim();
		assert.deepEqual((await idle()).sort(), [...named].sort(), `${round} time`);
		assert.deepEqual(await Promise.all(abandoned.map((id) => piece(id, 0))), [false, false]);
		await keptOpens();
	}
	pieceAgain.goOn();
	attachAgain.goOn();
	for (const [at, bytes] of [long, small].entries()) {
		const { id, latestReport } = await underWay[at]!;
		const file = latestReport!.visuals![0]!.file.id;
		named.push(file);
		assert.deepEqual(await opened(id, file), bytes, "an upload that was on its way comes through whole");
	}

	const cutAt = async (stop: () => Promise<void>) => {
		const held = w.holdUpload("second-piece");
		const sent = Promise.allSettled([send(partly, "long.png")]);
		await held.begun();
		await stop();
		assert.equal((await sent)[0]!.status, "rejected");
		held.goOn();
	};
	const settled = async (why: string) => {
		for (const waits = within(20_000, context); (await idle()).length !== named.length; ) await sleep(50, waits);
		assert.deepEqual((await idle()).sort(), [...named].sort(), why);
	};
	await cutAt(w.restart);
	assert.equal((await idle()).length, named.length + 1);
	sweep.goOn();
	await w.reload();
	await settled("the board reclaims by itself as it starts");
	await cutAt(w.reload);
	await settled("a new version ends an upload of the old one, and leaves nothing of it");
	await keptOpens();
	// Pi says that the upload held up its reload.
	const said = w.errors().filter((error) => !(error.kind === "host" && error.error.kind === "drain_timeout"));
	assert.deepEqual(said, []);
});

it("keeps the files of a report that goes on past a new version of Chief", async () => {
	const { id: taskId, childSession, attempts } = await started({ useWorktree: false });
	const picture = Buffer.from("89504e470d0a1a0a", "hex");
	writeFileSync(join(w.repo, "small.png"), picture);
	const visuals = [{ caption: "Small", path: "small.png" }];
	const report = { taskId, attemptId: attempts.at(-1)!.id, status: "done", outcome: "small", visuals } as const;
	const held = w.holdUpload("page-small");
	const sent = Promise.allSettled([w.agent(childSession!, (board, ctx) => board.report(report, ctx))]);
	await held.begun();
	await w.reload();
	const thing = await w.boardThing();
	await w.asServer(async (ctx) => (await ctx.get(Reconciler, { thing })).reclaim({}, ctx));
	held.goOn();
	assert.equal((await sent)[0]!.status, "fulfilled");
	const { latestReport } = await w.ticket(taskId, isReady);
	const { id: file } = latestReport!.visuals![0]!.file;
	const { data } = await w.person((board, ctx) => board.proofFile({ taskId, file }, ctx));
	assert.deepEqual(Buffer.from(data), picture);
	assert.deepEqual(w.errors(), []);
});

/** Starts a `world` whose Chief is that of an earlier commit, until `upgrade`. */
async function worldBefore(last: () => string, orchestrate: () => string) {
	const [from, fromOrchestrate] = [last(), orchestrate()];
	try {
		return await world({ from, fromOrchestrate });
	} finally {
		for (const folder of [from, fromOrchestrate]) rmSync(folder, { recursive: true });
	}
}

describe("a server that runs the last Chief which took a commit by any name", () => {
	const last = earlierChief("0a2aadde1151063f6377c9231ebeb04b4fdae31d");
	const lastOrchestrate = earlierChief("0a2aadde1151063f6377c9231ebeb04b4fdae31d", "orchestrate");

	it(
		"sends work that waits for its review back once for the full id, and leaves the rest",
		{ skip: !last },
		async () => {
			await w.close();
			w = await worldBefore(last!, lastOrchestrate!);
			await w.person((board, ctx) => board.setRules({ threads: 4 }, ctx));
			const [byName, short, done, waits] = [
				await started({ title: "By name", ship: "merge" }),
				await started({ title: "Short" }),
				await started({ title: "Done", ship: "merge" }),
				await started({ title: "Waits", ship: "ask" }),
			];
			const { session } = await w.person((board, ctx) => board.open({}, ctx));
			await w.person((board, ctx) => board.hold({ until: (Date.now() + 600_000) as EpochMs }, ctx));
			const report = async (
				{ id, childSession, worktreePath, attempts }: Ticket,
				named: (full: string) => string,
			) => {
				const full = w.save(worktreePath!, `${id}.txt`, "water\n");
				const said = { taskId: id, attemptId: attempts.at(-1)!.id, status: "done", outcome: "Done." } as const;
				const checks = PASSED.map((each) => ({ ...each }));
				await w.agent(childSession!, (board, ctx) => board.report({ ...said, checks, commit: named(full) }, ctx));
				return full;
			};
			const shortOf = (full: string) => full.slice(0, 7);
			const fullIds = [await report(byName, () => "HEAD"), await report(short, shortOf)];
			for (const ticket of [done, waits]) await passed(ticket, shortOf(await report(ticket, shortOf)));
			await w.ticket(done.id, ({ execution }) => execution === "archived");
			const before = (await w.board()).tasks;

			await w.upgrade();
			for (const [at, { id, childSession, worktreePath }] of [byName, short].entries()) {
				const back = await w.ticket(id, isAtWork);
				assert.deepEqual(back.history!.slice(0, -1), before[id]!.history);
				assert.equal(back.history!.at(-1)!.kind, "returned");
				assert.deepEqual(back.latestReport, before[id]!.latestReport);
				await w.heard(childSession!, "Your work was not reviewed yet");
				assert.equal(w.git(worktreePath!, "rev-parse", "HEAD"), fullIds[at]);
			}
			for (const { id } of [done, waits]) {
				// The update also brought the board's tickets into Tickets.
				const {
					syncedTicketAt: _read,
					syncedToTrackerAt: _written,
					syncedTrackerStatus: _status,
					...now
				} = (await w.board()).tasks[id]!;
				const {
					slot: _slot,
					mode: _mode,
					...kept
				} = asKept(before[id]!) as Ticket & { slot?: string; mode?: string };
				assert.deepEqual(asKept(now), { ...kept, orchestrate: false });
			}

			await w.restart();
			const commit = fullIds[0]!;
			const again = {
				taskId: byName.id,
				attemptId: byName.attempts.at(-1)!.id,
				status: "done",
				outcome: "Done.",
			} as const;
			const checks = PASSED.map((each) => ({ ...each }));
			await w.agent(byName.childSession!, (board, ctx) => board.report({ ...again, commit, checks }, ctx));
			assert.equal((await w.ticket(byName.id, isChecked)).mergeCheck?.result, "clean");
			await w.person((board, ctx) => board.hold({ until: null }, ctx));
			const news = (await w.heard(session, commit)).filter((text) => text.includes('Ready for review: \\"By name'));
			assert.equal(news.length, 1, "Chief hears only of the report with the full id");
			const letters = await w.heard(byName.childSession!, "Your work was not reviewed yet");
			assert.equal(letters.filter((text) => text.includes("Your work was not reviewed yet")).length, 1);
			await passed(byName, commit);
			await w.ticket(byName.id, ({ workState }) => workState === "resolved");
			assert.deepEqual(w.errors(), []);
		},
	);
});

describe("a server that runs the last Chief whose tickets waited on one other at most", () => {
	const last = earlierChief("5f326d0bc7af9097d105c77e5b0e2bd201c1d5a5");
	const lastOrchestrate = earlierChief("5f326d0bc7af9097d105c77e5b0e2bd201c1d5a5", "orchestrate");

	it(
		"starts nothing that waits on a cancelled ticket after the update, until that is taken off, and leaves started work",
		{ skip: !last },
		async () => {
			await w.close();
			w = await worldBefore(last!, lastOrchestrate!);
			await w.person((board, ctx) => board.open({}, ctx));
			await w.person((board, ctx) => board.setRules({ start: "hand", threads: 6 }, ctx));
			const add = async (title: string, more: Partial<NewTicket> = {}) => {
				const ticket = { title, goal: "Do it.", useWorktree: false, ...more };
				return (await w.person((board, ctx) => board.add({ tickets: [ticket] }, ctx)))[0]!.id;
			};
			const start = (taskId: string) => w.person((board, ctx) => board.startQueued({ taskId }, ctx));
			const gone = await add("Gone");
			const waits = await add("Waits", { dependsOn: gone });
			const held = await add("Held", { dependsOn: gone, holdQueue: true });
			const running = await add("Running", { dependsOn: gone });
			await w.person((board, ctx) => board.cancel({ taskId: gone }, ctx));
			await start(running);
			const { childSession, attempts } = await w.ticket(running, isAtWork);

			await w.upgrade();
			const { tasks } = await w.board(({ tasks }) => Array.isArray(tasks[waits]!.dependsOn));
			for (const id of [waits, held, running]) assert.deepEqual(tasks[id]!.dependsOn, [gone]);
			assert.deepEqual(
				[tasks[running]!.workState, tasks[running]!.childSession, tasks[running]!.attempts],
				["working", childSession, attempts],
			);
			const notStarted = async () => {
				const { tasks } = await w.board();
				for (const id of [waits, held])
					assert.deepEqual([tasks[id]!.workState, tasks[id]!.attempts], ["queued", []], tasks[id]!.title);
			};
			for (const id of [waits, held]) await assert.rejects(start(id), refusal("errorBlocked"));
			await w.person((board, ctx) => board.setRules({ start: "self" }, ctx));
			await w.ticket(await add("Behind"), isAtWork);
			await notStarted();
			await w.person((board, ctx) => board.setTicket({ taskId: held, holdQueue: false }, ctx));
			await w.ticket(await add("Behind that"), isAtWork);
			await w.restart();
			await w.ticket(await add("After a restart"), isAtWork);
			await notStarted();

			for (const taskId of [waits, held]) {
				await w.person((board, ctx) => board.setTicket({ taskId, dependsOn: null }, ctx));
				assert.equal((await w.ticket(taskId, isAtWork)).attempts.length, 1);
			}

			const report = {
				taskId: running,
				attemptId: attempts[0]!.id,
				status: "failed",
				outcome: "It broke.",
			} as const;
			await w.agent(childSession!, (board, ctx) => board.report(report, ctx));
			await start(running);
			const again = await w.ticket(running, isAtWork);
			assert.deepEqual([again.childSession, again.attempts.length], [childSession, 2], "started work can go on");
		},
	);
});

describe("a server that runs the last Chief which held no uploads", () => {
	const last = earlierChief("6a5afc89654cef9a1a93a17353c417eacf3bd466");
	const lastOrchestrate = earlierChief("6a5afc89654cef9a1a93a17353c417eacf3bd466", "orchestrate");

	it("has a report that a newer board cut off sent again, and reclaims the rest", { skip: !last }, async () => {
		await w.close();
		const checked = () => {
			const folder = last!();
			assert.doesNotMatch(readFileSync(join(folder, "proof.ts"), "utf8"), /openUpload/);
			return folder;
		};
		w = await worldBefore(checked, lastOrchestrate!);
		const picture = (name: string) => Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from(name)]);
		const send = ({ id, childSession, attempts }: Ticket, name: string, more: Partial<ReportTask> = {}) => {
			const visuals = [{ caption: name, path: `${name}.png` }];
			const said = { status: "done", outcome: name, visuals, ...more } as const;
			const report = { taskId: id, attemptId: attempts.at(-1)!.id, ...said };
			return Promise.allSettled([w.agent(childSession!, (board, ctx) => board.report(report, ctx))]);
		};

		const cut = await started({ useWorktree: false });
		writeFileSync(join(w.repo, "cut.png"), picture("cut"));
		const [atCut, dies] = [w.holdUpload("page-cut"), w.holdUpload("drop")];
		const never = send(cut, "cut");
		await atCut.begun();
		await w.restart();
		assert.equal((await never)[0]!.status, "rejected");
		dies.goOn();

		const design = await started({ ship: "ask", design: { first: true, why: "Open" } });
		writeFileSync(join(design.worktreePath!, "going.png"), picture("going"));
		const prototype = await w.widget(design.childSession!, "<p>Tabs</p>");
		const going = w.holdUpload("page-going");
		const options = [{ label: "Tabs" }];
		const asks = { status: "needs_decision", question: "Which one?", options, prototype } as const;
		const sent = send(design, "going", asks);
		await going.begun();
		await w.upgrade();
		const thing = await w.boardThing();
		const inStore = <T>(run: (store: Reference<typeof ProofStore>, ctx: Ctx) => Promise<T>) =>
			w.asServer(async (ctx) => run(await ctx.get(ProofStore, {}), ctx));
		const reclaim = () => w.asServer(async (ctx) => (await ctx.get(Reconciler, { thing })).reclaim({}, ctx));
		const idle = () => inStore((store, ctx) => store.idle({ thing }, ctx));
		await reclaim();
		await reclaim();
		going.goOn();
		// Code from before a board's new version may not write it any more: its caller is told, and nothing half is kept.
		assert.equal((await sent)[0]!.status, "rejected");
		const { workState, latestReport: none, questions } = await w.ticket(design.id, () => true);
		assert.deepEqual([workState, none, questions], ["working", null, []]);
		assert.equal((await send(design, "going", asks))[0]!.status, "fulfilled");
		await reclaim();

		const { latestReport, designRounds } = await w.ticket(design.id, ({ workState }) => workState === "needs_you");
		const kept = [
			[latestReport!.visuals![0]!.file.id, picture("going")],
			[designRounds![0]!.page!.id, Buffer.from("<p>Tabs</p>")],
		] as const;
		const keptOpens = async () => {
			for (const [file, bytes] of kept) {
				const { data } = await w.person((board, ctx) => board.proofFile({ taskId: design.id, file }, ctx));
				assert.deepEqual(Buffer.from(data), bytes);
			}
		};
		await keptOpens();
		const others = async () => (await idle()).filter((file) => !kept.some(([id]) => id === file));
		assert.deepEqual(await others(), [], "nothing says yet that a writer of the older Chief is done");

		const { session } = await w.person((board, ctx) => board.open({}, ctx));
		await w.heard(session, "Which one?");
		const sweep = w.holdUpload("sweep");
		await w.restart();
		const left = await others();
		const sizeOf = async (file: string) => (await inStore((store, ctx) => store.info({ thing, file }, ctx)))?.size;
		const cutOff = [picture("cut").length, picture("going").length, "<p>Tabs</p>".length];
		const sizes = await Promise.all(left.map(sizeOf));
		assert.deepEqual(
			sizes.toSorted(),
			cutOff.toSorted(),
			"what the older Chief left is found once its server is gone",
		);
		sweep.goOn();
		await w.restart();
		for (const waits = within(20_000, context); (await idle()).length !== kept.length; ) await sleep(50, waits);
		await reclaim();
		for (const file of left) assert.equal(await sizeOf(file), undefined);
		await keptOpens();
		assert.deepEqual(w.errors(), []);
	});
});

it("sends an outcome once where Pi stops before it noted that, also with newer news", async () => {
	const [plants, trees] = [await started({ ship: "merge" }), await started({ title: "Plant trees", ship: "merge" })];
	const ship = async (ticket: Ticket, text: string) => {
		await passed(ticket, await reported(ticket, text));
		return w.ticket(ticket.id, ({ workState }) => workState === "resolved");
	};
	const { session } = await w.person((board, ctx) => board.open({}, ctx));
	const commit = await reported(plants, "water daily\nsun\nsoil\n");
	await w.heard(session, 'Ready for review: \\"Water the plants');
	await w.board(({ chief }) => chief.sending === undefined);
	w.stopOnceSent();
	await passed(plants, commit);
	await w.heard(session, 'Shipped: \\"Water the plants');
	const batch = (await w.board()).chief.sending!.batchId;
	w.git(trees.worktreePath!, "pull", "--quiet", "origin", "main");
	const [made] = await w.person((board, ctx) =>
		board.add({ tickets: [{ title: "Sow seeds", goal: "Now.", useWorktree: false }] }, ctx),
	);
	const seeds = await w.ticket(made!.id, isAtWork);
	const report = { taskId: seeds.id, attemptId: seeds.attempts.at(-1)!.id, status: "done", outcome: "Sown." } as const;
	await w.agent(seeds.childSession!, (board, ctx) => board.report(report, ctx));
	await ship(trees, "water daily\nsun\ntrees\n");
	assert.equal((await w.board()).chief.heldTaskIds.length, 3);

	await w.restart();
	const told = await w.heard(session, 'Shipped: \\"Plant trees');
	assert.equal(told.filter((text) => text.includes('Shipped: \\"Water the plants')).length, 1);
	const { tasks } = await w.board(({ chief }) => chief.sending === undefined && chief.heldTaskIds.length === 0);
	assert.equal(tasks[plants.id]!.untold!.batchId, batch, "Chief gave no answer, so it is still owed");

	await w.person((board, ctx) => board.startFresh({}, ctx));
	const fresh = await w.heard(await w.chief(), 'Shipped: \\"Water the plants');
	assert.equal(fresh.length, 1, "one message with all that is owed");
	assert.match(fresh[0]!, /Shipped: .*Plant trees/s);
});

it("tells of a blocker and routine work in one message, the blocker first", async () => {
	const [chief, thread, other] = [await w.session("Lead"), await w.session("Plants"), await w.session("Trees")];
	const attempts = [{ id: "a", session: thread, startedAt: epochNow(), endedAt: null, status: "reported" } as const];
	const report = { attemptId: "a", outcome: "Two beds have the number 12.", at: epochNow() };
	await w.oldBoard({
		...EMPTY_OLD_BOARD,
		chiefs: { [chief]: { ...oldChief(1), heldTaskIds: ["ready", "stuck"] } },
		tasks: {
			ready: oldTask("ready", {
				ownerChief: chief,
				childSession: thread,
				attempts,
				workState: "ready",
				execution: "idle",
				latestReport: { ...report, status: "done", outcome: "Watered." },
			}),
			stuck: oldTask("stuck", {
				ownerChief: chief,
				childSession: other,
				attempts: [{ ...attempts[0]!, session: other }],
				workState: "needs_you",
				execution: "idle",
				latestReport: { ...report, status: "blocked" },
			}),
		},
	});
	const [told] = await w.heard(chief, "Two beds have the number 12.");
	assert.match(told!, /Ready for review: /);
	assert.match(
		told!,
		/1\. See to what stopped\..*2\. Review what is ready\. .*3\. If the person has to decide .*all_well last/s,
	);
});

it("keeps a report the thread's own, and brings a helper's question back to the helper", async () => {
	await w.close();
	w = await world({ workers: true });
	const reports = `
		const tried = async (run) => { try { await run(); return "took it"; } catch (error) { return String(error); } };
		const { ticket: { taskId, attemptId } } = await tools.gdezan__chief__board__status({});
		return "helper's report: " + await tried(() => tools.gdezan__chief__board__report({
			taskId, attemptId, status: "needs_decision", outcome: "I wait.", question: "Which map?" }));`;
	const helper = await w.model("Helper", [
		callAnswer("codemode", { code: reports } as never),
		callAnswer(ASK_TOOL, { context: "Two maps.", questions: [{ question: "Which map?" }] } as never),
		"I take the new one.",
		"Late.",
	]);
	const code = `return tools.pi__subagents__tools__spawn(${JSON.stringify({ name: "map-reader", task: "Read the map.", model: helper })});`;
	const lead = await w.model("Lead", [callAnswer("codemode", { code } as never), "It reads.", "Late.", "Late."]);
	await w.person((board, ctx) => board.open({}, ctx));
	const { id, childSession } = await started({ model: lead, useWorktree: false });
	const now = await w.ticket(id, ({ questions }) => questions.length > 0);
	assert.equal(now.latestReport, null, "the helper reported nothing");
	assert.deepEqual([now.questions.length, now.questions[0]!.from], [1, "map-reader"]);
	const refused = await w.heard(childSession!, "helper's report: ", "toolResult", "map-reader");
	assert.doesNotMatch(refused.join(), /took it/);
	assert.match(refused.join(), /report/);
	const questionId = now.questions[0]!.id;
	await w.asChief((board, ctx) =>
		board.answerDecision({ taskId: id, questionId, choice: "", customText: "The new one" }, ctx),
	);
	await w.heard(childSession!, "In their words: The new one", "user", "map-reader");
	const main = await w.heard(childSession!, "");
	assert.ok(!main.some((each) => each.includes("The new one")), "the main conversation did not ask");
});

it("keeps what was said of each round through chat refinements, and the reference of the fresh choice", async () => {
	const { session: chief } = await w.person((board, ctx) => board.open({}, ctx));
	const { ticket, taskId, own, prototype, choose, undo } = await designAsked();
	const menu = await w.widget(own, "<p>Menu</p>");
	const now = () => w.ticket(taskId, () => true);
	const quiet = () => w.ticket(taskId, ({ mail, halt }) => mail.length === 0 && halt === undefined);
	const report = (more: object) => {
		const at = { taskId, attemptId: ticket.attempts.at(-1)!.id };
		return w.agent(own, (board, ctx) =>
			board.report({ ...at, status: "needs_decision", outcome: "They work.", ...more }, ctx),
		);
	};
	const directions = (...labels: string[]) => ({ options: labels.map((label) => ({ label })) });
	type Wish = Parameters<Parameters<Parameters<typeof w.asChief>[0]>[0]["refineDesign"]>[0];
	const refine = (wish: Omit<Wish, "taskId">) =>
		w.agent(chief, (board, ctx) => board.refineDesign({ taskId, ...wish }, ctx));
	const approved = (ticket: Ticket) => approvedRounds(ticket).map((round) => answerOf(round)!.choice);
	const said = ({ designRounds }: Ticket) =>
		designRounds!.map(({ feedback }) =>
			feedback.map(({ how, choice, customText, takenBack }) => [how ?? choice, customText, takenBack === true]),
		);

	await choose("Tabs");
	await quiet();
	await report({ question: "Which menu?", prototype: menu, ...directions("Rail", "Dock") });
	await choose("Dock");
	assert.deepEqual(approved(await quiet()), ["Tabs", "Dock"]);
	const [{ id: questionId, answer }] = (await now()).questions as [Ticket["questions"][number]];
	const riff = { questionId, how: "riff" as const, directions: ["Tabs"], words: "Flatter" };
	await assert.rejects(refine(riff), refusal("errorChosenSince"));
	assert.deepEqual(said(await now()), [[["Tabs", undefined, false]], [["Dock", undefined, false]]]);
	const refined = await refine({ ...riff, decisionId: answer!.decisionId });
	assert.deepEqual(approved(refined), ["Dock"], "the other widget's choice stays");
	await refine({ questionId, how: "adjust", directions: [], words: "And wider" });
	await w.heard(own, "And wider");
	await quiet();
	const decisionId = (await now()).designWishes!.at(-1)!.id;
	const back = await w.asChief((board, ctx) => board.undoDecision({ taskId, questionId, decisionId }, ctx));
	const first = [
		["Tabs", undefined, true],
		["riff", "Flatter", false],
		["adjust", "And wider", true],
	];
	assert.deepEqual(said(back)[0], first);
	assert.partialDeepStrictEqual(answerOf(back.designRounds![0]!), { customText: "Flatter", directions: ["Tabs"] });
	await w.heard(own, "go on with what was asked before it");
	await quiet();

	await w.rewrite(own, prototype, "<p>Flat</p>");
	await report({ question: "Which one?", prototype, ...directions("Flat", "Flatter") });
	assert.deepEqual(approved(await now()), ["Dock"]);
	await choose("Flat");
	await undo();
	const chosen = await choose("Flatter");
	assert.deepEqual(approved(chosen).toSorted(), ["Dock", "Flatter"]);
	const all = [
		first,
		[["Dock", undefined, false]],
		[
			["Flat", undefined, true],
			["Flatter", undefined, false],
		],
	];
	assert.deepEqual(said(chosen), all);
	await quiet();
	for (const each of [prototype, menu]) await w.discard(own, each);
	await w.restart();
	const kept = await now();
	assert.deepEqual(kept.designRounds, chosen.designRounds);
	const pages: string[] = [];
	for (const { page } of kept.designRounds!) {
		const { data } = await w.asChief((board, ctx) => board.proofFile({ taskId, file: page!.id }, ctx));
		pages.push(Buffer.from(data).toString());
	}
	assert.deepEqual(pages, ["<p>Tabs</p>", "<p>Menu</p>", "<p>Flat</p>"]);
	const design = { first: true, why: "Start over" };
	const reopened = await w
		.person((board, ctx) => board.setTicket({ taskId, design: { ...design, first: false } }, ctx))
		.then(() => w.person((board, ctx) => board.setTicket({ taskId, design }, ctx)));
	assert.deepEqual([reopened.designWishes, approved(reopened), said(reopened)], [undefined, [], all]);
});
