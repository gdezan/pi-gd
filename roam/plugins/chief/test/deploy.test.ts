// Deployments of merged work beside the threads that the rules allow: on a real server, with nothing really deployed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { isChordError, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { takesPlace } from "../claims.ts";
import type { Board, NewTicket, Ticket, TicketChange } from "../contract.ts";
import { chiefContext, threadInstructions } from "../instructions.ts";
import { type World, world } from "./board-world.ts";

/** The last Chief that knew no deployments. */
const LAST = "78eead6e7f794eac1333ab794eea48a4557ce5a5";

/** What the deployments here change, as far as the board knows. */
const HOST = "artemis";

let w: World;
const refusal = (key: string) => (error: unknown) =>
	isChordError(error, "invalid") && JSON.stringify(error).includes(key);
const isAtWork = ({ workState }: Ticket) => workState === "working";
const isPutAway = ({ execution }: Ticket) => execution === "archived";

const addAll = async (...tickets: Partial<NewTicket>[]) =>
	(
		await w.person((board, ctx) =>
			board.add({ tickets: tickets.map((each) => ({ title: "Work", goal: "Do it.", ...each })) }, ctx),
		)
	).map(({ id }) => id);
const add = async (title: string, more: Partial<NewTicket> = {}) => {
	const [id] = await addAll({ title, goal: `${title}.`, ...more });
	return id!;
};
const set = (taskId: string, change: Omit<TicketChange, "taskId">) =>
	w.person((board, ctx) => board.setTicket({ taskId, ...change }, ctx));
const start = (taskId: string) => w.person((board, ctx) => board.startQueued({ taskId }, ctx));
const resolve = (taskId: string) => w.person((board, ctx) => board.resolve({ taskId, reason: "Enough." }, ctx));
const cancel = (taskId: string) => w.person((board, ctx) => board.cancel({ taskId }, ctx));
const states = async () =>
	Object.fromEntries(Object.values((await w.board()).tasks).map(({ title, workState }) => [title, workState]));
const report = async (id: string, status: "done" | "failed" | "blocked", more: { commit?: string } = {}) => {
	const { childSession, attempts } = await w.ticket(id, isAtWork);
	const said = { taskId: id, attemptId: attempts.at(-1)!.id, status, outcome: `It is ${status}.`, ...more };
	return w.agent(childSession!, (board, ctx) => board.report(said, ctx));
};
const review = async (id: string, pass: boolean) => {
	const { latestReport } = await w.ticket(id, ({ workState }) => workState === "ready");
	const verdict = { taskId: id, revision: latestReport!.revision!, commit: null, pass };
	return w.asChief((board, ctx) => board.review(verdict, ctx));
};
/** A ticket whose work is merged, as far as the board knows. */
const merged = async (title = "Merged") => {
	const id = await add(title, { useWorktree: false });
	await w.ticket(id, isAtWork);
	await resolve(id);
	await w.ticket(id, isPutAway);
	return id;
};
/** Each of them started once, in a thread of its own, which got its brief once. */
const startedOnce = async (...ids: string[]) => {
	const { tasks } = await w.board();
	for (const id of ids) {
		const { title, attempts, history = [], childSession, execution } = tasks[id]!;
		assert.equal(attempts.length, 1, title);
		assert.equal(history.filter(({ kind }) => kind === "started").length, 1, title);
		// Nobody reads a thread that was put away.
		if (execution !== "archived") assert.equal((await w.heard(childSession!, `Goal: ${title}.`)).length, 1, title);
	}
	assert.equal(new Set(ids.map((id) => tasks[id]!.childSession)).size, ids.length);
};

const prepare = async (threads: number) => {
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads }, ctx));
};

