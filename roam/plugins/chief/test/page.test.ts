// Chief in a real page of an untidy project: a Chief whose agent starts real threads, each on a model that follows a
// script, and another Chief beside it.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	SIGN_IN_STORAGE,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	PHONE,
	person,
	SHOTS,
	testModelProvider,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { GAPS, OUTAGES, openShop, type Shop } from "../../../test/shop.ts";
import { type ChiefBoardData, ChiefKind } from "../contract.ts";
import { queuedIn } from "../queue.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [
	PLUGIN,
	...["orchestrate", "gd-ui", "subagent-threads", "gd-git", "text-generator"].map((name) => join(PLUGIN, "..", name)),
];
const js = JSON.stringify;

const ASKS = "Pick the export format";
const DOES = "Keep readings while offline";
const WORKS = ["Alert the night crew", "Draw the station map", "Import the old archive"];
const THEIRS = "Write the release notes";
const PLAN = "Release plan";

const reports = (report: object) =>
	callAnswer("codemode", {
		code: `
			const board = tools.gdezan.chief.board;
			const { task: { taskId, attemptId } } = await board.status({});
			await board.report({ taskId, attemptId, ...${js(report)} });`,
	});
const QUESTION = {
	status: "needs_decision",
	outcome: "Two formats fit.",
	question: "Which format should the export use?",
	questionDetail: "Both open in the tools the team has.",
	options: [
		{ label: "CSV", detail: "Opens everywhere, loses types" },
		{ label: "Parquet", detail: "Keeps types, needs a reader" },
	],
	recommendedOption: "CSV",
	reason: "Everyone can open it today.",
	holdsUp: "the station map",
};
const WORK = {
	status: "done",
	outcome: "Readings stay available offline for seven days.",
	evidence: "npm test, 38 tests pass",
	notVerified: "Not tried on a slow connection.",
	commits: 4,
	testsPassed: 38,
	diffAdded: 412,
	diffRemoved: 96,
	proposedLearnings: [
		{ topic: "Cache keys", text: "A key holds the station's time zone." },
		{ topic: "Lunch", text: "The crew eats at noon." },
	],
};

const OVERVIEW = "[data-chief-overview]";
const DIGEST = '[data-chief-digest="live"]';
const PANEL = "[data-chief-panel]";
const START = "[data-coding-start-composer]";
const IN_SESSION = "[data-coding-session]";
const PROMPT = `${START} [role=textbox]`;

let shop: Shop;
afterEach(() => shop?.close());

const waits = (expression: string) => shop.page.browser.wait(expression);
const shows = (selector: string) => waits(`document.querySelector(${js(selector)}) !== null`);
const gone = (selector: string) => waits(`document.querySelector(${js(selector)}) === null`);
const says = (selector: string, words: string) =>
	waits(`document.querySelector(${js(selector)})?.innerText.includes(${js(words)})`);
const focused = (selector: string) => waits(`document.activeElement === document.querySelector(${js(selector)})`);
/** A spinner never ends, so only what does is waited for. */
const still = () =>
	waits(
		"document.getAnimations().every((each) => each.playState !== 'running' || each.effect.getTiming().iterations === Infinity)",
	);
/** What folds open moves what is below it, so a press waits for its end. */
async function click(selector: string): Promise<void> {
	await shows(selector);
	await still();
	await shop.page.browser.click(selector);
}
async function shot(name: string): Promise<void> {
	await still();
	assert.equal(
		await shop.page.browser.evaluate("document.documentElement.scrollWidth <= innerWidth"),
		true,
		`${name} fits the screen's width`,
	);
	await shop.page.browser.screenshot(join(SHOTS, `chief-${name}.png`));
}
/** Pi Roam says in the console that subagent-threads' cards stand in for its own. */
const assertNoErrors = () =>
	assert.deepEqual(
		shop.page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host")),
		[],
	);

const asOwner = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	(await shop.page.server.client(shop.page.as, context)).root(run, context);
const board = async (ctx: Ctx<PiRoamPrincipal>) => {
	const workspace = shop.shop;
	const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "" });
	// Pi's, until Chief is first used in the project.
	const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the board", ctx));
	const thing = idOf(ChiefKind, rows.at(-1)!)!;
	return withTicks(await ctx.get(ChiefKind.contract, { workspace, thing }), "edit")!;
};
const model = async (name: string, script: readonly string[]): Promise<ModelChoice> => ({
	provider: await testModelProvider(
		shop.page.server,
		{ workspace: shop.shop, by: shop.page.as, name, script },
		context,
	),
	model: ids.model("faux-1"),
	thinking: "off",
});
const at = (session: SessionId) => `/w/${shop.pi}/${shop.shop}/${session}?app=pi.coding.app`;

/** The shop with a Chief at work: one thread asks, one is ready for review, three go on, and another Chief has its own. */
async function withChief(viewport: Viewport, name = "Ship the station dashboard"): Promise<SessionId> {
	shop = await openShop(PLUGINS, viewport);
	const busy = await model("Busy", [callAnswer("bash", { command: "sleep 100" }), "Late."]);
	const asker = await model("Asker", [reports(QUESTION), "Asked.", "Going on."]);
	const doer = await model("Doer", [reports(WORK), "Reported.", "Fixing it."]);
	const brief = (title: string, model: ModelChoice, useWorktree = false) => ({
		title,
		goal: `${title}, for every station.`,
		done: "Its tests pass.",
		proof: "npm test",
		useWorktree,
		model,
	});
	await asOwner(async (ctx) => {
		const theirs = await board(ctx);
		const ownerChief = shop.sessions[OUTAGES]!;
		await theirs.setMode({ session: ownerChief, on: true }, ctx);
		await theirs.launch({ ownerChief, tasks: [brief(THEIRS, busy)] }, ctx);
	});
	await shop.page.server.host.root(async (ctx) => {
		const by = { kind: "person", person: shop.page.as.person } as const;
		const args = { workspace: shop.shop, name: PLAN, input: {}, by };
		await makeThing(await ctx.get(Things, {}), DocumentKind, args, ctx);
	}, context);
	const tasks = [brief(ASKS, asker), brief(DOES, doer, true), ...WORKS.map((title) => brief(title, busy))];
	const chief = await shop.start(shop.shop, name, "here", [
		callAnswer("codemode", {
			code: `
				const board = tools.gdezan.chief.board;
				await board.configure({ on: true });
				await board.launch({ tasks: ${js(tasks)} });`,
		}),
		"Five threads are at work.",
		"Noted.",
	]);
	await shop.page.open(at(chief));
	await shows(`${DIGEST} [data-chief-state="needs_you"]`);
	await shows(`${DIGEST} [data-chief-state="ready"]`);
	return chief;
}

const inList = (state: string) => `${OVERVIEW} [data-chief-section] [data-chief-state="${state}"]`;
const inDigest = (state: string) => `${DIGEST} [data-chief-state="${state}"]`;
/** The transcript's rows a person can see, by their words. */
const ROWS = `[...document.querySelectorAll('[data-row-key]')]
	.filter((row) => row.offsetHeight > 0)
	.map((row) => row.innerText.replace(/\\s+/g, " ").trim())`;

it(
	"leaves out a checkpoint where all is well, and shows one where something is wrong",
	{ skip: BROWSER_SKIP },
	async () => {
		shop = await openShop(PLUGINS, DESKTOP);
		const { browser } = shop.page;
		const busy = await model("Busy", [callAnswer("bash", { command: "sleep 100" }), "Late."]);
		const tasks = [{ title: WORKS[2]!, goal: "Every year of it.", useWorktree: false, model: busy }];
		const checks = (minutes: number, last = "") =>
			callAnswer("codemode", {
				code: `
				const board = tools.gdezan.chief.board;
				const { tasks: [{ id }] } = await board.overview({});
				await board.check_in({ taskId: id, minutes: ${minutes} });
				${last}`,
			});
		const chief = await shop.start(shop.shop, "Import the archive", "here", [
			callAnswer("codemode", {
				code: `
				const board = tools.gdezan.chief.board;
				await board.configure({ on: true });
				await board.launch({ tasks: ${js(tasks)} });`,
			}),
			"It is at work.",
			checks(0.05),
			"I check on it.",
			callAnswer("bash", { command: "sleep 1" }),
			checks(0.25, "await board.all_well({});"),
			callAnswer("bash", { command: "echo stuck" }),
			"The import hangs on its first file.",
		]);
		await shop.page.open(at(chief));
		const text = (words: string) => waits(`document.body.innerText.includes(${js(words)})`);
		await text("It is at work.");
		await browser.type("[data-composer] [role=textbox]", "Keep an eye on it.");
		await click("[data-composer-send]");
		await text("I check on it.");
		await waits("document.querySelector('[data-composer-stop]') === null");
		const before = await browser.evaluate<readonly string[]>(ROWS);
		const checkpoints = (count: number) =>
			waits(`document.querySelectorAll('[data-chief-hidden="check"]').length === ${count}`);
		await browser.evaluate(`void (window.seen = 0, (function look() {
		window.seen = Math.max(window.seen, ${ROWS}.length);
		window.looking = requestAnimationFrame(look);
	})())`);
		await checkpoints(1);
		await waits(`document.querySelectorAll('[data-transcript-shown$="__all_well"]').length === 1`);
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		assert.equal(
			await browser.evaluate("cancelAnimationFrame(window.looking), window.seen"),
			before.length,
			"nothing of a quiet checkpoint shows, not even for a moment",
		);
		await openWorklist();
		const time = `${inList("working")} [title^="Checks at "]`;
		await shows(time);
		await shot("34-checkpoint-quiet-dark");
		await shop.page.open(at(chief));
		await text("I check on it.");
		await checkpoints(1);
		assert.equal((await browser.evaluate<readonly string[]>(ROWS)).length, before.length, "nor after a reload");

		const problem = "The import hangs on its first file.";
		await text(problem);
		await checkpoints(2);
		const after = await browser.evaluate<readonly string[]>(ROWS);
		assert.equal(after.length, before.length + 2, "its work and its answer");
		assert.ok(!after.some((row) => row.includes("Checkpoint:")), "never the news itself");
		await shot("35-checkpoint-wrong-dark");
		await shop.page.open(at(chief));
		await text(problem);
		await checkpoints(2);
		assert.equal((await browser.evaluate<readonly string[]>(ROWS)).length, after.length, "after a reload too");
		assertNoErrors();
	},
);

