// What Chief gives agents, called as they do: the scripts of the project's Chief, of the threads it starts and of any
// other session, each a real session on a model that follows a script.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	sleep,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { BROWSER_SKIP, callAnswer, SHOTS, within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { DESK_OFF } from "../../../test/desk/contract.ts";
import { GH, onGitHub } from "../../gd-git/test/fake-gh.ts";
import { standInGh } from "../../gd-git/test/world.ts";
import { type Chosen, OrchestrationKind, SessionOrchestration } from "../../orchestrate/contract.ts";
import { SHALLOW } from "../../orchestrate/instructions.ts";
import { prototypePage } from "../../orchestrate/prototype-page.ts";
import {
	type DesignRules,
	type NewTicket,
	type OwnRules,
	REVIEW_CHECK,
	type Rules,
	type ThreadSnapshot,
	type Ticket,
} from "../contract.ts";
import { ChiefCheckpoint, ChiefDigest, ChiefDispatch } from "../entry.ts";
import { CHANGE_OPTIONS } from "../fidelity.ts";
import { chiefContext } from "../instructions.ts";
import { agentOf, presenceOf } from "../thread.ts";
import { withoutReviews } from "./copied.ts";
import { BOARD, type World, world } from "./world.ts";

let w: World;
const open = async (options?: Parameters<typeof world>[0]) => {
	w = await world(options);
};
beforeEach(() => open());
afterEach(() => w?.close());

const js = JSON.stringify;
/** A turn that runs `code`. */
const runs = (code: string) => callAnswer("codemode", { code: `${BOARD} ${code}` });
/** A thread's report on its own ticket, as `status` names it. */
const reports = (report: object) =>
	runs(`const { ticket } = await board.status({});
		return board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, ...${js(report)} });`);
/** Commits `file` in the thread's worktree and reports it. */
const commits = (file: string, passed = true) =>
	runs(`const { ticket } = await board.status({});
		const { output } = await tools.bash({ command: "echo ${file} > ${file} && git add . && git commit -qm Work && git rev-parse HEAD" });
		return board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, status: "done",
			outcome: "${file} is there.", briefing: "There is a new file.",
			commit: output.trim(), checks: ${js([{ command: "npm test", result: passed ? "passed" : "failed" }])} });`);
const DONE = {
	status: "done",
	outcome: "Notes export as CSV.",
	briefing: "You can save your notes as a spreadsheet.",
	evidence: "npm test",
	notVerified: "Not on Windows.",
};
const ASKS = {
	status: "needs_decision",
	outcome: "Two formats fit.",
	question: "Which format?",
	options: [{ label: "CSV" }, { label: "Parquet", detail: "Keeps types" }],
	recommendedOption: "CSV",
	reason: "It opens everywhere.",
	holdsUp: "The export button",
};
/** One pixel. */
const PICTURE = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);
type Asked = Partial<NewTicket> & { readonly title: string };
/** In a script: the tickets it adds, in the project's own folder where they don't say. */
type Call = Parameters<Parameters<World["person"]>[0]>[1];
const shareOf = async (ctx: Call) => withTicks(await ctx.get(Workspace, { workspace: w.project }), "share")!;
type Shared = Awaited<ReturnType<typeof shareOf>>;
const adding = (...tickets: readonly Asked[]) =>
	`(await board.queue({ tickets: ${js(tickets.map((each) => ({ goal: `${each.title}, please.`, useWorktree: false, ...each })))} })).tickets`;
const presence = (session: SessionId | null) => w.server.host.root((root) => presenceOf(session!, root), context);
/** What `session` was told and wrote, once it is `done`. */
async function heardOnce(session: SessionId, done: (heard: Awaited<ReturnType<World["heard"]>>) => boolean) {
	for (const waits = within("the session's transcript", context); ; await sleep(50, waits)) {
		const heard = await w.heard(session);
		if (done(heard)) return heard;
	}
}
const countOf = (kinds: readonly string[], wanted: string) => kinds.filter((kind) => kind === wanted).length;
/** What Chief was told, once it was `count` times. */
const told = async (count: number) =>
	(await heardOnce(w.h.session, ({ kinds }) => countOf(kinds, ChiefDigest.kind) >= count)).inputs;
const orchestrationOf = (session: SessionId, done: (chosen: Chosen) => boolean = () => true) =>
	w.person(async (_board, ctx) => {
		const { chosen } = withTicks(await ctx.get(SessionOrchestration, { session }), "read")!;
		return until(chosen, (now) => now !== null && done(now), within("the session's choice", ctx));
	});

const VERBS = [
	"review",
	"send_to_child",
	"check_in",
	"inspect_thread",
	"settle_failure",
	"all_well",
	"hold_updates",
	"tell",
	"claim",
	"claim_failure",
	"report",
];
/** Which of `VERBS` the session has: reading a tool it lacks throws. */
const HAS = `const has = ${js(VERBS)}.filter((name) => { try { void tools.gdezan.chief.board[name]; return true; } catch { return false; } });`;

it("starts one Chief for the project, and gives each session the tools of what it is to it", async () => {
	const doer = await w.model("Doer", [runs(`${HAS} return has;`), reports(DONE), "Reported."]);
	const chief = await w.model("Chief", [
		runs(`${HAS} ${adding({ title: "Export notes", model: doer })}; return has;`),
		"It started.",
		"It is ready.",
	]);
	const ordinary = await w.script(`
		const { tickets } = await tools.gdezan.tickets.tracker.list({});
		return { tickets, hasChief: board !== undefined };
	`);
	assert.deepEqual(ordinary, { tickets: [], hasChief: false });
	const { session } = await w.person(async (board, ctx) => {
		await board.setRules({ chiefModel: chief }, ctx);
		return board.tell({ text: "Export the notes, please." }, ctx);
	});
	assert.equal((await w.board()).chief.session, session);
	const lead = await heardOnce(session, ({ answers }) => answers.includes("It is ready."));
	assert.match(lead.inputs[0]!, /Export the notes, please\./);
	assert.match(lead.sections.chief!, /You are Chief, the lead of this project/);
	assert.equal(
		lead.results[0]!.match(/\[.*\]/s)![0].replace(/\s/g, ""),
		js(["review", "send_to_child", "check_in", "inspect_thread", "settle_failure", "all_well", "hold_updates"]),
	);
	assert.equal(countOf(lead.kinds, ChiefDispatch.kind), 1, "its transcript shows the start");

	const [ticket] = Object.values((await w.board()).tasks);
	const thread = await w.heard(ticket!.childSession!);
	assert.equal(
		thread.results[0]!.match(/\[.*\]/s)![0].replace(/\s/g, ""),
		js(["settle_failure", "tell", "claim", "claim_failure", "report"]),
	);
	assert.ok(thread.sections["chief-thread"]!.includes(ticket!.attempts[0]!.id));
	assert.equal(thread.sections.chief, undefined);
	assert.equal(w.h.sections().has("chief"), false, "another session of the project stays as it was");
	const ordinaryBoard = await w.sessionBoard(w.h.session);
	assert.equal(ordinaryBoard.chief.session, session);
	assert.deepEqual(Object.keys(ordinaryBoard.tasks), []);
	const [other] = await w.person((board, ctx) =>
		board.add({ tickets: [{ title: "Unrelated", goal: "Separate task", holdQueue: true }] }, ctx),
	);
	assert.deepEqual(Object.keys((await w.sessionBoard(ticket!.childSession!)).tasks), [ticket!.id]);
	await w.person((board, ctx) => board.cancel({ taskId: other!.id }, ctx));
	assert.deepEqual(Object.keys((await w.sessionBoard(session)).tasks), [ticket!.id]);

	await w.person((board, ctx) => board.startFresh({}, ctx));
	const { chief: now, tasks } = await w.board();
	assert.deepEqual(
		now.past.map((each) => each.session),
		[session],
	);
	assert.notEqual(now.session, session);
	assert.equal(tasks[ticket!.id]!.title, "Export notes");
});

it("keeps Orchestrate off in Chief's session", async () => {
	await w.script("return tools.gdezan.orchestrate.mode.configure({ on: true });");
	await w.lead();
	const isOn = async () => (await w.script<Chosen>("return tools.gdezan.orchestrate.mode.status({});")).on;
	for (const waits = within("Orchestrate to go off", context); await isOn(); ) await sleep(50, waits);
	await w.script("return tools.gdezan.orchestrate.mode.configure({ on: true });");
	for (const waits = within("Orchestrate to go off again", context); await isOn(); ) await sleep(50, waits);
	assert.equal(w.h.sections().has("chief"), true);
});

