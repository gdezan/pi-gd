// Chief's page in an untidy project, on a real server: threads run, and the test reports in their place.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	PHONE,
	SHOTS,
	testModelProvider,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { GAPS, openShop, type Shop } from "../../../test/shop.ts";
import { type Board, ChiefKind, type Ticket } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [
	PLUGIN,
	...["orchestrate", "gd-ui", "subagent-threads", "gd-git", "text-generator"].map((name) => join(PLUGIN, "..", name)),
];
const js = JSON.stringify;

const ASKS = "Pick the export format";
const DOES = "Keep readings while offline";
const LATER = "Draw the station map";
const LAST = "Import the old archive";
const FIRST_WORDS = "Get the export out this week.";

const PAGE = "[data-chief-page]";
const FIRST = `${PAGE} [data-chief-first]`;
const TALK = `${PAGE} main`;
const SIDE = `${PAGE} [data-chief-side]`;
const DIVIDER = `${PAGE} [role="separator"][aria-label="Resize tickets"]`;

type Call = Ctx<PiRoamPrincipal>;

let shop: Shop;
afterEach(() => shop?.close());

const waits = (expression: string) => shop.page.browser.wait(expression);
const shows = (selector: string) => waits(`document.querySelector(${js(selector)}) !== null`);
const gone = (selector: string) => waits(`document.querySelector(${js(selector)}) === null`);
const says = (selector: string, words: string) =>
	waits(`document.querySelector(${js(selector)})?.innerText.includes(${js(words)})`);
/** A spinner never ends, so only what does is waited for. */
const still = () =>
	waits(
		"document.getAnimations().every((each) => each.playState !== 'running' || each.effect.getTiming().iterations === Infinity)",
	);
async function click(selector: string): Promise<void> {
	await shows(selector);
	await still();
	await shop.page.browser.click(selector);
}
const pressEscape = () =>
	shop.page.browser.call("Input.dispatchKeyEvent", {
		type: "keyDown",
		key: "Escape",
		code: "Escape",
		windowsVirtualKeyCode: 27,
	});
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

/** The nearest Chief as `ctx`'s caller holds it: Pi's, until the project has its own. */
async function nearest(workspace: WorkspaceId, ctx: Call) {
	const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "" });
	const { rows } = await until(things.list, (now) => now.rows.length > 0, within("Chief", ctx));
	const thing = idOf(ChiefKind, rows.at(-1)!)!;
	return { thing, held: withTicks(await ctx.get(ChiefKind.contract, { workspace, thing }), "edit")! };
}
type Held = Awaited<ReturnType<typeof nearest>>["held"];
const asOwner = <T>(run: (chief: Held, ctx: Call) => Promise<T>, at: WorkspaceId = shop.shop) =>
	shop.page.server.host.root(async (ctx) => run((await nearest(at, ctx)).held, ctx), context, {
		principal: shop.page.as,
	});
const asAgent = <T>(session: SessionId, run: (chief: Held, ctx: Call) => Promise<T>) =>
	shop.page.server.host.root(async (ctx) => run((await nearest(session, ctx)).held, ctx), context, {
		principal: { kind: "worker", session },
	});
const report = (ticket: Ticket, said: Omit<Parameters<Held["report"]>[0], "taskId" | "attemptId">) =>
	asAgent(ticket.childSession!, (chief, ctx) =>
		chief.report({ taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id, ...said }, ctx),
	);
const boardWhen = (test: (board: Board) => boolean) =>
	asOwner(async (chief, ctx) => (await until(chief.project, test, within("the board", ctx)))!);
const titled = (board: Board, title: string) => Object.values(board.tasks).find((ticket) => ticket.title === title);

const SPLIT = "I split this in tickets.";
const PLAN = `${SPLIT}\n\n- Import\n- Export\n\nThe plan is in \`PLAN.md\`.`;

