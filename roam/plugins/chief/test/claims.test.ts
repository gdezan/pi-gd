// Tickets that change the same thing, on a real server with a real repository: who goes first, what the other one is
// told, and that independent work in the same file goes on.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, sleep } from "@earendil-works/pi-roam/v1";
import { claimsInForce, isParked, takesPlace } from "../claims.ts";
import type { NewTicket, Ticket } from "../contract.ts";
import { chiefContext, threadInstructions } from "../instructions.ts";
import { type World, world } from "./board-world.ts";

const FORMAT = "Notes board: stored format";
/** The same thing, as another thread writes it. */
const SAME = "notes board stored-format";
const FILE = "board.ts";
const START = [
	"export const version = 1;",
	...Array.from({ length: 8 }, (_, at) => `// read ${at}`),
	"export const migrate = [",
	"];",
	...Array.from({ length: 8 }, (_, at) => `// draw ${at}`),
	'export const color = "red";',
	"",
].join("\n");

let w: World;
beforeEach(async () => {
	w = await world({ baseMs: 200 });
	w.save(w.other, FILE, START);
	w.git(w.other, "push", "--quiet", "origin", "main");
	await w.person((board, ctx) => board.open({}, ctx));
});
afterEach(() => w.close());

const isAtWork = ({ workState }: Ticket) => workState === "working";
const isResting = ({ workState, execution }: Ticket) => workState === "working" && execution === "idle";
/** Why its work goes on or doesn't, as the page and the agents' tools give it. */
const because = async ({ id }: Ticket, kind: string) =>
	(await w.ticket(id, ({ condition }) => condition?.kind === kind)).condition;
const isShipped = ({ workState }: Ticket) => workState === "resolved";
type Wanted = Partial<NewTicket> & { readonly title: string };
const added = (...wanted: Wanted[]): Promise<Ticket[]> =>
	w.person((board, ctx) =>
		board.add(
			{
				tickets: wanted.map((each) => ({
					goal: `${each.title}.`,
					slot: "worker" as const,
					ship: "merge" as const,
					...each,
				})),
			},
			ctx,
		),
	);
const started = async (...wanted: Wanted[]) =>
	Promise.all((await added(...wanted)).map(({ id }) => w.ticket(id, isAtWork)));
const now = (id: string) => w.ticket(id, () => true);
const claims = ({ id, childSession }: Ticket, ...names: string[]) =>
	w.agent(childSession!, (board, ctx) => board.claim({ taskId: id, claims: names }, ctx));
const edits = ({ worktreePath }: Ticket, change: (text: string) => string) =>
	w.save(worktreePath!, FILE, change(readFileSync(join(worktreePath!, FILE), "utf8")));
const reports = ({ id, childSession, attempts }: Ticket, commit: string) =>
	w.agent(childSession!, (board, ctx) =>
		board.report(
			{
				taskId: id,
				attemptId: attempts.at(-1)!.id,
				status: "done",
				outcome: "Done.",
				commit,
				checks: [{ command: "check board", result: "passed" }],
			},
			ctx,
		),
	);
async function ships(ticket: Ticket, commit: string) {
	await reports(ticket, commit);
	const { latestReport } = await w.ticket(ticket.id, ({ workState }) => workState === "ready");
	const verdict = { taskId: ticket.id, revision: latestReport!.revision!, commit, pass: true };
	await w.asChief((board, ctx) => board.review(verdict, ctx));
	return w.ticket(ticket.id, isShipped);
}
const cancels = ({ id }: Ticket) => w.person((board, ctx) => board.cancel({ taskId: id }, ctx));

