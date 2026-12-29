// Failures that several tickets hit: one thread repairs each, on a real server with a real repository. The check of the
// tickets is a real script, which fails on the base.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, sleep, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { callAnswer, within } from "@earendil-works/pi-roam/v1/testing";
import { TrackerKind } from "../../tickets/contract.ts";
import { heldUpBy } from "../checks.ts";
import { FAILURE_MAIL, mailToSend, takesPlace } from "../claims.ts";
import type { ClaimFailure, ReportedCheck, SettleFailure, Ticket } from "../contract.ts";
import { claimFailure } from "../repairs.ts";
import { type World, world } from "./board-world.ts";

const TEST = "care says when to water";
const COMMAND = "sh check.sh";
const REPAIRED = "Nobody has checked it on your work";
const YOURS = "is yours, and nobody else looks into it";
const STALL_MS = 3_000;

let w: World;
let base: string;
const open = async (options: Parameters<typeof world>[0] = {}) => {
	w = await world(options);
	w.save(w.repo, "check.sh", `grep -q daily care.txt || { echo "${TEST}: no day"; exit 1; }\n[ ! -e broken.txt ]\n`);
	chmodSync(join(w.repo, "check.sh"), 0o755);
	w.git(w.repo, "push", "--quiet", "origin", "main");
	base = w.git(w.repo, "rev-parse", "HEAD");
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads: 6, ship: "merge" }, ctx));
};
beforeEach(() => open());
afterEach(() => w.close());

const started = async (title: string): Promise<Ticket> => {
	const [{ id }] = (await w.person((board, ctx) =>
		board.add({ tickets: [{ title, goal: `${title}.`, slot: "worker" }] }, ctx),
	)) as [Ticket];
	return rests(id);
};
const rests = (id: string) => w.ticket(id, (now) => now.workState === "working" && now.execution === "idle");
const now = ({ id }: Ticket) => w.ticket(id, () => true);
const claims = ({ id, childSession }: Ticket, more: Partial<ClaimFailure> = {}) =>
	w.agent(childSession!, (board, ctx) =>
		board.claimFailure({ taskId: id, command: COMMAND, test: TEST, error: "no day", base, ...more }, ctx),
	);
const settles = ({ id, childSession }: Ticket, said: Omit<SettleFailure, "taskId">) =>
	w.agent(childSession!, (board, ctx) => board.settleFailure({ taskId: id, ...said }, ctx));
/** The tickets whose threads count against the rules' limit. */
const withPlaces = async () => {
	const board = await w.board();
	return Object.values(board.tasks)
		.filter((ticket) => takesPlace(board, ticket))
		.map(({ title }) => title)
		.sort();
};
/** Runs the check in the ticket's own worktree. */
const checks = ({ worktreePath }: Ticket) => {
	try {
		execFileSync("sh", ["check.sh"], { cwd: worktreePath!, stdio: "ignore" });
		return "passed";
	} catch {
		return "failed";
	}
};
/** Reports the head of the ticket's worktree as done, with what its own check says there, or without the check. */
const reports = async (ticket: Ticket, isGiven = true, more: ReportedCheck[] = []) => {
	const done = {
		taskId: ticket.id,
		attemptId: ticket.attempts.at(-1)!.id,
		status: "done" as const,
		outcome: "Done.",
		commit: w.git(ticket.worktreePath!, "rev-parse", "HEAD"),
		checks: [
			...(isGiven ? [{ command: COMMAND, result: checks(ticket) } as const] : []),
			{ command: "lint", result: "passed" as const },
			...more,
		],
	};
	await w.agent(ticket.childSession!, (board, ctx) => board.report(done, ctx));
	return w.ticket(ticket.id, ({ mergeCheck }) => mergeCheck !== undefined);
};
const passes = (ticket: Ticket) =>
	w.asChief((board, ctx) => {
		const { revision, commit } = ticket.latestReport!;
		return board.review({ taskId: ticket.id, revision: revision!, commit: commit!, pass: true }, ctx);
	});
const told = async (ticket: Ticket, words: string) =>
	(await w.heard(ticket.childSession!, `${ticket.title}.`)).filter((each) => each.includes(words)).length;
const HELD = /each required check passed|not passed|failed/;