async function openWorklist(): Promise<void> {
	await click("[data-chief-overview-button]");
	await shows(inList("working"));
	await still();
}

/** The task's id behind the first row `selector` matches. */
const taskAt = (selector: string) =>
	shop.page.browser.evaluate<string>(
		`(({ chiefTask, chiefRow }) => chiefTask ?? chiefRow)(document.querySelector(${js(selector)}).dataset)`,
	);
/** Opens `row`, once what was done in it before has folded it. */
async function unfold(row: string): Promise<void> {
	await shows(`${row}:not([data-open])`);
	await click(`${row} [data-chief-unfold]`);
	await shows(`${row}[data-open]`);
}
async function openOverview(): Promise<void> {
	await click("[data-chief-overview-button]");
	await shows(inList("needs_you"));
	await still();
}
async function reached(row: string, ...names: readonly string[]): Promise<void> {
	const buttons = names.map((name) => `[data-chief-${name}]`);
	for (const button of buttons) await shows(`${row} ${button}`);
	await still();
	await assertButtonsReached(shop.page.browser, row, buttons);
}

it(
	"answers, reviews and claims from the digest and the worklist, which stay the same",
	{ skip: BROWSER_SKIP },
	async () => {
		await withChief(DESKTOP);
		const { browser } = shop.page;
		await reached(inDigest("needs_you"), "act");
		await reached(inDigest("ready"), "act");
		await reached(inDigest("working"), "go");
		await reached("[data-chief-dispatch] [data-chief-launched]", "go");
		await openOverview();
		assert.equal(await browser.text(`${OVERVIEW} [data-chief-waiting]`), "2 for you");
		await says(`${OVERVIEW} [data-chief-section="working"]`, THEIRS);
		await shot("1-overview-dark");

		// Answered in the digest: the worklist follows, and so does the undo.
		const asks = await taskAt(inDigest("needs_you"));
		const [asksRow, asksHere] = [`${DIGEST} [data-chief-row="${asks}"]`, `${OVERVIEW} [data-chief-task="${asks}"]`];
		await click(`${asksRow} [data-chief-act="decide"]`);
		await shows(`${asksRow} [data-chief-option="2"]`);
		await reached(asksRow, "option='1'", "option='2'", "in-words", "open", "close");
		await says(asksRow, "Holds up the station map");
		await shot("2-digest-question-dark");
		await click(`${asksRow} [data-chief-option="1"]`);
		await says(asksRow, "Answered: CSV");
		await gone(inList("needs_you"));
		await shows(`${OVERVIEW} [data-chief-section="working"] [data-chief-task="${asks}"]`);
		await reached(asksRow, "undo", "go");
		await click(`${asksRow} [data-chief-undo]`);
		await shows(`${asksHere}[data-chief-state="needs_you"]`);
		await shows(`${asksRow}[data-chief-state="needs_you"]`);

		await unfold(asksHere);
		await reached(asksHere, "submit", "in-words", "open");
		await click(`${asksHere} [data-chief-in-words]`);
		await browser.type(`${asksHere} [data-chief-words]`, "CSV, with a header row.");
		await click(`${asksHere} [data-chief-submit]`);
		await says(asksRow, "Answered: CSV, with a header row.");
		await click(`${OVERVIEW} [data-chief-undo-bar] [data-chief-undo]`);
		await shows(`${asksRow}[data-chief-state="needs_you"]`);

		// Accepted in the worklist: the digest settles, and so does the undo.
		const does = await taskAt(inList("ready"));
		const [doesRow, doesHere] = [`${DIGEST} [data-chief-row="${does}"]`, `${OVERVIEW} [data-chief-task="${does}"]`];
		await unfold(doesHere);
		await says(doesHere, "38 tests passed");
		await says(doesHere, "Not tried on a slow connection.");
		assert.deepEqual(
			await browser.evaluate(`(({ children, innerText }) => [
				getComputedStyle(children[0]).userSelect,
				innerText.includes("38 tests passed"),
				document.querySelector('${doesHere} [data-selectable] button'),
			])(document.querySelector('${doesHere} [data-selectable]'))`),
			["text", true, null],
			"the report can be selected, without its buttons",
		);
		await reached(doesHere, "accept", "return", "open");
		await shot("3-worklist-review-dark");
		await click(`${doesHere} [data-chief-accept]`);
		await shows(`${doesRow}[data-chief-state="resolved"]`);
		await says(doesRow, "Accepted");
		await says(`${DIGEST} [data-chief-count="resolved"]`, "1 done");
		await reached(doesRow, "undo", "go");
		await reached(`${OVERVIEW} [data-chief-undo-bar]`, "undo");
		await click(`${OVERVIEW} [data-chief-undo-bar] [data-chief-undo]`);
		await shows(`${doesRow}[data-chief-state="ready"]`);
		await unfold(doesHere);
		await click(`${doesHere} [data-chief-return]`);
		await browser.type(`${doesHere} [data-chief-words]`, "Try it on a slow connection.");
		await reached(doesHere, "return-send", "return-cancel", "open");
		await click(`${doesHere} [data-chief-return-send]`);
		await shows(`${doesRow}[data-chief-state="working"]`);
		await unfold(doesHere);
		await says(doesHere, "Try it on a slow connection.");
		await reached(doesHere, "send", "cancel", "open");

		// Another Chief's thread, claimed: this session's digest has it from then on.
		const theirs = await browser.evaluate<string>(
			`[...document.querySelectorAll('${OVERVIEW} [data-chief-task]')].find((row) => row.innerText.includes(${js(THEIRS)})).dataset.chiefTask`,
		);
		const theirsHere = `${OVERVIEW} [data-chief-task="${theirs}"]`;
		await says(theirsHere, `With ${OUTAGES}`);
		await unfold(theirsHere);
		await reached(theirsHere, "claim", "cancel", "send", "open");
		await shot("4-claim-dark");
		await click(`${theirsHere} [data-chief-claim]`);
		await gone(`${theirsHere} [data-chief-owner]`);
		await click(`${DIGEST} [data-chief-more]`);
		await says(DIGEST, THEIRS);
		await browser.type(`${theirsHere} [data-chief-message]`, "Name the new stations.");
		await click(`${theirsHere} [data-chief-send]`);
		await waits(`document.querySelector('${theirsHere} [data-chief-message]').value === ""`);
		await click(`${theirsHere} [data-chief-cancel]`);
		await click("[data-chief-cancel-confirm] button:last-of-type");
		await shows(`${DIGEST} [data-chief-row="${theirs}"][data-chief-state="cancelled"]`);
		assertNoErrors();
	},
);