it("has two threads that need the same migration make one each, in turn, while other work in that file ships", async () => {
	await w.person((board, ctx) => board.setRules({ threads: 3 }, ctx));
	const [outage, order, paint] = (await started({ title: "Outage" }, { title: "Order" }, { title: "Paint" })) as [
		Ticket,
		Ticket,
		Ticket,
	];
	const [later] = (await added({ title: "Later" })) as [Ticket];
	assert.equal(later.workState, "queued", "three threads work");

	assert.deepEqual(await claims(outage, FORMAT), {
		yours: [FORMAT],
		waits: [],
		said: [`"${FORMAT}": yours to change now.`],
		others: [],
	});
	const { yours, waits } = await claims(order, SAME);
	assert.deepEqual([yours, waits.map(({ taskId }) => taskId)], [[], [outage.id]]);
	await w.ticket(later.id, isAtWork);

	// Paint claims nothing, and ships while the two others have the file.
	await ships(
		paint,
		edits(paint, (text) => text.replace("red", "blue")),
	);
	assert.deepEqual((await now(order.id)).dependsOn, [outage.id]);

	await w.ticket(order.id, isResting);
	const waiting = { kind: "waiting", on: "tickets", tickets: [{ id: outage.id, title: "Outage" }], cancelled: false };
	assert.deepEqual(await because(order, "waiting"), waiting);
	const board = await w.board();
	assert.equal(isParked(board, board.tasks[order.id]!), true);
	assert.match(threadInstructions(board.tasks[order.id]!, board), /"Outage" \(`[^`]+`\) changes it first/);
	assert.match(chiefContext(board, {}), /## Claims in force\n\n- Notes board: stored format: `[^`]+`, then `[^`]+`/);
	await assert.rejects(reports(order, w.git(order.worktreePath!, "rev-parse", "HEAD")), /changes .* first/);

	const { shipped } = await ships(
		outage,
		edits(outage, (text) => text.replace("version = 1", "version = 2").replace("[\n", "[\n\t'outages',\n")),
	);
	assert.ok(shipped?.how === "merge");
	const told = (await w.heard(order.childSession!, "It is your turn")).filter((each) => each.includes("your turn"));
	assert.equal(told.length, 1);
	assert.ok(told[0]!.includes(shipped.commit));
	assert.notEqual((await w.ticket(order.id, ({ condition }) => condition?.kind !== "waiting")).condition, undefined);

	w.git(order.worktreePath!, "fetch", "--quiet");
	w.git(order.worktreePath!, "merge", "--quiet", shipped.commit);
	await ships(
		order,
		edits(order, (text) =>
			text.replace("version = 2", "version = 3").replace("'outages',\n", "'outages',\n\t'claims',\n"),
		),
	);
	const main = w.git(w.remote, "show", `main:${FILE}`);
	for (const part of ["version = 3", "'outages',\n\t'claims',", '"blue"']) assert.ok(main.includes(part), part);
	assert.deepEqual(w.errors(), []);
});

it("orders queued tickets by their claims, and starts none whose turn never came", async () => {
	const [first, second, free] = (await added(
		{ title: "First", claims: [FORMAT, " "] },
		{ title: "Second", claims: [SAME, SAME.toUpperCase()] },
		{ title: "Free" },
	)) as [Ticket, Ticket, Ticket];
	assert.deepEqual(
		[first.claims, second.claims, second.dependsOn, free.dependsOn],
		[[FORMAT], [SAME], [first.id], undefined],
	);
	await Promise.all([first, free].map(({ id }) => w.ticket(id, isAtWork)));
	const set = (dependsOn: string[] | null) =>
		w.person((board, ctx) => board.setTicket({ taskId: second.id, dependsOn }, ctx));
	await assert.rejects(set(null), /changes .* first/, "the wait can't be dropped by mistake");

	await cancels(first);
	await sleep(500, context);
	assert.deepEqual([(await now(second.id)).workState, (await now(second.id)).dependsOn], ["queued", [first.id]]);
	assert.match(chiefContext(await w.board(), {}), /never starts as it is/);
	await set(null);
	await w.ticket(second.id, isAtWork);
});

it("asks Chief who goes on once the ticket before is cancelled, and lets a thread go on when a claim is given up", async () => {
	const [a, b, c] = (await started({ title: "A" }, { title: "B" }, { title: "C" })) as [Ticket, Ticket, Ticket];
	await claims(a, FORMAT);
	await claims(b, FORMAT);
	await claims(c, FORMAT);
	assert.deepEqual(
		claimsInForce(await w.board()).map(({ tickets }) => tickets.map(({ title }) => title)),
		[["A", "B", "C"]],
	);

	await cancels(a);
	const asked = await w.ticket(b.id, ({ workState }) => workState === "needs_you");
	assert.equal(asked.questions.length, 1);
	assert.equal(asked.questions[0]!.waitsFor, "chief");
	assert.deepEqual(await because(b, "waiting"), { kind: "waiting", on: "chief" });
	assert.deepEqual((await claims(b, FORMAT)).yours, []);
	const waiting = await now(c.id);
	assert.deepEqual([waiting.dependsOn, waiting.questions], [[a.id, b.id], []], "C is not asked while B is before it");

	await w.asChief((board, ctx) =>
		board.answerDecision({ taskId: b.id, questionId: asked.questions[0]!.id, choice: "Change it here" }, ctx),
	);
	await w.ticket(b.id, isAtWork);
	await w.heard(b.childSession!, "Change it here");
	assert.deepEqual((await claims(b, FORMAT)).yours, [FORMAT]);

	await claims(b);
	const next = await w.ticket(c.id, ({ workState }) => workState === "needs_you");
	assert.equal(next.dependsOn, undefined);
	await w.asChief((board, ctx) =>
		board.answerDecision({ taskId: c.id, questionId: next.questions[0]!.id, choice: "Change it here" }, ctx),
	);
	await w.heard(c.childSession!, "Change it here");
	assert.deepEqual((await claims(c, FORMAT)).yours, [FORMAT]);

	// No cancelled ticket was to change this, so the next one just goes on.
	const [d] = (await started({ title: "D" })) as [Ticket];
	await claims(c, FORMAT, "colors");
	await claims(d, "colors");
	await claims(c, FORMAT);
	await w.heard(d.childSession!, "no longer changes it");
	assert.deepEqual((await claims(d, "colors")).yours, ["colors"]);
	await assert.rejects(
		w.agent(c.childSession!, (board, ctx) => board.claim({ taskId: b.id, claims: [FORMAT] }, ctx)),
		/its own ticket only/,
	);
	assert.deepEqual(w.errors(), []);
});

it("refuses a claim that would have two threads wait for each other", async () => {
	const [a, b] = (await started({ title: "A" }, { title: "B" })) as [Ticket, Ticket];
	await claims(a, "Format");
	await claims(b, "Format", "Colors");
	await assert.rejects(claims(a, "Format", "Colors"), /neither could go on/);
	assert.deepEqual((await now(a.id)).claims, ["Format"], "nothing of it was kept");
	assert.deepEqual((await now(b.id)).dependsOn, [a.id]);
});

const atWork = async (...tickets: Ticket[]) => {
	const { tasks } = await w.board();
	return tickets.filter(({ id }) => takesPlace({ tasks }, tasks[id]!)).map(({ title }) => title);
};
const mailOf = async ({ id }: Ticket) => (await now(id)).mail.map(({ text }) => text).join("\n");
const toldOf = async (ticket: Ticket) => (await w.heard(ticket.childSession!, ticket.goal)).join("\n");
/** Finishes a ticket that changed a file of its own. */
const finishes = (ticket: Ticket) => ships(ticket, w.save(ticket.worktreePath!, `${ticket.title}.ts`, ticket.title));

it("asks about what a cancelled ticket left, also while another one is still ahead, and keeps that through a restart", async () => {
	const [a, b, c] = (await started({ title: "A" }, { title: "B" }, { title: "C" })) as [Ticket, Ticket, Ticket];
	await claims(a, "format");
	await claims(b, "colors");
	await claims(c, "format", "colors");
	await w.ticket(c.id, isResting);

	await cancels(a);
	const { questions } = await w.ticket(c.id, ({ workState }) => workState === "needs_you");
	assert.match(questions[0]!.question, /"A" was to change format/);
	await w.restart();
	await finishes(b);
	await w.restart();
	const still = await now(c.id);
	assert.equal(still.workState, "needs_you");
	assert.doesNotMatch(`${await toldOf(c)}${await mailOf(c)}`, /It is your turn/);
	const { yours } = await claims(c, "format", "colors");
	assert.deepEqual(yours, ["colors"], "only what B finished");
	await assert.rejects(reports(c, w.git(c.worktreePath!, "rev-parse", "HEAD")), /who changes format/);

	await w.asChief((board, ctx) =>
		board.answerDecision({ taskId: c.id, questionId: questions[0]!.id, choice: "Change it here" }, ctx),
	);
	await w.heard(c.childSession!, "Change it here");
	assert.deepEqual((await claims(c, "format", "colors")).yours, ["format", "colors"]);
	const told = await toldOf(c);
	assert.match(told, /yours to change now\. .*B.* changed it in/, "what B landed came along");
	assert.doesNotMatch(told, /This is how what you claimed stands now/, "and nothing that was no longer so");
	assert.deepEqual(w.errors(), []);
});

it("passes a cancelled ticket's claim down the line, until one of them settles it", async () => {
	const [a, b, c] = (await started({ title: "A" }, { title: "B" }, { title: "C" })) as [Ticket, Ticket, Ticket];
	for (const each of [a, b, c]) await claims(each, FORMAT);
	await cancels(a);
	await w.ticket(b.id, ({ workState }) => workState === "needs_you");
	assert.deepEqual((await now(c.id)).questions, [], "B is asked first");
	// B leaves it, so nobody made A's change yet.
	await claims(b);
	assert.equal((await w.ticket(b.id, isAtWork)).questions.length, 0);
	const { questions } = await w.ticket(c.id, ({ workState }) => workState === "needs_you");
	assert.match(questions[0]!.question, /"A" was to change/);
	assert.deepEqual((await claims(c, FORMAT)).yours, []);
});

it("starts a thread whose prerequisite is cancelled while it is launched, and asks then", async () => {
	const [a] = (await started({ title: "A" })) as [Ticket];
	await claims(a, FORMAT);
	w.cutMail("kept");
	const [b] = (await added({ title: "B" })) as [Ticket];
	await w.ticket(b.id, ({ making }) => making !== undefined);
	await w.person((board, ctx) => board.setTicket({ taskId: b.id, claims: [FORMAT] }, ctx));
	await cancels(a);
	const launching = await now(b.id);
	assert.deepEqual([launching.workState, launching.childSession, launching.questions.length], ["launching", null, 1]);
	w.goOn("kept");
	const asked = await w.ticket(b.id, ({ workState }) => workState === "needs_you");
	assert.notEqual(asked.childSession, null, "it has its thread and its brief");
	await assert.rejects(reports(asked, w.git(asked.worktreePath!, "rev-parse", "HEAD")), /who changes/);
	await w.asChief((board, ctx) =>
		board.answerDecision({ taskId: b.id, questionId: asked.questions[0]!.id, choice: "Change it here" }, ctx),
	);
	await w.heard(asked.childSession!, "Change it here");
	assert.deepEqual((await claims(asked, FORMAT)).yours, [FORMAT]);
	assert.deepEqual(w.errors(), []);
});

it("lets no more threads go on at once than may work, also through a restart", async () => {
	await w.person((board, ctx) => board.setRules({ threads: 3 }, ctx));
	const [a, b, c] = (await started({ title: "A" }, { title: "B" }, { title: "C" })) as [Ticket, Ticket, Ticket];
	await claims(a, "x", "y");
	await claims(b, "x");
	await claims(c, "y");
	const [d, e] = (await started({ title: "D" }, { title: "E" })) as [Ticket, Ticket];
	assert.deepEqual(await atWork(a, b, c, d, e), ["A", "D", "E"]);

	await finishes(a);
	const [f] = (await added({ title: "F" })) as [Ticket];
	const all = [a, b, c, d, e, f];
	await w.heard(b.childSession!, "It is your turn");
	await sleep(1_000, context);
	assert.deepEqual(await atWork(...all), ["B", "D", "E"]);
	await w.restart();
	await sleep(2_000, context);
	assert.deepEqual(await atWork(...all), ["B", "D", "E"]);
	assert.doesNotMatch(await toldOf(c), /It is your turn/);
	assert.match(await mailOf(c), /It is your turn/, "it is kept for when there is room");
	assert.deepEqual(await because(c, "queued"), { kind: "queued", for: "place" });
	assert.equal((await now(f.id)).workState, "queued", "work that started goes on first");

	await finishes(d);
	await w.heard(c.childSession!, "It is your turn");
	assert.deepEqual(await atWork(...all), ["B", "C", "E"]);
	await w.ticket(c.id, ({ condition }) => condition !== undefined && condition.kind !== "queued");
	await finishes(e);
	await w.ticket(f.id, isAtWork);
	assert.deepEqual(await atWork(...all), ["B", "C", "F"]);
	assert.deepEqual(w.errors(), []);
});

it("tells a thread that claims late what landed since it started, before it edits anything", async () => {
	const [a, b] = (await started({ title: "A" }, { title: "B" })) as [Ticket, Ticket];
	await claims(a, FORMAT);
	const { shipped } = await ships(
		a,
		edits(a, (text) => text.replace("version = 1", "version = 2").replace("[\n", "[\n\t'outages',\n")),
	);
	assert.ok(shipped?.how === "merge");
	assert.match(readFileSync(join(b.worktreePath!, FILE), "utf8"), /version = 1/);

	const { yours, said } = await claims(b, SAME);
	assert.deepEqual(yours, [SAME]);
	assert.ok(said[0]!.includes(shipped.commit) && said[0]!.includes("build on what it made"), said[0]);
	await w.restart();
	const board = await w.board();
	assert.ok(threadInstructions(board.tasks[b.id]!, board).includes(shipped.commit), "a compaction does not lose it");

	const [c] = (await started({ title: "C" })) as [Ticket];
	assert.ok(!(await claims(c, "other", FORMAT)).said.join().includes(shipped.commit), "it started with that result");
	assert.deepEqual(w.errors(), []);
});

const isAsked = ({ workState }: Ticket) => workState === "needs_you";
const asksOf = async ({ id }: Ticket) =>
	(await now(id)).questions.filter(({ answer }) => answer === undefined).map(({ claim }) => claim);
/** Answers the open question about `claim`, as Chief's `answer_decision` does. */
async function answers({ id }: Ticket, claim: string, choice: string) {
	const asked = (await now(id)).questions.find((each) => each.claim === claim && each.answer === undefined)!;
	const answered = await w.asChief((board, ctx) =>
		board.answerDecision({ taskId: id, questionId: asked.id, choice }, ctx),
	);
	const { decisionId } = answered.questions.find((each) => each.id === asked.id)!.answer!;
	return { taskId: id, questionId: asked.id, decisionId };
}
const undoes = (given: Awaited<ReturnType<typeof answers>>) =>
	w.asChief((board, ctx) => board.undoDecision(given, ctx));

it("asks about each claim of a cancelled ticket by itself, and passes on the one that is given up", async () => {
	const [a, b, c] = (await started({ title: "A" }, { title: "B" }, { title: "C" })) as [Ticket, Ticket, Ticket];
	await claims(a, "x", "y");
	await claims(b, "x");
	await claims(c, "x", "y");
	await cancels(a);
	await w.ticket(b.id, isAsked);
	await w.ticket(c.id, isAsked);
	assert.deepEqual([await asksOf(b), await asksOf(c)], [["x"], ["y"]]);

	await answers(c, "y", "Change it here");
	assert.deepEqual((await claims(c, "x", "y")).yours, ["y"]);
	await w.restart();
	const given = await answers(b, "x", "Give up the claim");
	assert.equal((await now(b.id)).claims, undefined);
	await w.ticket(c.id, isAsked);
	await w.restart();
	assert.deepEqual(await asksOf(c), ["x"], "y was answered, and x is asked now");
	assert.deepEqual((await claims(c, "x", "y")).yours, ["y"]);
	assert.doesNotMatch(await toldOf(c), /It is your turn/);
	await assert.rejects(reports(c, w.git(c.worktreePath!, "rev-parse", "HEAD")), /who changes x/);

	// Undone, B has the claim and its question again, and C waits for it.
	await undoes(given);
	assert.deepEqual([(await now(b.id)).claims, await asksOf(b), await asksOf(c)], [["x"], ["x"], []]);
	assert.deepEqual(
		(await claims(c, "x", "y")).waits.map(({ claim, taskId }) => [claim, taskId]),
		[["x", b.id]],
	);
	await answers(b, "x", "Give up the claim");
	await w.ticket(c.id, isAsked);
	await answers(c, "x", "Change it here");
	assert.deepEqual((await claims(c, "x", "y")).yours, ["x", "y"]);
	assert.deepEqual(w.errors(), []);
});

it("gives up only the claim that was asked about, and goes behind the one that took it when that is undone", async () => {
	const [a, b, c] = (await started({ title: "A" }, { title: "B" }, { title: "C" })) as [Ticket, Ticket, Ticket];
	await claims(a, "x", "y");
	await claims(b, "x", "y", "own");
	await claims(c, "x");
	await cancels(a);
	await w.ticket(b.id, isAsked);
	assert.deepEqual(await asksOf(b), ["x", "y"]);
	const given = await answers(b, "x", "Give up the claim");
	const left = await now(b.id);
	assert.deepEqual([left.claims, left.workState, await asksOf(b)], [["y", "own"], "needs_you", ["y"]]);
	await w.ticket(c.id, isAsked);
	await answers(c, "x", "Change it here");
	await undoes(given);
	assert.deepEqual((await claims(c, "x")).yours, ["x"], "C was told to make the change");
	assert.deepEqual(
		(await claims(b, "x", "y", "own")).waits.map(({ claim, taskId }) => [claim, taskId]),
		[["x", c.id]],
	);
	assert.deepEqual(w.errors(), []);
});

it("keeps news of the base from a thread that rests for a claim until there is room for it", async () => {
	await w.person((board, ctx) => board.setRules({ threads: 2 }, ctx));
	const [a, b] = (await started({ title: "A" }, { title: "B" })) as [Ticket, Ticket];
	await claims(a, FORMAT);
	edits(b, (text) => text.replace("draw 3", "draw three"));
	await claims(b, FORMAT);
	const [d] = (await started({ title: "D" })) as [Ticket];
	await w.ticket(b.id, isResting);
	assert.deepEqual(await atWork(a, b, d), ["A", "D"]);

	const text = readFileSync(join(w.other, FILE), "utf8").replace("red", "blue");
	const landed = w.save(w.other, FILE, text);
	w.git(w.other, "push", "--quiet", "origin", "HEAD:main");
	await sleep(2_000, context);
	await w.restart();
	await sleep(1_500, context);
	assert.deepEqual(await atWork(a, b, d), ["A", "D"]);
	assert.doesNotMatch(`${await toldOf(b)}${await mailOf(b)}`, /base of your ticket moved/);

	// A ends without a change, so only the news itself says what landed.
	await claims(a);
	await sleep(1_500, context);
	assert.deepEqual(await atWork(a, b, d), ["A", "D"], "A still works, so there is no room yet");
	assert.doesNotMatch(await toldOf(b), /no longer changes it|base of your ticket moved/);
	await finishes(d);
	const told = (await w.heard(b.childSession!, "The base of your ticket moved")).join("\n");
	assert.ok(told.includes(landed));
	assert.deepEqual(w.errors(), []);
});

it("wakes no resting thread with a claim that Chief adds, and says how all of them stand once it goes on", async () => {
	await w.person((board, ctx) => board.setRules({ threads: 2 }, ctx));
	const [a, b] = (await started({ title: "A" }, { title: "B" })) as [Ticket, Ticket];
	await claims(a, "x");
	await claims(b, "x");
	const [d] = (await started({ title: "D" })) as [Ticket];
	await claims(d, "y");
	await w.ticket(b.id, isResting);
	const before = await toldOf(b);

	await w.asChief((board, ctx) => board.setTicket({ taskId: b.id, claims: ["x", "y"] }, ctx));
	await sleep(1_500, context);
	await w.restart();
	await sleep(1_500, context);
	assert.deepEqual(await atWork(a, b, d), ["A", "D"]);
	assert.equal(await toldOf(b), before);
	assert.match(await mailOf(b), /"D" \(`[^`]+`\) changes it first/);

	// There is room now, and A is still before it.
	const { shipped } = await finishes(d);
	assert.ok(shipped?.how === "merge");
	await sleep(1_500, context);
	assert.deepEqual([await atWork(a, b), await toldOf(b)], [["A"], before]);

	await finishes(a);
	const told = (await w.heard(b.childSession!, "It is your turn")).join("\n").slice(before.length);
	assert.ok(told.includes(shipped.commit), "it hears what D landed too");
	assert.doesNotMatch(told, /changes it first/);
	assert.deepEqual((await now(b.id)).mail, []);
	assert.deepEqual(w.errors(), []);
});

