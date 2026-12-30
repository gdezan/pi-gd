// What a board does while a machine is out, on a real server: machines that the test takes away and gives back, real
// worktrees on each, and a real remote.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, sleep } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { callAnswer, within } from "@earendil-works/pi-roam/v1/testing";
import { GH, onGitHub } from "../../gd-git/test/fake-gh.ts";
import { standInGh } from "../../gd-git/test/world.ts";
import type { NewTicket, Ticket } from "../contract.ts";
import { HOST_RETRY_MS, type World, world } from "./board-world.ts";
import { hostFile } from "./hosts/contract.ts";

const LOST = "can't be reached now. Don't try it again yourself";
const BACK = "is back. Go on where you stopped";
const TOLD = "Pi asks for it once in a while";

let w: World;
let iss: MachineId;
let mill: MachineId;
const open = async (options: Parameters<typeof world>[0] = {}) => {
	w = await world({ hosts: true, ...options });
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads: 6, ship: "merge" }, ctx));
	[iss, mill] = [await w.host("iss"), await w.host("mill")];
	await w.workOn(iss);
};
beforeEach(() => open());
afterEach(() => w.close());

const isAtWork = ({ workState }: Ticket) => workState === "working";
const isResolved = ({ workState }: Ticket) => workState === "resolved";
const add = async (title: string, more: Partial<NewTicket> = {}): Promise<Ticket> => {
	const asked = { title, goal: `${title}.`, slot: "worker" as const, ...more };
	return (await w.person((board, ctx) => board.add({ tickets: [asked] }, ctx)))[0]!;
};
const started = async (title: string, more: Partial<NewTicket> = {}) => w.ticket((await add(title, more)).id, isAtWork);
/** Reports work of the thread's own, as done. */
async function report({ id, childSession, worktreePath, attempts }: Ticket, file: string): Promise<string> {
	const commit = w.save(worktreePath!, file, `${file}\n`);
	const checks = [{ command: "npm test", result: "passed" as const, purpose: "required" as const }];
	const attempt = { taskId: id, attemptId: attempts.at(-1)!.id };
	const done = { ...attempt, status: "done", outcome: "Done.", commit, checks } as const;
	await w.agent(childSession!, (board, ctx) => board.report(done, ctx));
	return commit;
}
const pass = (ticket: Ticket) =>
	w.asChief((board, ctx) => {
		const { revision, commit } = ticket.latestReport!;
		return board.review({ taskId: ticket.id, revision: revision!, commit: commit!, pass: true }, ctx);
	});
const checked = ({ id }: Ticket) => w.ticket(id, ({ mergeCheck }) => mergeCheck !== undefined);
const waitsFor = (machine: MachineId, ...tickets: readonly Ticket[]) =>
	w.board(({ outages }) => tickets.every(({ id }) => outages?.[machine]?.waiting.includes(id) === true));
const isBack = () => w.board(({ outages }) => outages === undefined);
const told = async (ticket: Ticket, words: string) =>
	(await w.heard(ticket.childSession!, ticket.goal)).filter((each) => each.includes(words)).length;
const merges = (title: string) =>
	w
		.git(w.remote, "log", "--format=%s", "main")
		.split("\n")
		.filter((each) => each === title).length;
/** Long enough for several tries. */
const tries = () => sleep(HOST_RETRY_MS * 4, context);