it("curates memory, decisions and documents beside the chat, in light too", { skip: BROWSER_SKIP }, async () => {
	const chief = await withChief(DESKTOP);
	const { browser } = shop.page;
	await browser.colorScheme("light");
	await openOverview();
	await shot("5-overview-light");
	const shelf = (name: string) => `${OVERVIEW} [data-chief-shelf="${name}"]`;
	const [memory, decision, document] = ["memory", "decision", "document"].map(shelf) as [string, string, string];
	const fill = async (place: string, form: string, fields: Readonly<Record<string, string>>) => {
		for (const [name, words] of Object.entries(fields))
			await browser.type(`${place} [data-chief-form="${form}"] [data-chief-field="${name}"]`, words);
		await click(`${place} [data-chief-form="${form}"] [data-chief-save]`);
		await gone(`${place} [data-chief-form="${form}"]`);
	};
	const count = (selector: string, wanted: number) =>
		waits(`document.querySelectorAll(${js(selector)}).length === ${wanted}`);

	await says(memory, "2 proposed");
	await unfold(memory);
	const proposed = `${memory} [data-chief-memory][data-proposed]`;
	await says(proposed, "Cache keys");
	await reached(proposed, "promote", "dismiss", "source");
	await shot("6-memory-light");
	await click(`${proposed} [data-chief-promote]`);
	await count(proposed, 1);
	await says(proposed, "Lunch");
	await click(`${proposed} [data-chief-dismiss]`);
	await count(`${memory} [data-chief-memory]`, 1);
	await click(`${memory} [data-chief-add]`);
	await fill(memory, "memory", { topic: "Units", text: "Levels are in metres." });
	await count(`${memory} [data-chief-memory]`, 2);
	await reached(`${memory} [data-chief-memory]`, "delete", "source");
	await click(`${memory} [data-chief-delete]`);
	const asked = "[data-chief-delete-memory-confirm]";
	await says(asked, "Cache keys");
	await shot("memory-delete-light");
	await browser.escape();
	await gone(asked);
	await focused(`${memory} [data-chief-memory]:first-of-type [data-chief-delete]`);
	assert.equal((await readBoard()).memories.length, 2, "asked first");
	await click(`${memory} [data-chief-delete]`);
	await click(`${asked} button:last-of-type`);
	await count(`${memory} [data-chief-memory]`, 1);
	await says(memory, "Levels are in metres.");
	await focused(`${memory} [data-chief-memory] button`);

	await unfold(decision);
	await click(`${decision} [data-chief-add]`);
	await fill(decision, "decision", { question: "Where do readings live?", choice: "JSON files", reason: "Simple." });
	await reached(`${decision} [data-chief-decision]`, "replace");
	await click(`${decision} [data-chief-replace]`);
	await fill(decision, "replace", { choice: "SQLite", reason: "One file to back up." });
	await says(`${decision} [data-chief-decision]`, "SQLite");
	await click(`${decision} [data-chief-superseded]`);
	await says(`${decision} [data-superseded]`, "JSON files");
	await shot("7-decisions-light");

	await unfold(document);
	await click(`${document} [data-chief-add]`);
	await click(`${document} [data-chief-attach-pick="${PLAN}"]`);
	await reached(`${document} [data-chief-document]`, "detach", "document-open");
	await shot("8-documents-light");
	await click(`${document} [data-chief-detach]`);
	await gone(`${document} [data-chief-document]`);
	const now = await asOwner(async (ctx) => (await board(ctx)).board.value);
	assert.deepEqual([now.docs, now.memories.map(({ topic }) => topic)], [[], ["Units"]]);

	await asOwner(async (ctx) =>
		(await board(ctx)).holdUpdates(
			{ session: chief, until: (Date.now() + 600_000) as never, reason: "Three run" },
			ctx,
		),
	);
	await reached(`${OVERVIEW} [data-chief-hold]`, "hold-end");
	await click(`${OVERVIEW} [data-chief-hold-end]`);
	await gone("[data-chief-hold]");

	await unfold(memory);
	await click(`${memory} [data-chief-delete]`);
	await click(`${asked} button:last-of-type`);
	await gone(`${memory} [data-chief-memory]`);
	await focused(`${memory} > [data-chief-unfold]`);
	assertNoErrors();
});

const BOARD = "[data-chief-board]";
const DRAWER = `${BOARD} [data-chief-drawer][data-open]`;
const NEW = `${DRAWER} [data-chief-new]`;
const column = (name: string) => `${BOARD} [data-chief-column="${name}"]`;
const readBoard = () => asOwner(async (ctx) => (await board(ctx)).board.value);
const taskNamed = ({ tasks }: ChiefBoardData, title: string) =>
	Object.values(tasks).find((task) => task.title === title)!;
const cardOf = async (title: string) => `${BOARD} [data-chief-card="${taskNamed(await readBoard(), title).id}"]`;
const inColumn = async (name: string, title: string) =>
	shows(`${column(name)} ${(await cardOf(title)).slice(BOARD.length)}`);
const order = async () => queuedIn(await readBoard()).map(({ title }) => title);
const inOrder = (...titles: readonly string[]) =>
	waitFor(
		() =>
			shop.page.browser.evaluate<readonly string[]>(
				`[...document.querySelectorAll('${column("queued")} [data-chief-card-open]')].map((name) => name.textContent)`,
			),
		(shown) => shown.join() === titles.join(),
	);
const key = async (key: string, code: string) => {
	const press = { key, code, text: key, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
	await shop.page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...press });
	await shop.page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...press });
};
const pasteInto = (selector: string, text: string) =>
	shop.page.browser.evaluate(`(() => {
		const clipboardData = new DataTransfer();
		clipboardData.setData("text", ${js(text)});
		const paste = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
		document.querySelector(${js(selector)}).dispatchEvent(paste);
	})()`);
/** Picks `choice`, a choice's id or its words, in the menu `name` of `place`. */
async function pick(place: string, name: string, choice: string): Promise<void> {
	await click(`${place} [data-chief-pick="${name}"]`);
	await click(`[data-chief-menu="${name}"] [data-chief-choice="${choice}"]`);
	await gone(`[data-chief-menu="${name}"]`);
}
async function closeDrawer(): Promise<void> {
	await shop.page.browser.escape();
	await gone(DRAWER);
	await still();
}
/** Chrome says what a held drag is over only from its second move there: a real mouse never holds still. */
const dragTo = (selector: string, x: number, y: number, held?: () => Promise<void>) =>
	shop.page.browser.drag(selector, x, y, async () => {
		for (const by of [1, 0])
			await shop.page.browser.call("Input.dispatchMouseEvent", {
				type: "mouseMoved",
				x: x + by,
				y,
				button: "left",
				buttons: 1,
			});
		await held?.();
	});
