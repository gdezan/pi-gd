// One Chief per project on a real server: its conversation, its tickets' threads, and shipping their work through the
// real Git plugin to a real remote.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	epochNow,
	isChordError,
	type SessionId,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { callAnswer, person as newPerson } from "@earendil-works/pi-roam/v1/testing";
import { ASK_TOOL } from "../../questions/contract.ts";
import type { NewTicket, Ticket } from "../contract.ts";
import { EMPTY_OLD_BOARD, type OldChief, type OldTask } from "../migrate.ts";
import { type World, world } from "./board-world.ts";

let w: World;
beforeEach(async () => {
	w = await world();
});
afterEach(() => w.close());

const isAtWork = ({ workState }: Ticket) => workState === "working";
const isReady = ({ workState }: Ticket) => workState === "ready";
const refusal = (key: string) => (error: unknown) =>
	isChordError(error, "invalid") && JSON.stringify(error).includes(key);
const PASSED = [{ command: "npm test", passed: true }];

/** A ticket with a thread at work on it. */
async function started(asked: Partial<NewTicket> = {}): Promise<Ticket> {
	const ticket = { title: "Water the plants", goal: "Say how often.", ...asked };
	const [made] = await w.person((board, ctx) => board.add({ tickets: [ticket] }, ctx));
	return w.ticket(made!.id, isAtWork);
}
/** Commits `text` as the thread's work and reports it. */
async function reported({ id }: Ticket, text: string, checks = PASSED): Promise<string> {
	const { childSession, worktreePath, attempts } = await w.ticket(id, isAtWork);
	const commit = w.save(worktreePath!, "care.txt", text);
	const report = {
		taskId: id,
		attemptId: attempts.at(-1)!.id,
		status: "done",
		outcome: "Done.",
		commit,
		checks,
	} as const;
	await w.agent(childSession!, (board, ctx) => board.report(report, ctx));
	return commit;
}
const passed = ({ id }: Ticket, commit: string | null) =>
	w.asChief((board, ctx) => board.review({ taskId: id, commit, pass: true }, ctx));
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
	await w.person((board, ctx) => board.setRules({ models: { worker: null } }, ctx), w.pi);
	await w.person((board, ctx) => board.open({}, ctx));
	await w.person((board, ctx) => board.setRules({ threads: 1 }, ctx));
	const goal = "Do it.";
	const [light] = await w.person((board, ctx) =>
		board.add({ tickets: [{ title: "Light", goal, slot: "worker" }] }, ctx),
	);
	const failed = await w.ticket(light!.id, ({ workState }) => workState === "failed");
	assert.deepEqual([failed.childSession, failed.worktreeId], [null, null]);

	const { models } = await w.person((board, ctx) => board.setRules({}, ctx));
	await w.person((board, ctx) => board.setTicket({ taskId: light!.id, model: models.lead }, ctx));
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
	const review = (commit: string | null, pass = true) =>
		w.asChief((board, ctx) => board.review({ taskId, commit, pass }, ctx));
	await w.person((board, ctx) => board.open({}, ctx));

	const unchecked = await reported(ticket, "water\nsun daily\nsoil\n", [{ command: "npm test", passed: false }]);
	await assert.rejects(review(from), refusal("errorOtherCommit"));
	await assert.rejects(review(unchecked), refusal("errorChecks"));
	await assert.rejects(
		w.agent(own, (board, ctx) => board.review({ taskId, commit: unchecked, pass: true }, ctx)),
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

it("sends a conflict back to its thread and keeps the person's yes", async () => {
	const ticket = await started({ ship: "ask" });
	const { id: taskId } = ticket;
	const commit = await reported(ticket, "water daily\n");
	await w.person((board, ctx) => board.accept({ taskId }, ctx));
	w.save(w.other, "care.txt", "never water\n");
	w.git(w.other, "push", "--quiet", "origin", "main");
	await w.person((board, ctx) => board.open({}, ctx));
	await passed(ticket, commit);
	const { approval, review } = await w.ticket(taskId, isAtWork);
	assert.ok(approval !== undefined && review === undefined);
	await w.heard(ticket.childSession as SessionId, "care.txt");

	w.git(ticket.worktreePath!, "fetch", "--quiet");
	w.git(ticket.worktreePath!, "merge", "--quiet", "-X", "ours", "origin/main");
	await passed(ticket, await reported(ticket, "water weekly\n"));
	const { shipped } = await w.ticket(taskId, ({ workState }) => workState === "resolved");
	assert.equal(shipped?.how, "merge");
	assert.equal(onRemote("show", "main:care.txt"), "water weekly");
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

	writeFileSync(at("long.mp4"), Buffer.concat([video, Buffer.alloc(20 * 1024 * 1024)]));
	const slow = thread("long.mp4");
	await sleep(50, context);
	await thread("after.png");
	assert.equal((await slow).latestReport!.visuals![0]!.file.kind, "picture", "the report sent last stays");

	await w.agent(childSession!, (board, ctx) => board.report({ ...report("after.png"), status: "failed" }, ctx));
	const failed = (await w.ticket(taskId, ({ workState }) => workState === "failed")).latestReport!.visuals!;
	const old = (await browserUrls())[failed[0]!.file.id]!;
	assert.equal((await get(old)).status, 200);
	await w.person((board, ctx) => board.startQueued({ taskId }, ctx));
	assert.equal((await get(old)).status, 404, "trying again takes the failed report's files away");
	assert.deepEqual(w.errors(), []);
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
		/1\. See to what stopped\..*2\. Start the review .*3\. If the person has to decide .*all_well last/s,
	);
});
