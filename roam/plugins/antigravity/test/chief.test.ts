// agy's own question in a helper of a Chief ticket's thread: it goes to Chief, and no person sees a card.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	sleep,
	ThingsList,
	until,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { answers as agyAnswers, dropAgy, fakeAgy, frames, prompts, script } from "../../../test/fake-agy/agy.ts";
import { type Board, ChiefKind } from "../../chief/contract.ts";
import { ANSWER_FOLLOWS } from "../../chief/routed.ts";
import { changeCopy } from "../../chief/test/copied.ts";
import { as, beside, configure, gemini, linesOf, newWorld, openRequests, PLUGINS, seen, type World } from "./world.ts";

const PLUGINS_FOLDER = join(import.meta.dirname, "../..");
/** Where Pi hangs with an answer: before it is sent, right after, or as agy's form hears that it was. */
type Cut = "before" | "after" | "told";
let server: TestServer;
let world: World;
let base: string;
const cutAt = (at: Cut) => join(base, `cut-${at}`);
beforeEach(async () => {
	await fakeAgy();
	base = realpathSync.native(mkdtempSync(join(tmpdir(), "agy-chief-")));
	const filter = (path: string) => basename(path) !== "test";
	cpSync(PLUGINS_FOLDER, join(base, "plugins"), { recursive: true, filter });
	const chief = join(base, "plugins/chief");
	const hangs = (at: Cut) => `if (existsSync(${JSON.stringify(cutAt(at))})) await new Promise(() => {});`;
	for (const [file, line, before, after] of [
		[
			"reconcile.ts",
			"await sendTo({ host }, childSession!, input as Parameters<typeof sendTo>[2], root);",
			"before",
			"after",
		],
		[
			"routed.ts",
			'if ((await askInCall(board, ticket, asked, asker, context)) === "told") return ANSWER_FOLLOWS;',
			"told",
		],
	] as const) {
		changeCopy(chief, file, "import ", 'import { existsSync } from "node:fs";\nimport ');
		const told = line.replace("return ", `{ ${hangs(before)} return `);
		changeCopy(chief, file, line, after === undefined ? `${told} }` : `${hangs(before)}\n${line}\n${hangs(after)}`);
	}
	const ours = [...PLUGINS, ...["chief", "tickets", "orchestrate", "gd-git", "text-generator"].map(beside)];
	const plugins = ours.map((each) => (each.startsWith(PLUGINS_FOLDER) ? join(base, "plugins", basename(each)) : each));
	server = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER] }, context);
	world = await newWorld(server, await machineOwner(server, context));
});
afterEach(async () => {
	await server.close(context);
	await dropAgy();
	rmSync(base, { recursive: true, force: true });
});

const withBoard = <T>(run: (board: Held, ctx: Parameters<Parameters<typeof as>[1]>[0]) => Promise<T>) =>
	as(world, async (ctx) => run(await held(ctx), ctx));
async function held(ctx: Parameters<Parameters<typeof as>[1]>[0], workspace: WorkspaceId = world.project) {
	const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "" });
	const { rows } = await until(things.list, (now) => now.rows.length > 0, within("a board", ctx));
	const thing = idOf(ChiefKind, rows.at(-1)!)!;
	return withTicks(await ctx.get(ChiefKind.contract, { workspace, thing }), "edit")!;
}
type Held = Awaited<ReturnType<typeof held>>;
const boardWhen = (test: (board: Board) => boolean) =>
	withBoard((board, ctx) => until(board.project, test, within("the board", ctx)));

/** A ticket whose thread has a Gemini helper, "pourer", and does `then` once it is woken again. */
async function pouring(...then: readonly string[]): Promise<string> {
	const helper = { name: "pourer", task: "Pour it.", model: gemini(world), wait: true };
	const scripted = async (name: string, script: readonly string[]) => ({
		provider: await testModelProvider(server, { workspace: world.pi, by: world.owner, name, script }, context),
		model: ids.model("faux-1"),
		thinking: "off" as const,
	});
	const chiefModel = await scripted("Quiet", ["Fine."]);
	const code = `return tools.pi__subagents__tools__spawn(${JSON.stringify(helper)});`;
	const model = await scripted("Waiter", [callAnswer("codemode", { code }), "Poured.", ...then, "Late.", "Late."]);
	await withBoard((board, ctx) => board.setRules({ chiefModel, models: { lead: model } }, ctx));
	const [ticket] = await withBoard((board, ctx) =>
		board.add({ tickets: [{ title: "Pour it", goal: "Pour.", model, useWorktree: false }] }, ctx),
	);
	return ticket!.id;
}
/** Chief's own answer to the question at `at`, which no person was shown. */
async function chiefAnswers(id: string, at: number, question: string, choice: string): Promise<void> {
	const { tasks } = await boardWhen((now) => now.tasks[id]?.questions.length === at + 1);
	const asked = tasks[id]!.questions[at]!;
	assert.partialDeepStrictEqual(asked, { waitsFor: "chief", from: "pourer", question });
	assert.equal(await openRequests(world), 0, "no card for the person");
	assert.equal((await withBoard((board, ctx) => until(board.lead, () => true, ctx))).waiting, 0);
	const { chief } = await boardWhen((now) => now.chief.session !== null);
	await server.host.root(
		async (ctx) =>
			(await held(ctx, chief.session!)).answerDecision({ taskId: id, questionId: asked.id, choice }, ctx),
		context,
		{ principal: { kind: "worker", session: chief.session! } },
	);
}