async function openBoard(): Promise<void> {
	await click("[data-chief-board-button]");
	await shows(BOARD);
	await still();
}
const columnsShown = () =>
	shop.page.browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll('${BOARD} [data-chief-column]')].filter((each) => each.checkVisibility()).map((each) => each.dataset.chiefColumn)`,
	);
/** Nothing of the board is wider than its pane. */
const assertBoardFits = async () =>
	assert.deepEqual(
		await shop.page.browser.evaluate<readonly string[]>(`(() => {
			const { left, right } = document.querySelector("${BOARD}").getBoundingClientRect();
			return [...document.querySelectorAll("${BOARD} :is(header, nav, article, button)")].filter((each) => {
				const at = each.getBoundingClientRect();
				return at.width > 0 && each.closest("[data-chief-drawer]") === null && (at.left < left || at.right > right);
			}).map((each) => each.outerHTML.slice(0, 200));
		})()`),
		[],
		"nothing is cut off at the sides",
	);
/** What a new thread starts with here works on for as long as the test does. */
const leadWith = async (name: string) => {
	const busy = await model(name, [callAnswer("bash", { command: "sleep 100" }), "Late."]);
	await asOwner(async (ctx) => (await board(ctx)).setDefaultChildLead({ model: busy }, ctx));
};

const LIST = ["Name the tide gauges", "Check the battery levels", "Archive last year's readings"];
const CACHE = "Trim the offline cache";
const LEGEND = "Add a legend to the map";

it(
	"is not there until Chief is turned on, and then opens the board from the worklist",
	{ skip: BROWSER_SKIP },
	async () => {
		shop = await openShop(PLUGINS, DESKTOP);
		const { browser } = shop.page;
		const own = () =>
			asOwner(async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: shop.shop, kind: ChiefKind.name, from: "here" });
				return (await until(things.list, () => true, ctx)).rows.filter(({ from }) => from === null).length;
			});
		await shop.page.open(at(shop.sessions[GAPS]!));
		await mode(IN_SESSION, "off");
		await still();
		assert.deepEqual(
			[await own(), await browser.evaluate("document.querySelector('[data-chief-overview-button]')")],
			[0, null],
		);
		await shot("18-without-chief-dark");
		await click(`${IN_SESSION} [data-chief-mode]`);
		await click(`${PANEL} [data-chief-choose="chief"]`);
		await mode(IN_SESSION, "chief");
		await browser.escape();
		await gone(PANEL);
		assert.equal(await own(), 1);

		await click("[data-chief-overview-button]");
		const queue = `${OVERVIEW} [data-chief-section="queued"]`;
		await click(`${queue} [data-chief-add="ticket"]`);
		await browser.type(`${queue} [data-chief-new-title]`, "Write the station guide");
		await browser.enter();
		await waits(`document.querySelectorAll('${queue} [data-chief-task]').length === 1`);
		await pasteInto(`${queue} [data-chief-new-title]`, LIST.join("\n"));
		await waits(`document.querySelectorAll('${queue} [data-chief-task]').length === 4`);
		await click(`${queue} [data-chief-new-close]`);
		const queued = queuedIn(await readBoard());
		const [guide, names, battery] = queued.map(({ id }) => `${queue} [data-chief-task="${id}"]`) as [
			string,
			string,
			string,
		];
		await reached(guide, "unfold", "start");
		await says(guide, "Up next");
		await says(names, "2nd in line");
		await unfold(battery);
		await pick(battery, "depends-on", queued[0]!.id);
		await says(battery, "By itself, after Write the station guide");
		await click(`${battery} [data-chief-unfold]`);
		await says(battery, "Waits on: Write the station guide");
		await unfold(names);
		await click(`${names} [data-chief-hold-queue="hold"]`);
		await says(names, "Only when you start it");
		await reached(names, "start", "delete-ticket", "up", "down");
		await browser.evaluate(writeOver(`${names} [data-chief-edit="title"]`, " "));
		await click(`${names} [data-chief-unfold]`);
		await waits(
			`document.querySelector('${names}').innerText.includes('Write a title') || !document.querySelector('${names}[data-open]')`,
		);
		assert.equal(
			await browser.evaluate(`document.querySelector('${names}[data-open] [data-chief-edit="title"]')?.value`),
			" ",
		);
		await click(`${names} [data-chief-discard]`);
		await click(`${names} [data-chief-unfold]`);
		await says(names, "On hold");
		await reached(battery, "unfold");
		await reached(`${OVERVIEW} header`, "board-open");
		await shot("19-worklist-queued-dark");
		await says(`${IN_SESSION} [data-chief-mode]`, "Chief");
		assert.equal(await browser.text(`${IN_SESSION} [data-chief-mode]`), "Chief", "a ticket is no thread at work");

		await click(`${OVERVIEW} [data-chief-board-open]`);
		await inOrder("Write the station guide", ...LIST);
		await shot("20-board-from-worklist-dark");
		assertNoErrors();
	},
);

it(
	"runs the project from the board: queue, reorder, start, decide, accept and what follows",
	{ skip: BROWSER_SKIP },
	async () => {
		const chief = await withChief({ ...DESKTOP, width: 2560 });
		const { browser } = shop.page;
		await leadWith("Pulled");
		await openOverview();
		await click(`${OVERVIEW} [data-chief-board-open]`);
		await shows(BOARD);
		assert.deepEqual(await columnsShown(), ["queued", "working", "yours", "resolved"]);
		await assertBoardFits();
		for (const [name, title] of [
			["working", WORKS[0]!],
			["working", THEIRS],
			["yours", ASKS],
			["yours", DOES],
		] as const)
			await inColumn(name, title);
		await says(column("resolved"), "Nothing resolved yet");
		await says(column("working"), `With ${OUTAGES}`);

		// One ticket with everything set, written from the keyboard's shortcut.
		await still();
		await key("n", "KeyN");
		await shows(NEW);
		await browser.type(`${NEW} [data-chief-new-title]`, CACHE);
		await browser.type(`${NEW} [data-chief-new-goal]`, "Keep seven days, drop the rest.");
		await pick(NEW, "priority", "high");
		await pick(NEW, "depends-on", taskNamed(await readBoard(), DOES).id);
		await shows(`${NEW} [data-chief-new-worktree][aria-pressed="true"]`);
		await shows(`${NEW} [data-chief-new-orchestrate][aria-pressed="false"]`);
		await reached(NEW, "new-worktree", "new-orchestrate", "new-add", "hold-queue='hold'");
		await still();
		await browser.screenshot(join(SHOTS, "chief-21-kanban-add-dark.png"));
		await click(`${NEW} [data-chief-new-add]`);
		await inColumn("queued", CACHE);
		assert.partialDeepStrictEqual(taskNamed(await readBoard(), CACHE), {
			goal: "Keep seven days, drop the rest.",
			priority: "high",
			dependsOn: taskNamed(await readBoard(), DOES).id,
			useWorktree: true,
			orchestrate: false,
			ownerChief: chief,
		});
		// A list, one ticket a line.
		await click(`${NEW} [data-chief-new-orchestrate]`);
		await click(`${NEW} [data-chief-new-worktree]`);
		await pick(NEW, "priority", "normal");
		await pasteInto(`${NEW} [data-chief-new-title]`, `- ${LIST[0]}\n\n2. ${LIST[1]}\n${LIST[2]}\n`);
		await inOrder(CACHE, ...LIST);
		await says(NEW, "3 tickets added to the queue");
		assert.partialDeepStrictEqual(taskNamed(await readBoard(), LIST[0]!), { useWorktree: false, orchestrate: true });
		await closeDrawer();
		const [cache, names, battery, archive] = (await Promise.all([CACHE, ...LIST].map(cardOf))) as [
			string,
			string,
			string,
			string,
		];
		await says(cache, "Blocked");
		await says(cache, `Waits on: ${DOES}`);
		await gone(`${cache} [data-chief-start]`);
		await says(names, "Up next · Auto-pull");
		await says(battery, "2nd in line");
		await says(`${BOARD} [data-chief-next]`, `Next: ${LIST[0]}`);
		await reached(cache, "card-open", "up", "down");
		await reached(names, "card-open", "up", "down", "start");
		await reached(await cardOf(ASKS), "card-open", "act");
		await reached(await cardOf(DOES), "card-open", "act");
		await reached(
			`${BOARD} header`,
			"auto-pull",
			"shelf-open='memory'",
			"shelf-open='decision'",
			"shelf-open='document'",
			"add-ticket",
		);
		await says(`${BOARD} header`, "2 proposed");
		await shot("22-kanban-dark");

		// Its order: by its buttons, and dragged.
		await click(`${archive} [data-chief-up]`);
		await inOrder(CACHE, LIST[0]!, LIST[2]!, LIST[1]!);
		await still();
		const top = await browser.box(names);
		await dragTo(battery, top.x + 60, top.y + 8, async () => {
			await shows(`${names}[data-drop="before"]`);
			await browser.screenshot(join(SHOTS, "chief-23-kanban-dragging-dark.png"));
		});
		await inOrder(CACHE, LIST[1]!, LIST[0]!, LIST[2]!);
		assert.deepEqual(await order(), [CACHE, LIST[1], LIST[0], LIST[2]]);
		await says(battery, "Up next");

		// A ticket changed in the drawer, and one deleted.
		await click(`${names} [data-chief-card-open]`);
		await still();
		await browser.type(`${DRAWER} [data-chief-edit="title"]`, " again");
		await browser.type(`${DRAWER} [data-chief-edit="goal"]`, "Every gauge has a name.");
		await pick(DRAWER, "priority", "low");
		await click(`${DRAWER} [data-chief-worktree]`);
		await click(`${DRAWER} [data-chief-orchestrate]`);
		await click(`${DRAWER} [data-chief-hold-queue="hold"]`);
		await says(names, "On hold");
		await click(`${DRAWER} [data-chief-hold-queue="hold"]`);
		await shows(`${DRAWER} [data-chief-hold-queue="hold"][aria-pressed="true"]`);
		await reached(DRAWER, "start", "delete-ticket", "up", "down", "drawer-close");
		await shot("24-kanban-ticket-dark");
		const changed = (await readBoard()).tasks[taskNamed(await readBoard(), `${LIST[0]} again`).id]!;
		assert.partialDeepStrictEqual(changed, {
			goal: "Every gauge has a name.",
			priority: "low",
			holdQueue: true,
			useWorktree: true,
			orchestrate: false,
		});
		await click(`${DRAWER} [data-chief-delete-ticket]`);
		await click("[data-chief-delete-confirm] button:last-of-type");
		await gone(names);
		await gone(DRAWER);
		await focused(`${archive} [data-chief-card-open]`);

		// Auto-pull off: nothing is next. Started by hand all the same.
		await click(`${BOARD} [data-chief-auto-pull]`);
		await says(battery, "Manual start");
		await waits(`document.querySelector('${BOARD} [data-chief-next]').innerText === ""`);
		await click(`${archive} [data-chief-start]`);
		await inColumn("working", LIST[2]!);
		// Room for one more, as auto-pull lets three threads work.
		await asOwner(async (ctx) => {
			const own = await board(ctx);
			for (const title of [THEIRS, ...WORKS.slice(1)])
				await own.cancel({ taskId: taskNamed(await readBoard(), title).id }, ctx);
		});
		await click(`${BOARD} [data-chief-auto-pull]`);
		await says(battery, "Up next");

		// The question, answered with a number.
		await click(`${await cardOf(ASKS)} [data-chief-act="decide"]`);
		await says(DRAWER, "Holds up the station map");
		await reached(DRAWER, "option='1'", "option='2'", "in-words", "open", "drawer-close");
		await shot("25-kanban-inspector-dark");
		await key("2", "Digit2");
		await gone(DRAWER);
		await inColumn("working", ASKS);
		await click(`${BOARD} [data-chief-undo-bar] [data-chief-undo]`);
		await inColumn("yours", ASKS);

		// Accepted: the next one starts, and what waited is free.
		await click(`${await cardOf(DOES)} [data-chief-act="review"]`);
		await says(DRAWER, `Waiting on this: ${CACHE}`);
		await says(DRAWER, "38 tests passed");
		await reached(DRAWER, "accept", "return", "open");
		await click(`${DRAWER} [data-chief-accept]`);
		await inColumn("resolved", DOES);
		await inColumn("working", CACHE);
		await inOrder(LIST[1]!);
		const { tasks } = await readBoard();
		const pulled = Object.values(tasks).find(({ title }) => title === CACHE)!;
		assert.equal(pulled.pulledFromQueue, true);
		await reached(await cardOf(DOES), "undo", "card-open");
		await shot("26-kanban-after-auto-pull-dark");
		await browser.colorScheme("light");
		await shot("27-kanban-light");

		// A thread at work: told, given to the other Chief, and dragged tickets start.
		await click(`${await cardOf(WORKS[0]!)} [data-chief-card-open]`);
		await reached(DRAWER, "send", "cancel", "open", "pick='claim'");
		await browser.type(`${DRAWER} [data-chief-message]`, "Mind the night shift.");
		await click(`${DRAWER} [data-chief-send]`);
		await waits(`document.querySelector('${DRAWER} [data-chief-message]').value === ""`);
		await pick(DRAWER, "claim", shop.sessions[OUTAGES]!);
		await says(DRAWER, `With ${OUTAGES}`);
		await shot("28-kanban-thread-light");
		await closeDrawer();
		const work = await browser.box(column("working"));
		await dragTo(battery, work.x + work.width / 2, work.y + work.height / 2);
		await inColumn("working", LIST[1]!);

		// What the Chiefs know, in the same drawer.
		await click(`${BOARD} [data-chief-shelf-open="memory"]`);
		const memory = `${DRAWER} [data-chief-memory]`;
		await reached(`${memory}[data-proposed]`, "promote", "dismiss", "source");
		await click(`${memory}[data-proposed] [data-chief-promote]`);
		await waits(`document.querySelectorAll('${memory}[data-proposed]').length === 1`);
		await shot("29-kanban-memory-light");
		await click(`${DRAWER} [data-chief-shelf-tab="decision"]`);
		await click(`${DRAWER} [data-chief-add="decision"]`);
		await browser.type(`${DRAWER} [data-chief-field="question"]`, "Where do readings live?");
		await browser.type(`${DRAWER} [data-chief-field="choice"]`, "SQLite");
		await click(`${DRAWER} [data-chief-save]`);
		await says(`${DRAWER} [data-chief-decision]`, "SQLite");
		await click(`${DRAWER} [data-chief-shelf-tab="document"]`);
		await click(`${DRAWER} [data-chief-add="document"]`);
		await click(`${DRAWER} [data-chief-attach-pick="${PLAN}"]`);
		await reached(`${DRAWER} [data-chief-document]`, "detach", "document-open");
		await click(`${DRAWER} [data-chief-drawer-close]`);
		await gone(DRAWER);
		const now = await readBoard();
		assert.deepEqual([now.docs.length, now.decisions.length], [1, 1]);
		assertNoErrors();
	},
);

/** The board of an untidy project's session that leads as a Chief with nothing to do yet. */
async function openIdleBoard(): Promise<SessionId> {
	shop = await openShop(PLUGINS, DESKTOP);
	const chief = shop.sessions[GAPS]!;
	await asOwner(async (ctx) => (await board(ctx)).setMode({ session: chief, on: true }, ctx));
	await shop.page.open(at(chief));
	await openBoard();
	return chief;
}
it("moves the focus on from a deleted ticket, to the next one or its heading", { skip: BROWSER_SKIP }, async () => {
	const ownerChief = await openIdleBoard();
	const queue = (...titles: readonly string[]) =>
		asOwner(async (ctx) =>
			(await board(ctx)).queue({ ownerChief, tasks: titles.map((title) => ({ title, goal: title })) }, ctx),
		);
	await queue(CACHE, LEGEND);
	const remove = async (place: string) => {
		await click(`${place} [data-chief-delete-ticket]`);
		await click("[data-chief-delete-confirm] button:last-of-type");
	};
	const [cache, legend] = [await cardOf(CACHE), await cardOf(LEGEND)];
	await click(`${legend} [data-chief-card-open]`);
	await remove(DRAWER);
	await gone(DRAWER);
	await focused(`${cache} [data-chief-card-open]`);
	await click(`${cache} [data-chief-card-open]`);
	await remove(DRAWER);
	await gone(DRAWER);
	// A narrow board has a tab where a wide one has the column's heading.
	await focused(`${BOARD} [data-chief-tab="queued"]`);

	await queue(CACHE);
	await click("[data-chief-overview-button]");
	await unfold(inList("queued"));
	await remove(inList("queued"));
	await gone(inList("queued"));
	await focused(`${OVERVIEW} [data-chief-section="queued"] h3`);
	assertNoErrors();
});

/** Opens the ticket of `card` at a phone's size, in light: the drawer closes as the page changes its layout. */
async function ticketOnPhone(card: string, name: string, tab = "queued"): Promise<void> {
	const { browser } = shop.page;
	await browser.colorScheme("light");
	await browser.size(PHONE);
	await shows("[data-gd-phone-head]");
	await click(`${BOARD} [data-chief-tab="${tab}"]`);
	await click(`${card} [data-chief-card-open]`);
	await shot(`${name}-phone-light`);
}
/** Page script that writes over a field as typing does, in the same turn as what came before, so before any answer. */
const writeOver = (selector: string, text: string) => `(() => {
	const field = document.querySelector(${js(selector)});
	field.focus();
	field.select();
	document.execCommand("insertText", false, ${js(text)});
	return field.value;
})()`;

for (const action of ["Escape", "Start"]) {
	it(`keeps a refused draft open instead of continuing with ${action}`, { skip: BROWSER_SKIP }, async () => {
		const ownerChief = await openIdleBoard();
		const { browser } = shop.page;
		const [ticket] = await asOwner(async (ctx) =>
			(await board(ctx)).queue({ ownerChief, tasks: [{ title: CACHE, goal: CACHE, useWorktree: false }] }, ctx),
		);
		const card = await cardOf(CACHE);
		await click(`${card} [data-chief-card-open]`);
		const goal = `${DRAWER} [data-chief-edit="goal"]`;
		await still();
		await browser.type(goal, "Keep a week.");
		await asOwner(async (ctx) =>
			(await board(ctx)).setQueueOptions({ taskId: ticket!.id, title: LEGEND, goal: "Keep a month." }, ctx),
		);
		await says(card, LEGEND);
		if (action === "Escape") await browser.escape();
		else await click(`${DRAWER} [data-chief-start]`);
		await waits(
			`!document.querySelector('${goal}') || document.querySelector('${DRAWER}').innerText.includes('ticket changed')`,
		);
		assert.equal(await browser.evaluate(`document.querySelector('${goal}')?.value`), "Keep a week.");
		assert.partialDeepStrictEqual((await readBoard()).tasks[ticket!.id], {
			goal: "Keep a month.",
			workState: "queued",
		});
		await says(DRAWER, "ticket changed");
		await reached(DRAWER, "retry", "discard");
		if (action === "Escape") await shot("ticket-conflict");
		if (action === "Escape") {
			await browser.type(goal, " Archive the rest.");
			await click(`${DRAWER} [data-chief-retry]`);
			await closeDrawer();
			assert.equal((await readBoard()).tasks[ticket!.id]!.goal, "Keep a week. Archive the rest.");
			await click(`${card} [data-chief-card-open]`);
			await browser.evaluate(writeOver(goal, "Keep a day."));
			await asOwner(async (ctx) =>
				(await board(ctx)).setQueueOptions({ taskId: ticket!.id, goal: "Keep a month." }, ctx),
			);
			await browser.escape();
			await says(DRAWER, "ticket changed");
			await ticketOnPhone(card, "ticket-conflict");
			await reached(DRAWER, "retry", "discard");
		} else {
			await click(`${DRAWER} [data-chief-discard]`);
			assert.equal(await browser.evaluate(`document.querySelector('${goal}').value`), "Keep a month.");
			await browser.evaluate(writeOver(goal, "Keep a year."));
			await click(`${DRAWER} [data-chief-start]`);
			await gone(goal);
			assert.equal((await readBoard()).tasks[ticket!.id]!.goal, "Keep a year.");
		}
		assertNoErrors();
	});
}

it("keeps what is typed into a ticket while its last change still saves", { skip: BROWSER_SKIP }, async () => {
	const chief = await openIdleBoard();
	const { browser } = shop.page;
	await asOwner(async (ctx) =>
		(await board(ctx)).queue({ ownerChief: chief, tasks: [{ title: CACHE, goal: CACHE }] }, ctx),
	);
	await click(`${await cardOf(CACHE)} [data-chief-card-open]`);
	const title = `${DRAWER} [data-chief-edit="title"]`;
	await browser.evaluate(writeOver(title, "Keep seven days."));
	const typed = await browser.evaluate(
		`(document.querySelector(${js(title)}).blur(), ${writeOver(title, "Keep thirty days.")})`,
	);
	assert.equal(typed, "Keep thirty days.");
	await says(column("queued"), "Keep seven days.");
	assert.equal(taskNamed(await readBoard(), "Keep seven days.").goal, "Keep seven days.");
	assert.equal(await browser.evaluate(`document.querySelector(${js(title)}).value`), "Keep thirty days.");
	await closeDrawer();
	assert.equal(taskNamed(await readBoard(), "Keep thirty days.").goal, "Keep thirty days.");
	assertNoErrors();
});

it("keeps an unsaved ticket behind another pane, and after it starts elsewhere", { skip: BROWSER_SKIP }, async () => {
	const ownerChief = await openIdleBoard();
	const { browser } = shop.page;
	await leadWith("Pulled");
	const [ticket] = await asOwner(async (ctx) =>
		(await board(ctx)).queue({ ownerChief, tasks: [{ title: CACHE, goal: CACHE, useWorktree: false }] }, ctx),
	);
	const taskId = ticket!.id;
	const card = await cardOf(CACHE);
	await click(`${card} [data-chief-card-open]`);
	const goal = `${DRAWER} [data-chief-edit="goal"]`;
	await still();
	await browser.type(goal, "Keep a week.");
	await asOwner(async (ctx) => (await board(ctx)).setQueueOptions({ taskId, goal: "Keep a month." }, ctx));
	await click("[data-chief-overview-button]");
	await gone(BOARD);
	await openBoard();
	await says(card, "Unsaved changes");
	await gone(`${card} [data-chief-start]`);
	await click(`${card} [data-chief-card-open]`);
	await says(DRAWER, "ticket changed");
	assert.equal(await browser.evaluate(`document.querySelector(${js(goal)}).value`), "Keep a week.");

	await asOwner(async (ctx) => (await board(ctx)).startQueued({ taskId }, ctx));
	const unsaved = `${DRAWER} [data-chief-unsaved]`;
	await says(unsaved, "Keep a week.");
	await reached(unsaved, "discard");
	await shot("ticket-started-elsewhere");
	await click(`${DRAWER} [data-chief-drawer-close]`);
	await ticketOnPhone(card, "ticket-started-elsewhere", "working");
	await click(`${unsaved} [data-chief-discard]`);
	await gone(unsaved);
	assertNoErrors();
});

it(
	"shows an unsaved ticket to someone who can no longer change it, and lets them leave",
	{ skip: BROWSER_SKIP },
	async () => {
		const ownerChief = await openIdleBoard();
		const { browser, server } = shop.page;
		const ann = await person(server, { name: "Ann", in: [shop.shop], role: "editor" }, context);
		await asOwner(async (ctx) =>
			(await board(ctx)).queue({ ownerChief, tasks: [{ title: CACHE, goal: CACHE, useWorktree: false }] }, ctx),
		);
		const { token } = await server.host.root(
			async (ctx) =>
				(await ctx.get(SignIns, {})).issue(
					{ ...ann, provider: "test", subject: ann.person, label: "browser test", kind: "browser" },
					ctx,
				),
			context,
		);
		await browser.evaluate(`localStorage.setItem(${js(SIGN_IN_STORAGE)}, ${js(token)})`);
		await shop.page.open(at(ownerChief));
		await shows("[data-chief-overview-button], [data-chief-board]");
		if (!(await browser.evaluate(`document.querySelector('${BOARD}') !== null`))) await openBoard();
		const card = await cardOf(CACHE);
		await click(`${card} [data-chief-card-open]`);
		await still();
		const goal = `${DRAWER} [data-chief-edit="goal"]`;
		await browser.evaluate(writeOver(goal, "Keep a week."));
		const mayOnlyRead = () =>
			asOwner(async (ctx) => {
				const share = withTicks(await ctx.get(Workspace, { workspace: shop.shop }), "share")!;
				await share.setRole({ party: { kind: "person", person: ann.person }, role: "viewer" }, ctx);
			});
		await mayOnlyRead();
		await gone(goal);
		const unsaved = `${DRAWER} [data-chief-unsaved]`;
		await says(unsaved, "Keep a week.");
		await reached(unsaved, "discard");
		await closeDrawer();
		await ticketOnPhone(card, "ticket-no-access");
		await closeDrawer();
		await says(card, "Unsaved changes");
		await click(`${card} [data-chief-card-open]`);
		await click(`${unsaved} [data-chief-discard]`);
		await gone(unsaved);
		await closeDrawer();
		assert.equal(taskNamed(await readBoard(), CACHE).goal, CACHE);
		assertNoErrors();
	},
);

/** What the page asks of the server, changed as `localStorage` says and no longer than it was. */
const REFUSE = `const send = WebSocket.prototype.send;
WebSocket.prototype.send = function (data) {
	const frame = Array.from(new Uint8Array(data.buffer ?? data, data.byteOffset, data.byteLength), (byte) => String.fromCharCode(byte)).join("");
	const [what, state] = (localStorage.getItem("refuse") ?? "").split(" ");
	const isBoard = what === "board" && frame.includes("\x12gdezan.chief.board") && frame.includes('"thing":"');
	const isModels = what === "models" && /"agents":"(own|new)"/.test(frame);
	if (!isBoard && !isModels) return send.call(this, data);
	if (state === "loading") return;
	const id = isBoard ? "thing" : "workspace";
	const changed = state === "failed"
		? frame.replace(/"agents":"(own|new)"/, '"agents":"bad"').replace('"thing":"', '"thinx":"')
		: frame.replace(new RegExp('("' + id + '":"[^"]*)([^"])"'), (_, start, last) => start + (last === "0" ? "1" : "0") + '"');
	send.call(this, Uint8Array.from(changed, (char) => char.charCodeAt(0)));
};`;
const refuse = async (what: string) => {
	await shop.page.browser.evaluate(`localStorage.setItem("refuse", ${js(what)})`);
	await shop.page.open(await shop.page.browser.evaluate<string>("location.pathname + location.search"));
};

it("says why a phone's board and overview have nothing to show", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop(PLUGINS, PHONE);
	const { browser } = shop.page;
	await browser.colorScheme("light");
	await browser.call("Page.addScriptToEvaluateOnNewDocument", { source: REFUSE });
	const chief = shop.sessions[GAPS]!;
	await asOwner(async (ctx) => (await board(ctx)).setMode({ session: chief, on: true }, ctx));
	const PANES = [
		["overview", OVERVIEW],
		["board", BOARD],
	] as const;
	for (const [view, pane] of PANES) {
		await browser.evaluate('localStorage.removeItem("refuse")');
		await shop.page.open(at(chief));
		await openViews();
		await tapRow(addRow(view));
		await shows(pane);
		for (const [state, words] of [
			["loading", "Loading…"],
			["failed", "thing: missing"],
			["unavailable", "Not available"],
		] as const) {
			await refuse(`board ${state}`);
			await says(`${pane} [data-chief-no-board="${state}"]`, words);
			await shot(`${view}-${state}-phone-light`);
		}
	}
	await browser.evaluate('localStorage.removeItem("refuse")');
	const loose = await shop.start(shop.pi, "Loose thoughts", "here", ["Done."]);
	await shop.page.open(`/w/${shop.pi}/${loose}?app=pi.coding.app`);
	for (const [view, pane] of PANES) {
		await openViews();
		await tapRow(addRow(view));
		await says(`${pane} [data-chief-empty="no-project"]`, "Chief needs a project");
		await shot(`${view}-no-project-phone-light`);
	}
	assertNoErrors();
});

it("says why the menu and the settings have no models to choose", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop(PLUGINS, PHONE);
	const { browser } = shop.page;
	await browser.colorScheme("light");
	await browser.call("Page.addScriptToEvaluateOnNewDocument", { source: REFUSE });
	const chief = shop.sessions[GAPS]!;
	await asOwner(async (ctx) => (await board(ctx)).setMode({ session: chief, on: true }, ctx));
	const thing = await asOwner(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: shop.shop, kind: ChiefKind.name, from: "here" });
		return (await until(list.list, ({ rows }) => rows.some(({ from }) => from === null), ctx)).rows.at(-1)!.thing;
	});
	const settings = `/w/${shop.pi}/${shop.shop}/t/${thing}/settings`;
	for (const [state, message] of [
		["failed", "[data-error-line]"],
		["unavailable", "[data-things-not-available]"],
	] as const) {
		await shop.page.open(at(chief));
		await refuse(`models ${state}`);
		await click(`${IN_SESSION} [data-chief-mode]`);
		await shows(`${PANEL} ${message}`);
		await gone(`${PANEL} [data-providers-model-trigger]`);
		await reached(PANEL, "choose='off'", "choose='chief'");
		await shot(`menu-models-${state}-phone-light`);
		await shop.page.open(settings);
		await shows(message);
		await gone("[data-providers-model-trigger]");
		await shot(`settings-models-${state}-phone-light`);
	}
	assertNoErrors();
});

it("keeps the next ticket typed while the last one is still being added", { skip: BROWSER_SKIP }, async () => {
	await openIdleBoard();
	const { browser } = shop.page;
	await click(`${BOARD} [data-chief-add-ticket]`);
	const title = `${NEW} [data-chief-new-title]`;
	const goal = `${NEW} [data-chief-new-goal]`;
	await browser.type(title, CACHE);
	await browser.type(goal, "Keep seven days.");
	const next = [LEGEND, "One line a series."] as const;
	const typed = await browser.evaluate(`(
		document.querySelector(${js(`${NEW} [data-chief-new-add]`)}).click(),
		[${writeOver(title, next[0])}, ${writeOver(goal, next[1])}]
	)`);
	assert.deepEqual(typed, next);
	await says(NEW, "1 ticket added to the queue");
	assert.equal(taskNamed(await readBoard(), CACHE).goal, "Keep seven days.");
	assert.deepEqual(
		await browser.evaluate(`[${js(title)}, ${js(goal)}].map((field) => document.querySelector(field).value)`),
		next,
	);
	assertNoErrors();
});

const RAIL = "[data-gd-sessions]";
const inRail = (session: SessionId) => `${RAIL} [data-gd-session="${session}"]`;

it("nests each thread under its Chief in the sidebar, and leads back from it", { skip: BROWSER_SKIP }, async () => {
	const chief = await withChief(DESKTOP);
	const { browser } = shop.page;
	await asOwner(async (ctx) =>
		(await board(ctx)).queue({ ownerChief: chief, tasks: [{ title: CACHE, goal: CACHE }] }, ctx),
	);
	const theirs = shop.sessions[OUTAGES]!;
	const kids = `${RAIL} [data-gd-tree-children="${chief}"]`;
	const { tasks } = await readBoard();
	const threadOf = (title: string) => Object.values(tasks).find((task) => task.title === title)!.childSession!;
	await shows(kids);
	await waits(`document.querySelectorAll('${kids} [data-gd-tree-child]').length === 5`);
	assert.deepEqual(
		await browser.evaluate(
			`[...document.querySelectorAll('${kids} [data-gd-tree-child]')].map((row) => row.dataset.gdTreeChild)`,
		),
		["needs", "ready", "working", "working", "working"],
	);
	await shows(`${RAIL} [data-gd-tree-children="${theirs}"] [data-gd-session="${threadOf(THEIRS)}"]`);
	for (const session of [chief, theirs]) await shows(`${inRail(session)}[data-gd-tree-parent] [data-chief-tree] svg`);
	await says(inRail(chief), "5 open threads");
	await says(inRail(theirs), "1 open thread");
	await says(inRail(threadOf(ASKS)), QUESTION.question);
	await says(inRail(threadOf(DOES)), "4 commits · 38 tests passed");
	await shows(`${inRail(threadOf(ASKS))} [data-chief-sign="needs"][data-warm]`);
	await shows(`${inRail(threadOf(DOES))} [data-chief-sign="ready"]`);
	const noThing = async () => {
		await shows('[data-coding-item-of="place"]');
		assert.deepEqual(
			await browser.evaluate(
				`[...document.querySelectorAll('[data-coding-item-of="thing"]')].map((row) => row.innerText).filter((name) => name.includes("Chief"))`,
			),
			[],
			"no row for the project's Chief thing",
		);
	};
	await noThing();
	await still();
	await assertButtonsReached(browser, inRail(chief), ["[data-gd-tree-fold]", "[data-coding-more]"]);
	for (const title of [ASKS, DOES, WORKS[0]!])
		await assertButtonsReached(browser, inRail(threadOf(title)), ["[data-gd-archive]", "[data-coding-more]"]);

	await openOverview();
	await shot("36-tree-overview-dark");
	await openBoard();
	await says("[data-chief-board-button]", "1");
	await assertBoardFits();
	await shot("37-tree-board-dark");
	await browser.colorScheme("light");
	await shot("38-tree-board-light");
	await browser.colorScheme("dark");
	await noThing();

	await click(`${inRail(chief)} [data-gd-tree-fold]`);
	await gone(inRail(threadOf(ASKS)));
	await says(inRail(chief), "1 needs you · 1 ready · 3 working");
	await click(`${inRail(chief)} [data-gd-tree-fold]`);

	await click(`${inRail(threadOf(ASKS))} a`);
	await says("[data-chief-back]", "Back to Ship the station dashboard");
	await shows("[data-transcript-user]");
	await shot("39-thread-back-dark");
	await click("[data-chief-back]");
	await shows(`${DIGEST} [data-chief-row]`);
	await gone("[data-chief-back]");
	assert.ok((await browser.evaluate<string>("location.pathname")).includes(chief));
	assertNoErrors();
});

const SHEET = "[data-gd-views-sheet]";
const addRow = (view: string) => `${SHEET} [data-coding-add-item="gdezan.chief.${view}"]`;
const openRow = (view: string) => `${SHEET} [data-gd-view="side:gdezan.chief.${view}"]`;
/** A phone's bar has none of Chief's controls: they are in the sheet of views. */
async function openViews(): Promise<void> {
	await shows("[data-title-bar] [data-gd-views]");
	assert.equal(
		await shop.page.browser.evaluate(
			`document.querySelectorAll('[data-title-bar] :is([data-chief-back], [data-chief-overview-button], [data-chief-board-button])').length`,
		),
		0,
	);
	await tap(shop.page.browser, "[data-title-bar] [data-gd-views]");
	await shows(SHEET);
	await still();
}
/** Taps `row` of the sheet of views, which closes it. */
async function tapRow(row: string): Promise<void> {
	await tap(shop.page.browser, row);
	await gone(SHEET);
}
async function shots(name: string): Promise<void> {
	await shot(`${name}-dark`);
	await shop.page.browser.colorScheme("light");
	await shot(`${name}-light`);
	await shop.page.browser.colorScheme("dark");
}

it("shows the board a column at a time on a phone", { skip: BROWSER_SKIP }, async () => {
	const chief = await withChief(PHONE, "Ship the station dashboard before the spring tides come in");
	const { browser } = shop.page;
	await asOwner(async (ctx) => {
		const own = await board(ctx);
		const [first, second] = await own.queue(
			{
				ownerChief: chief,
				tasks: [CACHE, LEGEND].map((title) => ({ title, goal: title, priority: "high" as const })),
			},
			ctx,
		);
		await own.setQueueOptions({ taskId: second!.id, dependsOn: first!.id }, ctx);
	});
	const { childSession } = taskNamed(await readBoard(), ASKS);
	const back = `${SHEET} [data-gd-view-actions] [data-chief-back]`;
	for (const { width, height } of [{ width: 320, height: 568 }, PHONE]) {
		await browser.size({ width, height, phone: true });
		await shop.page.open(at(childSession!));
		await shows("[data-transcript-user]");
		await shows("[data-gd-phone-head] [data-gd-next]");
		await shots(`39-phone-thread-${width}`);
		await openViews();
		await says(back, "Back to Ship the station dashboard");
		await assertButtonsReached(browser, `${SHEET} [data-gd-view-actions]`, ["[data-chief-back]"]);
		const row = await browser.box(back);
		assert.ok(row.height >= 44 && row.width >= (await browser.box(`${SHEET} [data-gd-view]`)).width - 1);
		await shots(`40-phone-thread-back-${width}`);
		await tapRow(back);
		await shows(inDigest("needs_you"));
		assert.ok((await browser.evaluate<string>("location.pathname")).includes(chief));
		await openViews();
		await says(addRow("overview"), "2 for you");
		await says(addRow("board"), "2 queued");
		await assertButtonsReached(browser, `${SHEET} [data-coding-add-menu]`, [
			'[data-coding-add-item="gdezan.chief.overview"]',
			'[data-coding-add-item="gdezan.chief.board"]',
		]);
		await shots(`41-phone-views-add-${width}`);
		await tapRow(addRow("board"));
		await shows(BOARD);
		await openViews();
		await says(openRow("board"), "2 queued");
		await says(addRow("overview"), "2 for you");
		await assertButtonsReached(browser, `${SHEET} li:has(> [data-gd-view="side:gdezan.chief.board"])`, [
			'[data-gd-view="side:gdezan.chief.board"]',
			'[data-gd-view-close="side:gdezan.chief.board"]',
		]);
		await shots(`42-phone-views-open-${width}`);
		// Close it for the next width, or return to it to work on tickets.
		await tapRow(width === 320 ? `${SHEET} [data-gd-view-close="side:gdezan.chief.board"]` : openRow("board"));
	}
	await reached(await cardOf(CACHE), "card-open", "up", "down", "start");
	await reached(await cardOf(LEGEND), "card-open", "up", "down");
	await assertBoardFits();
	await shot("30-phone-kanban-dark");
	for (const name of ["working", "yours", "resolved", "queued"]) {
		await click(`${BOARD} [data-chief-tab="${name}"]`);
		assert.deepEqual(await columnsShown(), [name]);
		await shot(`31-phone-kanban-${name}-dark`);
	}
	await click(`${BOARD} [data-chief-tab="yours"]`);
	await reached(await cardOf(ASKS), "card-open", "act");
	await click(`${await cardOf(ASKS)} [data-chief-act]`);
	await reached(DRAWER, "option='1'", "option='2'", "in-words", "open", "drawer-close");
	await shot("32-phone-kanban-inspector-dark");
	await click(`${DRAWER} [data-chief-drawer-close]`);
	await click(`${BOARD} [data-chief-add-ticket]`);
	await reached(NEW, "new-worktree", "new-orchestrate", "new-add");
	await browser.colorScheme("light");
	await shot("33-phone-kanban-add-light");
	assertNoErrors();
});

const LEAD = `${PANEL} [data-chief-role="lead"]`;
/** Gives `role` the model of `provider` in the open menu. */
async function choose(role: string, provider: string): Promise<void> {
	const { browser } = shop.page;
	await click(`${PANEL} [data-chief-role="${role}"] [data-providers-model-trigger]`);
	await browser.type("[data-providers-search]", provider);
	await waits(`document.querySelectorAll('[data-providers-models] [data-providers-model]').length === 2`);
	await click('[data-providers-models] [data-providers-model="faux-thinking"]');
	await gone("[data-providers-models]");
}
const mode = (place: string, wanted: string) => shows(`${place} [data-chief-mode="${wanted}"]`);

it("chooses the mode and its models in one menu, before a session and in one", { skip: BROWSER_SKIP }, async () => {
	const chief = await withChief(DESKTOP);
	const { browser } = shop.page;
	const picked = () => asOwner(async (ctx) => (await board(ctx)).board.value);
	await click(`${IN_SESSION} [data-chief-mode]`);
	await shows(`${PANEL} [data-chief-thread]`);
	assert.equal(await browser.evaluate(`document.querySelectorAll('${PANEL} [data-chief-role]').length`), 5);
	assert.equal(
		await browser.evaluate("document.querySelectorAll('[data-orchestrate]').length"),
		0,
		"one button for both",
	);
	await shot("9-menu-chief-dark");
	await choose("lead", "Busy");
	await waits(`document.querySelector('${PANEL} [data-chief-save-default]').disabled === false`);
	assert.equal((await picked()).chiefs[chief]!.childLeadModel?.model, "faux-thinking");
	await click(`${PANEL} [data-chief-reset]`);
	await waits(`document.querySelector('${PANEL} [data-chief-reset]').disabled`);
	assert.equal((await picked()).chiefs[chief]!.childLeadModel, null);
	await choose("lead", "Busy");
	await click(`${PANEL} [data-chief-save-default]`);
	await says(`${PANEL} [data-chief-save-default]`, "Saved as default");
	const saved = await picked();
	assert.deepEqual([saved.childLeadModel?.model, saved.chiefs[chief]!.childLeadModel], ["faux-thinking", null]);

	await click(`${PANEL} [data-chief-choose="orchestrate"]`);
	await mode(IN_SESSION, "orchestrate");
	await says(`${PANEL} [data-chief-keep-running]`, "4 child threads keep running; new launches paused");
	// Out of reach as it folds, and gone once it has.
	assert.equal(await browser.evaluate(`document.querySelector('${LEAD}')?.closest("[inert]") !== null`), true);
	await choose("worker", "Busy");
	await shot("10-menu-orchestrate-dark");
	await click(`${PANEL} [data-chief-reset]`);
	await waits(`document.querySelector('${PANEL} [data-chief-reset]').disabled`);
	await click(`${PANEL} [data-chief-choose="off"]`);
	await mode(IN_SESSION, "off");
	await browser.escape();
	await shows('[data-chief-marker="off"]');
	assert.equal(Object.values((await picked()).tasks).filter(({ workState }) => workState === "working").length, 4);

	const thing = await asOwner(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: shop.shop, kind: ChiefKind.name, from: "here" });
		return (await until(things.list, ({ rows }) => rows.some(({ from }) => from === null), ctx)).rows.at(-1)!.thing;
	});
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/t/${thing}/settings`);
	await shows('[data-chief-role="lead"]');
	await shot("11-settings-dark");
	await click("[data-chief-reset]");
	await gone("[data-chief-reset]");
	assert.equal((await picked()).childLeadModel, null);

	await shop.page.open(`/w/${shop.pi}/${shop.shop}?app=pi.coding.app`);
	await mode(START, "off");
	await still();
	await click(`${START} [data-chief-mode]`);
	await click(`${PANEL} [data-chief-choose="chief"]`);
	await mode(START, "chief");
	await choose("lead", "Asker");
	await shot("12-start-dark");
	await browser.escape();
	await browser.type(PROMPT, "Plan the release.");
	await click("[data-composer-send]");
	await mode(IN_SESSION, "chief");
	await shows('[data-chief-marker="on"]');
	const started = await waitFor(() => browser.evaluate<string>("location.pathname.split('/')[4] ?? ''"), Boolean);
	const { chiefs } = await picked();
	assert.deepEqual(
		[chiefs[started as SessionId]?.on, chiefs[started as SessionId]?.childLeadModel?.model],
		[true, "faux-thinking"],
	);
	assertNoErrors();
});

