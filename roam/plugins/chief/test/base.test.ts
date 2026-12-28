// What threads at work hear when their base moves, on a real server with a real repository and a remote others push to.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, sleep } from "@earendil-works/pi-roam/v1";
import type { ReportedCheck, StillApplies, Ticket } from "../contract.ts";
import { type World, world } from "./board-world.ts";

const LOOK_MS = 200;
const MOVED = "The base of your ticket moved";
const LINES = Array.from({ length: 20 }, (_, at) => `line ${at + 1}`);
/** The file's text with some of its lines, by number, replaced. */
const text = (changed: Readonly<Record<number, string>> = {}) =>
	`${LINES.map((line, at) => changed[at + 1] ?? line).join("\n")}\n`;

let w: World;
beforeEach(async () => {
	w = await world({ baseMs: LOOK_MS });
	for (const file of ["care.ts", "pots.ts", "CHANGELOG.md"]) w.save(w.other, file, text());
	w.git(w.other, "push", "--quiet", "origin", "main");
	await w.person((board, ctx) => board.open({}, ctx));
});
afterEach(() => w.close());

const isAtWork = ({ workState }: Ticket) => workState === "working";
const isShipped = ({ workState }: Ticket) => workState === "resolved";

type Wanted = { readonly title: string; readonly baseBranch?: string };
async function started(...wanted: Wanted[]): Promise<Ticket[]> {
	const tickets = wanted.map((each) => ({
		...each,
		goal: `${each.title}.`,
		slot: "worker" as const,
		ship: "merge" as const,
	}));
	const made = await w.person((board, ctx) => board.add({ tickets }, ctx));
	return Promise.all(made.map(({ id }) => w.ticket(id, isAtWork)));
}
async function reported(
	{ id, childSession, worktreePath, attempts }: Ticket,
	checks: readonly ReportedCheck[],
	stillApplies: readonly StillApplies[] = [],
): Promise<string> {
	const commit = w.git(worktreePath!, "rev-parse", "HEAD");
	const report = {
		taskId: id,
		attemptId: attempts.at(-1)!.id,
		status: "done",
		outcome: "Done.",
		commit,
		checks: checks.map((each) => ({ ...each })),
		stillApplies: stillApplies.map((each) => ({ ...each })),
	} as const;
	await w.agent(childSession!, (board, ctx) => board.report(report, ctx));
	return commit;
}
async function passed({ id: taskId }: Ticket, commit: string) {
	const { latestReport } = await w.ticket(taskId, ({ workState }) => workState === "ready");
	const verdict = { taskId, revision: latestReport!.revision!, commit, pass: true };
	return w.asChief((board, ctx) => board.review(verdict, ctx));
}
/** What the thread was told of its base, and what of it is on its way. */
async function news(ticket: Ticket): Promise<readonly string[]> {
	const told = await w.heard(ticket.childSession!, ticket.goal);
	const { mail } = await w.ticket(ticket.id, () => true);
	return [...told, ...mail.map(({ text }) => text)].filter((each) => each.includes(MOVED));
}
/** Long enough for several looks at the base. */
const looks = () => sleep(LOOK_MS * 10, context);
const pushed = (file: string, words: string) => {
	w.git(w.other, "pull", "--quiet", "origin", "main");
	const commit = w.save(w.other, file, words);
	w.git(w.other, "push", "--quiet", "origin", "main");
	return commit;
};