describe("with this Chief", () => {
	beforeEach(async () => {
		w = await world();
	});
	afterEach(() => w.close());

	it("starts a deployment beside full places, and fills every place beside a deployment", async () => {
		await prepare(2);
		const done = await merged();
		const [one, two] = [await add("One"), await add("Two")];
		for (const id of [one, two]) await w.ticket(id, isAtWork);

		// The same work with and without the mark, both added while all places are taken.
		const [plain, deploy, next] = await addAll(
			{ title: "Unmarked", goal: "Unmarked.", useWorktree: false, dependsOn: done },
			{ title: "Deploy", goal: "Deploy.", deploy: HOST, dependsOn: done },
			{ title: "Next deploy", goal: "Next deploy.", deploy: HOST, dependsOn: done },
		);
		const running = await w.ticket(deploy!, isAtWork);
		assert.deepEqual([running.worktreeId, running.branch, running.mode], [null, null, "solo"]);
		const waiting = { Unmarked: "queued", "Next deploy": "queued" };
		assert.partialDeepStrictEqual(await states(), { One: "working", Two: "working", Deploy: "working", ...waiting });
		assert.match(threadInstructions(running, await w.board()), /This is a deployment to `artemis`/);
		const context = chiefContext(await w.board(), {});
		assert.match(context, new RegExp(`Next deploy \\|.*deployment.*waits until deployment \`${deploy}\``));

		await resolve(one);
		await w.ticket(plain!, isAtWork);
		await resolve(two);
		const three = await add("Three");
		await w.ticket(three, isAtWork);
		await add("Four");
		assert.partialDeepStrictEqual(
			await states(),
			{ Unmarked: "working", Three: "working", Four: "queued", Deploy: "working", "Next deploy": "queued" },
			"a deployment at work takes no place, and adds none",
		);

		await w.restart();
		await w.ticket(deploy!, isAtWork);
		assert.partialDeepStrictEqual(await states(), { Four: "queued", "Next deploy": "queued" });

		await report(deploy!, "done");
		await w.ticket(deploy!, ({ workState }) => workState === "ready");
		await review(deploy!, false);
		assert.partialDeepStrictEqual(await states(), { "Next deploy": "queued" }, "it can still go back to work");
		await w.person((board, ctx) => board.returnForFixes({ taskId: deploy!, note: "Show that it loaded." }, ctx));
		await report(deploy!, "done");
		await review(deploy!, true);
		const { shipped } = await w.ticket(deploy!, isPutAway);
		assert.equal(shipped?.how, "none", "a passed review closes it, and nothing is merged");
		await w.ticket(next!, isAtWork);
		assert.partialDeepStrictEqual(await states(), { Four: "queued" });
		await w.restart();
		await startedOnce(one, two, plain!, deploy!, next!, three);
		assert.deepEqual(w.errors(), []);
	});

	it("starts a deployment while a worktree of other work is still set up", async () => {
		await prepare(2);
		const done = await merged();
		const setup = join(w.base, "set-up");
		const scripts = [
			{ name: "Setup", command: `while [ ! -e ${setup} ]; do sleep 0.1; done`, runOnWorktreeCreate: true },
		];
		w.save(w.repo, "t3.json", JSON.stringify({ scripts }));
		w.git(w.repo, "push", "--quiet", "origin", "main");
		const slow = await add("Slow");
		await w.ticket(slow, ({ making }) => making !== undefined);
		await w.ticket(await add("Deploy", { deploy: HOST, dependsOn: done }), isAtWork);
		assert.equal((await states()).Slow, "launching");
		execFileSync("touch", [setup]);
		await w.ticket(slow, isAtWork);
	});

	it("keeps to holds, prerequisites, a start by hand and one deployment at a time, past restarts and stops", async () => {
		await prepare(1);
		const done = await merged();
		const work = await add("Work", { useWorktree: false });
		await w.ticket(work, isAtWork);
		const gone = await add("Gone");
		const parked = await add("Parked", { holdQueue: true });
		const [onGone, onParked, held] = await addAll(
			...["On gone", "On parked", "Held"].map((title, at) => ({
				title,
				goal: `${title}.`,
				deploy: HOST,
				dependsOn: [done, [gone, parked][at] ?? []].flat(),
				holdQueue: at === 2,
			})),
		);
		await cancel(gone);
		const passedOver = async (...ids: (string | undefined)[]) => {
			const { tasks } = await w.board();
			for (const id of ids) assert.deepEqual([tasks[id!]!.workState, tasks[id!]!.attempts], ["queued", []], id);
		};
		// Behind all others, so each one before it was passed over.
		const last = await add("Last", { deploy: HOST, dependsOn: done });
		await w.ticket(last, isAtWork);
		await passedOver(onGone, onParked, held);
		await w.restart();
		await w.ticket(last, isAtWork);
		await passedOver(onGone, onParked, held, parked);
		await assert.rejects(start(onGone!), refusal("errorBlocked"));
		await assert.rejects(start(held!), refusal("errorDeploying"), "not even by hand");
		await w.ticket(held!, ({ condition }) => condition?.kind === "waiting" && condition.on === "tickets");

		// Failed, it is over once its thread rests. It may go on only while no other one does.
		await report(last, "failed");
		await w.ticket(last, ({ workState, execution }) => workState === "failed" && execution !== "busy");
		await passedOver(held);
		await set(held!, { holdQueue: false });
		await w.ticket(held!, isAtWork);
		await assert.rejects(start(last), refusal("errorDeploying"));
		const goOn = () => w.asChief((board, ctx) => board.sendToChild({ taskId: last, text: "Go on." }, ctx));
		await assert.rejects(goOn(), refusal("errorDeploying"));

		// What it did so far is not known, so it keeps the target while it waits for an answer.
		await report(held!, "blocked");
		await assert.rejects(start(last), refusal("errorDeploying"));
		const queued = await add("After the stop", { deploy: HOST, dependsOn: done });
		await passedOver(queued, onGone, onParked);
		await cancel(held!);
		await w.ticket(queued, isAtWork);
		const { tasks } = await w.board();
		assert.equal(tasks[held!]!.execution, "archived", "the stopped thread is put away first");
		await resolve(queued);
		await w.ticket(queued, isPutAway);
		await goOn();
		await w.ticket(last, isAtWork);
		await resolve(last);
		await w.ticket(last, isPutAway);

		await w.person((board, ctx) => board.setRules({ start: "hand" }, ctx));
		await set(onGone!, { dependsOn: done });
		await w.restart();
		await passedOver(onGone, onParked);
		await start(onGone!);
		await w.ticket(onGone!, isAtWork);
		await startedOnce(work, last, held!, queued, onGone!);
		assert.equal((await states()).Work, "working", "none of this touched the thread at work");
	});

	it("gives threads that waited for a claim or a repair no place by a deployment, nor the other way round", async () => {
		await prepare(3);
		const done = await merged();
		const [first, claimed, failing] = [await add("First"), await add("Claimed"), await add("Failing")];
		const base = w.git(w.repo, "rev-parse", "HEAD");
		const fails = { command: "npm test", test: "waters the plants", error: "It is dry", base };
		for (const id of [first, claimed, failing]) await w.ticket(id, isAtWork);
		for (const id of [first, claimed]) {
			const { childSession } = await w.ticket(id, isAtWork);
			await w.agent(childSession!, (board, ctx) => board.claim({ taskId: id, claims: ["x"] }, ctx));
		}
		for (const id of [first, failing]) {
			const { childSession } = await w.ticket(id, isAtWork);
			await w.agent(childSession!, (board, ctx) => board.claimFailure({ taskId: id, ...fails }, ctx));
		}
		// Both rest for the first one, and their places go to other work.
		const [three, four] = [await add("Three"), await add("Four")];
		for (const id of [three, four]) await w.ticket(id, isAtWork);
		const deploy = await add("Deploy", { deploy: HOST, dependsOn: done });
		await w.ticket(deploy, isAtWork);
		const next = await add("Next deploy", { deploy: HOST, dependsOn: done });
		const places = async () => {
			const board = await w.board();
			return Object.values(board.tasks)
				.filter((ticket) => takesPlace(board, ticket))
				.map(({ title }) => title);
		};
		assert.deepEqual(await places(), ["First", "Three", "Four"]);
		const because = async (id: string) => (await w.ticket(id, ({ condition }) => condition !== undefined)).condition;
		assert.deepEqual(await because(next), {
			kind: "waiting",
			on: "tickets",
			tickets: [{ id: deploy, title: "Deploy" }],
			cancelled: false,
		});

		// Now it is their turn, and there is no room.
		await w.person((board, ctx) => board.setRules({ threads: 2 }, ctx));
		await resolve(first);
		for (const id of [claimed, failing]) await w.ticket(id, ({ resumes }) => resumes !== undefined);
		await resolve(deploy);
		await w.ticket(next, isAtWork);
		await w.restart();
		await w.ticket(next, isAtWork);
		assert.deepEqual(await places(), ["Three", "Four"], "the place of a deployment is for deployments");
		for (const id of [claimed, failing])
			await w.ticket(id, ({ condition }) => condition?.kind === "queued" && condition.for === "place");

		await resolve(three);
		await resolve(four);
		for (const id of [claimed, failing]) await w.ticket(id, ({ resumes }) => resumes === undefined);
		assert.deepEqual(await places(), ["Claimed", "Failing"]);
		assert.equal((await states())["Next deploy"], "working");
		assert.deepEqual(w.errors(), []);
	});

	it("lets no other work pass as a deployment, and marks a queued ticket only where it is one", async () => {
		await prepare(1);
		const done = await merged();
		await w.ticket(await add("Work"), isAtWork);
		for (const more of [
			{},
			{ dependsOn: done, mode: "team" },
			{ dependsOn: done, useWorktree: true },
			{ dependsOn: done, branch: "fix" },
			{ dependsOn: done, design: { first: false, why: "Settled" } },
			{ dependsOn: done, designRules: { when: "ui", asked: true } },
		] as const)
			await assert.rejects(add("Code", { deploy: HOST, ...more }), refusal("errorNoDeploy"));
		for (const deploy of ["", "Artemis", "Pi on artemis", "https://artemis", "shop..example", "shop.-example"])
			await assert.rejects(add("Code", { deploy, dependsOn: done }), refusal("errorNoDeploy"), deploy);
		const queued = await add("Queued", { useWorktree: false });
		await assert.rejects(set(queued, { deploy: HOST }), refusal("errorNoDeploy"));
		assert.equal((await w.ticket(queued, () => true)).deploy, undefined, "a refused change changes nothing");
		await set(queued, { deploy: HOST, dependsOn: done, holdQueue: true });
		const first = { designRules: { when: "ui", asked: true } } as const;
		await assert.rejects(set(queued, first), refusal("errorNoDeploy"));
		await set(queued, { holdQueue: false });
		await w.ticket(queued, isAtWork);
		await assert.rejects(set(queued, first), refusal("errorNoDeploy"));
		await assert.rejects(set(queued, { deploy: null }), refusal("errorStarted"));
		await assert.rejects(report(queued, "done", { commit: "a".repeat(40) }), refusal("errorDeployCommit"));
		assert.equal((await w.ticket(queued, () => true)).workState, "working");
	});
});