it("asks once for a lost machine whoever needs it, tells each thread and Chief once, and goes on once when it is back", async () => {
	// Two threads at work on `iss`, in a command that holds them until a file is there.
	const [first, second] = [join(w.base, "first-ends"), join(w.base, "second-ends")];
	const busy = async (name: string, file: string) =>
		w.model(name, [callAnswer("bash", { command: `until [ -e '${file}' ]; do sleep 0.05; done` }), "Fine."]);
	const water = await started("Water", { model: await busy("One", first) });
	const feed = await started("Feed", { model: await busy("Two", second) });
	for (const { id } of [water, feed]) await w.ticket(id, ({ execution }) => execution === "busy");
	const prune = await started("Prune");
	await w.workOn(mill);
	const paint = await started("Paint");
	await w.workOn(iss);
	const reviewed = await (async () => {
		await report(prune, "prune.txt");
		return checked(prune);
	})();

	w.lose(iss);
	await pass(reviewed);
	// Asked for before anyone knows that the machine is out, and after.
	const early = await add("Early");
	await waitsFor(iss, water, feed, prune, early);
	const next = await add("Next");
	const held = await add("Held", { holdQueue: true });
	const now = await waitsFor(iss, water, feed, prune, early, next);
	assert.equal(now.outages![iss]!.name, "iss");
	assert.deepEqual(Object.keys(now.outages!), [iss], "the other machine is fine");
	assert.ok(!now.outages![iss]!.waiting.includes(held.id), "a hold is what keeps this one");
	await w.heard(await w.chief(), TOLD);

	// The machine that is there does all of its work meanwhile.
	await report(paint, "paint.txt");
	await pass(await checked(paint));
	await w.ticket(paint.id, isResolved);
	await tries();

	const during = await w.board();
	assert.equal(during.tasks[next.id]!.workState, "queued");
	assert.equal(during.tasks[early.id]!.childSession, null);
	assert.equal(during.tasks[held.id]!.workState, "queued");
	assert.equal(during.tasks[prune.id]!.workState, "shipping");
	assert.equal(merges("Prune"), 0);
	const tried = w.tries(iss, "orchestrate");
	assert.ok(tried.length >= 3, `it is tried again and again: ${tried.length}`);
	for (const [at, time] of tried.slice(1).entries())
		assert.ok(time - tried[at]! >= HOST_RETRY_MS, `once in each interval: ${tried.map((each) => each - tried[0]!)}`);
	// Git that already ran when the machine was lost ends within the first interval.
	const late = w.tries(iss, "gd-git").filter((time) => time > tried[1]!);
	assert.deepEqual(late, [], "no step of a ticket is tried while its machine is known to be out");
	assert.deepEqual(w.tries(mill, "orchestrate"), []);

	for (const file of [first, second]) writeFileSync(file, "");
	for (const ticket of [water, feed]) await w.heard(ticket.childSession!, LOST);
	w.findAgain(iss);
	await isBack();
	for (const ticket of [water, feed]) await w.heard(ticket.childSession!, BACK);
	await w.ticket(prune.id, isResolved);
	for (const { id } of [early, next]) await w.ticket(id, isAtWork);
	await tries();

	const after = await w.board();
	assert.equal(after.tasks[held.id]!.workState, "queued", "a hold outlives an outage");
	for (const ticket of [early, next]) {
		const { attempts, childSession } = after.tasks[ticket.id]!;
		assert.equal(attempts.length, 1);
		const heard = await w.heard(childSession!, ticket.goal);
		assert.equal(heard.filter((each) => each.includes(ticket.goal)).length, 1, `${ticket.title} is asked for once`);
	}
	for (const { id } of [prune, paint])
		await w.ticket(id, ({ shipped }) => shipped?.how === "merge" && shipped.worktree?.state === "removed");
	assert.equal(
		w.git(w.repo, "worktree", "list").split("\n").length,
		1 + 4,
		"the repository, and one for each started ticket that did not merge",
	);
	assert.equal(merges("Prune"), 1);
	for (const ticket of [water, feed]) {
		assert.equal(await told(ticket, LOST), 1);
		assert.equal(await told(ticket, BACK), 1);
	}
	const chief = await w.heard(await w.chief(), TOLD);
	assert.equal(chief.filter((each) => each.includes(TOLD)).length, 1);
});

it("reads and saves rules at once while the project's machine says nothing", async () => {
	const ways = () => w.person((board, ctx) => board.shipWays({}, ctx));
	assert.equal((await ways())?.merge, null);
	w.lose(iss, "silent");
	await sleep(600, context);
	const from = Date.now();
	const { threads } = await w.person((board, ctx) => board.setRules({ threads: 3 }, ctx));
	assert.equal(threads, 3);
	assert.equal(await ways(), null);
	assert.ok(Date.now() - from < 5_000, `${Date.now() - from} ms`);
	assert.equal((await w.board()).rules.threads, 3);
	w.findAgain(iss);
});

it("finds a merge whose result was lost with the machine, and does not make it again", async () => {
	const water = await started("Water");
	await report(water, "water.txt");
	const ready = await checked(water);
	w.loseAfter(iss, "push");
	await pass(ready);
	await waitsFor(iss, water);
	assert.equal(merges("Water"), 1, "the push went through");
	assert.equal((await w.ticket(water.id, () => true)).workState, "shipping");
	w.findAgain(iss);
	const { shipped } = await w.ticket(water.id, isResolved);
	assert.equal(shipped?.how, "merge");
	assert.equal(merges("Water"), 1);
});

it("removes a merged worktree once its machine is back, also through a restart, and merges once", async () => {
	const water = await started("Water");
	await report(water, "water.txt");
	const ready = await checked(water);
	w.loseAfter(iss, "worktree,remove");
	await pass(ready);
	await w.exists(hostFile("out", iss));
	await tries();
	const leaving = await w.ticket(water.id, isResolved);
	assert.ok(leaving.shipped?.how === "merge");
	assert.deepEqual(leaving.shipped.worktree, { state: "leaving" });
	await w.restart();
	w.findAgain(iss);
	await w.ticket(water.id, ({ shipped }) => shipped?.how === "merge" && shipped.worktree?.state === "removed");
	assert.equal(existsSync(water.worktreePath!), false);
	assert.equal(merges("Water"), 1);
});