it("gives a failure that three tickets hit at once to one thread, and lets no other work pass before its own rerun", async () => {
	const all = await Promise.all(["Water", "Feed", "Prune"].map(started));
	const answers = await Promise.all(all.map((ticket) => claims(ticket)));
	assert.deepEqual(answers.map(({ state }) => state).sort(), ["covered", "covered", "yours"]);
	const owner = all[answers.findIndex(({ state }) => state === "yours")]!;
	const [one, two] = all.filter((ticket) => ticket !== owner) as [Ticket, Ticket];
	const { failures } = await w.board();
	assert.equal(failures!.length, 1);
	const { id: failureId, members } = failures![0]!;
	assert.equal(members.length, 3);

	// Another failure of the same test: it is asked about first, and gets an owner of its own.
	const paint = await started("Paint");
	const other = { error: "broken.txt is there" };
	const unclear = await claims(paint, other);
	assert.deepEqual([unclear.state, unclear.candidates.map(({ id }) => id)], ["unclear", [failureId]]);
	assert.match(heldUpBy(await now(paint))!, /check\.sh failed/, "it is open before it is clear which one it is");
	const apart = await claims(paint, { ...other, apartFrom: [failureId] });
	assert.equal(apart.state, "yours");
	// From another base it can be the same one, and the thread says so.
	const late = await started("Late");
	assert.equal((await claims(late, { base: "c".repeat(40) })).state, "unclear");
	assert.equal((await claims(late, { base: "c".repeat(40), sameAs: failureId })).state, "covered");

	// A report that leaves the failed check out hides nothing.
	w.save(one.worktreePath!, "feed.txt", "weekly\n");
	const early = await reports(one, false);
	assert.match(heldUpBy(early)!, /sh check\.sh failed/);
	await assert.rejects(passes(early), HELD);
	await assert.rejects(reports(owner), /still owns the failure/);
	await assert.rejects(
		settles(two, { failureId, outcome: "repaired", commit: base, note: "Mine." }),
		/leave it to that thread/,
	);

	w.save(two.worktreePath!, "broken.txt", "its own fault\n");
	const commit = w.save(owner.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
	await settles(owner, { failureId, outcome: "repaired", commit, note: "The day was missing." });
	for (const ticket of [one, two, late]) await w.heard(ticket.childSession!, REPAIRED);
	assert.equal(await told(paint, REPAIRED), 0, "the other failure stays open");
	assert.equal((await w.board()).failures!.find(({ id }) => id === apart.failure!.id)!.fix, undefined);
	for (const ticket of [one, two, owner])
		assert.match(heldUpBy(await now(ticket)) ?? "", /check\.sh failed/, "a repair passes no check");
	assert.equal((await now(one)).workState, "working", "what was reported with the check open goes on");

	for (const ticket of [one, two]) assert.equal(await told(ticket, REPAIRED), 1);
	for (const ticket of [one, two]) w.git(ticket.worktreePath!, "cherry-pick", commit);
	await passes(await reports(one));
	await w.ticket(one.id, ({ workState }) => workState === "resolved");
	// The repair is in, and its own work breaks the same check.
	const broken = await reports(two);
	assert.equal(broken.latestReport!.checks![0]!.result, "failed");
	await assert.rejects(passes(broken), HELD);
	w.git(two.worktreePath!, "rm", "--quiet", "broken.txt");
	w.git(two.worktreePath!, "commit", "--quiet", "-m", "Mend");
	await passes(await reports(two));
	await w.ticket(two.id, ({ workState }) => workState === "resolved");
	// The same change is in its branch and on the base.
	await passes(await reports(owner));
	await w.ticket(owner.id, ({ workState }) => workState === "resolved");
	const after = (await w.board()).failures!.find(({ id }) => id === failureId)!;
	assert.deepEqual(
		after.members.map(({ taskId }) => taskId),
		[late.id],
		"who still has to check it",
	);
});

it("passes a failure on when its owner is cancelled or stopped, and through a restart, with what was found", async () => {
	await w.close();
	await open({ stallMs: STALL_MS });
	const [water, feed, prune] = [await started("Water"), await started("Feed"), await started("Prune")];
	const { failure } = await claims(water);
	const failureId = failure!.id;
	assert.equal((await claims(feed)).state, "covered");
	assert.equal((await claims(prune)).state, "covered");
	const waits = await w.ticket(feed.id, ({ condition }) => condition?.kind === "waiting");
	const tickets = [{ id: water.id, title: "Water" }];
	assert.deepEqual(waits.condition, { kind: "waiting", on: "tickets", tickets, cancelled: false });
	assert.equal(waits.activityLine, undefined);
	// Both rest without a report while the owner has it. The owner itself is asked after.
	await w.heard(water.childSession!, "you stopped without a report");
	await w.board(({ failures }) => failures?.[0]?.owner === feed.id);
	await w.heard(feed.childSession!, YOURS);
	assert.equal(await told(prune, "you stopped without a report"), 0, "it waits for a repair");
	const [stalled] = (await w.board()).failures!;
	assert.match(stalled!.note!, /"Water" had it and stopped. What it did is on branch/);
	await assert.rejects(settles(water, { failureId, outcome: "passed_on", note: "Late." }), /leave it to that thread/);

	await w.person((board, ctx) => board.cancel({ taskId: feed.id }, ctx));
	await w.restart();
	await w.board(({ failures }) => failures?.[0]?.owner === prune.id);
	await w.heard(prune.childSession!, YOURS);
	assert.equal(await told(prune, YOURS), 1);
	const commit = w.save(prune.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
	await settles(prune, { failureId, outcome: "repaired", commit, note: "The day was missing." });
	await passes(await reports(await now(prune)));
	await w.ticket(prune.id, ({ workState }) => workState === "resolved");

	// The first owner still has its own check to pass, and a ticket that comes later is told of the repair at once.
	assert.match(heldUpBy(await now(water))!, /check\.sh failed/);
	const later = await started("Later");
	const known = await claims(later);
	assert.deepEqual([known.state, known.failure!.fix!.commit], ["repaired", commit]);
});

it("opens a failure again whose repair did not hold, and gives one that is its owner's own fault to who still has it", async () => {
	const [water, feed, prune] = [await started("Water"), await started("Feed"), await started("Prune")];
	const failureId = (await claims(water)).failure!.id;
	await assert.rejects(settles(water, { failureId, outcome: "passed_on", note: "Not now." }), /no other thread/);
	await claims(feed);
	await claims(prune);
	await settles(water, {
		failureId,
		outcome: "repaired",
		commit: w.save(water.worktreePath!, "care.txt", "water\n"),
		note: "A guess.",
	});
	for (const ticket of [feed, prune]) await w.heard(ticket.childSession!, REPAIRED);
	const { commit: guess } = (await w.board()).failures![0]!.fix!;
	const again = { sameAs: failureId, repairTried: guess };
	const answers = await Promise.all([claims(feed, again), claims(prune, again)]);
	assert.deepEqual(answers.map(({ state }) => state).sort(), ["covered", "yours"]);
	const [owner, other] = answers[0]!.state === "yours" ? [feed, prune] : [prune, feed];
	assert.match((await w.board()).failures![0]!.note!, /did not hold/);

	const { failure } = await settles(owner, { failureId, outcome: "own_change", note: "It passes on the base." });
	assert.equal(failure!.owner, water.id, "its next in line");
	assert.ok(failure!.members.every(({ taskId }) => taskId !== owner.id));
	assert.match(heldUpBy(await now(owner))!, /check\.sh failed/);
	await w.heard(water.childSession!, YOURS);
	await settles(water, { failureId, outcome: "passed_on", note: "I wait for an answer." });
	assert.equal((await w.board()).failures![0]!.owner, other.id);
	assert.equal((await w.board()).failures!.length, 1);
});

it("passes a failure on when its owner has to wait for a claim of a ticket that waits for the repair", async () => {
	const [water, feed] = [await started("Water"), await started("Feed")];
	const claim = ({ id, childSession }: Ticket) =>
		w.agent(childSession!, (board, ctx) => board.claim({ taskId: id, claims: ["notes format"] }, ctx));
	await claim(feed);
	const failureId = (await claims(water)).failure!.id;
	assert.equal((await claims(feed)).state, "covered");
	await claim(water);
	await w.board(({ failures }) => failures?.[0]?.owner === feed.id);
	await w.heard(feed.childSession!, YOURS);
	const both = await w.ticket(water.id, ({ condition }) => condition?.kind === "waiting");
	assert.deepEqual(both.condition, {
		kind: "waiting",
		on: "tickets",
		tickets: [{ id: feed.id, title: "Feed" }],
		cancelled: false,
	});
	const commit = w.save(feed.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
	await settles(feed, { failureId, outcome: "repaired", commit, note: "The day was missing." });
	await passes(await reports(await now(feed)));
	await w.ticket(feed.id, ({ workState }) => workState === "resolved");
	await w.heard(water.childSession!, REPAIRED);
});

it("holds review up until each command that fails with one failure passes, also one that was never matched", async () => {
	const [water, feed, prune] = [await started("Water"), await started("Feed"), await started("Prune")];
	const failureId = (await claims(water)).failure!.id;
	await claims(feed);
	assert.equal((await claims(feed, { command: "sh check.sh --all" })).state, "covered");
	assert.equal((await claims(feed, { command: "sh check.sh --all" })).state, "covered");
	const { failures } = await w.board();
	const [member] = failures![0]!.members.filter(({ taskId }) => taskId === feed.id);
	assert.deepEqual(
		member!.checks.map(({ command }) => command),
		[COMMAND, "sh check.sh --all"],
	);
	assert.equal((await now(feed)).earlierChecks!.length, 2, "the same run is kept once");
	assert.equal((await claims(prune, { error: "another day" })).state, "unclear");

	const commit = w.save(water.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
	await settles(water, { failureId, outcome: "repaired", commit, note: "The day was missing." });
	const said = (await w.heard(feed.childSession!, REPAIRED)).find((each) => each.includes(REPAIRED))!;
	assert.match(said, /`sh check\.sh`, `sh check\.sh --all`/);
	w.git(feed.worktreePath!, "cherry-pick", commit);
	const half = await reports(feed);
	assert.match(heldUpBy(half)!, /sh check\.sh --all failed/);
	await assert.rejects(passes(half), HELD);
	assert.equal(
		(await w.board()).failures![0]!.members.some(({ taskId }) => taskId === feed.id),
		true,
	);
	await w.asChief((board, ctx) => board.returnForFixes({ taskId: feed.id, note: "Run the other one." }, ctx));
	await w.ticket(feed.id, ({ workState }) => workState === "working");
	await passes(await reports(await now(feed), true, [{ command: "sh check.sh --all", result: "passed" }]));
	await w.ticket(feed.id, ({ workState }) => workState === "resolved");

	// It stopped at the question which failure it is, and its report says nothing of the check.
	w.save(prune.worktreePath!, "prune.txt", "weekly\n");
	const silent = await reports(prune, false);
	assert.match(heldUpBy(silent)!, /sh check\.sh failed/);
	await assert.rejects(passes(silent), HELD);
});

it("brings reported work back only once there is room among the threads", async () => {
	const [water, feed, prune] = [await started("Water"), await started("Feed"), await started("Prune")];
	const failureId = (await claims(water)).failure!.id;
	await claims(feed);
	await claims(prune);
	for (const ticket of [feed, prune]) {
		w.save(ticket.worktreePath!, `${ticket.title}.txt`, "weekly\n");
		await reports(ticket);
	}
	const [sow, weed] = [await started("Sow"), await started("Weed")];
	await w.person((board, ctx) => board.setRules({ threads: 3 }, ctx));
	const commit = w.save(water.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
	await settles(water, { failureId, outcome: "repaired", commit, note: "The day was missing." });
	for (const ticket of [feed, prune]) {
		const waits = await w.ticket(ticket.id, ({ condition }) => condition?.kind === "queued");
		assert.deepEqual(waits.condition, { kind: "queued", for: "place" });
	}
	await w.restart();
	await sleep(1_500, context);
	assert.deepEqual(await withPlaces(), ["Sow", "Water", "Weed"]);
	for (const ticket of [feed, prune]) assert.equal(await told(ticket, REPAIRED), 0);

	await w.person((board, ctx) => board.cancel({ taskId: sow.id }, ctx));
	await w.board(({ tasks }) => [feed, prune].some(({ id }) => tasks[id]!.resumes === undefined));
	await sleep(1_500, context);
	assert.equal((await withPlaces()).length, 3);
	const counts = await Promise.all([feed, prune].map((ticket) => told(ticket, REPAIRED)));
	assert.deepEqual(counts.sort(), [0, 1]);
	await w.person((board, ctx) => board.cancel({ taskId: weed.id }, ctx));
	for (const ticket of [feed, prune]) await w.heard(ticket.childSession!, REPAIRED);
	assert.equal((await withPlaces()).length, 3);
	assert.deepEqual(w.errors(), []);
});

it("has a thread that tried an older repair take the newer one, which stays", async () => {
	const [water, feed, prune] = [await started("Water"), await started("Feed"), await started("Prune")];
	const failureId = (await claims(water)).failure!.id;
	await claims(feed);
	await claims(prune);
	const first = w.save(water.worktreePath!, "care.txt", "water\n");
	await settles(water, { failureId, outcome: "repaired", commit: first, note: "A guess." });
	for (const ticket of [feed, prune]) await w.heard(ticket.childSession!, REPAIRED);
	const tried = { sameAs: failureId, repairTried: first };
	assert.equal((await claims(feed, tried)).state, "yours");
	const second = w.save(feed.worktreePath!, "care.txt", "water daily\n");
	await settles(feed, { failureId, outcome: "repaired", commit: second, note: "The day." });
	const late = await claims(prune, tried);
	assert.equal(late.state, "repaired");
	assert.match(late.next, new RegExp(second));
	const [failure] = (await w.board()).failures!;
	assert.deepEqual([failure!.owner, failure!.fix!.commit], [feed.id, second]);
	assert.match(heldUpBy(await now(prune))!, /check\.sh failed/);
	await w.heard(water.childSession!, second);
	assert.equal((await claims(prune, { ...tried, repairTried: second })).state, "yours", "the newest one can fail too");
});

it("keeps each repair that somebody still has to check, and only the last of the others", async () => {
	const [water, feed] = [await started("Water"), await started("Feed")];
	const commit = w.save(water.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
	const repairs = async (test: string, command: string) => {
		const failureId = (await claims(water, { test, command })).failure!.id;
		if (test === "first") await claims(feed, { test, command });
		await settles(water, { failureId, outcome: "repaired", commit, note: test });
		return failureId;
	};
	const first = await repairs("first", COMMAND);
	const names = Array.from({ length: 23 }, (_, at) => `test ${at}`);
	for (const name of names) await repairs(name, COMMAND);
	assert.equal((await w.board()).failures!.length, 24, "the owner has yet to pass them all");
	await reports(await now(water));
	await w.board(({ failures }) => failures?.length === 21);
	const kept = (await w.board()).failures!;
	assert.deepEqual([kept[0]!.id, kept[0]!.members.map(({ taskId }) => taskId)], [first, [feed.id]]);
	assert.equal(kept.at(-1)!.test, "test 22");
});

it("gives a failure whose next owner waits for a place to a thread that has one", async () => {
	const [water, feed] = [await started("Water"), await started("Feed")];
	await claims(water);
	await claims(feed);
	w.save(feed.worktreePath!, "feed.txt", "weekly\n");
	await reports(feed);
	const [sow] = [await started("Sow"), await started("Weed")];
	await w.person((board, ctx) => board.setRules({ threads: 2 }, ctx));
	await w.person((board, ctx) => board.cancel({ taskId: water.id }, ctx));
	await w.board(({ failures }) => failures?.[0]?.owner === feed.id);
	assert.equal(await told(feed, YOURS), 0, "it waits for a place");
	assert.equal((await claims(sow)).state, "yours");
	const { mail } = await now(feed);
	assert.deepEqual([mail.length, /repaired by the thread of "Sow"/.test(mail[0]!.text)], [1, true]);
	assert.equal(await told(feed, YOURS), 0);
});

for (const by of ["its thread", "Chief"])
	it(`leaves a failure that ${by} passed on with reported work, which waits for a place`, async () => {
		const [water, feed] = [await started("Water"), await started("Feed")];
		const failureId = (await claims(water)).failure!.id;
		await claims(feed);
		w.save(feed.worktreePath!, "feed.txt", "weekly\n");
		await reports(feed);
		const sow = await started("Sow");
		await w.person((board, ctx) => board.setRules({ threads: 1 }, ctx));
		const passedOn = { failureId, outcome: "passed_on", note: "I wait for an answer." } as const;
		const { failure } =
			by === "Chief"
				? await w.asChief((board, ctx) => board.settleFailure({ taskId: water.id, ...passedOn }, ctx))
				: await settles(water, passedOn);
		assert.equal(failure!.owner, feed.id);
		await w.restart();
		await claims(water, { command: "sh check.sh --all" });
		await sleep(1_000, context);
		assert.equal((await w.board()).failures![0]!.owner, feed.id);
		assert.equal((await now(feed)).resumes === undefined, false, "it waits for a place");
		if (by === "Chief") {
			assert.equal((await claims(sow)).state, "yours", "a third thread has a place");
			// Who passed it on comes last.
			for (const [gone, next] of [
				[sow, feed],
				[feed, water],
			] as const) {
				await w.person((board, ctx) => board.cancel({ taskId: gone.id }, ctx));
				await w.board(({ failures }) => failures?.[0]?.owner === next.id);
			}
			return;
		}
		await w.person((board, ctx) => board.setRules({ threads: 3 }, ctx));
		await w.board(({ tasks }) => tasks[feed.id]!.resumes === undefined);
		await w.heard(feed.childSession!, YOURS);
	});

it("tells a thread of a repair only once its question is answered, also while its helper works", async () => {
	const end = join(w.base, "end");
	const helper = await w.model("Helper", [
		callAnswer("bash", { command: `until [ -e '${end}' ]; do sleep 0.05; done` }),
		"I read it.",
	]);
	const task = { name: "map-reader", task: "Read the map.", model: helper };
	const code = `return tools.pi__subagents__tools__spawn(${JSON.stringify(task)});`;
	const lead = await w.model("Lead", [callAnswer("codemode", { code }), ...Array.from({ length: 6 }, () => "Fine.")]);
	const [water, prune] = [await started("Water"), await started("Prune")];
	const [{ id }] = (await w.person((board, ctx) =>
		board.add({ tickets: [{ title: "Feed", goal: "Feed.", slot: "worker", model: lead }] }, ctx),
	)) as [Ticket];
	const feed = await w.ticket(id, ({ execution }) => execution === "subagents_working");
	const failureId = (await claims(water)).failure!.id;
	for (const ticket of [feed, prune]) {
		await claims(ticket);
		const asked = { status: "needs_decision", outcome: "Two fit.", question: "Which day?" } as const;
		await w.agent(ticket.childSession!, (board, ctx) =>
			board.report({ taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id, ...asked }, ctx),
		);
	}
	const commit = w.save(water.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
	await settles(water, { failureId, outcome: "repaired", commit, note: "The day was missing." });
	await sleep(1_500, context);
	const waiting = await now(feed);
	assert.deepEqual([waiting.workState, waiting.execution], ["needs_you", "subagents_working"]);
	for (const ticket of [feed, prune]) assert.equal(await told(ticket, REPAIRED), 0);
	for (const ticket of [feed, prune]) {
		const [{ id: questionId }] = (await now(ticket)).questions as [Ticket["questions"][number]];
		await w.asChief((board, ctx) =>
			board.answerDecision({ taskId: ticket.id, questionId, choice: "", customText: "Monday" }, ctx),
		);
		await w.heard(ticket.childSession!, REPAIRED);
		const heard = await w.heard(ticket.childSession!, "Monday");
		const at = (words: string) => heard.findIndex((each) => each.includes(words));
		assert.ok(at("Monday") < at(REPAIRED), "the answer comes first");
		assert.equal(await told(ticket, REPAIRED), 1);
	}
	writeFileSync(end, "");
});

it("holds back a repair that was written just before the thread asked something", async () => {
	const [water, feed] = [await started("Water"), await started("Feed")];
	await claims(water);
	await claims(feed);
	const board = await w.board();
	const letter = { id: `${FAILURE_MAIL}x:1`, text: REPAIRED };
	const as = (workState: Ticket["workState"], execution: Ticket["execution"]) =>
		mailToSend(board, { ...board.tasks[water.id]!, workState, execution, mail: [letter] }).length;
	assert.deepEqual([as("working", "idle"), as("needs_you", "busy"), as("needs_you", "subagents_working")], [1, 0, 0]);
	assert.equal(as("ready", "idle"), 0);
});

it("keeps a failed check in its failure once the run that opened it left the ticket's history", async () => {
	const [water, feed] = [await started("Water"), await started("Feed")];
	const failureId = (await claims(water)).failure!.id;
	const claimed = await claims(feed);
	const run = claimed.failure!.members.find(({ taskId }) => taskId === feed.id)!.checks[0]!.checkId;
	w.save(feed.worktreePath!, "feed.txt", "weekly\n");
	const others = (round: number) =>
		Array.from({ length: 40 }, (_, at) => ({
			command: `look ${round}.${at}`,
			result: "passed" as const,
			purpose: "optional" as const,
		}));
	for (const round of [1, 2, 3, 4]) await reports(await now(feed), true, others(round));
	const { earlierChecks, latestReport } = await now(feed);
	assert.ok(![...earlierChecks!, ...latestReport!.checks!].some(({ id }) => id === run), "it is gone");
	const commit = w.save(water.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
	await settles(water, { failureId, outcome: "repaired", commit, note: "The day was missing." });
	await w.heard(feed.childSession!, REPAIRED);
	const { members } = (await w.board()).failures![0]!;
	assert.deepEqual(
		members.find(({ taskId }) => taskId === feed.id)?.checks.map(({ command }) => command),
		[COMMAND],
	);
});

it("prunes the repairs that were made first, whenever their failures were found", async () => {
	const water = await started("Water");
	const names = Array.from({ length: 22 }, (_, at) => `test ${at}`);
	for (const test of names) await claims(water, { test });
	const found = (await w.board()).failures!;
	const commit = w.save(water.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
	for (const { id, test } of found.toReversed())
		await settles(water, { failureId: id, outcome: "repaired", commit, note: test });
	await reports(await now(water));
	const { failures } = await w.board((board) => board.failures?.length === 20);
	assert.deepEqual(
		failures!.map(({ test }) => test),
		names.slice(0, 20),
	);
});

for (const by of ["its thread", "Chief"])
	it(`hands a failure on and brings its repair back with one place, passed on by ${by}`, async () => {
		const [water, feed] = [await started("Water"), await started("Feed")];
		const failureId = (await claims(water)).failure!.id;
		await claims(feed);
		w.save(feed.worktreePath!, "feed.txt", "weekly\n");
		await reports(feed);
		await w.person((board, ctx) => board.setRules({ threads: 1 }, ctx));
		const passedOn = { failureId, outcome: "passed_on", note: "I can't tell." } as const;
		if (by === "Chief") await w.asChief((board, ctx) => board.settleFailure({ taskId: water.id, ...passedOn }, ctx));
		else await settles(water, passedOn);
		await w.heard(feed.childSession!, YOURS);
		await rests(feed.id);
		const waiting = await now(water);
		assert.deepEqual(waiting.condition, {
			kind: "waiting",
			on: "tickets",
			tickets: [{ id: feed.id, title: "Feed" }],
			cancelled: false,
		});
		assert.deepEqual(await withPlaces(), ["Feed"]);

		await w.restart();
		const commit = w.save(feed.worktreePath!, "care.txt", "water daily\nsun\nsoil\n");
		await settles(feed, { failureId, outcome: "repaired", commit, note: "The day was missing." });
		const queued = await w.ticket(water.id, ({ condition }) => condition?.kind === "queued");
		assert.deepEqual(queued.condition, { kind: "queued", for: "place" });
		await sleep(1_000, context);
		assert.equal(await told(water, REPAIRED), 0, "its owner has the place");
		assert.deepEqual(await withPlaces(), ["Feed"]);

		await passes(await reports(await now(feed)));
		await w.heard(water.childSession!, REPAIRED);
		await rests(water.id);
		assert.equal(await told(water, REPAIRED), 1);
		assert.deepEqual(await withPlaces(), ["Water"]);
		w.git(water.worktreePath!, "cherry-pick", commit);
		await passes(await reports(await now(water)));
		assert.deepEqual(w.errors(), []);
	});

it("keeps the place of a thread whose helper still works, until that is done", async () => {
	const end = join(w.base, "end");
	const helper = await w.model("Helper", [
		callAnswer("bash", { command: `until [ -e '${end}' ]; do sleep 0.05; done` }),
		"I read it.",
	]);
	const task = { name: "map-reader", task: "Read the map.", model: helper };
	const code = `return tools.pi__subagents__tools__spawn(${JSON.stringify(task)});`;
	const lead = await w.model("Lead", [callAnswer("codemode", { code }), ...Array.from({ length: 6 }, () => "Fine.")]);
	const feed = await started("Feed");
	const [{ id }] = (await w.person((board, ctx) =>
		board.add({ tickets: [{ title: "Water", goal: "Water.", slot: "worker", model: lead }] }, ctx),
	)) as [Ticket];
	const water = await w.ticket(id, ({ execution }) => execution === "subagents_working");
	const failureId = (await claims(water)).failure!.id;
	await claims(feed);
	w.save(feed.worktreePath!, "feed.txt", "weekly\n");
	await reports(feed);
	await w.person((board, ctx) => board.setRules({ threads: 1 }, ctx));
	await settles(water, { failureId, outcome: "passed_on", note: "I can't tell." });
	await sleep(1_500, context);
	assert.deepEqual(await withPlaces(), ["Water"]);
	assert.equal(await told(feed, YOURS), 0);
	writeFileSync(end, "");
	await w.heard(feed.childSession!, YOURS);
	assert.deepEqual(await withPlaces(), ["Feed"]);
});

it("tells failures apart by the paths they name, and only leaves out where a checkout is", async () => {
	const [water, feed] = [await started("Water"), await started("Feed")];
	const claim = (ticket: Ticket, test: string, error: string) => claims(ticket, { test, error });
	await claim(water, "answers", "GET /users/profile returned 500");
	const { state, candidates } = await claim(feed, "answers", "GET /orders/profile returned 500");
	assert.deepEqual([state, candidates[0]!.error], ["unclear", "GET /users/profile returned 500"]);
	await claim(water, "GET /users/profile answers", "500");
	assert.equal((await claim(feed, "GET /orders/profile answers", "500")).state, "yours");

	const [one, other] = [water.worktreePath!, feed.worktreePath!];
	assert.notEqual(one, other);
	const { failure } = await claim(water, `${one}/care.test.ts`, `file://${one}/src/care.ts:3 in ${one}: no day`);
	assert.deepEqual([failure!.test, failure!.error], ["care.test.ts", "file://src/care.ts:3 in : no day"]);
	const same = await claim(feed, `${other}/care.test.ts`, `file://${other}/src/care.ts:3 in ${other}: no day`);
	assert.deepEqual([same.state, same.failure!.id], ["covered", failure!.id]);
	const beside = await claim(feed, "care.test.ts", `file://${other}-old/src/care.ts:3 in ${other}: no day`);
	assert.equal(beside.state, "unclear", "a folder beside the checkout is another one");
});

/** A ticket whose thread is in a turn that goes on: only such a one can be stopped. */
const longTurn = async (title: string) => {
	const model = await w.model("Long", [callAnswer("bash", { command: "timeout 50 tail -f /dev/null" }), "Fine."]);
	const tickets = [{ title, goal: `${title}.`, slot: "worker" as const, model }];
	const [made] = await w.person((board, ctx) => board.add({ tickets }, ctx));
	return w.ticket(made!.id, ({ execution, worktreePath }) => execution === "busy" && worktreePath !== null);
};
for (const loss of ["rests without a report", "was stopped", "is archived"] as const)
	it(`frees the only place where the owner of a failure ${loss}, and leaves that thread alone`, async () => {
		await w.close();
		await open({ stallMs: STALL_MS });
		const feed = await started("Feed");
		const water = loss === "was stopped" ? await longTurn("Water") : await started("Water");
		await claims(water);
		await claims(feed);
		w.save(feed.worktreePath!, "feed.txt", "weekly\n");
		await reports(feed);
		await w.person((board, ctx) => board.setRules({ threads: 1 }, ctx));
		if (loss === "is archived") await w.archive(water.childSession!);
		if (loss === "was stopped") {
			await w.stop(water.childSession!);
			await w.ticket(water.id, ({ execution }) => execution === "stopped");
		}
		await w.heard(feed.childSession!, YOURS);
		await rests(feed.id);
		assert.deepEqual(await withPlaces(), ["Feed"]);
		const { execution, workState } = await now(water);
		const left = { "rests without a report": "idle", "was stopped": "stopped", "is archived": "archived" }[loss];
		assert.deepEqual([workState, execution], ["working", left]);
	});

it("tells a thread of a failure that comes to it while it claims another one", async () => {
	const [water, feed] = [await started("Water"), await started("Feed")];
	await claims(water);
	await claims(feed);
	const board = structuredClone(await w.board());
	board.tasks[water.id]!.execution = "archived";
	const ticket = board.tasks[feed.id]!;
	const answer = claimFailure(board, ticket, { command: "lint", test: "leaves", error: "brown", base });
	assert.deepEqual([answer.state, answer.failure!.test], ["yours", "leaves"]);
	assert.deepEqual(
		board.failures!.map(({ owner }) => owner),
		[feed.id, feed.id],
	);
	const [letter, ...more] = ticket.mail;
	assert.deepEqual([letter!.text.includes(TEST), letter!.text.includes(YOURS), more.length], [true, true, 0]);
});

it("passes a failure on when its owner is moved to Backlog in Tickets", async () => {
	const [water, feed] = [await started("Water"), await started("Feed")];
	await claims(water);
	assert.equal((await claims(feed)).state, "covered");
	await w.ticket(water.id, ({ syncedTrackerStatus }) => syncedTrackerStatus === "in_progress");
	await w.as(w.owner, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: w.project, kind: TrackerKind.name, from: "" });
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("Tickets", ctx));
		const thing = idOf(TrackerKind, rows.at(-1)!)!;
		const tracker = await ctx.get(TrackerKind.contract, { workspace: w.project, thing });
		await withTicks(tracker, "edit")!.update({ ticket: water.id, status: "backlog" }, ctx);
	});
	await w.ticket(water.id, ({ workState }) => workState === "queued");
	await w.board(({ failures }) => failures?.[0]?.owner === feed.id);
	await w.heard(feed.childSession!, YOURS);
});