describe("two projects that deploy to one target", () => {
	const SHOP = "shop.example.com";
	type Project = Awaited<ReturnType<typeof projectAt>>;
	let ours: Project;
	let theirs: Project;

	const projectAt = async (at: World["project"]) => {
		await w.person((board, ctx) => board.open({}, ctx), at);
		await w.person((board, ctx) => board.setRules({ threads: 1 }, ctx), at);
		const board = (done: (board: Board) => boolean = () => true) =>
			w.person((held, ctx) => until(held.project, done, within("the board", ctx)), at);
		const ticket = async (id: string, done: (ticket: Ticket) => boolean = () => true) =>
			(await board(({ tasks }) => tasks[id] !== undefined && done(tasks[id]))).tasks[id]!;
		const add = async (title: string, more: Partial<NewTicket> = {}) => {
			const asked = { title, goal: `${title}.`, useWorktree: false, ...more };
			return (await w.person((held, ctx) => held.add({ tickets: [asked] }, ctx), at))[0]!.id;
		};
		const done = await add("Merged");
		await ticket(done, isAtWork);
		await w.person((held, ctx) => held.resolve({ taskId: done, reason: "Merged." }, ctx), at);
		await ticket(done, isPutAway);
		return {
			board,
			ticket,
			add,
			deploy: (title: string, target = HOST) => add(title, { deploy: target, dependsOn: done }),
			person: <T>(run: Parameters<typeof w.person<T>>[0]) => w.person(run, at),
			asChief: async <T>(run: Parameters<typeof w.agent<T>>[1]) => w.agent((await board()).chief.session!, run),
			finish: async (id: string, status: "done" | "failed") => {
				const { childSession, attempts } = await ticket(id, isAtWork);
				const said = { taskId: id, attemptId: attempts.at(-1)!.id, status, outcome: `It is ${status}.` };
				await w.agent(childSession!, (held, ctx) => held.report(said, ctx));
			},
		};
	};
	const pass = async (at: Project, id: string) => {
		await at.finish(id, "done");
		const { latestReport } = await at.ticket(id, ({ workState }) => workState === "ready");
		const verdict = { taskId: id, revision: latestReport!.revision!, commit: null, pass: true };
		await at.asChief((board, ctx) => board.review(verdict, ctx));
	};
	const untouched = async (at: Project, id: string) => {
		const { workState, attempts, childSession } = await at.ticket(id);
		assert.deepEqual([workState, attempts.length, childSession], ["queued", 0, null]);
	};

	beforeEach(async () => {
		w = await world();
		ours = await projectAt(w.project);
		theirs = await projectAt(await w.otherProject("ferns"));
	});
	afterEach(() => w.close());

	it("take turns through a review, restarts, a failure and a cancellation, and hold up nothing else", async () => {
		const first = await ours.deploy("First");
		await ours.ticket(first, isAtWork);
		const { targetsTaken } = await theirs.board();
		assert.equal(targetsTaken, undefined, "a board hears only of the targets its own tickets name");
		const second = await theirs.deploy("Second");
		const taken = await theirs.board(({ targetsTaken }) => targetsTaken !== undefined);
		assert.deepEqual(taken.targetsTaken, [HOST]);
		assert.match(chiefContext(taken, {}), /Second \|.*waits until another project's deployment there is reviewed/);
		assert.doesNotMatch(JSON.stringify(taken), new RegExp(first), "it does not say which one that is");
		const startNow = () => theirs.person((board, ctx) => board.startQueued({ taskId: second }, ctx));
		await assert.rejects(startNow(), refusal("errorDeploying"), "not even by hand");

		// The same project's work, and its deployment elsewhere, go on.
		const code = await theirs.add("Code");
		const elsewhere = await theirs.deploy("Elsewhere", SHOP);
		for (const id of [code, elsewhere]) await theirs.ticket(id, isAtWork);
		await pass(theirs, elsewhere);
		await theirs.ticket(elsewhere, isPutAway);
		await untouched(theirs, second);

		await w.restart();
		await ours.ticket(first, isAtWork);
		await assert.rejects(startNow(), refusal("errorDeploying"), "a restart does not free the target");
		await ours.finish(first, "done");
		await ours.ticket(first, ({ workState }) => workState === "ready");
		await assert.rejects(startNow(), refusal("errorDeploying"), "nor does work that waits for its review");
		await untouched(theirs, second);
		const { latestReport } = await ours.ticket(first);
		const verdict = { taskId: first, revision: latestReport!.revision!, commit: null, pass: true };
		await ours.asChief((board, ctx) => board.review(verdict, ctx));
		await theirs.ticket(second, isAtWork);
		assert.equal((await ours.ticket(first)).execution, "archived", "the first one was over by then");

		// One that failed let go of the target, and gets it back only while it is free.
		await theirs.finish(second, "failed");
		const third = await ours.deploy("Third");
		await ours.ticket(third, isAtWork);
		const goOn = () => theirs.asChief((board, ctx) => board.sendToChild({ taskId: second, text: "Go on." }, ctx));
		await theirs.board(({ targetsTaken }) => targetsTaken !== undefined);
		await assert.rejects(goOn(), refusal("errorDeploying"));
		assert.equal((await theirs.ticket(second)).workState, "failed");
		await ours.person((board, ctx) => board.cancel({ taskId: third }, ctx));
		await ours.ticket(third, isPutAway);
		await theirs.board(({ targetsTaken }) => targetsTaken === undefined);
		await goOn();
		await theirs.ticket(second, isAtWork);
		await untouched(ours, await ours.deploy("Fourth"));
		assert.deepEqual(w.errors(), []);
	});

	for (const stops of [true, false])
		it(`free the target with a board that is removed, once its thread is put away${stops ? "" : ", also where that takes no stop"}`, async () => {
			const first = await ours.deploy("First");
			await ours.ticket(first, isAtWork);
			const second = await theirs.deploy("Second");
			await untouched(theirs, second);
			const { childSession } = await ours.ticket(first);
			assert.equal(await w.isArchived(childSession!), false);
			const thing = await w.boardThing();
			if (!stops) w.refuseStops();
			await w.asServer(async (ctx) => {
				const place = withTicks(await ctx.get(Workspace, { workspace: w.project }), "move")!;
				return place.removeThing({ thing }, ctx);
			});
			await theirs.ticket(second, ({ workState }) => workState !== "queued");
			assert.equal(await w.isArchived(childSession!), true, "its thread is stopped before the next one starts");
			await theirs.ticket(second, isAtWork);
		});

	it("start one thread when both start at the same moment, and the other one after it", async () => {
		const both = await Promise.all([ours.deploy("Ours"), theirs.deploy("Theirs")]);
		const started = await Promise.race([
			ours.ticket(both[0], isAtWork).then(() => 0),
			theirs.ticket(both[1], isAtWork).then(() => 1),
		]);
		const [winner, loser] = started === 0 ? [ours, theirs] : [theirs, ours];
		const [won, lost] = started === 0 ? both : [both[1], both[0]];
		for (const restarts of [false, true]) {
			if (restarts) await w.restart();
			await loser.board(({ targetsTaken }) => targetsTaken !== undefined);
			assert.equal((await loser.ticket(lost)).childSession, null, "it has no thread that could deploy");
		}
		await pass(winner, won);
		const last = await loser.ticket(lost, isAtWork);
		assert.equal(last.attempts.length, 1);
		assert.equal((await winner.ticket(won)).execution, "archived");
		assert.equal((await w.heard(last.childSession!, `Goal: ${last.title}.`)).length, 1);
	});
});

describe("a server that runs the last Chief which knew no deployments", () => {
	const git = (...args: string[]) =>
		execFileSync("git", args, {
			cwd: join(import.meta.dirname, ".."),
			maxBuffer: 2 ** 28,
			stdio: ["ignore", "pipe", "ignore"],
		});
	const isKnown = (() => {
		try {
			git("cat-file", "-e", LAST);
			return true;
		} catch {
			return false;
		}
	})();
	afterEach(() => w.close());

	it(
		"has a deployment wait for a place, and after the update keeps every ticket and starts it",
		{ skip: !isKnown },
		async (t) => {
			const folder = realpathSync(mkdtempSync(join(tmpdir(), "last-chief-")));
			try {
				execFileSync("tar", ["-x", "-C", folder], { input: git("archive", LAST) });
				w = await world({ from: folder });
			} finally {
				rmSync(folder, { recursive: true });
			}
			const order = async () =>
				Object.values((await w.board()).tasks)
					.filter(({ attempts }) => attempts.length > 0)
					.sort((a, b) => a.attempts[0]!.startedAt - b.attempts[0]!.startedAt)
					.map(({ title }) => title);
			await prepare(2);
			const done = await merged();
			const [one, two] = [await add("One"), await add("Two")];
			for (const id of [one, two]) await w.ticket(id, isAtWork);
			const deploy = await add("Deploy", { useWorktree: false, dependsOn: done });
			const code = await add("Code");
			await resolve(one);
			await w.ticket(deploy, isAtWork);
			const before = await order();
			assert.deepEqual(before, ["Merged", "One", "Two", "Deploy"]);
			assert.equal((await states()).Code, "queued", "the deployment has the place that the code needs");
			const again = await add("Deploy again", { useWorktree: false, dependsOn: done });

			/** Without what the threads do now, which goes on meanwhile. */
			const kept = async () =>
				Object.values((await w.board()).tasks).map(
					({
						execution: _now,
						activityLine: _line,
						condition: _why,
						updatedAt: _at,
						syncedTicketAt: _read,
						syncedToTrackerAt: _written,
						syncedTrackerStatus: _status,
						...ticket
					}) => ticket,
				);
			const old = await kept();
			await w.upgrade();
			assert.deepEqual(await kept(), old, "nothing is lost or started by the update");
			await set(again, { deploy: HOST });
			await w.ticket(again, isAtWork);
			assert.equal((await states()).Code, "queued", "one from before the update still has its place");
			t.diagnostic(
				`started before the update: ${before.join(", ")}; after it: ${(await order()).slice(4).join(", ")}`,
			);
			await resolve(two);
			await w.ticket(code, isAtWork);
			await startedOnce(one, two, deploy, again, code);
		},
	);
});