it("fits a phone, in the chat, the menu and the overview", { skip: BROWSER_SKIP }, async () => {
	const chief = await withChief(PHONE);
	await reached(inDigest("needs_you"), "act");
	await reached(inDigest("ready"), "act");
	await shot("13-phone-digest-dark");
	await click(`${inDigest("needs_you")} [data-chief-act]`);
	await reached(inDigest("needs_you"), "option='1'", "option='2'", "in-words", "open", "close");
	await click(`${IN_SESSION} [data-chief-mode]`);
	await shows(`${PANEL} [data-chief-thread]`);
	await shot("14-phone-menu-dark");
	await shop.page.browser.escape();
	await gone(PANEL);
	await openViews();
	await says(addRow("overview"), "2 for you");
	await tapRow(addRow("overview"));
	await shows(inList("needs_you"));
	await openViews();
	await says(openRow("overview"), "2 for you");
	await assertButtonsReached(shop.page.browser, `${SHEET} li:has(> [data-gd-view="side:gdezan.chief.overview"])`, [
		'[data-gd-view="side:gdezan.chief.overview"]',
		'[data-gd-view-close="side:gdezan.chief.overview"]',
	]);
	await shots("43-phone-views-overview");
	await tapRow(openRow("overview"));
	await says(`${OVERVIEW} [data-chief-waiting]`, "2 for you");
	await shot("15-phone-overview-dark");
	for (const [state, ...buttons] of [
		["needs_you", "submit", "in-words", "open"],
		["ready", "accept", "return", "open"],
		["working", "send", "cancel", "open"],
	] as const) {
		await unfold(inList(state));
		await reached(inList(state), ...buttons);
	}
	await unfold(`${OVERVIEW} [data-chief-shelf="memory"]`);
	await reached(`${OVERVIEW} [data-chief-memory][data-proposed]`, "promote", "dismiss", "source");
	await shop.page.browser.colorScheme("light");
	await shot("16-phone-memory-light");
	await click(`${OVERVIEW} [data-chief-shelf="memory"] [data-chief-add]`);
	const topic = `document.querySelector('${OVERVIEW} [data-chief-field="topic"]')`;
	await waits(`${topic} !== null`);
	assert.equal(await shop.page.browser.evaluate(`${topic}.labels[0].textContent`), "Topic");
	await shot("memory-form-phone-light");
	await shop.page.open(at(chief));
	await shows(inDigest("needs_you"));
	await shot("17-phone-digest-light");
	assertNoErrors();
});

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => unknown): Promise<T> {
	for (;;) {
		const value = await read();
		if (done(value)) return value;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}