it("tells only the overlapping thread, once for each change, and lets the other's checks stand", async () => {
	const [water, feed, paint] = (await started({ title: "Water" }, { title: "Feed" }, { title: "Paint" })) as [
		Ticket,
		Ticket,
		Ticket,
	];
	// Not committed yet, as a thread in the middle of its work.
	writeFileSync(join(feed.worktreePath!, "care.ts"), text({ 15: "feed" }));
	w.save(paint.worktreePath!, "pots.ts", text({ 3: "paint" }));
	w.save(paint.worktreePath!, "CHANGELOG.md", text({ 18: "Paint" }));
	w.save(water.worktreePath!, "care.ts", text({ 2: "water" }));
	w.save(water.worktreePath!, "CHANGELOG.md", text({ 2: "Water" }));
	const branches = () => w.git(w.repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes");
	await passed(water, await reported(water, [{ command: "check care", result: "passed" }]));
	const { shipped } = await w.ticket(water.id, isShipped);
	assert.ok(shipped?.how === "merge");

	await w.heard(feed.childSession!, MOVED);
	const [first, ...more] = await news(feed);
	assert.equal(more.length, 0);
	for (const part of [shipped.commit, "`main`", "care.ts", "Water"]) assert.ok(first!.includes(part), part);
	assert.doesNotMatch(first!, /CHANGELOG|pots/);

	// The same event again: more looks, a new version of Chief, and a restart, which knows only what is stored.
	const before = branches();
	await looks();
	await w.reload();
	await looks();
	await w.restart();
	await looks();
	assert.equal((await news(feed)).length, 1);
	assert.deepEqual(await news(paint), []);
	assert.equal(branches(), before, "a look moves no branch");

	const elsewhere = pushed("soil.ts", "soil\n");
	await looks();
	assert.equal((await news(feed)).length, 1, "nothing of the ticket's landed");
	const again = pushed("care.ts", text({ 2: "water", 8: "light" }));
	for (const end = Date.now() + 20_000; (await news(feed)).length < 2 && Date.now() < end; ) await sleep(50, context);
	await looks();
	const both = await news(feed);
	assert.equal(both.length, 2);
	assert.ok(both[1]!.includes(again) && !both[1]!.includes(elsewhere) && !both[1]!.includes("- Water"));
	assert.deepEqual(await news(paint), []);
	const { history = [] } = await w.ticket(feed.id, () => true);
	assert.equal(
		history.filter(({ kind, said }) => kind === "told" && /moved to .* care\.ts$/.test(said ?? "")).length,
		2,
	);

	// The unrelated ticket ships on the moved base with the one check it ran before.
	await passed(paint, await reported(paint, [{ command: "check pots", result: "passed" }]));
	const done = await w.ticket(paint.id, isShipped);
	assert.deepEqual(
		done.latestReport?.checks?.map(({ command }) => command),
		["check pots"],
	);
	assert.equal(w.git(w.remote, "show", "main:care.ts"), text({ 2: "water", 8: "light" }).trim());
	await looks();
	assert.equal((await news(feed)).length, 2, "what Paint shipped is not the thread's");
	assert.deepEqual(w.errors(), []);
});

it("tells of each file of one change once, however the thread goes back and forth, and of a later change again", async () => {
	const [feed] = (await started({ title: "Feed" })) as [Ticket];
	const edits = (file: string) => writeFileSync(join(feed.worktreePath!, file), text({ 15: "feed" }));
	const leaves = (file: string) => w.git(feed.worktreePath!, "checkout", "--quiet", "--", file);
	const told = async (count: number) => {
		for (const end = Date.now() + 15_000; (await news(feed)).length < count && Date.now() < end; )
			await sleep(50, context);
		await looks();
		const all = await news(feed);
		assert.equal(all.length, count);
		return all.at(-1)!;
	};
	const names = (commit: string, files: string) =>
		`is now at ${commit}. What landed changes files that you change too: ${files}.`;
	w.git(w.other, "pull", "--quiet", "origin", "main");
	writeFileSync(join(w.other, "care.ts"), text({ 2: "water" }));
	const both = pushed("pots.ts", text({ 2: "clay" }));

	edits("care.ts");
	assert.ok((await told(1)).includes(names(both, "care.ts")));
	leaves("care.ts");
	edits("pots.ts");
	assert.ok((await told(2)).includes(names(both, "pots.ts")));
	leaves("pots.ts");
	edits("care.ts");
	await told(2);
	edits("pots.ts");
	await told(2);

	// What lands in a file that the thread has left is news once it returns, and the other file stays told.
	leaves("care.ts");
	const later = pushed("care.ts", text({ 2: "water", 8: "light" }));
	await told(2);
	edits("care.ts");
	assert.ok((await told(3)).includes(names(later, "care.ts")));
	leaves("care.ts");
	leaves("pots.ts");
	await told(3);
	edits("pots.ts");
	await told(3);
	assert.deepEqual(w.errors(), []);
});

it("tells a thread of its base while another ticket's base is gone from the remote", async () => {
	w.git(w.other, "push", "--quiet", "origin", "main:refs/heads/trial");
	const [lost, feed] = (await started({ title: "Lost", baseBranch: "trial" }, { title: "Feed" })) as [Ticket, Ticket];
	w.git(w.other, "push", "--quiet", "origin", ":refs/heads/trial");
	for (const { worktreePath } of [lost, feed]) w.save(worktreePath!, "care.ts", text({ 12: "often" }));
	const landed = pushed("care.ts", text({ 2: "water" }));
	const told = await w.heard(feed.childSession!, MOVED);
	assert.ok(told.at(-1)!.includes(landed));
	await looks();
	assert.equal((await news(feed)).length, 1);
	assert.deepEqual(await news(lost), []);
});

it("tells of a base once where the work conflicts with it, and of files that the thread takes up later", async () => {
	const [water, feed] = (await started({ title: "Water" }, { title: "Feed" })) as [Ticket, Ticket];
	w.save(feed.worktreePath!, "care.ts", text({ 2: "feed" }));
	const commit = await reported(feed, [{ command: "check care", result: "passed" }]);
	await w.ticket(feed.id, ({ mergeCheck }) => mergeCheck?.result === "clean");
	const landed = pushed("care.ts", text({ 2: "water" }));
	await looks();
	assert.deepEqual(await news(feed), [], "reported work is left alone");
	assert.deepEqual(await news(water), [], "it has changed nothing yet");

	await passed(feed, commit);
	const told = await w.heard(feed.childSession!, "it can't merge");
	assert.ok(told.at(-1)!.includes(landed), "it names the new base");
	await w.ticket(feed.id, isAtWork);
	await looks();
	assert.deepEqual(await news(feed), [], "the conflict was the news");

	w.save(water.worktreePath!, "care.ts", text({ 12: "often" }));
	await w.heard(water.childSession!, MOVED);
	await looks();
	assert.equal((await news(water)).length, 1);
	assert.deepEqual(w.errors(), []);
});

it("tells a thread of the base once where its work conflicts before the review", async () => {
	const [water, feed] = (await started({ title: "Water" }, { title: "Feed" })) as [Ticket, Ticket];
	const checks = [{ command: "check care", result: "passed" }] as const;
	for (const [ticket, word] of [
		[water, "water"],
		[feed, "feed"],
	] as const) {
		w.save(ticket.worktreePath!, "care.ts", text({ 2: word }));
		await reported(ticket, checks);
		await w.ticket(ticket.id, ({ mergeCheck }) => mergeCheck?.result === "clean");
	}
	await passed(water, w.git(water.worktreePath!, "rev-parse", "HEAD"));
	const told = await w.heard(feed.childSession!, "Your work was not reviewed yet");
	assert.ok(told.at(-1)!.includes(w.git(w.remote, "rev-parse", "main")), "it names the new base");
	await looks();
	assert.deepEqual(await news(feed), [], "the conflict was the news");
	assert.deepEqual(w.errors(), []);
});