it("does not make a worktree again that may be there, and says so", async () => {
	w.loseAfter(iss, "worktree,add");
	const { id } = await add("Water");
	const { latestReport } = await w.ticket(id, ({ workState }) => workState === "failed");
	assert.match(latestReport!.outcome, /nobody knows whether that worktree exists/);
	w.findAgain(iss);
	await tries();
	const after = await w.ticket(id, () => true);
	assert.equal(after.workState, "failed");
	assert.equal(after.attempts.length, 1);
	assert.equal(w.git(w.repo, "worktree", "list").split("\n").length, 2);
});

it("tells of an outage once, also through a restart", async () => {
	const water = await started("Water");
	w.lose(iss);
	await waitsFor(iss, water);
	const session = await w.chief();
	await w.heard(session, TOLD);
	await w.board(({ outages }) => outages?.[iss]?.chiefTold === true);
	await w.restart();
	await waitsFor(iss, water);
	await tries();
	const chief = await w.heard(session, TOLD);
	assert.equal(chief.filter((each) => each.includes(TOLD)).length, 1);
	w.findAgain(iss);
	await isBack();
	assert.equal((await w.ticket(water.id, () => true)).workState, "working");
});

const worktrees = () => w.git(w.repo, "worktree", "list").split("\n").length - 1;
const begins = async () => {
	for (const waits = within("a worktree", context); worktrees() === 0; ) await sleep(20, waits);
	// Its setup and records too, up to where it stops.
	await sleep(500, context);
};

it("takes up the worktree that Git's plugin kept and the board did not, after a restart", async () => {
	w.cutMail("kept");
	const { id } = await add("Water");
	await begins();
	const { making, worktreeId } = await w.ticket(id, () => true);
	assert.equal(worktreeId, null);
	assert.ok(making, "it was asked for on the board first");
	await w.restart();
	const water = await w.ticket(id, isAtWork);
	assert.equal(water.worktreeId, making.id);
	assert.equal(water.making, undefined);
	assert.equal(worktrees(), 1);
	assert.equal(water.attempts.length, 1);
});

it("makes no second worktree after a restart where nothing says that the first one is whole, and says so", async () => {
	w.cutMail("made");
	const { id } = await add("Water");
	await begins();
	await w.restart();
	const failed = ({ workState }: Ticket) => workState === "failed";
	const { latestReport } = await w.ticket(id, failed);
	const path = /unfinished worktree at (\S+), on branch (\S+)\. Nothing was changed/.exec(latestReport!.outcome);
	assert.ok(path && existsSync(path[1]!), latestReport!.outcome);
	assert.equal(worktrees(), 1);
	// Started again by hand it still makes none, until a person settled what is there.
	await w.person((board, ctx) => board.startQueued({ taskId: id }, ctx));
	await w.ticket(id, (ticket) => failed(ticket) && ticket.attempts.length === 2);
	assert.equal(worktrees(), 1);
	w.git(w.repo, "worktree", "remove", "--force", path[1]!);
	w.git(w.repo, "branch", "-D", path[2]!);
	await w.person((board, ctx) => board.startQueued({ taskId: id }, ctx));
	await w.ticket(id, isAtWork);
	assert.equal(worktrees(), 1);
});

it("starts a ticket where its project is now, after a start that is known to have left nothing", async () => {
	const { id } = await add("Water", { baseBranch: "no-such-branch" });
	const failed = ({ workState }: Ticket) => workState === "failed";
	assert.equal((await w.ticket(id, failed)).making?.location.machine, iss);
	await w.workOn(mill);
	w.git(w.repo, "push", "--quiet", "origin", "main:no-such-branch");
	await w.person((board, ctx) => board.startQueued({ taskId: id }, ctx));
	assert.equal((await w.ticket(id, isAtWork)).making, undefined);
	assert.equal(worktrees(), 1);
	// It needs only the machine that the project is on now.
	w.lose(iss);
	await report(await w.ticket(id, isAtWork), "water.txt");
	assert.ok(await checked(await w.ticket(id, () => true)));
});

