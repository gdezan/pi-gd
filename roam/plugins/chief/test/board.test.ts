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
import { within } from "../thread.ts";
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
			await board.askPerson(product, ctx);
			await assert.rejects(board.askPerson(product, ctx), refusal("errorAsked"));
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
		assert.deepEqual(
			(await w.board()).decisions.map(({ choice }) => choice),
			["Yes, build on it", "By phone", "Yes"],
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
		await assert.rejects(board.askPerson(first, ctx), refusal("errorNotWaiting"));
		await board.askPerson(second, ctx);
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
		await assert.rejects(
			w.asChief((board, ctx) => board.undoDecision(approval, ctx)),
			refusal("errorPersons"),
		);
		const back = await w.person((board, ctx) => board.undoDecision(approval, ctx));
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
	const undo = () => w.person((board, ctx) => board.undoDecision(approval, ctx));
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
	await w.person((board, ctx) => board.undoDecision(approval, ctx));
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
	["commit", "aaaaaaa", "bbbbbbb", { commit: "aaaaaaa" }, { commit: "bbbbbbb" }],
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
		await w.person((board, ctx) => board.undoDecision({ taskId: ticket.id, questionId: first! }, ctx));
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
	const kept = await w.agent(own, (board, ctx) => board.report({ ...base, status: "done" }, ctx));
	assert.deepEqual([kept.workState, kept.questions[0]!.prototype], ["needs_you", prototype]);

	const asks = kept.questions.map(({ id, prototype: widget }) => ({
		taskId: ticket.id,
		questionId: id,
		widget: widget!,
	}));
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
	assert.deepEqual(
		(await w.board()).decisions.map(({ about }) => about),
		[prototype, second].map((widget) => `Prototype: ${widget}`),
	);
	await w.person((board, ctx) => board.undoDecision({ taskId: ticket.id, questionId: asks[1]!.questionId }, ctx));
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