it("gives Chief's own subagents no way to write, and lets neither Chief nor a thread poll", async () => {
	const doer = await w.model("Doer", [
		runs('return tools.bash({ command: "sleep 60; tail -5 build.log" }).then(() => "slept", String);'),
		"Refused.",
	]);
	await w.lead();
	const { given, poll, ticket } = await w.script<{ given: string[][]; poll: string; ticket: Ticket }>(`
		const given = [];
		for (const name of ["reviewer-notes", "worker-notes", "look-at-notes"])
			given.push((await tools.pi__subagents__tools__spawn({ name, task: "Read it.", tools: ["bash", "write"] })).tools);
		const [ticket] = ${adding({ title: "Watch the build", model: doer })};
		return { given, ticket, poll: await failed(tools.bash({ command: "sleep 60; tail -5 build.log" })) };`);
	for (const tools of given) {
		assert.ok(tools.includes("gdezan__orchestrate__mode"), String(tools));
		for (const writes of ["bash", "write", "edit"]) assert.equal(tools.includes(writes), false, writes);
	}
	assert.match(poll, /Don't sleep 20 seconds or more/);
	const { childSession } = await w.ticket(ticket.id, ({ childSession }) => childSession !== null);
	const thread = await heardOnce(childSession!, ({ answers }) => answers.includes("Refused."));
	assert.match(thread.results[0]!, /Don't sleep 20 seconds or more/);
});

it("holds subagents to their role in Chief's session and in an orchestrating thread", async () => {
	const says = (text: string) => fauxAssistantMessage([fauxText(text)]);
	const calls = (code: string) =>
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
	w.h.respond([
		calls('return tools.pi__subagents__tools__spawn({ name: "reviewer-old", task: "Read it.", wait: true });'),
		says("Read it."),
		says("Done."),
	]);
	await w.h.ask("Have it read.", context);
	await w.lead();
	let given = "";
	w.h.respond([
		calls('return tools.pi__subagents__tools__send({ to: "reviewer-old", message: "Again.", wait: true });'),
		calls(
			'return "has" + ["bash", "write", "edit", "pi__docs__tools__make", "read"].filter((name) => name in tools);',
		),
		({ messages }) => {
			given = js(messages.at(-1));
			return says("Read it again.");
		},
		says("Done."),
	]);
	assert.equal((await w.h.ask("Have it read again.", context)).status, "done");
	assert.match(given, /hasread\b/, "Chief's reviewer from before it led can't write");

	const helper = await w.model("Helper", [
		runs('return "may " + ["pi__sessions__session__configure", "bash", "write"].filter((name) => name in tools);'),
		"Tried.",
	]);
	const lead = await w.model("Lead", [
		runs('return tools.pi__subagents__tools__spawn({ name: "read-export", task: "Read it.", wait: true });'),
		"Reported.",
	]);
	const [ticket] = await w.script<Ticket[]>(`
		await board.rules({ change: { reader: ${js(helper)} } });
		return ${adding({ title: "Export notes", model: lead, orchestrate: true })};`);
	const { childSession } = await w.ticket(ticket!.id, (now) => now.childSession !== null);
	await heardOnce(childSession!, ({ answers }) => answers.includes("Reported."));
	const { results } = await w.heard(childSession!, "read-export");
	// Orchestrate holds a reader: it can't change anything, nor its own model.
	assert.equal(results[0]!.split("Output:")[1]!.trim(), "may");
});

it("hands an orchestrating thread's reviewer the ticket, and lets Orchestrate give the review rules once", async () => {
	const reviewer = await w.model("Reviewer", ["Looked."]);
	const lead = await w.model("Lead", [
		runs('return tools.pi__subagents__tools__spawn({ name: "review-export", task: "Commit abc.", wait: true });'),
		"Reported.",
	]);
	await w.lead();
	const [ticket] = await w.script<Ticket[]>(`
		await board.rules({ change: { reviewer: ${js(reviewer)} } });
		return ${adding({ title: "Export notes", useWorktree: true, model: lead, orchestrate: true })};`);
	const { childSession } = await w.ticket(ticket!.id, (now) => now.childSession !== null);
	await heardOnce(childSession!, ({ answers }) => answers.includes("Reported."));
	const [asked] = (await w.heard(childSession!, "review-export")).inputs;
	assert.match(asked!, /Commit abc\..*# The ticket.*Title.*Export notes.*COMMIT: <full id>/s);
	assert.equal(asked!.split("VERDICT: APPROVE or CHANGES").length, 2, "the review rules stand once");
});

it("ships by each rule what Chief reviewed, for the person only with their words, and takes a merge back", async () => {
	await w.close();
	w = await world({ chief: withoutReviews });
	standInGh(w.base, GH);
	process.env.FAKE_GH = join(w.base, "pulls.json");
	writeFileSync(process.env.FAKE_GH, "[]");
	const pulls = () => JSON.parse(readFileSync(process.env.FAKE_GH!, "utf8")) as Record<string, unknown>[];
	await w.lead();
	const thread = async (file: string, passed?: boolean) =>
		w.model(file, [commits(file, passed), "Reported.", commits("fixed.txt"), "Reported."]);
	const ready = (id: string) => w.ticket(id, ({ workState }) => workState === "ready");
	const [merge, ask, pull] = await w.script<Ticket[]>(`
		await board.rules({ change: { ship: "merge" } });
		return ${adding(
			{ title: "Merge it", useWorktree: true, branch: "merge-it", model: await thread("merge.txt") },
			{
				title: "Ask me",
				useWorktree: true,
				branch: "ask-me",
				ship: "ask",
				model: await thread("ask.txt"),
			},
			{
				title: "Pull it",
				useWorktree: true,
				branch: "pull-it",
				ship: "pull",
				model: await thread("pull.txt", false),
			},
		)};`);
	const mergedThread = await ready(merge!.id);
	assert.equal((await orchestrationOf(mergedThread.childSession!))?.on, false, "work in a worktree starts solo");
	await ready(ask!.id);
	await ready(pull!.id);

	// It reads the exact commit where the board says, as its instructions tell it to.
	const REVIEW = `
		const pass = async (id) => {
			const { tickets: [{ worktreePath, latestReport: { revision, commit } }] } = await board.overview({ taskId: id });
			const { output } = await tools.bash({ command: "git -C " + worktreePath + " show --stat --format= " + commit });
			return { output, commit, ticket: await board.review({ taskId: id, revision, commit, pass: true }) };
		};`;
	const reviewed = await w.script<
		Record<string, { output: string; commit: string; ticket: Ticket } & string>
	>(`${REVIEW}
		const other = await failed(board.review({ taskId: ${js(merge!.id)}, revision: 1, commit: "0".repeat(40), pass: true }));
		const { latestReport } = (await board.overview({ taskId: ${js(merge!.id)} })).tickets[0];
		const stale = await failed(board.review({ taskId: ${js(merge!.id)}, revision: latestReport.revision - 1, commit: latestReport.commit, pass: true }));
		const failing = await failed(pass(${js(pull!.id)}));
		await board.return_for_fixes({ taskId: ${js(pull!.id)}, note: "The tests fail." });
		return { other, stale, failing, merge: await pass(${js(merge!.id)}), ask: await pass(${js(ask!.id)}) };`);
	assert.match(reviewed.other!, /so review that/);
	assert.match(reviewed.stale!, /latest report is revision 1, not 0; read that one/);
	assert.match(reviewed.failing!, /npm test failed/);
	assert.match(reviewed.merge!.output, /merge\.txt/);
	assert.equal(reviewed.merge!.ticket.workState, "shipping");
	const merged = await w.ticket(merge!.id, ({ workState }) => workState === "resolved");
	const files = () => w.git(w.base, "--git-dir", w.remote, "ls-tree", "--name-only", "main").split("\n");
	assert.deepEqual([merged.shipped!.how, files()], ["merge", ["merge.txt", "notes.ts"]]);

	assert.equal(reviewed.ask!.ticket.workState, "ready", "the rule leaves the last word to the person");
	assert.deepEqual((await w.script<{ forYou: string[] }>("return board.overview({});")).forYou, [ask!.id]);
	const [silent] = await w.script<string[]>(`return [await failed(board.accept({ taskId: ${js(ask!.id)} }))];`);
	assert.match(silent!, /words/);
	await w.script(`return board.accept({ taskId: ${js(ask!.id)}, words: "Yes, ship it." });`);
	const accepted = await w.ticket(ask!.id, ({ workState }) => workState === "resolved");
	assert.partialDeepStrictEqual(accepted.approval, { by: "Chief", words: "Yes, ship it." });
	assert.deepEqual(files(), ["ask.txt", "merge.txt", "notes.ts"]);

	await w.ticket(
		pull!.id,
		({ workState, attempts, latestReport }) =>
			workState === "ready" && attempts.length === 1 && latestReport!.outcome.startsWith("fixed"),
	);
	// The fake answers for GitHub, which the remote has to be on. A push still goes to the folder, over an `ssh` that stays here.
	w.git(w.folder, "remote", "set-url", "origin", "https://github.com/acme/notes.git");
	w.git(w.folder, "remote", "set-url", "--push", "origin", onGitHub(w.base, w.remote));
	await w.script(`${REVIEW} return pass(${js(pull!.id)});`);
	const opened = await w.ticket(pull!.id, ({ workState }) => workState === "resolved");
	assert.partialDeepStrictEqual(opened.shipped, { how: "pull", number: 42 });
	assert.partialDeepStrictEqual(pulls(), [{ base: "main", title: "Pull it" }]);
	assert.equal(files().includes("pull.txt"), false);
	w.git(w.folder, "remote", "set-url", "origin", w.remote);

	// What builds on the open pull request would bring its work into main with a merge.
	const [next] = await w.script<Ticket[]>(
		`return ${adding({ title: "Go on", useWorktree: true, branch: "go-on", dependsOn: [ask!.id, pull!.id], model: await thread("next.txt") })};`,
	);
	const built = await ready(next!.id);
	assert.ok(existsSync(join(built.worktreePath!, "pull.txt")));
	assert.equal(built.shipAs, "pull", "whatever the project's rule");
	const [brief] = (await w.heard(built.childSession!)).inputs.filter((text) => text.includes("Builds on: "));
	assert.match(brief!, /- "Pull it": branch `pull-it`, https/);
	assert.doesNotMatch(brief!, /"Ask me"/, "what was merged is on the default branch");

	const back = await w.script<Record<string, Ticket & string>>(`return {
		pull: await failed(board.take_back({ taskId: ${js(pull!.id)} })),
		merge: await board.take_back({ taskId: ${js(merge!.id)} }),
	};`);
	assert.match(back.pull!, /a pull request is closed or reverted where it is/);
	assert.ok(back.merge!.shipped!.how === "merge" && back.merge!.shipped!.takenBack);
	assert.deepEqual(files(), ["ask.txt", "notes.ts"]);
});

it("ships the other way where the first is refused", async () => {
	await w.close();
	w = await world({ chief: withoutReviews });
	standInGh(w.base, GH);
	process.env.FAKE_GH = join(w.base, "pulls.json");
	writeFileSync(process.env.FAKE_GH, "null");
	w.git(w.folder, "remote", "set-url", "origin", "https://github.com/acme/notes.git");
	w.git(w.folder, "remote", "set-url", "--push", "origin", w.remote);
	await w.lead();
	const model = await w.model("Doer", [commits("notes.csv"), "Reported."]);
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(
		`return ${adding({ title: "Export notes", useWorktree: true, branch: "export-notes", ship: "pull", model })};`,
	);
	const { latestReport } = await w.ticket(id, ({ workState }) => workState === "ready");
	assert.match((await told(1))[0]!, /Ready for review: "Export notes"/);
	const review = { taskId: id, revision: latestReport!.revision, commit: latestReport!.commit, pass: true };
	const [early] = await w.script<string[]>(`
		const early = await failed(board.ship_as({ taskId: ${js(id)}, how: "merge" }));
		await board.review(${js(review)});
		return [early];`);
	assert.match(early!, /no shipping problem/);
	const stuck = await w.ticket(id, ({ shipProblem }) => shipProblem !== undefined);
	assert.equal(stuck.shipProblem!.reason, "no-github");
	assert.match((await told(2))[1]!, /Passed review, but could not ship: "Export notes"/);
	const { cannotShip } = await w.script<{ cannotShip: { ship: string; why: string }[] }>("return board.rules({});");
	assert.deepEqual(
		cannotShip.map(({ ship }) => ship),
		["pull"],
	);
	assert.match(cannotShip[0]!.why, /not signed in/);

	w.git(w.folder, "remote", "set-url", "origin", w.remote);
	await w.script(`return board.ship_as({ taskId: ${js(id)}, how: "merge" });`);
	const { shipped } = await w.ticket(id, ({ workState }) => workState === "resolved");
	assert.equal(shipped!.how, "merge");
});

it("tells Chief what is in the way of a merge, and lets only it bring the person a question about that", async () => {
	await w.close();
	w = await world({ chief: withoutReviews });
	w.git(w.folder, "remote", "remove", "origin");
	await w.lead();
	const model = await w.model("Doer", [commits("notes.csv"), "Reported."]);
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(
		`return ${adding({ title: "Export notes", useWorktree: true, ship: "merge", model })};`,
	);
	const { latestReport } = await w.ticket(id, ({ workState }) => workState === "ready");
	assert.match((await told(1))[0]!, /Ready for review: "Export notes"/);
	writeFileSync(join(w.folder, "notes.csv"), "someone's\n");
	const review = { taskId: id, revision: latestReport!.revision, commit: latestReport!.commit, pass: true };
	await w.script(`return board.review(${js(review)});`);
	await w.ticket(id, ({ shipProblem }) => shipProblem?.blockedBy !== undefined);
	assert.match((await told(2))[1]!, /Passed review, and waits to merge: "Export notes".*notes\.csv/s);
	const question = "Is the half-made notes.csv yours?";
	const [seen, asked, twice, settled] = await w.script<[string, Ticket, string, Ticket]>(`
		const ask = (question) => board.ask_about_merge({ taskId: ${js(id)}, question });
		const seen = JSON.stringify(await board.overview({ taskId: ${js(id)} }));
		return [seen, await ask(${js(question)}), await failed(ask("Again?")), await ask(null)];`);
	assert.match(seen, /"blockedBy":\{[^}]*"overlaps":\["notes\.csv"\]/);
	assert.equal(asked.shipProblem!.decision, question);
	assert.match(twice, /has a question about this merge already/);
	assert.ok(settled.shipProblem!.blockedBy !== undefined && settled.shipProblem!.decision === undefined);
	assert.equal(readFileSync(join(w.folder, "notes.csv"), "utf8"), "someone's\n");
});

it("reads and saves rules while the project's machine is out, and says what it could not check", async () => {
	await w.close();
	w = await world({ desk: true });
	type Answer = { readonly rules: Rules; readonly cannotShip: unknown[]; readonly shipNotChecked?: string };
	try {
		await w.lead();
		assert.equal((await w.script<Answer>("return board.rules({});")).shipNotChecked, undefined);
		process.env[DESK_OFF] = "1";
		// As a connection that broke: the kept one is gone.
		await w.dropDesk();
		const { read, saved, now } = await w.script<Record<string, Answer>>(`return {
			read: await board.rules({}),
			saved: await board.rules({ change: { threads: 5 } }),
			now: await board.overview({}),
		};`);
		for (const { shipNotChecked, cannotShip } of [read!, saved!]) {
			assert.match(shipNotChecked!, /a change you gave is saved: don't give it again/);
			assert.deepEqual(cannotShip, []);
		}
		assert.equal(saved!.rules.threads, 5);
		assert.equal((await w.board()).rules.threads, 5);
		assert.partialDeepStrictEqual(now, { outages: {} });
	} finally {
		delete process.env[DESK_OFF];
	}
});

it("reads and changes the rules of the project and the shared ones, and gives a thread its choice and models", async () => {
	const [one, two] = [await w.model("One", ["Hello."]), await w.model("Two", ["Hello.", "Hello."])];
	type Answer = { readonly rules: Rules; readonly own: OwnRules };
	await w.lead();
	const changed = await w.script<Record<string, Answer & string>>(`
		const every = await board.rules({ for: "every", change: { threads: 2, worker: ${js(one)}, reviewer: ${js(one)} } });
		const own = await board.rules({ change: { threads: 5, start: "hand", chiefModel: ${js(two)}, defaultModel: ${js(two)}, worker: ${js(two)}, reader: { thinking: "low" }, reviewer: null } });
		return {
			every,
			own,
			shared: await board.rules({ change: { worker: "shared", reviewer: "shared" } }),
			back: await board.rules({ change: { threads: null, start: null } }),
			none: await failed(board.rules({ change: { chiefModel: { provider: "none", model: "none", thinking: "off" } } })),
			nothing: await failed(board.rules({ for: "every", change: { reviewer: "shared" } })),
		};`);
	const { every, own, shared, back } = changed;
	assert.deepEqual([every!.rules.threads, every!.rules.worker, every!.rules.reviewer], [2, one, one]);
	assert.partialDeepStrictEqual(own!.rules, {
		threads: 5,
		start: "hand",
		defaultModel: two,
		worker: two,
		reviewer: null,
	});
	assert.deepEqual([own!.own.worker, own!.own.reader, own!.own.reviewer], [two, { thinking: "low" }, null]);
	assert.deepEqual(
		[shared!.rules.worker, "worker" in shared!.own, shared!.rules.reviewer, "reviewer" in shared!.own],
		[one, false, one, false],
	);
	assert.deepEqual([back!.rules.threads, back!.rules.start, back!.own.threads], [2, "self", undefined]);
	assert.match(changed.none!, /none is not available here/);
	assert.match(changed.nothing!, /nothing to go back to/);
	const defaults = await w.person(async (_board, ctx) => {
		const { inEffectAt } = await import("@earendil-works/pi-roam/v1/worker/harness");
		const { Workspace } = await import("@earendil-works/pi-roam/v1");
		const here = await ctx.get(Workspace, { workspace: w.project });
		const thing = (await inEffectAt(here, w.project, OrchestrationKind, ctx))!;
		return until(withTicks(thing, "read")!.overrides, () => true, ctx);
	});
	assert.deepEqual(defaults.worker, one, "the shared worker is Orchestrate's own setting");
	assert.deepEqual(defaults.reviewer, one, "the shared reviewer is Orchestrate's own setting");

	const session = (await w.board()).chief.session!;
	const modelOf = () =>
		w.server.host.root(async (root) => {
			const { settings, main } = await agentOf(session, root);
			const key = await until(main!, (now) => now !== null, root);
			return (await until(settings!, () => true, root)).rows.find(({ conversation }) => conversation === key)?.model;
		}, context);
	for (const waits = within("Chief's model", context); js(await modelOf()) !== js(two); ) await sleep(50, waits);

	const [{ id } = { id: "" }, word] = await w.script<Ticket[]>(
		`return ${adding({ title: "Move the store", orchestrate: true }, { title: "Fix a word" })};`,
	);
	const moving = await w.ticket(id, ({ workState }) => workState === "working");
	assert.deepEqual([moving.model, moving.orchestrate, word!.orchestrate], [two, true, false]);
	assert.partialDeepStrictEqual(await orchestrationOf(moving.childSession!, ({ on }) => on), {
		on: true,
		overrides: { worker: one, reader: { thinking: "low" }, reviewer: one },
	});
});

it("queues, changes, orders, deletes and starts tickets, and names what only a hold keeps", async () => {
	await w.lead();
	const result = await w.script<Record<string, Ticket[] & Ticket & string & { taskIds: string[] }>>(`
		await board.rules({ change: { start: "hand" } });
		const tickets = ${adding({ title: "One", orchestrate: true }, { title: "Two" }, { title: "Three" }, { title: "Four" })};
		const [one, two, three, four] = tickets;
		const seen = { taskId: one.id, expectedRevision: one.updatedAt };
		const changed = await board.set_ticket({ ...seen, title: "First", orchestrate: false, done: "It is done.", ship: "pull", holdQueue: true });
		const cycle = [
			await failed(board.set_ticket({ taskId: one.id, dependsOn: one.id })),
			await board.set_ticket({ taskId: two.id, dependsOn: one.id }),
			await failed(board.set_ticket({ taskId: one.id, dependsOn: two.id })),
		];
		return {
			tickets, changed, cycle,
			old: await failed(board.set_ticket({ ...seen, title: "Late" })),
			nothing: await failed(board.set_ticket({ taskId: one.id })),
			lost: await failed(board.queue({ tickets: [{ title: "Lost", goal: "Lost.", dependsOn: "none" }] })),
			order: await board.reorder_queue({ taskIds: [three.id, two.id] }),
			blocked: await failed(board.start_queued({ taskId: two.id })),
			several: await board.set_ticket({ taskId: three.id, dependsOn: [one.id, two.id, one.id] }),
			round: await failed(board.set_ticket({ taskId: one.id, dependsOn: [four.id, three.id] })),
			none: await board.set_ticket({ taskId: three.id, dependsOn: null }),
			left: await board.delete_queued({ taskId: four.id }),
			overview: (await board.overview({ workStates: ["queued"] })).tickets,
		};`);
	const [one, two, three] = result.tickets!.map(({ id }) => id);
	assert.deepEqual(new Set(result.tickets!.map(({ workState }) => workState)), new Set(["queued"]));
	assert.partialDeepStrictEqual(result.changed, { title: "First", holdQueue: true });
	for (const refusal of [result.cycle![0], result.cycle![2]]) assert.match(String(refusal), /would wait on itself/);
	assert.match(result.old!, /the ticket changed/);
	assert.match(result.nothing!, /at least one field/);
	assert.match(result.lost!, /no such ticket/);
	assert.match(result.blocked!, /waits on one that is not resolved/);
	assert.deepEqual(result.several!.dependsOn, [one, two]);
	assert.match(result.round!, /would wait on itself/);
	assert.equal(result.none!.dependsOn, undefined);
	assert.deepEqual(result.left!.taskIds, [three, two, one]);
	assert.deepEqual(
		result.overview!.map(({ title }) => title),
		["Three", "Two", "First"],
	);
	assert.partialDeepStrictEqual(result.overview![2], { done: "It is done.", ship: "pull" });

	await w.script("return board.rules({ change: { start: null } });");
	await w.ticket(three!, ({ workState }) => workState === "working");
	await w.script("return {};");
	const now = w.h.sections().get("chief-context")!;
	assert.match(now, new RegExp(`Only 1 of 3 threads work, and nothing but a hold keeps these: \`${one}\`\\.`));
	assert.match(now, new RegExp(`Two \\| solo \\| waits on \`${one}\``));
	const started = await w.script<Record<string, Ticket & string>>(`
		await board.rules({ change: { threads: 1 } });
		const [five] = ${adding({ title: "Five" })};
		return {
			five,
			now: await board.start_queued({ taskId: ${js(one)} }),
			twice: await failed(board.start_queued({ taskId: ${js(one)} })),
			plan: await failed(board.set_ticket({ taskId: ${js(one)}, orchestrate: true })),
			gone: await failed(board.delete_queued({ taskId: ${js(one)} })),
		};`);
	assert.equal(started.five!.workState, "queued", "Chief keeps to the threads the rules allow");
	assert.equal(started.now!.workState, "launching", "a person may ask for one more");
	const manual = await w.ticket(one!, ({ workState }) => workState === "working");
	assert.equal((await orchestrationOf(manual.childSession!))?.on, false, "a manual start honors the edited choice");
	for (const refusal of [started.twice, started.gone]) assert.match(refusal!, /the ticket is not queued/);
	assert.match(started.plan!, /only its title, brief, design, design rules and claims can change/);

	const { cancelled, still, deleted } = await w.script<Record<string, Ticket & string & { taskIds: string[] }>>(`
		await board.rules({ change: { threads: null } });
		await board.cancel({ taskId: ${js(one)} });
		const [six] = ${adding({ title: "Six", dependsOn: started.five!.id, holdQueue: true })};
		return {
			cancelled: await failed(board.start_queued({ taskId: ${js(two)} })),
			still: (await board.overview({ taskId: ${js(two)} })).tickets[0],
			deleted: six,
		};`);
	assert.match(cancelled!, /waits on one that is not resolved/);
	assert.deepEqual([still!.workState, still!.dependsOn], ["queued", [one]]);
	assert.deepEqual(deleted!.dependsOn, [started.five!.id], "one id alone is a list of one");
	assert.match(
		w.h.sections().get("chief-context")!,
		new RegExp(`Two \\| solo \\| never starts as it is: it waits on \`${one}\`, cancelled`),
	);
});

it("expedites a small ticket to the next free slot, past no hold, dependency, limit or start by hand", async () => {
	await w.lead();
	const isAtWork = ({ workState }: Ticket) => workState === "working";
	const statesOf = async () =>
		Object.fromEntries(Object.values((await w.board()).tasks).map(({ title, workState }) => [title, workState]));
	const expedite = (id: string) => w.script<Ticket>(`return board.expedite({ taskId: ${js(id)} });`);
	const close = (id: string) => w.script(`return board.resolve({ taskId: ${js(id)}, reason: "Enough." });`);
	await w.script("return board.rules({ change: { threads: 1 } });");
	const added = await w.script<Ticket[]>(
		`return ${adding({ title: "Cleanup" }, { title: "More cleanup" }, { title: "Last cleanup" }, { title: "Label" })};`,
	);
	const [cleanup, more, last, label] = added.map(({ id }) => id) as [string, string, string, string];
	const before = await w.ticket(cleanup, isAtWork);

	assert.equal((await expedite(label)).workState, "queued", "a full board starts nothing");
	const { childSession, attempts } = await w.ticket(cleanup, isAtWork);
	assert.deepEqual([childSession, attempts], [before.childSession, before.attempts], "the thread at work goes on");
	await w.script(`return board.send_to_child({ taskId: ${js(cleanup)}, text: "Keep the old names." });`);
	await heardOnce(childSession!, ({ inputs }) => inputs.some((text) => text.includes("Keep the old names.")));
	assert.deepEqual(
		await statesOf(),
		{ Cleanup: "working", "More cleanup": "queued", "Last cleanup": "queued", Label: "queued" },
		"a correction makes no ticket",
	);
	await close(cleanup);
	await w.ticket(label, isAtWork);
	assert.equal((await statesOf())["More cleanup"], "queued");
	const { twice } = await w.script<{ twice: string }>(
		`return { twice: await failed(board.expedite({ taskId: ${js(label)} })) };`,
	);
	assert.match(twice, /the ticket is not queued/);

	const [held, waiting] = await w.script<[Ticket, Ticket]>(
		`return ${adding({ title: "Held", holdQueue: true }, { title: "Waiting", dependsOn: last })};`,
	);
	await expedite(waiting.id);
	assert.equal((await expedite(held.id)).holdQueue, true);
	await close(label);
	await w.ticket(more, isAtWork);
	assert.partialDeepStrictEqual(await statesOf(), { Held: "queued", Waiting: "queued", "Last cleanup": "queued" });
	await w.script(`return board.set_ticket({ taskId: ${js(held.id)}, holdQueue: false });`);
	await close(more);
	await w.ticket(held.id, isAtWork);
	await close(held.id);
	await w.ticket(last, isAtWork);
	assert.equal((await statesOf()).Waiting, "queued");
	const [behind] = await w.script<[Ticket]>(`return ${adding({ title: "Behind" })};`);
	await close(last);
	await w.ticket(waiting.id, isAtWork);
	assert.equal((await statesOf()).Behind, "queued");

	await w.script('return board.rules({ change: { start: "hand" } });');
	const [byHand] = await w.script<[Ticket]>(`return ${adding({ title: "By hand" })};`);
	await expedite(byHand.id);
	await close(waiting.id);
	await w.ticket(waiting.id, ({ execution }) => execution === "archived");
	assert.partialDeepStrictEqual(await statesOf(), { "By hand": "queued", Behind: "queued" });
	await w.script("return board.rules({ change: { start: null } });");
	await w.ticket(byHand.id, isAtWork);
	assert.equal((await w.ticket(behind.id, () => true)).workState, "queued");
});

it("starts a deployment that Chief queues beside a full board, and lets no second one start", async () => {
	await w.lead();
	const isAtWork = ({ workState }: Ticket) => workState === "working";
	await w.script("return board.rules({ change: { threads: 1 } });");
	const [done] = await w.script<[Ticket]>(`return ${adding({ title: "Fix the label" })};`);
	await w.ticket(done.id, isAtWork);
	await w.script(`return board.resolve({ taskId: ${js(done.id)}, reason: "Merged." });`);
	await w.ticket(done.id, ({ execution }) => execution === "archived");
	const [work, deploy, next] = await w.script<[Ticket, Ticket, Ticket]>(
		`return ${adding({ title: "Work" }, { title: "Deploy", deploy: "artemis", dependsOn: done.id }, { title: "Next", dependsOn: done.id })};`,
	);
	assert.deepEqual([work.workState, deploy.workState, next.workState], ["launching", "launching", "queued"]);
	const { childSession } = await w.ticket(deploy.id, isAtWork);
	const { sections } = await heardOnce(childSession!, ({ sections }) => sections["chief-thread"] != null);
	assert.match(sections["chief-thread"]!, /\*\*This is a deployment to `artemis`:\*\*/);
	const result = await w.script<{ code: string; marked: Ticket; start: string; seen: Ticket[] }>(`
		return {
			code: await failed(board.queue({ tickets: [{ title: "Code", goal: "Code.", deploy: "artemis" }] })),
			marked: await board.set_ticket({ taskId: ${js(next.id)}, deploy: "artemis" }),
			start: await failed(board.start_queued({ taskId: ${js(next.id)} })),
			seen: (await board.overview({})).tickets,
		};`);
	assert.match(result.code, /this is no deployment: `dependsOn` names no ticket/);
	assert.deepEqual([result.marked.deploy, result.marked.workState], ["artemis", "queued"]);
	assert.match(result.start, /another deployment is in progress, "Deploy"/);
	assert.deepEqual(
		result.seen.filter((ticket) => ticket.deploy === "artemis").map(({ title }) => title),
		["Deploy", "Next"],
	);
	await w.script("return {};");
	const listed = w.h.sections().get("chief-context")!;
	assert.match(listed, /fewer than 1 threads work, and one deployment beside them/);
	assert.match(
		listed,
		new RegExp(`Next \\| solo \\| deployment to artemis \\| waits until deployment \`${deploy.id}\``),
	);
});

it("keeps whether a ticket's design comes first, lets only the person's word change their choice, and tells its thread", async () => {
	await w.lead();
	const open = { first: true, why: "Tabs or a drawer" };
	const settled = { first: false, why: "The mockup is approved" };
	const result = await w.script<Record<string, Ticket & Ticket[] & string>>(`
		await board.rules({ change: { start: "hand" } });
		const [nav, page, none] = ${adding({ title: "Redesign navigation", orchestrate: true, design: open }, { title: "Build the page", design: settled }, { title: "Update a package" })};
		return { nav, page, none, asked: await board.set_ticket({ taskId: page.id, design: { first: true, why: "Options first", asked: true } }),
			refused: await failed(board.set_ticket({ taskId: page.id, design: ${js(settled)} })) };`);
	const { nav, page, none } = result as Record<string, Ticket>;
	assert.partialDeepStrictEqual(nav, { orchestrate: true, design: open });
	assert.deepEqual([page!.design, none!.design], [settled, undefined]);
	assert.deepEqual(result.asked!.design, { first: true, why: "Options first", asked: true });
	assert.match(result.refused!, /only their word changes it/);

	await w.person((board, ctx) => board.setTicket({ taskId: nav!.id, design: { first: false, why: "" } }, ctx));
	const { again } = await w.script<{ again: string }>(
		`return { again: await failed(board.set_ticket({ taskId: ${js(nav!.id)}, design: ${js(open)} })) };`,
	);
	assert.match(again, /only their word changes it/);
	const listed = w.h.sections().get("chief-context")!;
	assert.match(listed, /Redesign navigation \| orchestrates \| no design step, as the person asked/);
	assert.match(listed, /Build the page \| solo \| design first, as the person asked/);

	await w.script(`for (const taskId of ${js([page!.id, none!.id])}) await board.start_queued({ taskId }); return {};`);
	const threadOf = async ({ id }: Ticket) => {
		const { childSession } = await w.ticket(id, ({ workState }) => workState === "working");
		return (await heardOnce(childSession!, ({ sections }) => sections["chief-thread"] != null)).sections[
			"chief-thread"
		]!;
	};
	assert.match(await threadOf(page!), /\*\*Design first:\*\* .* Why: Options first/);
	assert.doesNotMatch(await threadOf(none!), /design is settled|Design first/);
	const { design } = await w.script<Ticket>(
		`return board.set_ticket({ taskId: ${js(page!.id)}, design: { ...${js(settled)}, asked: true } });`,
	);
	assert.deepEqual(design, { ...settled, asked: true }, "also once its thread has it");
});

it("sets when a design is prototyped, how often and by whom chosen, for the project and one ticket, and takes it back", async () => {
	await w.lead();
	const RULES = { when: "ui", variants: 4, approver: "chief" };
	const EXACT = { ...RULES, exact: true };
	type Design = { first: boolean; rules: DesignRules; byRules: string; chooser: string };
	const result = await w.script<{
		starting: DesignRules;
		here: { rules: Rules; own: Partial<Rules> };
		unasked: string;
		many: string;
		designs: Record<"page" | "none" | "own" | "built" | "small", Design>;
		reset: Ticket;
		after: Design;
		ids: Record<string, string>;
	}>(`
		const starting = (await board.rules({})).rules.designRules;
		await board.rules({ change: { start: "hand" } });
		await board.rules({ for: "every", change: { designRules: { variants: 5 } } });
		const here = await board.rules({ change: { designRules: { when: "ui", variants: 4, approver: "chief" } } });
		const [page, none, own, built, small] = ${adding(
			{ title: "Build the page", design: { first: false, why: "It is clear" } },
			{ title: "Update a package" },
			{ title: "Redesign the map", design: { first: true, why: "Tabs or a drawer" } },
			{ title: "Rename a button", design: { first: false, why: "Said so", asked: true } },
			{ title: "Move a button", design: { first: true, why: "Left or right", major: false } },
		)};
		const taskId = own.id;
		const unasked = await failed(board.set_ticket({ taskId, designRules: { variants: 2 } }));
		const many = await failed(board.set_ticket({ taskId, designRules: { variants: 6, asked: true } }));
		await board.set_ticket({ taskId, designRules: { variants: 2, asked: true } });
		await board.set_ticket({ taskId, designRules: { approver: "major", asked: true } });
		await board.set_ticket({ taskId: small.id, designRules: { approver: "major", asked: true } });
		const all = (await board.overview({})).designs;
		const reset = await board.set_ticket({ taskId, designRules: { variants: null, approver: null, asked: true } });
		return { starting, here, unasked, many, reset, after: (await board.overview({ taskId })).designs[taskId],
			designs: { page: all[page.id], none: all[none.id], own: all[own.id], built: all[built.id], small: all[small.id] },
			ids: { page: page.id, none: none.id, own: own.id } };`);
	assert.deepEqual(result.starting, { when: "auto", variants: 3, approver: "person" });
	assert.deepEqual([result.here.rules.designRules, result.here.own.designRules], [EXACT, RULES]);
	assert.match(result.unasked, /only by the person's word/);
	assert.match(result.many, /5/);
	assert.deepEqual(result.designs, {
		page: { first: true, rules: EXACT, byRules: "chief", chooser: "chief" },
		none: { first: false, rules: EXACT, byRules: "chief", chooser: "chief" },
		own: {
			first: true,
			rules: { when: "ui", variants: 2, approver: "major", exact: true },
			byRules: "person",
			chooser: "person",
		},
		built: { first: false, rules: EXACT, byRules: "chief", chooser: "chief" },
		small: { first: true, rules: { ...EXACT, approver: "major" }, byRules: "chief", chooser: "chief" },
	});
	assert.equal(result.reset.designRules, undefined);
	assert.deepEqual(result.after, { first: true, rules: EXACT, byRules: "chief", chooser: "chief" });
	assert.match(
		w.h.sections().get("chief-context")!,
		/Design: `ui`.*exactly 4 directions; approver `chief`, you choose/,
	);

	const threadOf = async (id: string) => {
		await w.script(`await board.start_queued({ taskId: ${js(id)} }); return {};`);
		const { childSession } = await w.ticket(id, ({ workState }) => workState === "working");
		return (await heardOnce(childSession!, ({ sections }) => sections["chief-thread"] != null)).sections[
			"chief-thread"
		]!;
	};
	const { page, own } = result.ids;
	assert.match(
		await threadOf(page!),
		/\*\*Design first:\*\*.* Chief chooses, unless your brief[\s\S]*\*\*exactly 4 directions\*\*/,
	);
	const back = await w.script<{ rules: Rules; own: Partial<Rules> }>(
		`return board.rules({ change: { designRules: { when: "never", variants: null, approver: null } } });`,
	);
	assert.deepEqual(back.rules.designRules, { when: "never", variants: 5, approver: "person", exact: true });
	assert.deepEqual(back.own.designRules, { when: "never" });
	assert.match(await threadOf(own!), /\*\*No prototype:\*\*/);
	const { designAs } = await w.ticket(page!, () => true);
	assert.deepEqual(designAs, EXACT, "a thread goes on by the rules it started with");
	const kept = await w.script<Ticket>(
		`return board.set_ticket({ taskId: ${js(page!)}, designRules: { approver: "person", asked: true } });`,
	);
	assert.deepEqual(kept.designAs, { ...EXACT, approver: "person" });
});

it("has the thread itself prototype an open design, with Orchestrate on or off, and no thread open a settled one", async () => {
	await w.lead();
	const designs = {
		open: { first: true, why: "Tabs or a drawer" },
		settled: { first: false, why: "Tabs were chosen" },
	};
	const asked = [false, true].flatMap((orchestrate) =>
		(["open", "settled"] as const).map((is) => ({
			title: `${orchestrate ? "on" : "off"}, ${is}`,
			orchestrate,
			design: designs[is],
		})),
	);
	const tickets = await w.script<Ticket[]>(`
		await board.rules({ change: { start: "hand" } });
		const tickets = ${adding(...asked)};
		for (const { id } of tickets) await board.start_queued({ taskId: id });
		return tickets;`);
	for (const [index, { id }] of tickets.entries()) {
		const { title, design } = asked[index]!;
		const { childSession } = await w.ticket(id, ({ workState }) => workState === "working");
		const { sections } = await heardOnce(childSession!, ({ sections }) => sections["chief-thread"] != null);
		if (process.env.PROMPTS !== undefined)
			writeFileSync(join(process.env.PROMPTS, `${title.replace(", ", "-")}.json`), js(sections));
		const thread = sections["chief-thread"]!;
		if (design.first) {
			assert.match(thread, /Prototype it yourself, first/, title);
			assert.ok(thread.includes(`/tmp/prototype-${childSession}/`), title);
			assert.match(thread, /With a `prototype`, leave out `recommendedOption`/, title);
		} else {
			assert.match(thread, /\*\*The design is settled:\*\* build what the brief says/, title);
			assert.doesNotMatch(thread, /Prototype it yourself/, title);
		}
		assert.ok(thread.includes(`its review sends back ${SHALLOW}`), title);
	}
});

it("gives a design-first thread the answers on its ticket, and forgets one that was taken back", async () => {
	const asks = (question: string, ...labels: string[]) =>
		reports({ status: "needs_decision", outcome: "Asked.", question, options: labels.map((label) => ({ label })) });
	const model = await w.model("Designer", [
		asks("Which icon set?", "Mosaic", "Material"),
		"Asked.",
		runs(`const { ticket: { taskId, attemptId } } = await board.status({});
			const early = await failed(board.report({ taskId, attemptId, ...${js(DONE)} }));
			const { widget } = await tools.pi__html_widgets__widget__make({ name: "Navigation", html: "<p>Tabs</p>" });
			await board.report({ taskId, attemptId, status: "needs_decision", outcome: "Asked.", question: "Which navigation?",
				options: [{ label: "Tabs" }, { label: "Drawer" }], prototype: widget });
			return early;`),
		"Asked.",
		"Building.",
		"Waiting.",
	]);
	await w.lead();
	const design = { first: true, why: "Tabs or a drawer" };
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(
		`return ${adding({ title: "Redesign navigation", design, model })};`,
	);
	const asked = (question: string) =>
		w.ticket(id, ({ workState, latestReport }) => workState === "needs_you" && latestReport?.question === question);
	const at = async (question: string) => {
		const { questions } = await w.ticket(id, () => true);
		return { taskId: id, questionId: questions.find((each) => each.question === question)!.id };
	};
	const told = async (session: SessionId, done: (line: string) => boolean) =>
		(await heardOnce(session, ({ sections }) => done(sections["chief-thread"] ?? ""))).sections["chief-thread"]!;

	const session = (await asked("Which icon set?")).childSession!;
	assert.doesNotMatch(await told(session, (line) => line.includes("Design first")), /Answers on this ticket/);
	const icons = await at("Which icon set?");
	await w.person((board, ctx) => board.answerDecision({ ...icons, choice: "Material" }, ctx));
	await asked("Which navigation?");
	const unrelated = await told(session, (line) => line.includes("Which icon set? → Material"));
	assert.doesNotMatch(unrelated, /Which navigation\?/);
	assert.doesNotMatch(unrelated, /The design is approved/, "another answer chooses no design");
	const { results } = await heardOnce(session, (heard) => heard.results.length === 2);
	assert.match(results[1]!, /this ticket's design is not chosen yet/);

	const navigation = await at("Which navigation?");
	const refused = await w.script<{ answer: string; design: string }>(`
		const taskId = ${js(id)};
		return {
			answer: await failed(board.answer_decision({ ...${js(navigation)}, choice: "Tabs" })),
			design: await failed(board.set_ticket({ taskId, design: { first: false, why: "Fine", asked: true } })),
		};`);
	assert.match(refused.answer, /only the person answers/);
	assert.match(refused.design, /only they settle it/);
	const customText = "With labels,\nand Chief in the middle";
	await w.person((board, ctx) => board.answerDecision({ ...navigation, choice: "Tabs", customText }, ctx));
	const chosen = "Which navigation? → Tabs: With labels, and Chief in the middle";
	assert.match(
		await told(session, (line) => line.includes(chosen)),
		/The design is approved:\*\* .* chose "Tabs"\. .*no yes to ship/,
	);
	await heardOnce(session, ({ answers }) => answers.includes("Building."));
	assert.deepEqual((await w.ticket(id, () => true)).design, design, "it keeps how it was queued");
	const { tickets } = await w.script<{ tickets: Ticket[] }>(`return board.overview({ taskId: ${js(id)} });`);
	assert.partialDeepStrictEqual(tickets[0]!.designChoice, { choice: "Tabs", customText });

	const { decisionId } = (await w.ticket(id, () => true)).questions.find((each) => each.id === navigation.questionId)!
		.answer!;
	await w.person((board, ctx) => board.undoDecision({ ...navigation, decisionId }, ctx));
	await told(session, (line) => line.includes("Material") && !line.includes(chosen));
});

it("gives a thread the answers of its own ticket only", async () => {
	await w.lead();
	const checkout = "Use the dirty checkout?";
	const [asker, other] = [
		await w.model("Asker", [
			reports({ ...ASKS, question: checkout, options: [{ label: "Only today" }], recommendedOption: "Only today" }),
			"Asked.",
			"Going on.",
			"Waiting.",
		]),
		await w.model("Other", ["Working."]),
	];
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(`return ${adding({ title: "Export", model: asker })};`);
	const { questions, childSession } = await w.ticket(
		id,
		({ workState, execution }) => workState === "needs_you" && execution === "idle",
	);
	const q = `{ taskId: ${js(id)}, questionId: ${js(questions[0]!.id)} }`;
	const [ticket] = await w.script<Ticket[]>(`
		await board.answer_decision({ ...${q}, choice: "Only today" });
		return ${adding({ title: "Import", model: other })};`);
	const threadOf = async (session: SessionId, done: (all: string) => boolean) =>
		(await heardOnce(session, ({ sections }) => done(Object.values(sections).join()))).sections["chief-thread"]!;
	const { childSession: second } = await w.ticket(ticket!.id, (now) => now.childSession !== null);
	assert.doesNotMatch(await threadOf(second!, (all) => all.includes("Import")), /dirty checkout|Only today/);
	assert.match(
		await threadOf(childSession!, (all) => all.includes(`${checkout} → Only today`)),
		/Answers on this ticket so far:.*Use the dirty checkout\? → Only today/s,
	);
});

it("lets Chief refine a design by the names on its board, and tells the thread all that still holds", async () => {
	const shows = (...labels: string[]) =>
		runs(`const { ticket: { taskId, attemptId } } = await board.status({});
			const things = await tools.pi__things__workspace__things({});
			const known = things.find(({ kind }) => kind === "pi__html_widgets__widget")?.thing;
			const widgets = tools.pi__html_widgets__widget;
			if (known !== undefined) await widgets.write({ widget: known, html: "<p>Again</p>" });
			const prototype = known ?? (await widgets.make({ name: "Unread", html: "<p>Dot</p>" })).widget;
			await board.report({ taskId, attemptId, status: "needs_decision", outcome: "They work.", question: "Which mark?",
				options: ${js(labels.map((label) => ({ label })))}, prototype });`);
	const model = await w.model("Designer", [
		shows("Dot", "Corner", "Subtitle"),
		"Asked.",
		shows("Joined", "Stacked"),
		"Asked.",
	]);
	await w.lead();
	const design = { first: true, why: "A dot, a corner or a line" };
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(
		`return ${adding({ title: "Mark what is unread", design, model })};`,
	);
	const asked = (label: string) =>
		w.ticket(id, ({ questions, workState }) =>
			Boolean(workState === "needs_you" && questions.at(-1)?.options?.some((each) => each.label === label)),
		);
	const first = await asked("Dot");
	const questionId = first.questions[0]!.id;
	const at = { taskId: id, questionId };
	const words = "Corner, with that subtitle";
	const { missing, now } = await w.script<{ missing: string; now: Ticket }>(`
		const at = ${js(at)};
		const missing = await failed(board.refine_design({ ...at, how: "riff", directions: ["Badge"], words: "Riff on the badge" }));
		return { missing, now: await board.refine_design({ ...at, how: "combine", directions: ["Corner", "Subtitle"], words: ${js(words)} }) };`);
	assert.match(missing, /no direction "Badge", only "Dot", "Corner", "Subtitle"/);
	assert.partialDeepStrictEqual(now, { id, workState: "working", childSession: first.childSession });
	assert.partialDeepStrictEqual(now.designWishes, [{ how: "combine", words, byPerson: false, version: 1 }]);

	const second = await asked("Joined");
	assert.deepEqual([second.questions.length, second.questions[0]!.version], [1, 2]);
	const { stale, count } = await w.script<{ stale: string; count: number }>(`
		const stale = await failed(board.refine_design({ ...${js(at)}, how: "adjust", words: "Only while unread" }));
		return { stale, count: (await board.overview({})).tickets.length };`);
	assert.match(stale, /not the directions of the newest round/);
	assert.equal(count, 1);
	const line = `directions shown in question \`${second.questions[0]!.id}\`: Joined, Stacked`;
	assert.ok(chiefContext(await w.board(), {}).includes(line));
	const thread = (await w.heard(first.childSession!)).sections["chief-thread"]!;
	assert.match(
		thread,
		/None of it is a choice:\n {2}- Combine "Corner" with "Subtitle" \[version 1\]: Corner, with that/,
	);
});

it("tells a thread how to report, and takes a request sent twice once", async () => {
	await w.lead();
	const model = await w.model("Doer", [
		runs(`const directs = ["accept", "take_back", "set_ticket", "overview"].filter((name) => { try { void board[name]; return true; } catch { return false; } });
		const { ticket: { taskId } } = await board.status({});
		const { ticket } = await tools.gdezan.tickets.tracker.get({ ticket: taskId });
		return [
			directs, ticket.goal, ticket.done,
			await failed(board.report({ taskId: "none", attemptId: "none", status: "done", outcome: "" })),
			await failed(board.report({ taskId: "none", attemptId: "none", status: "done", outcome: "", briefing: "Done." })),
			await failed(board.tell({ text: "Which notes?" })),
		];`),
		reports(DONE),
		"Reported.",
	]);
	const asked = { title: "Export notes", context: "Notes are JSON.", done: "Tests pass.", requestId: "export", model };
	const [first, again] = await w.script<[Ticket, Ticket]>(`
		return [${adding(asked)}[0], ${adding(asked)}[0]];`);
	assert.equal(again.id, first.id);
	const { childSession, attempts, latestReport } = await w.ticket(
		first.id,
		({ workState, execution }) => workState === "ready" && execution === "idle",
	);
	assert.equal(attempts.length, 1);
	assert.partialDeepStrictEqual(latestReport, DONE);
	const { inputs, sections, results } = await w.heard(childSession!);
	assert.match(inputs[0]!, /Goal: Export notes, please\.\n\nContext: Notes are JSON\.\n\nDone: Tests pass\./);
	assert.match(results[0]!, /Export notes, please\..*Tests pass\./s);
	assert.match(results[0]!, /`done` needs a `briefing`/);
	assert.match(results[0]!, /no such ticket/);
	assert.match(sections["chief-thread"]!, /Every `done` report stands alone/);
	assert.match(results[0]!, /\[\s*\[\],/, "a thread has no tool to direct or review its own ticket");
	assert.equal(sections["chief-context"], undefined);
	const heard = (await told(1)).join("\n");
	assert.match(heard, /Which notes\?/, "a thread may tell Chief something beside its report");
	assert.match(
		heard,
		/Ready for review: "Export notes".*Briefing for the person: You can save.*Not verified: Not on Windows\./s,
	);
});

it("has a thread claim, settle and read a shared failure, and Chief pass it on", async () => {
	await w.lead();
	const [base, repair] = ["a".repeat(40), "b".repeat(40)];
	const claim = `claim_failure({ taskId: ticket.taskId, command: "npm test", test: "adds up", error: "2 is not 3", base: "${base}" })`;
	const own = "const { ticket } = await board.status({});";
	const first = await w.model("First", [
		runs(`${own} return board.${claim};`),
		callAnswer("bash", { command: `until [ -e '${join(w.base, "end")}' ]; do sleep 0.05; done` }),
		"I stopped.",
	]);
	const [one] = await w.script<Ticket[]>(`return ${adding({ title: "One", model: first })};`);
	const { failures: shared } = await w.board(({ failures }) => failures?.[0]?.owner === one!.id);
	const second = await w.model("Second", [
		runs(`${own} const claimed = await board.${claim}; return { claimed, early: await failed(board.settle_failure({ taskId: ticket.taskId,
			failureId: claimed.failure.id, outcome: "repaired", commit: "${repair}", note: "No." })) };`),
		"I wait.",
		runs(`${own} const id = ${js(shared![0]!.id)};
			return board.settle_failure({ taskId: ticket.taskId, failureId: id, outcome: "repaired", commit: "${repair}", note: "The sum was off by one." });`),
		"Repaired.",
	]);
	const [two] = await w.script<Ticket[]>(`return ${adding({ title: "Two", model: second })};`);
	await w.board(({ failures }) => failures?.[0]?.members.length === 2);
	const waits = await heardOnce(
		two!.childSession ?? (await w.ticket(two!.id, (now) => now.childSession !== null)).childSession!,
		({ answers }) => answers.includes("I wait."),
	);
	assert.match(waits.results[0]!, /"state":\s*"covered"/);
	assert.match(waits.results[0]!, /leave it to that thread/);

	const { settled, refused } = await w.script<{ settled: { failure: { owner: string } }; refused: string }>(`
		const [{ id }] = (await board.overview({})).failures;
		const refused = await failed(board.settle_failure({ taskId: ${js(one!.id)}, failureId: id, outcome: "repaired", commit: "${repair}", note: "x" }));
		return { refused, settled: await board.settle_failure({ taskId: ${js(one!.id)}, failureId: id, outcome: "passed_on", note: "It waits for the person." }) };`);
	assert.match(refused, /only its own thread says what came of a failure/);
	assert.equal(settled.failure.owner, two!.id);
	assert.match(w.h.sections().get("chief-context")!, /Shared failures in repair\n\n- "adds up".*repaired by "Two"/);
	const { failures } = await w.board((now) => now.failures?.[0]?.fix !== undefined);
	assert.match(failures![0]!.note!, /waits for the person.*off by one/s);
	writeFileSync(join(w.base, "end"), "");
	const { childSession } = await w.ticket(one!.id, () => true);
	const heard = await heardOnce(childSession!, ({ inputs }) => inputs.some((each) => each.includes(repair)));
	assert.match(heard.results[0]!, /"state":\s*"yours"/);
	assert.match(heard.inputs.join("\n"), /so stop repairing it/);
});

/** The lines that say which question, and which of its answers, a thread hears about. */
const names = (questionId: string, decisionId: string) =>
	`Its \`questionId\`: ${questionId}\nThe answer's \`decisionId\`: ${decisionId}`;

it("answers a thread and takes the answer back, then opens work without a commit again", async () => {
	await w.lead();
	const model = await w.model("Asker", [reports(ASKS), "Asked.", "Going on.", "Waiting.", reports(DONE), "Reported."]);
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(`return ${adding({ title: "Pick a format", model })};`);
	const at = `{ taskId: ${js(id)} }`;
	const rests = (state: string) =>
		w.ticket(id, ({ workState, execution }) => workState === state && execution === "idle");
	const { questions } = await rests("needs_you");
	const q = `{ ...${at}, questionId: ${js(questions[0]!.id)} }`;
	const answered = await w.script<Record<string, Ticket & string>>(`return {
		early: await failed(board.accept({ ...${at}, words: "Yes." })),
		empty: await failed(board.answer_decision({ ...${q}, choice: "" })),
		ticket: await board.answer_decision({ ...${q}, choice: "Parquet", customText: "Types matter." }),
	};`);
	assert.match(answered.early!, /nothing to review/);
	assert.match(answered.empty!, /the answer is empty/);
	assert.equal(answered.ticket!.workState, "working");
	const answers = async () => (await w.ticket(id, () => true)).answers;
	assert.partialDeepStrictEqual(await answers(), [
		{ question: "Which format?", choice: "Parquet: Types matter.", by: "Chief" },
	]);
	const [parquet] = (await answers())!;
	await rests("working");
	assert.equal(
		(await w.script<Ticket>(`return board.undo_decision({ ...${q}, decisionId: ${js(parquet!.id)} });`)).workState,
		"needs_you",
	);
	assert.deepEqual(await answers(), []);
	await rests("needs_you");
	await w.script(`return board.answer_decision({ ...${q}, choice: "CSV" });`);
	const [csv] = (await answers())!;
	assert.notEqual(csv!.id, parquet!.id);
	const { childSession, latestReport } = await rests("ready");

	// Work without a commit closes on Chief's review, whatever the rule.
	await w.script(`return board.review({ ...${at}, revision: ${latestReport!.revision}, commit: null, pass: true });`);
	await w.ticket(id, ({ execution }) => execution === "archived");
	assert.equal((await w.board()).tasks[id]!.shipped!.how, "none");
	assert.equal(await presence(childSession), "archived");
	const back = await w.script<Ticket>(`return board.take_back(${at});`);
	assert.deepEqual([back.workState, back.shipped], ["ready", undefined]);
	assert.equal(await presence(childSession), "here");
	await w.script(`return board.return_for_fixes({ ...${at}, note: "Quote the commas." });`);
	const { inputs } = await heardOnce(childSession!, (heard) => heard.inputs.length === 5);
	for (const [index, words] of [
		/Goal: Pick a format/,
		new RegExp(
			/Answer: Parquet\nIn their words: Types matter\.\nWhat "Parquet" said: .*\n/.source +
				names(questions[0]!.id, parquet!.id) +
				/\nDecided by Chief, an agent\. No person gave this answer/.source,
		),
		new RegExp(
			/The answer "Parquet: Types matter\." to "Which format\?" was taken back[\s\S]*\n/.source +
				names(questions[0]!.id, parquet!.id) +
				"$",
		),
		new RegExp(`Answer: CSV\n${names(questions[0]!.id, csv!.id)}\n`),
		/Quote the commas\./,
	].entries())
		assert.match(inputs[index]!, words);
});

it("closes and stops threads, starts a failed one again, and holds what is done", async () => {
	await w.lead();
	const busy = await w.model("Busy", [callAnswer("bash", { command: "tail -f /dev/null" }), "Late."]);
	const fails = await w.model("Fails", [
		reports({ status: "failed", outcome: "No disk." }),
		"Failed.",
		reports(DONE),
		"Reported.",
	]);
	const [long, small, broken] = await w.script<Ticket[]>(`
		const { holdUntil } = await board.hold_updates({ minutes: 30, reason: "Three threads run" });
		return ${adding({ title: "Import everything", model: busy }, { title: "Say hello" }, { title: "Back it up", model: fails })};`);
	await w.ticket(broken!.id, ({ workState, execution }) => workState === "failed" && execution === "idle");
	assert.match((await told(1))[0]!, /Failed: "Back it up" .*\nOutcome: No disk\./, "a failure passes the hold");
	for (const { id } of [long!, small!]) await w.ticket(id, ({ workState }) => workState === "working");
	const closed = await w.script<Record<string, Ticket & string>>(`
		const small = { taskId: ${js(small!.id)} };
		return {
			resolved: await board.resolve({ ...small, reason: "Said enough." }),
			closed: await failed(board.send_to_child({ ...small, text: "More." })),
			cancelled: await board.cancel({ taskId: ${js(long!.id)}, reason: "Nobody wants it." }),
			again: await board.start_queued({ taskId: ${js(broken!.id)} }),
		};`);
	assert.deepEqual([closed.resolved!.workState, closed.cancelled!.workState], ["resolved", "cancelled"]);
	assert.match(closed.closed!, /the ticket is closed/);
	for (const { id } of [long!, small!]) {
		const { childSession } = await w.ticket(id, ({ execution }) => execution === "archived");
		assert.equal(await presence(childSession), "archived");
	}
	const { attempts } = await w.ticket(broken!.id, ({ workState }) => workState === "ready");
	assert.deepEqual(
		attempts.map(({ status }) => status),
		["failed", "reported"],
	);
	const status = await w.script<Record<string, unknown>>("return board.status({});");
	assert.partialDeepStrictEqual(status, { holdReason: "Three threads run", heldTaskIds: [broken!.id] });
	assert.deepEqual(await w.script("return board.hold_updates({ minutes: null });"), { holdUntil: null });
	assert.match((await told(2)).at(-1)!, /Ready for review: "Back it up"/);
});

it("reads and cites earlier work as far as a person lets it, and keeps none of it in its own transcript", async () => {
	await w.lead();
	const SAID = "Marigold suits the notes.";
	const model = await w.model("Painter", [SAID]);
	const [notes] = await w.script<Ticket[]>(
		`return ${adding({ title: "Export notes", goal: "As a spreadsheet.", model })};`,
	);
	const { childSession } = await w.ticket(notes!.id, ({ childSession, workState }) => {
		return childSession !== null && workState === "working";
	});
	await heardOnce(childSession!, ({ answers }) => answers.length > 0);
	const read = `board.read_conversation({ session: ${js(childSession)}, query: "suits" })`;
	const without = await w.script<Record<string, unknown>>(
		`return { found: await board.search({ query: "spreadsheet" }), read: await failed(${read}) };`,
	);
	assert.partialDeepStrictEqual(without.found, {
		hits: [{ kind: "ticket", taskId: notes!.id, reach: "unavailable", session: null }],
		next: null,
		messages: "people",
	});
	assert.match(String(without.read), /not available to you/);

	const party = { kind: "agent", session: w.h.session } as const;
	const share = (run: (held: Shared, ctx: Call) => Promise<unknown>) =>
		w.person(async (_board, ctx) => run(await shareOf(ctx), ctx));
	await share((held, ctx) => held.setRole({ party, role: "viewer" }, ctx));
	const given = () =>
		w.h
			.results()
			.map(({ text }) => text)
			.join("\n");
	const { page } = await w.script<{ page: string }>(`return ${read};`);
	assert.match(given(), new RegExp(`${page}: .*${SAID}`), "the model reads the page under the call's result");
	const { wrong } = await w.script<{ wrong: string }>(`
		await board.cite({ messages: ["${page}/1"] });
		return { wrong: await failed(board.cite({ messages: ["${page}/1", "${page}/50"] })) };`);
	assert.match(wrong, /can't read chief-page-\w+\/50, so nothing is shown/);
	assert.match(given(), new RegExp(SAID), "with each request");

	await share((held, ctx) => held.unsetRole({ party }, ctx));
	const { refused } = await w.script<{ refused: string }>(
		`return { refused: await failed(board.cite({ messages: ["${page}/1"] })) };`,
	);
	assert.match(refused, /nothing is shown/);
	assert.match(given(), new RegExp(`${page}: not available to you`));
	assert.doesNotMatch(given(), /Marigold/, "nor does the model keep it");

	const root = await (await w.h.harness(context)).durable.root(context);
	const { items } = await root.entries({ order: "descending" }, 100, undefined, context);
	const kept = JSON.stringify(items);
	assert.ok(kept.includes(page));
	assert.doesNotMatch(kept, /Marigold/, "its calls, their results and the failed ones hold only names");
});

it("shows what a thread and its subagents do now", async () => {
	await w.lead();
	const helper = await w.model("Helper", [
		callAnswer("bash", { command: `echo ${"long ".repeat(100)}; tail -f /dev/null` }),
	]);
	const lead = await w.model("Lead", [
		callAnswer("codemode", {
			code: `await tools.pi__subagents__tools__spawn({ name: "map-reader", task: "Read the map.", model: ${js(helper)} });`,
		}),
		callAnswer("bash", { command: "tail -f /dev/null" }),
		"Late.",
	]);
	const [draws] = await w.script<Ticket[]>(`return ${adding({ title: "Draw the map", model: lead })};`);
	const inspect = async (id: string, done: (now: ThreadSnapshot) => boolean) => {
		for (const waits = within("the thread's work", context); ; await sleep(50, waits)) {
			const now = await w.script<ThreadSnapshot>(`return board.inspect_thread({ taskId: ${js(id)} });`);
			if (done(now)) return now;
		}
	};
	const now = await inspect(draws!.id, ({ main, subagents }) => main.tool === "bash" && subagents[0]?.tool === "bash");
	assert.partialDeepStrictEqual(now, {
		workState: "working",
		execution: "busy",
		main: { run: "busy", args: js({ command: "tail -f /dev/null" }) },
		subagents: [{ name: "map-reader", state: "busy", endedAt: 0 }],
	});
	assert.equal(now.subagents[0]!.args!.length, 240, "a long command is cut");
});

it("gets a stuck thread going again, also once the person was asked, and clears their list when it is done", async () => {
	await w.lead();
	const timedOut = (outcome: string) => reports({ status: "blocked", outcome });
	const model = await w.model("Sender", [
		timedOut("Sending timed out."),
		"I wait.",
		timedOut("It timed out again."),
		"I wait.",
		reports(DONE),
		"It arrived.",
	]);
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(`return ${adding({ title: "Send the build", model })};`);
	const isStuck = (outcome: string) => (ticket: Ticket) =>
		ticket.workState === "needs_you" && ticket.latestReport?.outcome === outcome;
	const brings = (outcome: string) =>
		w.script<{ forYou: string[]; blocker?: boolean; question: string }>(`
			const { tickets: [{ questions }] } = await board.overview({ taskId: ${js(id)} });
			const questionId = questions.find(({ question }) => question === ${js(outcome)}).id;
			await board.ask_person({ taskId: ${js(id)}, questionId, technical: true });
			const { forYou, tickets: [now] } = await board.overview({ taskId: ${js(id)} });
			return { forYou, blocker: now.questions.at(-1).blocker, question: questionId };`);

	const { childSession } = await w.ticket(id, isStuck("Sending timed out."));
	const { question, ...first } = await brings("Sending timed out.");
	assert.deepEqual(first, { forYou: [id], blocker: true });
	assert.match(chiefContext(await w.board(), {}), /the person's help, a technical blocker you can still answer/);
	await w.script(
		`return board.answer_decision({ taskId: ${js(id)}, questionId: ${js(question)}, choice: "", customText: "Try again now." });`,
	);
	const heard = await heardOnce(childSession!, ({ inputs }) => inputs.some((each) => each.includes("Try again now.")));
	assert.match(heard.inputs.at(-1)!, /Decided by Chief, an agent\. No person gave this answer/);

	await w.ticket(id, isStuck("It timed out again."));
	await brings("It timed out again.");
	await w.script(`return board.send_to_child({ taskId: ${js(id)}, text: "Look whether it arrived." });`);
	const { questions, answers } = await w.ticket(id, ({ workState }) => workState === "ready");
	assert.deepEqual([questions, answers!.map(({ by }) => by)], [[], ["Chief"]]);
	assert.deepEqual((await w.script<{ forYou: string[] }>("return board.overview({});")).forYou, []);
});

it("takes what a thread and its subagent ask the person to Chief, and gives each its answer where it asked", async () => {
	await w.lead();
	const asks = (question: string, more = {}) =>
		callAnswer("ask_user_question", {
			context: "There are two.",
			questions: [{ question, options: [{ label: "Old" }, { label: "New", recommended: true }] }],
			...more,
		});
	const helper = await w.model("Helper", [asks("Which map?"), "I take the new one.", "Late."]);
	const model = await w.model("Mapper", [
		callAnswer("codemode", {
			code: `return tools.pi__subagents__tools__spawn({ name: "map-reader", task: "Read the map.", model: ${js(helper)}, wait: true });`,
		}),
		asks("Burn the old map?", { approval: true }),
		"Thank you.",
		"Late.",
	]);
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(`return ${adding({ title: "Draw the map", model })};`);
	const at = (questionId: string) => `{ taskId: ${js(id)}, questionId: ${js(questionId)} }`;
	const first = await w.ticket(id, ({ questions }) => questions.length === 1);
	const [map] = first.questions;
	assert.partialDeepStrictEqual(map, { waitsFor: "chief", from: "map-reader", recommendedOption: "New" });
	assert.match((await told(1)).join("\n"), /Needs a decision: "Draw the map".*Which map\?.*map-reader/s);
	const { forYou } = await w.script<{ forYou: string[] }>("return board.overview({});");
	assert.deepEqual(forYou, []);
	await w.script(`return board.answer_decision({ ...${at(map!.id)}, choice: "New" });`);

	const second = await w.ticket(id, ({ questions }) => questions.length === 2);
	const burn = second.questions[1]!;
	assert.equal(burn.waitsFor, "person");
	const refused = await w.script<Record<string, string & string[]>>(`return {
		forYou: (await board.overview({})).forYou,
		own: await failed(board.answer_decision({ ...${at(burn.id)}, choice: "New" })),
		twice: await failed(board.ask_person({ ...${at(burn.id)}, technical: false })) };`);
	assert.deepEqual(refused.forYou, [id]);
	assert.match(refused.own!, /only the person answers/);
	assert.match(refused.twice!, /has this question already/);
	await w.person((board, ctx) =>
		board.answerDecision({ taskId: id, questionId: burn.id, choice: "", customText: "No, keep it." }, ctx),
	);
	const own = first.childSession!;
	const lead = await heardOnce(own, ({ answers }) => answers.includes("Thank you."));
	const sub = await w.heard(own, "map-reader");
	const pointer = /The answer, and who gave it, is in the message from Chief that follows\./;
	const [mapped, burned] = (await w.ticket(id, () => true)).answers!;
	assert.match(sub.results[0]!, pointer);
	assert.match(
		sub.inputs[1]!,
		new RegExp(
			/Which map\?\nAnswer: New\nAbout: There are two\.\n/.source +
				names(map!.id, mapped!.id) +
				/\nDecided by Chief, an agent\. No person/.source,
		),
	);
	assert.match(lead.results[0]!, /I take the new one\./);
	assert.match(lead.results[1]!, pointer);
	assert.match(
		lead.inputs[1]!,
		new RegExp(
			/Burn the old map\?.*\nIn their words: No, keep it\..*\n/.source +
				names(burn.id, burned!.id) +
				/\nDecided by .*, a person\./.source,
			"s",
		),
	);
	assert.deepEqual([lead.inputs.length, sub.inputs.length], [2, 2], "each hears its own answer, once");
	const now = (await w.board()).tasks[id]!;
	assert.deepEqual([now.latestReport, now.workState, now.mail], [null, "working", []]);
});

/** The project's Chief, made by the server for a person's message, on a model that follows `script`. */
async function chiefOf(...script: readonly string[]): Promise<SessionId> {
	const model: ModelChoice = await w.model("Chief", script);
	return w.person(async (board, ctx) => {
		await board.setRules({ chiefModel: model }, ctx);
		return (await board.tell({ text: "Go on." }, ctx)).session;
	});
}

it("wakes Chief at a check-in with what the thread does, and ends the turn silently where all is well", async () => {
	const busy = await w.model("Busy", [callAnswer("bash", { command: "tail -f /dev/null" }), "Late."]);
	const session = await chiefOf(
		runs(`const [{ id }] = ${adding({ title: "Import everything", model: busy })};
			await board.check_in({ taskId: id, minutes: 200 });
			return { set: await board.check_in({ taskId: id, minutes: 0.05 }), well: await failed(board.all_well({})) };`),
		"It is at work.",
		runs(`const { tickets: [{ id }] } = await board.overview({});
			await board.check_in({ taskId: id, minutes: 0.03 });
			await board.all_well({});`),
		"The import hangs.",
	);
	const heard = await heardOnce(session, ({ answers }) => answers.includes("The import hangs."));
	assert.deepEqual(
		heard.answers,
		["", "It is at work.", "", "The import hangs."],
		"the quiet turn ends with its script, and the next check-in starts one of its own",
	);
	assert.match(heard.results[0]!, /more in it than routine news/, "a person's turn is owed an answer");
	assert.equal(countOf(heard.kinds, ChiefCheckpoint.kind), 2);
	const [ticket] = Object.values((await w.board()).tasks);
	assert.equal(ticket!.checkAt, null, "a check-in comes once");
	const news = heard.inputs[1]!;
	assert.ok(news.includes(`Checkpoint: "Import everything" (${ticket!.id}) is still at work`));
	assert.partialDeepStrictEqual(JSON.parse(news.split("\n").find((line) => line.startsWith("{"))!), {
		execution: "busy",
	});
});

it("lets a report take the check-in's place", async () => {
	const doer = await w.model("Doer", [callAnswer("bash", { command: "sleep 2" }), reports(DONE), "Reported."]);
	const session = await chiefOf(
		runs(`const [{ id }] = ${adding({ title: "Export notes", model: doer })};
			return board.check_in({ taskId: id, minutes: 0.1 });`),
		"Started.",
		runs(`const { tickets: [{ id }] } = await board.overview({});
			return failed(board.check_in({ taskId: id, minutes: 1 }));`),
		"It is ready.",
	);
	await heardOnce(session, ({ answers }) => answers.includes("It is ready."));
	const [ticket] = Object.values((await w.board()).tasks);
	assert.deepEqual([ticket!.workState, ticket!.checkAt], ["ready", null]);
	await sleep(Math.max(0, ticket!.checkSetAt! + 8_000 - Date.now()), context);
	const { kinds, results } = await w.heard(session);
	assert.equal(countOf(kinds, ChiefCheckpoint.kind), 0);
	assert.match(results.at(-1)!, /not at work/);
});

it("steers a thread inside its turn, or tells it after", async () => {
	await w.lead();
	const script = [callAnswer("bash", { command: "sleep 4" }), "Done.", "Done again."];
	const [steered, after] = await w.script<Ticket[]>(
		`return ${adding({ title: "Steer me", model: await w.model("Steer", script) }, { title: "Tell me", model: await w.model("Tell", script) })};`,
	);
	const sessions: SessionId[] = [];
	for (const { id } of [steered!, after!]) {
		const { childSession } = await w.ticket(id, ({ workState }) => workState === "working");
		await heardOnce(childSession!, ({ roles }) => roles.includes("assistant"));
		sessions.push(childSession!);
	}
	await w.script(`
		await board.send_to_child({ taskId: ${js(steered!.id)}, text: "Stop waiting." });
		return board.send_to_child({ taskId: ${js(after!.id)}, text: "Now this.", steer: false });`);
	const rolesOf = async (session: SessionId, answers: number) =>
		(await heardOnce(session, (heard) => heard.answers.filter(Boolean).length === answers)).roles;
	assert.deepEqual(await rolesOf(sessions[0]!, 1), ["user", "assistant", "toolResult", "user", "assistant"]);
	assert.deepEqual(await rolesOf(sessions[1]!, 2), [
		"user",
		"assistant",
		"toolResult",
		"assistant",
		"user",
		"assistant",
	]);
});

it("asks once after a thread that stopped without a report, then tells Chief", async () => {
	await w.close();
	await open({ stallMs: 1_500 });
	await w.lead();
	const model = await w.model("Quiet one", ["I looked.", "Still looking."]);
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(`return ${adding({ title: "Export notes", model })};`);
	assert.match((await told(1))[0]!, /Stopped without a report: "Export notes"/);
	const { childSession, workState } = await w.ticket(id, () => true);
	const { inputs } = await w.heard(childSession!);
	assert.equal(workState, "working");
	assert.equal(inputs.length, 2);
	assert.match(inputs[1]!, /you stopped without a report on this task/);
});

it("keeps the pictures a thread shows its work with, and gives Chief a copy of them", async () => {
	await w.lead();
	writeFileSync(join(w.folder, "before.png"), PICTURE);
	writeFileSync(join(w.folder, "after.png"), Buffer.concat([PICTURE, Buffer.from("after")]));
	const visuals = [{ caption: "The export button", path: "after.png", before: "before.png" }];
	const model = await w.model("Doer", [
		runs(`const { ticket: { taskId, attemptId } } = await board.status({});
			const report = { taskId, attemptId, ...${js(DONE)} };
			const missing = await failed(board.report({ ...report, visuals: [{ caption: "None", path: "none.png" }] }));
			const { workState } = await board.report({ ...report, visuals: ${js(visuals)} });
			return { missing, workState };`),
		"Reported.",
	]);
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(`return ${adding({ title: "Export notes", model })};`);
	const { childSession } = await w.ticket(id, ({ workState }) => workState === "ready");
	const { results } = await w.heard(childSession!);
	assert.match(results[0]!, /none\.png is no file on the thread's machine/);
	rmSync(join(w.folder, "after.png"));

	const { shown, saved, wrong } = await w.script<{
		shown: Ticket["latestReport"];
		saved: { path: string; mime: string }[];
		wrong: string;
	}>(`
		const { tickets: [{ latestReport }] } = await board.overview({ taskId: ${js(id)} });
		const [{ file, before }] = latestReport.visuals;
		const saved = [];
		for (const each of [before, file]) saved.push(await board.save_proof({ taskId: ${js(id)}, file: each.id }));
		return { shown: latestReport, saved, wrong: await failed(board.save_proof({ taskId: ${js(id)}, file: "none" })) };`);
	assert.equal(shown!.briefing, DONE.briefing);
	assert.equal(shown!.revision, 2, "the refused report had the number before");
	assert.equal(js(shown).includes("after.png"), false, "nobody is given a path of the thread's machine");
	assert.deepEqual(
		saved.map(({ path, mime }) => [mime, readFileSync(path).length]),
		[
			["image/png", PICTURE.length],
			["image/png", PICTURE.length + 5],
		],
	);
	for (const { path } of saved) rmSync(path);
	assert.match(wrong, /there is no such proof/);
	const news = (await told(1)).join("\n");
	assert.match(news, /Visual proof: The export button \(picture, with before\)/);
	assert.match(news, /Report revision: 2/);
});

it("gives Chief the approved design exactly as it was, also once its widget is gone", async () => {
	await w.lead();
	writeFileSync(join(w.folder, "tabs.png"), PICTURE);
	const LONG = "é".repeat(90_000);
	const page = (round: number) => ({
		title: `Round ${round}`,
		directions: (round === 1 ? ["Tabs", "Wide"] : ["Tabs", "Drawer"]).map((name) => ({
			...{ name, axis: "Layout", wins: "“Wide”", costs: "Room" },
			html: `<p>${name} LONG</p>`,
		})),
	});
	const html = (round: number) =>
		prototypePage({ ...page(round), picker: "bottom", replay: false }).replaceAll("LONG", LONG);
	const FIND = `(await tools.pi__things__workspace__things({})).find(({ kind }) => kind === "pi__html_widgets__widget")?.thing`;
	const asks = (round: number) => `
		const { ticket: { taskId, attemptId, childSession } } = await board.status({});
		const { title, directions } = ${js(page(round))};
		for (const each of directions) {
			each.file = ${js(join(tmpdir(), "prototype-"))} + childSession + "/" + each.name + ".html";
			await tools.write({ path: each.file, content: each.html.replace("LONG", "é".repeat(90000)) });
			delete each.html;
		}
		const widget = await ${FIND};
		const { widget: prototype } = await tools.gdezan__orchestrate__mode__make_prototype({ title, directions, ...(widget && { widget }) });
		return (await board.report({ taskId, attemptId, status: "needs_decision", outcome: "Two.", question: "Which one?",
			options: [{ label: "Tabs" }, { label: "Drawer" }], prototype, visuals: [{ caption: "Tabs", path: "tabs.png" }] })).workState;`;
	const model = await w.model("Doer", [
		runs(asks(1)),
		"Asked.",
		runs(asks(2)),
		"Asked again.",
		runs(`await tools.pi__things__workspace__remove({ thing: await ${FIND} }); return "gone";`),
		"Building.",
	]);
	const [{ id } = { id: "" }] = await w.script<Ticket[]>(
		`return ${adding({ title: "Redesign notes", model, design: { first: true, why: "Open" } })};`,
	);
	const answer = async (round: number, choice: string, customText?: string) => {
		const { questions } = await w.ticket(
			id,
			({ designRounds = [], workState }) => designRounds.length === round && workState === "needs_you",
		);
		const said = { taskId: id, questionId: questions.at(-1)!.id, choice };
		await w.person((board, ctx) =>
			board.answerDecision({ ...said, ...(customText === undefined ? {} : { customText }) }, ctx),
		);
	};
	await answer(1, "", "Wider");
	await answer(2, "Drawer");
	const { childSession } = await w.ticket(id, ({ designChoice }) => designChoice !== undefined);
	await heardOnce(childSession!, ({ answers }) => answers.includes("Building."));
	type Saved = {
		round: { id: string };
		approved: string[];
		page: string;
		direction?: number;
		pictures: { path: string }[];
	};
	const { approved, first, wrong } = await w.script<{ approved: Saved; first: Saved; wrong: string }>(`
		const taskId = ${js(id)};
		const { tickets: [{ designRounds }] } = await board.overview({ taskId });
		return {
			approved: await board.save_design({ taskId }),
			first: await board.save_design({ taskId, round: designRounds[0].id }),
			wrong: await failed(board.save_design({ taskId, round: "none" })),
		};`);
	assert.partialDeepStrictEqual(approved, { round: { version: 2, feedback: [{ choice: "Drawer" }] }, direction: 2 });
	assert.partialDeepStrictEqual(first, { round: { version: 1, feedback: [{ customText: "Wider" }] } });
	assert.equal(first.direction, undefined);
	assert.deepEqual([approved.approved, first.approved], [[approved.round.id], [approved.round.id]]);
	assert.equal(readFileSync(approved.page, "utf8"), html(2));
	assert.equal(readFileSync(first.page, "utf8"), html(1));
	for (const { page, pictures } of [approved, first]) {
		assert.deepEqual(readFileSync(pictures[0]!.path), PICTURE);
		rmSync(page);
		rmSync(pictures[0]!.path);
	}
	assert.match(wrong, /no such design round/);
	assert.match((await w.heard(childSession!)).sections["chief-thread"] ?? "", /save_design/);
});

it(
	"holds built work beside its approved design in a browser, and passes only what looks and works the same",
	{
		skip: BROWSER_SKIP,
	},
	async () => {
		await w.lead();
		const design = readFileSync(join(import.meta.dirname, "media/directions/columns.html"), "utf8");
		const script = design
			.replaceAll("root.", "document.")
			.replace("{ signal }", "{}")
			// A prototype takes no focus as it opens.
			.replace(/document\.querySelector\("input"\)\.focus\(\);/, "");
		const works = `<!doctype html><style>body { margin: 0; }</style>${script}`;
		const BUILDS = {
			small: works.replace("min-height: 44px", "min-height: 24px"),
			dead: works.replace('"click"', '"never"'),
			same: works,
		};
		const PRESS = 'document.querySelectorAll("nav button")[1].click();';
		const VIEWS = [
			{ state: "Nothing chosen" },
			{ state: "Replaced is shown", steps: "Press Replaced", script: PRESS },
		];
		const directions = ["Tabs", "Columns"].map((name) => ({ name, axis: "Layout", wins: "Quick", costs: "Room" }));
		const asks = runs(`const { ticket: { taskId, attemptId, childSession } } = await board.status({});
		const directions = ${js(directions)};
		for (const each of directions) {
			each.file = ${js(join(tmpdir(), "prototype-"))} + childSession + "/" + each.name + ".html";
			await tools.write({ path: each.file, content: ${js(design)} });
		}
		const { widget: prototype } = await tools.gdezan__orchestrate__mode__make_prototype({ title: "List", directions });
		return (await board.report({ taskId, attemptId, status: "needs_decision", outcome: "Two.", question: "Which one?",
			options: [{ label: "Tabs" }, { label: "Columns" }], prototype })).workState;`);
		// Both pictures of each view, as the thread's instructions say.
		const builds = (html: string) =>
			runs(`const { ticket: { taskId, attemptId } } = await board.status({});
			const { page, direction } = await board.save_design({ taskId });
			const path = ${js(join(w.base, "built.html"))};
			await tools.write({ path, content: ${js(html)} });
			const visuals = [];
			for (const { script, ...view } of ${js(VIEWS)}) {
				const at = { width: 390, height: 480, alone: true, ...(script && { script }) };
				const take = async (more) => (await tools.gdezan__orchestrate__mode__try_prototype({ ...at, ...more })).screenshot;
				visuals.push({ caption: view.state, path: await take({ path }),
					design: { path: await take({ path: page, direction }), width: 390, height: 480, ...view } });
			}
			await board.report({ taskId, attemptId, ...${js(DONE)}, checks: [{ command: "npm test", result: "passed" }], visuals });
			return "reported";`);
		const unseen = reports({ ...DONE, checks: [{ command: "npm test", result: "passed" }] });
		const DIFFERS = "Replaced can't be pressed yet";
		const proposes = reports({
			status: "needs_decision",
			outcome: "The server has no replaced decisions.",
			question: "Leave Replaced out for now?",
			reason: "Nothing would come of it.",
			designChange: { side: "interactions", differs: DIFFERS },
		});
		const model = await w.model("Doer", [
			...[asks, "Asked.", unseen, "Reported."],
			...[BUILDS.small, BUILDS.dead].flatMap((html) => [builds(html), "Reported."]),
			...[proposes, "Proposed.", builds(BUILDS.dead), "Reported.", builds(BUILDS.same), "Reported."],
		]);
		const [{ id } = { id: "" }] = await w.script<Ticket[]>(
			`return ${adding({ title: "Redesign the list", model, design: { first: true, why: "Open" } })};`,
		);
		const asked = await w.ticket(id, ({ workState }) => workState === "needs_you");
		const questionId = asked.questions.at(-1)!.id;
		await w.person((board, ctx) => board.answerDecision({ taskId: id, questionId, choice: "Columns" }, ctx));

		mkdirSync(SHOTS, { recursive: true });
		type Compared = { state: string; steps?: string; design: string; built: string };
		const reviewed = async (revision: number, claims: object, note?: string) => {
			await w.ticket(
				id,
				({ workState, latestReport }) => workState === "ready" && latestReport?.revision === revision,
			);
			const all = { sizes: "matches", states: "matches", interactions: "matches", ...claims };
			const sides = Object.entries(all).map(([side, result]) => [side, { result, note: note ?? "The same" }]);
			const seen = await w.script<{ compared: Compared[]; pass: Ticket | string }>(`
			const taskId = ${js(id)};
			const { compared, round } = await board.save_design({ taskId });
			const designs = [{ round: round.id, ...${js(Object.fromEntries(sides))} }];
			let pass;
			try { pass = await board.review({ taskId, revision: ${revision}, commit: null, pass: true, designs }); } catch (error) { pass = String(error); }
			${
				note === undefined
					? ""
					: `await board.review({ taskId, revision: ${revision}, commit: null, pass: false, note: ${js(note)}${revision === 2 ? "" : ", designs"} });
			await board.return_for_fixes({ taskId, note: ${js(note)} });`
			}
			return { compared, pass };`);
			for (const [at, { design, built }] of seen.compared.entries())
				for (const [side, path] of Object.entries({ design, built })) {
					copyFileSync(path, join(SHOTS, `chief-fidelity-${revision}-${at}-${side}.png`));
				}
			return seen;
		};
		/** Whether both pictures of each view are the same, to the pixel. */
		const same = (compared: readonly Compared[]) =>
			compared.map(({ design, built }) => readFileSync(design).equals(readFileSync(built)));

		const none = await reviewed(2, {}, "Show it beside the design.");
		assert.deepEqual(none.compared, []);
		assert.match(String(none.pass), /approved design "Columns".*no view beside the design/);

		const small = await reviewed(3, { sizes: "differs" }, "The buttons are 24 px high, not 44.");
		assert.deepEqual(same(small.compared), [false, false]);
		assert.match(String(small.pass), /sizes differs: The buttons are 24 px high/);

		const dead = await reviewed(4, { interactions: "differs" }, "Pressing Replaced changes nothing.");
		assert.deepEqual(same(dead.compared), [true, false], "it looks the same until it is pressed");
		assert.match(String(dead.pass), /interactions differs: Pressing Replaced changes nothing/);
		await heardOnce(asked.childSession!, ({ inputs }) =>
			inputs.some((text) => text.includes("Pressing Replaced changes nothing.")),
		);

		// The person agrees to that one difference, and Chief names the answer that says so.
		const proposal = await w.ticket(id, ({ workState }) => workState === "needs_you");
		const { id: changeId, waitsFor, change } = proposal.questions.at(-1)!;
		assert.deepEqual([waitsFor, change?.differs], ["person", DIFFERS]);
		const agree = { taskId: id, questionId: changeId, choice: CHANGE_OPTIONS.agree.label };
		await w.person((board, ctx) => board.answerDecision(agree, ctx));
		await w.ticket(id, ({ workState, latestReport }) => workState === "ready" && latestReport?.status === "done");
		const agreed = await w.script<{ round: string; differs: string; refused: string }>(`
		const taskId = ${js(id)};
		const { tickets: [{ answers, latestReport }] } = await board.overview({ taskId });
		const [{ agreed, id: given }] = answers.filter((each) => each.agreed);
		const [{ id: other }] = answers.filter((each) => !each.agreed);
		const alike = { result: "matches", note: "The same" };
		const verdict = (answers) => ({ taskId, revision: latestReport.revision, commit: null, pass: false, note: "Build Replaced after all.",
			designs: [{ round: agreed.round, sizes: alike, states: alike, interactions: { result: "agreed", note: "As agreed", answers } }] });
		let refused;
		try { await board.review(verdict([other])); } catch (error) { refused = String(error); }
		await board.review(verdict([given]));
		await board.return_for_fixes({ taskId, note: "Build Replaced after all." });
		return { ...agreed, refused };`);
		assert.partialDeepStrictEqual(agreed, { round: questionId, differs: DIFFERS });
		assert.match(agreed.refused, /no person agreed to a change of this side/);

		const match = await reviewed(7, {});
		assert.deepEqual(same(match.compared), [true, true]);
		assert.partialDeepStrictEqual(match.compared, [{ state: "Nothing chosen" }, { steps: "Press Replaced" }]);
		const { history, review } = await w.ticket(id, () => true);
		assert.partialDeepStrictEqual(review, { pass: true, designs: [{ sizes: { result: "matches" } }] });
		assert.equal(history!.filter(({ kind }) => kind === "asked").length, 2, "nobody was asked about the match");
	},
);

it("keeps a review, a conflict and its retry on the ticket, and tells the person once what came of it", async () => {
	await w.close();
	w = await world({ chief: withoutReviews });
	const other = join(w.base, "other");
	const doer = await w.model("Doer", [
		runs(`const { ticket } = await board.status({});
			await tools.bash({ command: ${js(`git clone -q ${w.remote} ${other} && cd ${other} && echo theirs > notes.ts && git commit -qam Theirs && git push -q origin main`)} });
			const { output } = await tools.bash({ command: "echo ours > notes.ts && git commit -qam Ours && git rev-parse HEAD" });
			return board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, ...${js(DONE)},
				commit: output.trim(), checks: [{ command: "npm test", result: "passed" }] });`),
		"Reported.",
		runs(`const { ticket } = await board.status({});
			const { output } = await tools.bash({ command: "git fetch -q && git merge -q -X ours origin/main > /dev/null && git rev-parse HEAD" });
			return board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, ...${js(DONE)},
				commit: output.trim(), checks: [{ command: "npm test", result: "passed" }] });`),
		"Reported.",
	]);
	const passes = runs(`const { tickets: [{ id, latestReport: { revision, commit } }] } = await board.overview({});
		await board.review({ taskId: id, revision, commit, pass: true });
		await board.all_well({});`);
	const outcome = "You can save your notes as a spreadsheet. It is not tried on Windows.";
	const session = await chiefOf(
		runs(`${adding({ title: "Export notes", useWorktree: true, ship: "merge", model: doer })};`),
		"It started.",
		runs(`await tools.pi__subagents__tools__spawn({ name: "reviewer-export", task: "Review it." });
			await board.all_well({});`),
		passes,
		runs("return failed(board.all_well({}));"),
		outcome,
	);
	const heard = await heardOnce(session, ({ answers }) => answers.includes(outcome));
	assert.deepEqual(heard.answers.filter(Boolean), ["It started.", outcome], "nothing between is an answer");
	assert.match(heard.results.at(-1)!, /was not told yet what came of this shipped work.*Export notes/s);
	const news = heard.inputs.filter((text) => text.includes('"Export notes"'));
	assert.deepEqual(
		news.map((text) => text.match(/(Ready for review|Shipped): /)?.[1]),
		["Ready for review", "Shipped"],
		"it hears nothing of the work in conflict",
	);
	assert.match(news[1]!, /merged into main.*Not verified: Not on Windows\./s);
	const tickets = Object.values((await w.board()).tasks);
	assert.deepEqual(
		tickets[0]!.history!.map(({ kind }) => kind),
		["started", "reported", "conflict", "reported", "passed", "shipped"],
		"the ticket keeps each step",
	);
	assert.equal(tickets[0]!.history![2]!.said, "notes.ts");
});

it("has a solo thread's own reviewer read each commit, and Chief judge what it found", async () => {
	const looks = callAnswer("codemode", {
		code: `const git = (...args) => tools.gdezan__orchestrate__mode__read_git({ args });
			return { can: "bash" in tools ? "shell" : "no shell", head: await git("rev-parse", "HEAD") };`,
	});
	const NOW = `const { ticket } = await board.status({}); const commit = (await tools.bash({ command: "git rev-parse HEAD" })).output.trim();`;
	const saves = (text: string) =>
		`await tools.bash({ command: "echo ${text} > csv.ts && git add . && git commit -qm Work" }); ${NOW}`;
	const starts = (round: number) =>
		`await tools.pi__subagents__tools__spawn({ name: "reviewer-csv-export-${round}", task: "Round: ${round} of 2, commit " + commit,
			tools: ["bash", "write"], model: ${js(w.quiet)}, location: null, once: true });`;
	const report = (more: string) =>
		`board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, commit, ...${js(DONE)}, ${more} })`;
	const test = '{ command: "npm test", result: "passed" }';
	const review = (result: string, detail = "APPROVE") => js({ command: REVIEW_CHECK, result, detail });
	const doer = await w.model("Doer", [
		runs(`${saves("rows")} await ${report(`checks: [${test}]`)};`),
		"Reported without a review.",
		runs(
			`${NOW} const forged = await failed(${report(`checks: [${test}, ${review("passed")}]`)}); ${starts(1)} return { forged };`,
		),
		"The review runs.",
		runs(
			`${NOW} await ${report(`checks: [${test}, ${review("failed", "reviewer-csv-export-1: CHANGES, 1 blocker")}], evidence: "S1: open"`)};`,
		),
		"Reported the finding.",
		runs(`${saves("header")}
			const forged = await failed(${report(`checks: [${test}, ${review("passed")}]`)});
			const stale = await failed(${report(`checks: [${test}], stillApplies: [{ command: ${js(REVIEW_CHECK)}, why: "Only the header" }]`)});
			await ${report(`checks: [${test}], evidence: "S1: fixed in " + commit`)};
			return { forged, stale };`),
		"Reported the fix without a review.",
		runs(`${NOW} ${starts(2)}`),
		"The second review runs.",
		runs(`await tools.pi__subagents__tools__update({ name: "reviewer-csv-export-2", location: { folder: ${js(w.folder)} },
				model: ${js(w.quiet)}, tools: ["bash", "write"] });
			await tools.pi__subagents__tools__send({ to: "reviewer-csv-export-2", message: "Look once more." });`),
		"It looks once more.",
		runs(
			`${NOW} await ${report(`checks: [${test}, ${review("passed", "reviewer-csv-export-2: APPROVE")}], evidence: "S1: fixed in " + commit`)};`,
		),
		"Reported.",
	]);
	await w.lead();
	const [made] = await w.script<Ticket[]>(`
		await board.rules({ change: { ship: "merge" } });
		return ${adding({ title: "Export notes", done: "A CSV with a header.", useWorktree: true, model: doer })};`);
	const { id } = made!;
	/** The next report that Chief may judge, after revision `last`. A refused one takes a number too. */
	const next = (last: number) =>
		w.ticket(id, ({ workState, latestReport }) => workState === "ready" && latestReport!.revision! > last);
	const verdict = () =>
		w.script<
			string[]
		>(`const { tickets: [{ latestReport: { revision, commit } }] } = await board.overview({ taskId: ${js(id)} });
			return [await failed(board.review({ taskId: ${js(id)}, revision, commit, pass: true }))];`);
	const back = (note: string) => w.script(`return board.return_for_fixes({ taskId: ${js(id)}, note: ${js(note)} });`);
	/** Has the thread's next reviewer answer with `script`. */
	const reviewedBy = async (session: SessionId, name: string, script: readonly string[]) => {
		const reviewer = await w.model(name, script);
		await w.person(async (_board, ctx) =>
			withTicks(await ctx.get(SessionOrchestration, { session }), "send")!.choose({ overrides: { reviewer } }, ctx),
		);
	};
	const inspected = async () =>
		(await w.script<ThreadSnapshot>(`return board.inspect_thread({ taskId: ${js(id)} });`)).subagents;

	const bare = await next(0);
	const { childSession, worktreePath } = bare;
	const commitOf = ({ latestReport }: Ticket) => latestReport!.commit!;
	assert.match((await verdict())[0]!, /has no "independent code review" among its required checks/);
	const findings = `VERDICT: CHANGES, 1 blocker, 3 nits\nCOMMIT: ${commitOf(bare)}\nS1 [blocker] csv.ts:1 The header is missing. Fix: Write it.\n${[2, 3, 4].map((at) => `S${at} [nit] csv.ts:${at} ${"The name says too little. ".repeat(8)}`).join("\n")}\nThe end.`;
	await reviewedBy(childSession!, "Reviewer", [looks, findings]);
	await back("Have it reviewed.");
	const found = await next(bare.latestReport!.revision!);
	assert.match((await verdict())[0]!, /independent code review failed \(reviewer-csv-export-1: CHANGES, 1 blocker\)/);
	const [first] = await inspected();
	assert.partialDeepStrictEqual(first, { name: "reviewer-csv-export-1", state: "idle" });
	assert.equal(first!.said, findings, "Chief reads each finding whole");

	await back("Fix S1.");
	const fixed = await next(found.latestReport!.revision!);
	assert.notEqual(commitOf(fixed), commitOf(found));
	assert.match((await verdict())[0]!, /independent code review failed/);
	const approval = `VERDICT: APPROVE, 0 blockers\nCOMMIT: ${commitOf(fixed)}`;
	await reviewedBy(childSession!, "Approver", [looks, approval, looks, `${approval}\nStill so.`]);
	await back("Have the fix reviewed.");
	const reviewed = await next(fixed.latestReport!.revision!);
	assert.equal(commitOf(reviewed), commitOf(fixed));
	const second = (await inspected()).find(({ name }) => name === "reviewer-csv-export-2");
	assert.equal(second!.said, `${approval}\n\n${approval}\nStill so.`);

	assert.match(w.h.sections().get("chief")!, /start no reviewer of code here/);
	assert.ok(w.h.sections().get("chief")!.includes(`return ${SHALLOW}.`));
	const thread = await w.heard(childSession!);
	assert.match(thread.sections["chief-thread"]!, /\*\*Independent review:\*\*/);
	const results = thread.results.join("\n");
	assert.equal(results.match(/has answered with a verdict on [0-9a-f]{40}/g)?.length, 2, results);
	assert.match(results, /a review counts only for the commit it read/);
	assert.ok(thread.inputs.some((text) => text.includes("VERDICT: CHANGES, 1 blocker")));
	for (const [round, ticket] of [
		[1, found],
		[2, reviewed],
	] as const) {
		const { inputs, results } = await w.heard(childSession!, `reviewer-csv-export-${round}`);
		assert.match(inputs[0]!, /^Act as the reviewer sub-agent/m);
		for (const part of [
			`Round: ${round} of 2`,
			"Done: A CSV with a header.",
			worktreePath!,
			"VERDICT: APPROVE or CHANGES",
			"COMMIT: <full id>",
			`Flag ${SHALLOW}.`,
		])
			assert.ok(inputs[0]!.includes(part), part);
		assert.match(inputs[0]!, round === 1 ? /Have it reviewed\./ : /Have the fix reviewed\./);
		assert.equal(results.length, round, "the second looks again after the update, on its own model");
		for (const result of results) {
			assert.match(result, /no shell/);
			assert.ok(result.includes(commitOf(ticket)), "it reads the reported commit in the thread's worktree");
		}
	}
	// Its thread is archived with the merge.
	assert.deepEqual(await verdict(), [""]);
	await w.ticket(id, ({ workState }) => workState === "resolved");
});

it("settles a thread's routine question in silence, and brings the person a real blocker at once", async () => {
	await w.close();
	w = await world({ chief: withoutReviews });
	const blocked = { status: "blocked", outcome: "Two stations in the archive have the number 12." };
	const asker = await w.model("Asker", [reports(ASKS), "Asked.", reports(blocked), "Blocked."]);
	const done = await w.model("Doer", [
		runs(`const { ticket } = await board.status({});
			const { output } = await tools.bash({ command: "echo ours > notes.ts && git commit -qam Ours && git rev-parse HEAD" });
			return board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, ...${js(DONE)},
				commit: output.trim(), checks: [{ command: "npm test", result: "passed" }] });`),
		"Reported.",
	]);
	const question = "Two stations have the number 12. Which one keeps it?";
	const approval = "The export is ready. Should it go out?";
	const session = await chiefOf(
		runs(`return (${adding({ title: "Open the archive", model: asker })}).length;`),
		"It started.",
		runs(`const { tickets: [{ id, questions }] } = await board.overview({ workStates: ["needs_you"] });
			const early = await failed(board.all_well({}));
			await board.answer_decision({ taskId: id, questionId: questions[0].id, choice: "CSV" });
			await board.all_well({});
			return early;`),
		runs("return failed(board.all_well({}));"),
		question,
		runs(`return (${adding({ title: "Export notes", useWorktree: true, ship: "ask", model: done })}).length;`),
		"That started too.",
		runs(`const { tickets: [{ id, latestReport: { revision, commit } }] } = await board.overview({ workStates: ["ready"] });
			await board.review({ taskId: id, revision, commit, pass: true });
			return failed(board.all_well({}));`),
		approval,
	);
	const heard = await heardOnce(session, ({ answers }) => answers.includes(question));
	assert.deepEqual(heard.answers.filter(Boolean), ["It started.", question]);
	assert.match(heard.results[1]!, /still wait for you or the person, or stopped.*Open the archive/s);
	assert.match(heard.results[2]!, /still wait for you or the person, or stopped.*Open the archive/s);
	const [ticket] = Object.values((await w.board()).tasks);
	assert.deepEqual(
		ticket!.history!.map(({ kind, by }) => [kind, by]),
		[
			["started", undefined],
			["asked", undefined],
			["answered", "Chief"],
			["blocked", undefined],
		],
	);

	await w.person((board, ctx) => board.tell({ text: "Export the notes too." }, ctx));
	const { results } = await heardOnce(session, ({ answers }) => answers.includes(approval));
	assert.match(
		results.at(-1)!,
		/still wait for you or the person, or stopped.*: Export notes/s,
		"a yes is theirs to give",
	);
});

/** Commits the thread's work and reports it, with what is not verified. */
const exports = (name: string) =>
	runs(`const { ticket } = await board.status({});
		const { output } = await tools.bash({ command: "echo ${name} > ${name}.ts && git add . && git commit -qm Work && git rev-parse HEAD" });
		return board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, ...${js(DONE)},
			commit: output.trim(), checks: [{ command: "npm test", result: "passed" }] });`);
const READY = `const { tickets: [{ id, latestReport: { revision, commit } }] } = await board.overview({ workStates: ["ready"] });
	const review = () => board.review({ taskId: id, revision, commit, pass: true });`;

it("ends no turn in silence where a call after all_well, or beside it, leaves work for the person", async () => {
	await w.close();
	w = await world({ chief: withoutReviews });
	const [one, two] = [await w.model("One", [exports("one"), "Ok."]), await w.model("Two", [exports("two"), "Ok."])];
	const asks = { useWorktree: true, ship: "ask" } as const;
	const session = await chiefOf(
		runs(`${adding({ title: "Export notes", model: one, ...asks })};`),
		"It started.",
		runs(`${READY} await board.all_well({}); await review();`),
		"The export waits for your yes.",
		runs(`${adding({ title: "Import notes", model: two, ...asks })};`),
		"That started too.",
		runs(`const { tickets } = await board.overview({ workStates: ["ready"] });
			const { id, latestReport: { revision, commit } } = tickets.find(({ title }) => title === "Import notes");
			await Promise.all([board.review({ taskId: id, revision, commit, pass: true }), board.all_well({})]);`),
		"The import waits for your yes.",
	);
	const after = await heardOnce(session, ({ answers }) => answers.includes("The export waits for your yes."));
	assert.match(after.inputs.at(-1)!, /The turn goes on\. all_well has to be the last call/);
	await w.person((board, ctx) => board.tell({ text: "Import them too." }, ctx));
	const { inputs, results } = await heardOnce(session, ({ answers }) =>
		answers.includes("The import waits for your yes."),
	);
	assert.match(`${inputs.at(-1)}${results.at(-1)}`, /still wait for you or the person, or stopped.*: .*Import notes/s);
});

it("hands an outcome that no answer gave to the conversation started fresh, and one that was told to none", async () => {
	await w.close();
	w = await world({ chief: withoutReviews });
	const outcome = "You can save your notes as a spreadsheet. It is not tried on Windows.";
	const doer = await w.model("Doer", [exports("one"), "Reported."]);
	const first = await chiefOf(
		runs(`${adding({ title: "Export notes", useWorktree: true, ship: "merge", model: doer })};`),
		"It started.",
		runs(`${READY} await review(); await board.all_well({});`),
		runs("await new Promise(() => {});"),
	);
	const startFresh = async (...script: readonly string[]) => {
		const chiefModel = await w.model("Next", script);
		await w.person(async (board, ctx) => {
			await board.setRules({ chiefModel }, ctx);
			await board.startFresh({}, ctx);
		});
	};
	const shipped = (inputs: readonly string[]) => inputs.filter((text) => text.includes('Shipped: "Export notes"'));
	await heardOnce(first, ({ inputs }) => shipped(inputs).length > 0);
	await startFresh(outcome);
	const { chief } = await w.board((now) => now.chief.session !== null && now.chief.session !== first);
	const second = await heardOnce(chief.session!, ({ answers }) => answers.length > 0);
	assert.deepEqual(second.answers, [outcome]);
	assert.match(shipped(second.inputs)[0]!, /Not verified: Not on Windows\./);
	await w.board(({ tasks }) => Object.values(tasks).every(({ untold }) => untold === undefined));

	await startFresh("Hello again.");
	const { session } = await w.person((board, ctx) => board.tell({ text: "Hello" }, ctx));
	const third = await heardOnce(session, ({ answers }) => answers.length > 0);
	assert.deepEqual(third.answers, ["Hello again."]);
	assert.deepEqual(shipped(third.inputs), [], "told once");
});

it("asks for one answer where an outcome comes with routine work", async () => {
	await w.close();
	w = await world({ chief: withoutReviews });
	const [one, two] = [await w.model("One", [exports("one"), "Ok."]), await w.model("Two", [exports("two"), "Ok."])];
	const outcome = "You can save your notes as a spreadsheet. It is not tried on Windows.";
	const session = await chiefOf(
		runs(`${adding({ title: "Export notes", useWorktree: true, ship: "merge", model: one })};`),
		"It started.",
		runs(`${READY} await board.hold_updates({ minutes: 60 }); await review();
			${adding({ title: "Import notes", useWorktree: true, ship: "ask", model: two })};
			await board.all_well({});`),
		runs("return failed(board.all_well({}));"),
		outcome,
	);
	await w.board(({ tasks }) => {
		const all = Object.values(tasks);
		return (
			all.length === 2 &&
			all[0]!.workState !== all[1]!.workState &&
			all.every((t) => t.workState === "resolved" || t.mergeCheck !== undefined)
		);
	});
	await w.person((board, ctx) => board.hold({ until: null }, ctx));
	const heard = await heardOnce(session, ({ answers }) => answers.includes(outcome));
	const both = heard.inputs.find((text) => text.includes("Shipped: "))!;
	assert.match(both, /Ready for review: "Import notes"/);
	assert.match(
		both,
		/1\. Review what is ready\. .*leave it out of the answer\.\n2\. End the turn with one answer that says/s,
	);
	assert.doesNotMatch(both, /all_well/);
	assert.deepEqual(heard.answers.filter(Boolean), ["It started.", outcome]);
});

it("lets a thread claim what it changes, and leaves one in peace that waits for its turn", async () => {
	await w.close();
	await open({ stallMs: 1_500 });
	await w.lead();
	const claims = (...names: string[]) =>
		runs(
			`const { ticket } = await board.status({}); return board.claim({ taskId: ticket.taskId, claims: ${js(names)} });`,
		);
	const first = await w.model("First", [claims("notes format"), "Mine.", "Still at it."]);
	const second = await w.model("Second", [claims("Notes format"), "I wait.", "Woken."]);
	const [one] = await w.script<Ticket[]>(`return ${adding({ title: "One", model: first })};`);
	await w.ticket(one!.id, ({ claims }) => claims !== undefined);
	const [two] = await w.script<Ticket[]>(`return ${adding({ title: "Two", model: second })};`);
	const waiting = await w.ticket(
		two!.id,
		({ claims, execution, childSession }) => claims !== undefined && execution === "idle" && childSession !== null,
	);
	assert.deepEqual(waiting.dependsOn, [one!.id]);
	const heard = await heardOnce(waiting.childSession!, ({ answers }) => answers.includes("I wait."));
	assert.match(heard.results[0]!, /"waits": *\[\s*\{\s*"claim": *"Notes format"/);
	await w.ticket(
		two!.id,
		({ activityLine, condition }) =>
			activityLine === undefined &&
			condition?.kind === "waiting" &&
			condition.on === "tickets" &&
			condition.tickets[0]!.title === "One",
	);

	const [three] = await w.script<Ticket[]>(
		`return ${adding({ title: "Three", claims: ["notes format"], holdQueue: true })};`,
	);
	assert.deepEqual([three!.claims, three!.dependsOn], [["notes format"], [one!.id, two!.id]]);
	// The one before is reminded once it rests without a report; the one that has to wait is not.
	await w.ticket(one!.id, ({ stalledNudges }) => stalledNudges > 0);
	await sleep(2_500, context);
	assert.equal((await w.ticket(two!.id, () => true)).stalledNudges, 0);
	const freed = await w.script<Ticket>(
		`return board.set_ticket({ taskId: ${js(three!.id)}, claims: null, dependsOn: null });`,
	);
	assert.deepEqual([freed.claims, freed.dependsOn], [undefined, undefined]);
	await w.script(`return board.resolve({ taskId: ${js(one!.id)}, reason: "Not needed." });`);
	await heardOnce(waiting.childSession!, ({ inputs }) => inputs.some((each) => each.includes("It is your turn")));
});