it("opens one pull request through an outage, and none again for one that a person closed meanwhile", async () => {
	standInGh(w.base, GH);
	process.env.FAKE_GH = join(w.base, "pulls.json");
	writeFileSync(process.env.FAKE_GH, "[]");
	w.git(w.repo, "remote", "set-url", "--push", "origin", onGitHub(w.base, w.remote));
	const pulls = () => JSON.parse(readFileSync(process.env.FAKE_GH!, "utf8")) as { state: string }[];
	await w.person((board, ctx) => board.setRules({ ship: "pull" }, ctx));
	w.beforePush(`echo push >> '${join(w.base, "pushes")}'`);
	const pushes = () => readFileSync(join(w.base, "pushes"), "utf8").trim().split("\n").length;

	const water = await started("Water");
	await report(water, "water.txt");
	const pushed = await checked(water);
	w.loseAfter(iss, "git,push");
	await pass(pushed);
	await waitsFor(iss, water);
	assert.deepEqual([pushes(), pulls().length], [1, 0]);
	w.findAgain(iss);
	assert.equal((await w.ticket(water.id, isResolved)).shipped!.how, "pull");
	assert.deepEqual([pushes(), pulls().length], [1, 1]);

	const feed = await started("Feed");
	await report(feed, "feed.txt");
	const opened = await checked(feed);
	w.loseAfter(iss, "pr,create");
	await pass(opened);
	await waitsFor(iss, feed);
	assert.equal(pulls().length, 2);
	writeFileSync(process.env.FAKE_GH, JSON.stringify([pulls()[0], { ...pulls()[1], state: "CLOSED" }]));
	w.findAgain(iss);
	const { shipProblem, workState } = await w.ticket(feed.id, (ticket) => ticket.shipProblem !== undefined);
	assert.equal(workState, "ready");
	assert.match(shipProblem!.said, /was closed/);
	assert.deepEqual([pushes(), pulls().length], [2, 2]);
});

it("keeps the time of the next try through a restart", async () => {
	await w.close();
	const retryMs = 12_000;
	await open({ retryMs });
	const water = await started("Water");
	w.lose(iss);
	await waitsFor(iss, water);
	const [first, ...more] = w.tries(iss, "orchestrate");
	assert.deepEqual(more, []);
	const { since } = (await w.board()).outages![iss]!;
	await w.restart();
	// This asks for the machine, and gets the answer that is known.
	assert.equal(await w.person((board, ctx) => board.shipWays({}, ctx)), null);
	assert.ok(Date.now() < first! + retryMs, "the new server is up before the next try is due");
	assert.equal(w.tries(iss, "orchestrate").length, 1, "it did not ask at its start");
	for (const waits = within("a try", context); w.tries(iss, "orchestrate").length < 2; ) await sleep(50, waits);
	const second = w.tries(iss, "orchestrate")[1]!;
	assert.ok(second - first! >= retryMs, `${second - first!} ms`);
	assert.equal((await w.board()).outages![iss]!.since, since, "it is the same outage");
});

it("keeps the word that a machine is back from a thread that rests for a claim, until it goes on", async () => {
	await w.person((board, ctx) => board.setRules({ threads: 2 }, ctx));
	const file = join(w.base, "b-ends");
	const model = await w.model("Held", [
		callAnswer("bash", { command: `until [ -e '${file}' ]; do sleep 0.05; done` }),
		"Fine.",
	]);
	const b = await started("B", { model });
	await w.ticket(b.id, ({ execution }) => execution === "busy");
	await w.workOn(mill);
	const a = await started("A");
	const claims = ({ id, childSession }: Ticket) =>
		w.agent(childSession!, (board, ctx) => board.claim({ taskId: id, claims: ["x"] }, ctx));
	await claims(a);
	await claims(b);

	w.lose(iss);
	await waitsFor(iss, b);
	await w.board(({ outages }) => outages?.[iss]?.told.includes(b.id) === true);
	writeFileSync(file, "");
	await w.heard(b.childSession!, LOST);
	await w.ticket(b.id, ({ execution }) => execution === "idle");
	// Another thread fills the place that it left.
	const d = await started("D");
	w.findAgain(iss);
	await isBack();
	await tries();
	assert.equal(await told(b, BACK), 0);

	// It is out once more while that word is held, so the word goes, and one that is true comes later.
	w.lose(iss);
	await waitsFor(iss, b);
	await tries();
	assert.deepEqual((await w.board()).tasks[b.id]!.mail, []);
	w.findAgain(iss);
	await isBack();
	await w.restart();
	await tries();
	assert.deepEqual([await told(b, BACK), await told(b, LOST)], [0, 1]);

	const ships = async (ticket: Ticket) => {
		await report(ticket, `${ticket.title}.txt`);
		await pass(await checked(ticket));
		await w.ticket(ticket.id, isResolved);
	};
	await ships(d);
	await tries();
	assert.equal(await told(b, BACK), 0, "there is room, and A is still before it");
	const e = await started("E");
	await ships(a);
	await w.heard(b.childSession!, "It is your turn");
	assert.deepEqual([await told(b, BACK), await told(b, LOST)], [1, 1]);
	assert.equal((await w.board()).tasks[e.id]!.workState, "working");
});