it("takes agy's question to Chief, and gives agy each answer as an agent's, once", async () => {
	await script([
		{ say: "Let me ask." },
		{ pi: ["tool_call", { name: "gdezan__chief__board__report", arguments: { status: "needs_decision" } }] },
		{ question: ["May I pour it out?", "Yes", "No"] },
		{ question: ["Tea or coffee?", "Tea", "Coffee"] },
		{ wait: 1_000 },
	]);
	const id = await pouring();
	await chiefAnswers(id, 0, "May I pour it out?", "Yes");
	assert.match((await agyAnswers()).join(), /There is no such tool here/, "a report is the thread's own");
	await chiefAnswers(id, 1, "Tea or coffee?", "Coffee");
	const { tasks } = await boardWhen(() => true);
	const session = tasks[id]!.childSession!;
	await seen(world, session, "the helper's report", (view) => linesOf(view.entries).includes("says: Poured."));
	const heard = (await frames()).flatMap(({ dir, frame }) =>
		dir === "in" && frame.result?.action === "accept" ? [frame.result.content] : [],
	);
	const pointer = { q1_other: ANSWER_FOLLOWS };
	assert.deepEqual(heard, [pointer, pointer], "the form is no place for a yes that reads as the person's");
	const told = await prompts();
	assert.equal(told.length, 3, "its task, and each answer once");
	for (const [at, answer] of [
		[1, /May I pour it out\?\nAnswer: Yes/],
		[2, /Tea or coffee\?\nAnswer: Coffee/],
	] as const) {
		assert.match(told[at]!, /^Message from Pi's "Chief", not from the person:/);
		assert.match(told[at]!, answer);
		assert.match(told[at]!, /Decided by Chief, an agent\. No person gave this answer, so it approves no destructive/);
	}
	const after = (await boardWhen(() => true)).tasks[id]!;
	assert.deepEqual(
		[after.mail, after.questions.map(({ answer }) => answer?.told), after.latestReport],
		[[], [true, true], null],
	);
});

for (const cut of ["before", "after", "told"] as const)
	it(`gives agy its answer once when Pi stops ${cut === "told" ? "as its form hears of it" : `${cut} it is sent`}`, async () => {
		await script([{ question: ["May I pour it out?", "Yes", "No"] }, { wait: 30_000 }], [{ say: "Poured out." }]);
		const id = await pouring();
		await boardWhen((now) => now.tasks[id]?.questions.length === 1);
		writeFileSync(cutAt(cut), "");
		await chiefAnswers(id, 0, "May I pour it out?", "Yes");
		await boardWhen(({ tasks }) =>
			cut === "told" ? tasks[id]!.mail.length === 0 : tasks[id]!.mail[0]?.sending === true,
		);
		await sleep(1_000, context);
		const about = async () => (await prompts()).filter((each) => each.includes("Answer: Yes"));
		assert.deepEqual(await about(), [], "agy has no answer as Pi stops");
		rmSync(cutAt(cut));
		server = await server.restart(context);
		world = { ...world, server };
		for (const waits = within("agy's answer", context); (await about()).length === 0; ) await sleep(50, waits);
		await boardWhen(({ tasks }) => tasks[id]!.mail.length === 0);
		await sleep(2_000, context);
		const told = await about();
		assert.equal(told.length, 1);
		assert.match(told[0]!, /^Message from Pi's "Chief", not from the person:/);
		assert.match(
			told[0]!,
			/May I pour it out\?\nAnswer: Yes\nIts `questionId`: .*\nThe answer's `decisionId`: .*\nDecided by Chief, an agent\. No person gave this answer/,
		);
		const forms = (await frames()).filter(({ dir, frame }) => dir === "in" && frame.result?.action === "accept");
		assert.deepEqual(forms, [], "its form heard nothing");
		assert.equal((await boardWhen(() => true)).tasks[id]!.questions.length, 1);
	});

it("lets Gemini write only this ticket's prototypes while its design waits, also where Settings allow all", async () => {
	const other = join(tmpdir(), `prototype-${basename(base)}`);
	mkdirSync(other);
	let folder = "";
	try {
		await configure(world, { approvals: "all" });
		await script([{ edit: ["before.txt", "", "built"] }, { say: "Built." }]);
		const code = 'return tools.pi__subagents__tools__send({ to: "pourer", message: "Go on." });';
		// Each answer of the helper wakes the thread, which sends it on again.
		const id = await pouring(...Array.from({ length: 16 }, () => [callAnswer("codemode", { code }), "Sent."]).flat());
		const { tasks } = await boardWhen((now) => now.tasks[id]?.childSession != null);
		const session = tasks[id]!.childSession!;
		await seen(world, session, "the helper's report", (view) => linesOf(view.entries).includes("says: Poured."));
		assert.equal(existsSync(join(world.folder, "before.txt")), true);

		folder = join(tmpdir(), `prototype-${session}`);
		mkdirSync(join(folder, "checkout", ".git"), { recursive: true });
		const [page, inProject] = [join(folder, "tabs.html"), join(world.folder, "built.txt")];
		const edit = { name: "edit_file", kind: "edit" };
		const write = { name: "write_file", kind: "edit" };
		const diff = (path: string) => ({ type: "diff", path, oldText: "", newText: "x" });
		const at = (...paths: string[]) => paths.map((path) => ({ path }));
		const refused: [what: string, told: object, asked: object][] = [
			["another ticket's", {}, { ...write, rawInput: { Path: join(other, "a.html"), Content: "x" } }],
			["a checkout's", {}, { ...write, rawInput: { Path: join(folder, "checkout", "a.html"), Content: "x" } }],
			["a move out", {}, { name: "move_file", kind: "move", locations: at(page, inProject), content: [diff(page)] }],
			["a move by an edit", {}, { ...edit, kind: "move", locations: at(page), content: [diff(page)] }],
			["a deletion", {}, { ...edit, kind: "delete", locations: at(page), rawInput: { Path: page } }],
			["a second place", {}, { ...edit, locations: at(page, inProject), content: [diff(page)] }],
			["a place told before", { ...edit, locations: at(inProject) }, { ...edit, content: [diff(page)] }],
			["a place told before anything else", { locations: at(inProject) }, { ...edit, content: [diff(page)] }],
			["a call of no name", {}, { kind: "edit", locations: at(page), content: [diff(page)] }],
			["a path that is none", {}, { ...write, rawInput: { Path: 1, Content: "x" }, locations: at(page) }],
			["an unknown flag", {}, { ...write, rawInput: { Path: page, Content: "x", Move: true } }],
			["an unknown argument", {}, { ...write, rawInput: { Path: page, Content: "x", Destination: inProject } }],
		];
		await script(
			[
				{ edit: [relative(world.folder, page), "", "<p>Tabs</p>"] },
				{ scraps: ["written", {}, { ...write, rawInput: { Path: page, Content: "x", Overwrite: true } }] },
				{ scraps: ["told", { title: "Go", locations: at(page) }, { ...edit, content: [diff(page)] }] },
				{
					scraps: ["edits", {}, { ...edit, rawInput: { Path: page, Edits: [{ Target: "a", Replacement: "b" }] } }],
				},
				{ edit: ["built.txt", "", "built"] },
			],
			[{ run: "touch built.txt" }],
			...refused.map(([, told, asked], place) => [
				{ scraps: [`refused-${place}`, { title: "Go", ...told }, asked] },
			]),
		);
		const design = { first: true, why: "Tabs or columns" };
		await withBoard((board, ctx) => board.setTicket({ taskId: id, design }, ctx));
		const asks = async () =>
			(await frames()).filter(({ frame }) => frame.method === "session/request_permission").length;
		const all = 1 + 6 + refused.length;
		for (const waits = withAbortSignal(AbortSignal.timeout(40_000), context); (await asks()) < all; )
			await sleep(50, waits);
		await sleep(500, context);
		assert.equal(readFileSync(page, "utf8").trim(), "<p>Tabs</p>");
		for (const written of ["written", "told", "edits"])
			assert.equal(existsSync(join(world.folder, written)), true, `${written}: a prototype's page may be written`);
		assert.equal(existsSync(inProject), false);
		for (const [place, [what]] of refused.entries())
			assert.equal(existsSync(join(world.folder, `refused-${place}`)), false, what);
		assert.equal(await openRequests(world), 0, "nobody is asked for what is refused");
	} finally {
		for (const each of [other, ...(folder === "" ? [] : [folder])]) rmSync(each, { recursive: true });
	}
});