/** Opens the page of a project that never used Chief, on models that follow a script. */
async function openFirst(
	viewport: Viewport,
	{ chiefs = [PLAN], threads = ["Fine."] }: Partial<Record<"chiefs" | "threads", readonly string[]>> = {},
): Promise<string> {
	shop = await openShop(PLUGINS, viewport);
	const model = async (name: string, script: readonly string[]): Promise<ModelChoice> => ({
		provider: await testModelProvider(
			shop.page.server,
			{ workspace: shop.pi, by: shop.page.as, name, script },
			context,
		),
		model: ids.model("faux-1"),
		thinking: "off",
	});
	const chief = await model("Chief's", chiefs);
	const quiet = await model("Threads'", threads);
	await asOwner(
		(shared, ctx) =>
			shared.setRules({ chiefModel: chief, levels: { light: quiet, standard: quiet, heavy: quiet } }, ctx),
		shop.pi,
	);
	const { thing } = await shop.page.server.host.root((ctx) => nearest(shop.shop, ctx), context, {
		principal: shop.page.as,
	});
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/${shop.sessions[GAPS]}?app=pi.coding.app`);
	await shows("[data-coding-session] [role=textbox]");
	// Pi's own address change, without a reload, so that Back has a session to lead to.
	await shop.page.browser.evaluate(
		`history.pushState(null, "", "/w/${shop.pi}/${shop.shop}/t/${thing}?app=pi.coding.app"), dispatchEvent(new PopStateEvent("popstate"))`,
	);
	await shows(`${FIRST} [role=textbox]`);
	return thing;
}

async function sendFirst(answer = SPLIT): Promise<void> {
	await shop.page.browser.type(`${FIRST} [role=textbox]`, FIRST_WORDS);
	await click(`${FIRST} [data-composer-send]`);
	await says(TALK, answer);
}

const git = (cwd: string, ...args: readonly string[]) =>
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

/** Commits as the ticket's thread, reports that, and passes it as Chief. */
async function finish({ id }: Ticket, outcome: string): Promise<void> {
	const { tasks, chief } = await boardWhen((now) => now.tasks[id]!.workState === "working");
	const folder = tasks[id]!.worktreePath!;
	writeFileSync(join(folder, "offline.ts"), `${outcome}\n`);
	git(folder, "add", ".");
	git(folder, "commit", "-qm", outcome);
	const commit = git(folder, "rev-parse", "HEAD");
	await report(tasks[id]!, {
		status: "done",
		outcome,
		notVerified: "Not tried on a slow connection.",
		testsPassed: 38,
		commit,
		checks: [{ command: "npm test", passed: true }],
	});
	await says(rowOf(tasks[id]!), "Chief reviews it");
	await asAgent(chief.session!, (held, ctx) => held.review({ taskId: id, commit, pass: true }, ctx));
}

/** A Chief with a ticket that asks, one ready for review and two in the queue. */
async function withTickets(viewport: Viewport): Promise<{ readonly asks: Ticket; readonly does: Ticket }> {
	await openFirst(viewport);
	// What is merged is pushed to the branch the shop's origin has checked out.
	git(git(shop.folder, "remote", "get-url", "origin"), "config", "receive.denyCurrentBranch", "ignore");
	await sendFirst();
	await asOwner(async (chief, ctx) => {
		await chief.setRules({ threads: 2 }, ctx);
		const tickets = [ASKS, DOES, LATER, LAST].map((title) => ({
			title,
			goal: `${title}, for every station.`,
			useWorktree: title === DOES,
		}));
		await chief.add({ tickets }, ctx);
	});
	const board = await boardWhen((now) =>
		[ASKS, DOES].every((title) => titled(now, title)?.workState === "working" && titled(now, title)!.childSession),
	);
	const [asks, does] = [titled(board, ASKS)!, titled(board, DOES)!];
	await asOwner((chief, ctx) => chief.setRules({ start: "hand" }, ctx));
	await report(asks, {
		status: "needs_decision",
		outcome: "Two formats fit.",
		question: "Which format should the export use?",
		options: [{ label: "CSV", detail: "Opens everywhere" }, { label: "Parquet" }],
		recommendedOption: "CSV",
	});
	await finish(does, "Readings stay available offline for seven days.");
	await waits(
		`document.querySelectorAll(${js(`${SIDE} [data-chief-section="for-you"] [data-chief-ticket]`)}).length === 2`,
	);
	return { asks, does };
}

const rowOf = (ticket: Ticket) => `${SIDE} [data-chief-ticket="${ticket.id}"]`;
/** Opens a row in the column, whichever way the pointer comes. */
const unfold = async (row: string) => {
	await click(`${row} [data-chief-unfold]`);
	await shows(`${row}[data-open]`);
};

it(
	"starts with the first message, keeps the board in a new conversation, and leads back",
	{ skip: BROWSER_SKIP },
	async () => {
		const pis = await openFirst(DESKTOP);
		const { browser } = shop.page;
		await gone(`${PAGE} [data-chief-knows]`);
		await shot("1-first-dark");
		writeFileSync(join(shop.folder, "PLAN.md"), "# The plan\n");
		await sendFirst();
		await waits(`!location.pathname.includes(${js(pis)})`);
		await says(TALK, FIRST_WORDS);
		const board = await boardWhen(({ chief }) => chief.session !== null);
		const first = board.chief.session!;
		assert.equal(
			await browser.evaluate(
				`getComputedStyle(document.querySelector(${js(`${TALK} ul:has(> li)`)})).listStyleType`,
			),
			"disc",
			"an answer's list keeps its bullets",
		);

		// A file named in the conversation opens over the page, and closing it leads back.
		await click(`${TALK} [data-mention-open="pi.files.file"]`);
		await says('[data-chief-drawer="view"]', "The plan");
		await pressEscape();
		await gone("[data-chief-drawer]");
		await waits(`document.querySelector(${js(TALK)}).contains(document.activeElement)`);

		await click(`${PAGE} [data-chief-pop="fresh"]`);
		await click("[data-chief-fresh]");
		await shows(`${PAGE} [data-chief-anew] [role=textbox]`);
		await waits(`!document.querySelector(${js(TALK)}).innerText.includes(${js(FIRST_WORDS)})`);
		assert.deepEqual(
			(await boardWhen(({ chief }) => chief.session === null)).chief.past.map(({ session }) => session),
			[first],
		);

		await browser.evaluate("document.activeElement.blur()");
		await pressEscape();
		await gone(PAGE);
		await waits(`location.pathname.endsWith(${js(shop.sessions[GAPS])})`);
		assertNoErrors();
	},
);

it(
	"keeps keyboard focus while recording and replacing decisions and linking documents",
	{ skip: BROWSER_SKIP },
	async () => {
		await openFirst(DESKTOP);
		const { browser } = shop.page;
		await shop.page.server.host.root(async (ctx) => {
			const by = { kind: "person", person: shop.page.as.person } as const;
			await makeThing(
				await ctx.get(Things, {}),
				DocumentKind,
				{ workspace: shop.shop, name: "Release plan", input: {}, by },
				ctx,
			);
		}, context);
		await sendFirst();
		const focus = (selector: string) => waits(`document.activeElement.matches(${js(selector)})`);
		const opener = "[data-chief-knows]";
		await click(opener);
		const decisions = '[data-chief-choice="decisions"]';
		const documents = '[data-chief-choice="documents"]';
		await focus(decisions);
		await still();
		await assertButtonsReached(browser, '[data-chief-drawer="knowledge"]', [
			decisions,
			documents,
			"[data-chief-add]",
		]);
		const fill = async (fields: Readonly<Record<string, string>>) => {
			for (const [name, words] of Object.entries(fields))
				await browser.type(`[data-chief-form] [data-chief-field="${name}"]`, words);
			await click("[data-chief-save]");
			await gone("[data-chief-form]");
			await focus("[data-chief-shelf] [data-chief-head]");
		};
		await click('[data-chief-add="decision"]');
		await focus('[data-chief-field="question"]');
		await fill({ question: "Where do readings live?", choice: "JSON files", reason: "Simple." });
		await assertButtonsReached(browser, "[data-chief-decision]", ["[data-chief-replace]"]);
		await click("[data-chief-replace]");
		await fill({ choice: "SQLite", reason: "One file to back up." });
		await says("[data-chief-decision]", "SQLite");
		await click("[data-chief-superseded]");
		await says("[data-superseded]", "JSON files");
		await shot("decisions-dark");
		await click(decisions);
		for (const type of ["keyDown", "keyUp"] as const)
			await browser.call("Input.dispatchKeyEvent", { type, key: "ArrowRight", windowsVirtualKeyCode: 39 });
		await focus(documents);
		await browser.enter();
		await click('[data-chief-add="document"]');
		await focus("[data-chief-form]");
		await click('[data-chief-attach-pick="Release plan"]');
		await focus("[data-chief-shelf] [data-chief-head]");
		await assertButtonsReached(browser, "[data-chief-document]", [
			"[data-chief-document-open]",
			"[data-chief-detach]",
		]);
		await browser.colorScheme("light");
		await shot("documents-light");
		await click("[data-chief-detach]");
		await gone("[data-chief-document]");
		await focus("[data-chief-shelf] [data-chief-head]");
		await pressEscape();
		await focus(opener);
		assertNoErrors();
	},
);

/** The transcript's rows a person can see, by their words. */
const ROWS = `[...document.querySelectorAll('[data-row-key]')]
	.filter((row) => row.offsetHeight > 0)
	.map((row) => row.innerText.replace(/\\s+/g, " ").trim())`;

it(
	"leaves out a check-in where all is well, and shows one where something is wrong",
	{ skip: BROWSER_SKIP },
	async () => {
		const checks = (find: string, minutes: number, last = "") =>
			callAnswer("codemode", {
				code: `const board = tools.gdezan.chief.board;
				const { tickets: [{ id }] } = await board.${find};
				await board.check_in({ taskId: id, minutes: ${minutes} });
				${last}`,
			});
		const problem = "The import hangs on its first file.";
		await openFirst(DESKTOP, {
			chiefs: [
				checks(`queue({ tickets: [{ title: ${js(LAST)}, goal: "Every year of it.", useWorktree: false }] })`, 0.1),
				"It is at work.",
				callAnswer("bash", { command: "sleep 1" }),
				checks("overview({})", 0.2, "await board.all_well({});"),
				callAnswer("bash", { command: "echo stuck" }),
				problem,
			],
			threads: [callAnswer("bash", { command: "sleep 100" }), "Late."],
		});
		const { browser } = shop.page;
		await sendFirst("It is at work.");
		await waits("document.querySelector('[data-composer-stop]') === null");
		const rows = () => browser.evaluate<readonly string[]>(ROWS);
		const before = await rows();
		const checkIns = (count: number) =>
			waits(`document.querySelectorAll('[data-chief-hidden="check"]').length === ${count}`);
		await browser.evaluate(`void (window.seen = 0, (function look() {
		window.seen = Math.max(window.seen, ${ROWS}.length);
		window.looking = requestAnimationFrame(look);
	})())`);
		await checkIns(1);
		await waits(`document.querySelectorAll('[data-transcript-shown$="__all_well"]').length === 1`);
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		assert.equal(
			await browser.evaluate("cancelAnimationFrame(window.looking), window.seen"),
			before.length,
			"nothing of a quiet check-in shows, not even for a moment",
		);
		await shot("7-check-in-quiet-dark");

		await says(TALK, problem);
		await checkIns(2);
		const after = await rows();
		assert.equal(after.length, before.length + 2, "its work and its answer");
		assert.ok(!after.some((row) => row.includes("Checkpoint:")), "never the news itself");
		await shot("8-check-in-wrong-dark");
		await shop.page.open(await browser.evaluate<string>("location.pathname + location.search"));
		await says(TALK, problem);
		await checkIns(2);
		assert.deepEqual((await rows()).length, after.length, "after a reload too");
		assertNoErrors();
	},
);

it("answers, reviews, edits until a thread starts, and overrides a rule", { skip: BROWSER_SKIP }, async () => {
	const { asks, does } = await withTickets(DESKTOP);
	const { browser } = shop.page;
	await shot("2-tickets-dark");
	const board = await boardWhen(() => true);
	const later = titled(board, LATER)!;

	// The same question wherever it is asked.
	const card = `[data-chief-ask="${asks.id}"]`;
	await click(`${rowOf(asks)} [data-chief-unfold]`);
	await click(`${card} [data-chief-option="1"]`);
	await shows(`${SIDE} [data-chief-section="working"] [data-chief-ticket="${asks.id}"]`);
	assert.equal(titled(await boardWhen(() => true), ASKS)?.decisionAnswer?.choice, "CSV");

	// What wakes Chief to look at a thread is not for the person.
	await asAgent(board.chief.session!, (chief, ctx) => chief.checkIn({ taskId: asks.id, minutes: 0.01 }, ctx));
	const check = `[data-chief-hidden="check"]`;
	await shows(check);
	assert.equal(
		await browser.evaluate(`document.querySelector(${js(check)}).closest("[data-row-key]").offsetHeight`),
		0,
	);

	await click(`${rowOf(does)} [data-chief-unfold]`);
	await says(`[data-chief-ask="${does.id}"]`, "Not tried on a slow connection.");
	await click(`[data-chief-ask="${does.id}"] [data-chief-return]`);
	await browser.type(`[data-chief-ask="${does.id}"] [data-chief-words]`, "Try it on a slow connection.");
	await click(`[data-chief-ask="${does.id}"] [data-chief-return-send]`);
	await finish(does, "Readings stay available on a slow connection too.");
	await click(`[data-chief-ask="${does.id}"] [data-chief-accept]`);
	const receipt = `${SIDE} [data-chief-shipped="${does.id}"]`;
	await says(receipt, "Merged");
	await click(`${receipt} button`);
	await says('[data-chief-popup="receipt"]', "Accepted by");
	await shot("3-receipt-dark");
	await click("[data-chief-take-back]");
	await click("[data-chief-take-back-confirm] button:last-of-type");
	await says(receipt, "Taken back");
	await pressEscape();

	const row = rowOf(later);
	await unfold(row);
	await click(`${row} [data-chief-write]`);
	await click(`${row} [data-chief-edit="title"]`);
	await browser.evaluate("document.activeElement.setSelectionRange(999, 999)");
	await browser.call("Input.insertText", { text: ", by hour" });
	await click(`${row} [data-chief-pop="level"]`);
	await click('[data-chief-popup="level"] [data-chief-choice="heavy"]');
	await boardWhen(
		(now) => now.tasks[later.id]!.title === `${LATER}, by hour` && now.tasks[later.id]!.level === "heavy",
	);
	await pressEscape();
	await gone('[data-chief-popup="level"]');
	await click(`${row} [data-chief-start]`);
	await shows(`${row} [data-chief-fixed]`);
	await gone(`${row} [data-chief-pop="level"]`);

	await click("[data-chief-rules-open]");
	await click('[data-chief-radios="ship"] [data-chief-choice="merge"]');
	await boardWhen(({ rules }) => rules.ship === "merge");
	await click('[data-chief-rules] [data-chief-radios="ship"] ~ [data-chief-only-here] [data-chief-use-shared]');
	await boardWhen(({ rules }) => rules.ship === undefined);
	await shot("4-rules-dark");
	await pressEscape();
	await gone("[data-chief-drawer]");
	assert.equal(
		await browser.evaluate("document.activeElement.matches('[data-chief-rules-open]')"),
		true,
		"the focus is back on what opened the rules",
	);
	assertNoErrors();
});

it("shows the conversation or the tickets on a phone", { skip: BROWSER_SKIP }, async () => {
	const { asks } = await withTickets(PHONE);
	const { browser } = shop.page;
	const hidden = (selector: string) => browser.evaluate(`document.querySelector(${js(selector)}).offsetHeight === 0`);
	assert.equal(await hidden(SIDE), true);
	await gone(DIVIDER);
	await assertButtonsReached(browser, `${PAGE} header`, [
		'[data-chief-tab="tickets"]',
		"[data-chief-knows]",
		'[data-chief-pop="fresh"]',
		"[data-chief-rules-open]",
		"[data-chief-back]",
	]);
	await tap(browser, '[data-chief-tab="tickets"]');
	await waits(`document.querySelector(${js(TALK)}).offsetHeight === 0`);
	await shot("5-tickets-phone-dark");

	const later = rowOf(titled(await boardWhen(() => true), LATER)!);
	await tap(browser, `${later} [data-chief-unfold]`);
	await shows(`${later}[data-open]`);
	await still();
	await assertButtonsReached(browser, later, [
		"[data-chief-start]",
		"[data-chief-write]",
		"[data-chief-down]",
		"[data-chief-delete-ticket]",
	]);
	assert.deepEqual(
		await browser.evaluate(
			`(({ x, width }) => [x, width])(document.querySelector(${js(PAGE)}).getBoundingClientRect())`,
		),
		[0, PHONE.width],
		"the page keeps the screen's width",
	);
	await tap(browser, `${later} [data-chief-down]`);
	await boardWhen((now) => titled(now, LATER)!.queueOrder! > titled(now, LAST)!.queueOrder!);

	await tap(browser, `${rowOf(asks)} [data-chief-unfold]`);
	await shows(`[data-chief-ask="${asks.id}"] [data-chief-option="1"]`);
	const edges = () =>
		browser.evaluate<readonly number[]>(`(() => {
			const box = (selector) => document.querySelector(selector).getBoundingClientRect();
			return [box(${js(`${PAGE} header`)}).bottom, box(${js(`${TALK} [data-chief-ask="${asks.id}"]`)}).top];
		})()`);
	await waits(`document.activeElement.closest(${js(`[data-chief-ask="${asks.id}"]`)}) !== null`);
	const [head, card] = await edges();
	assert.ok(card! >= head! && card! < head! + 40, `the card starts at ${card}, below the header's ${head}`);
	await browser.colorScheme("light");
	await shot("6-question-phone-light");

	await tap(browser, "[data-chief-rules-open]");
	await shows('[data-chief-drawer="rules"]');
	await browser.back();
	await gone("[data-chief-drawer]");
	await shows(PAGE);
	await tap(browser, "[data-chief-back]");
	await gone(PAGE);
	assertNoErrors();
});