it("says how the claims stand when a held word on them goes out, not when it was written", async () => {
	const [a, b, d] = (await started({ title: "A" }, { title: "B" }, { title: "D" })) as [Ticket, Ticket, Ticket];
	await claims(a, "x");
	await claims(b, "x");
	await claims(d, "y");
	await w.ticket(b.id, isResting);
	await w.asChief((board, ctx) => board.setTicket({ taskId: b.id, claims: ["x", "y"] }, ctx));
	await finishes(d);
	assert.match(await mailOf(b), /"D" \(`[^`]+`\) changes it first/, "nothing new was written since");
	await cancels(a);
	await w.ticket(b.id, isAsked);
	const before = await toldOf(b);
	await sleep(1_500, context);
	assert.equal(await toldOf(b), before, "nor does it wake while Chief is asked about its claim");
	await answers(b, "x", "Change it here");
	await w.heard(b.childSession!, "Change it here");
	const told = (await w.heard(b.childSession!, "yours to change now")).join("\n");
	assert.doesNotMatch(told, /"D" \(`[^`]+`\) changes it first/);
	assert.deepEqual(w.errors(), []);
});

it("keeps a thread at rest whose turn is over before there was room for it, and gives the place to other work", async () => {
	await w.person((board, ctx) => board.setRules({ threads: 2 }, ctx));
	const [a, b] = (await started({ title: "A" }, { title: "B" })) as [Ticket, Ticket];
	await claims(a, "x");
	await claims(b, "x");
	const [d] = (await started({ title: "D" })) as [Ticket];
	await claims(d, "y");
	await w.ticket(b.id, isResting);
	const before = await toldOf(b);

	await claims(a);
	assert.notEqual((await now(b.id)).resumes, undefined, "it is its turn, and there is no room");
	await w.asChief((board, ctx) => board.setTicket({ taskId: b.id, claims: ["x", "y"] }, ctx));
	const [queued] = (await added({ title: "E" })) as [Ticket];
	await finishes(a);
	const e = await w.ticket(queued.id, isAtWork);
	await w.restart();
	await sleep(1_500, context);
	assert.deepEqual([await atWork(b, d, e), await toldOf(b)], [["D", "E"], before]);

	// Room alone does not wake it either.
	await finishes(e);
	await sleep(1_500, context);
	assert.deepEqual([await atWork(b, d), await toldOf(b)], [["D"], before]);

	const { shipped } = await finishes(d);
	assert.ok(shipped?.how === "merge");
	await w.heard(b.childSession!, "It is your turn");
	await sleep(1_500, context);
	const told = await w.heard(b.childSession!, "It is your turn");
	assert.equal(told.filter((each) => each.includes("yours to change now")).length, 1);
	assert.ok(told.join("\n").includes(shipped.commit));
	assert.doesNotMatch(told.join("\n").slice(before.length), /changes it first/);
	const { resumes, mail } = await now(b.id);
	assert.deepEqual([resumes, mail], [undefined, []]);
	assert.deepEqual(w.errors(), []);
});

it("lets an answer wake a thread that still waits for another ticket", async () => {
	const [a, b, d] = (await started({ title: "A" }, { title: "B" }, { title: "D" })) as [Ticket, Ticket, Ticket];
	await claims(a, "x");
	await claims(d, "y");
	await claims(b, "x", "y");
	await w.ticket(b.id, isResting);
	await cancels(a);
	await w.ticket(b.id, isAsked);
	await answers(b, "x", "Change it here");
	await w.heard(b.childSession!, "Change it here");
	assert.deepEqual((await claims(b, "x", "y")).yours, ["x"]);
	assert.deepEqual(w.errors(), []);
});