it(
	"resizes the ticket column with the pointer and keyboard and keeps it behind a side view",
	{ skip: BROWSER_SKIP },
	async () => {
		await openFirst(DESKTOP);
		const { browser } = shop.page;
		writeFileSync(join(shop.folder, "PLAN.md"), "# The plan\n");
		await sendFirst();
		const row = `${SIDE} [data-chief-ticket]`;
		await asOwner(async (chief, ctx) => {
			await chief.setRules({ start: "hand" }, ctx);
			await chief.add(
				{
					tickets: ["Keep readings while the weather station is offline", LATER, LAST].map((title) => ({
						title,
						goal: `${title}, for every station.`,
					})),
				},
				ctx,
			);
		});
		await unfold(row);
		const handle = `document.querySelector(${js(DIVIDER)})`;
		const read = () =>
			browser.evaluate<{ min: number; max: number; width: number; talk: number }>(`(() => {
				const grip = ${handle};
				const side = document.querySelector(${js(SIDE)});
				const talk = document.querySelector(${js(TALK)});
				if (grip.getAttribute('aria-controls') !== side.id || grip.ariaOrientation !== 'vertical' || grip.tabIndex !== 0 ||
					Number(grip.ariaValueNow) !== side.offsetWidth || grip.ariaValueText !== side.offsetWidth + ' pixels' ||
					side.offsetWidth + talk.offsetWidth !== side.parentElement.clientWidth) throw Error('Wrong ticket size or separator semantics');
				return { min: Number(grip.ariaValueMin), max: Number(grip.ariaValueMax), width: side.offsetWidth, talk: talk.offsetWidth };
			})()`);
		const key = async (key: string, windowsVirtualKeyCode: number) => {
			for (const type of ["keyDown", "keyUp"])
				await browser.call("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
			return (await read()).width;
		};
		const drag = async (dx: number) => {
			const { x, y } = await browser.evaluate<{ x: number; y: number }>(
				`(({x,y,width,height})=>({x:x+width/2,y:y+height/2}))(${handle}.getBoundingClientRect())`,
			);
			await browser.call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1 });
			await browser.call("Input.dispatchMouseEvent", {
				type: "mouseMoved",
				x: x + dx,
				y,
				button: "left",
				buttons: 1,
			});
			const live = await read();
			await browser.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y, button: "left" });
			assert.deepEqual(await read(), live);
			return live.width;
		};

		const { width, min, max } = await read();
		assert.ok(min < width && width <= 348 && max > 348);
		assert.equal(await drag(-16), width + 16);
		assert.equal(await drag(16), width);
		await browser.evaluate(`${handle}.focus()`);
		assert.equal(await key("ArrowLeft", 37), width + 16);
		assert.equal(await key("ArrowRight", 39), width);
		assert.equal(await key("Home", 36), min);
		assert.equal(
			await browser.evaluate(
				`${handle}.matches(':focus-visible') && getComputedStyle(${handle}).outlineStyle !== 'none'`,
			),
			true,
		);
		await shot("split-narrow-dark");
		await assertButtonsReached(browser, row, [
			"[data-chief-start]",
			"[data-chief-write]",
			"[data-chief-down]",
			"[data-chief-delete-ticket]",
		]);
		assert.equal(await key("End", 35), max);
		assert.equal(await drag(max), min);
		assert.equal(await drag(-max), max);
		await browser.colorScheme("light");
		await shot("split-wide-light");
		await click(`${TALK} [data-mention-open="pi.files.file"]`);
		await says('[data-chief-drawer="view"]', "The plan");
		await shot("split-file-light");
		await pressEscape();
		await gone("[data-chief-drawer]");
		assert.equal((await read()).width, max);
		await browser.size({ ...DESKTOP, width: 940 });
		await waits(`Number(${handle}.ariaValueMax) < ${max}`);
		const smaller = await read();
		assert.equal(smaller.width, smaller.max);
		assert.ok(smaller.talk >= 256 && smaller.width >= min);
		await shot("split-resized-light");
		await browser.size(PHONE);
		await gone(DIVIDER);
		await tap(browser, '[data-chief-tab="tickets"]');
		await waits(`document.querySelector(${js(SIDE)})?.offsetWidth === ${PHONE.width}`);
		await tap(browser, '[data-chief-tab="talk"]');
		await waits(`document.querySelector(${js(TALK)})?.offsetWidth === ${PHONE.width}`);
		await browser.size(DESKTOP);
		await shows(DIVIDER);
		await waits(`Number(${handle}.ariaValueNow) === ${max}`);
		assertNoErrors();
	},
);
