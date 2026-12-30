// Chief's page in an untidy project, on a real server: threads run, and the test reports in their place.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	SIGN_IN_STORAGE,
	sleep,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type WidgetId, WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { AgentConversation, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	person as newPerson,
	PHONE,
	ROOT_CONVERSATION,
	SHOTS,
	testModelProvider,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { DESK_OFF, DESK_RUNS, Desk } from "../../../test/desk/contract.ts";
import { assertButtonsReached, press, tap, tapInGear } from "../../../test/pointer.ts";
import { GAPS, holdRequests, openShop, type Shop, STORAGE } from "../../../test/shop.ts";
import { trackReceived } from "../../../test/traffic.ts";
import { GdUiKind, type LookChange } from "../../gd-ui/contract.ts";
import { prototypePage } from "../../orchestrate/prototype-page.ts";
import { type Board, ChiefKind, type DesignVerdict, type Ticket } from "../contract.ts";
import { approvedRounds } from "../design-rounds.ts";
import { CHANGE_OPTIONS } from "../fidelity.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [
	PLUGIN,
	...["tickets", "orchestrate", "gd-ui", "subagent-threads", "gd-git", "text-generator"].map((name) =>
		join(PLUGIN, "..", name),
	),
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
const BAR = "[data-title-bar]";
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
/** Until an element has stood at one place for half a second, whatever scrolls it. */
const rests = (selector: string) =>
	waits(`(() => {
		const top = document.querySelector(${js(selector)}).getBoundingClientRect().top;
		if (window.rested?.top !== top) window.rested = { top, since: performance.now() };
		return performance.now() - window.rested.since > 500;
	})()`);
async function click(selector: string): Promise<void> {
	await shows(selector);
	await still();
	await shop.page.browser.click(selector);
}
/** Shows the tickets or the conversation from a finger's ⋯. */
async function turnTickets(): Promise<void> {
	const { browser } = shop.page;
	await tap(browser, "[data-chief-more]");
	await browser.settled("[data-chief-menu]");
	await tap(browser, "[data-chief-turn-tickets]");
	await gone("[data-chief-menu]");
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

const modelFor = async (name: string, script: readonly string[]): Promise<ModelChoice> => ({
	provider: await testModelProvider(shop.page.server, { workspace: shop.pi, by: shop.page.as, name, script }, context),
	model: ids.model("faux-1"),
	thinking: "off",
});

/** Opens the page of a project that never used Chief, on models that follow a script. */
async function openFirst(
	viewport: Viewport,
	{
		chiefs = [PLAN],
		threads = ["Fine."],
	}: {
		chiefs?: readonly string[] | (() => Promise<readonly string[]>);
		threads?: readonly string[];
	} = {},
): Promise<string> {
	shop = await openShop(PLUGINS, viewport);
	const chief = await modelFor("Chief's", typeof chiefs === "function" ? await chiefs() : chiefs);
	const quiet = await modelFor("Threads'", threads);
	await asOwner(
		(shared, ctx) =>
			shared.setRules({ chiefModel: chief, models: { lead: quiet, worker: quiet, reviewer: quiet } }, ctx),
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

const turnLook = (change: LookChange) =>
	shop.page.server.host.root(async (ctx) => {
		const { list } = await ctx.get(ThingsList, { workspace: shop.pi, kind: GdUiKind.name, from: "" });
		const [row] = (await until(list, ({ rows }) => rows.length > 0, within("gd-ui", ctx))).rows;
		const look = await ctx.get(GdUiKind.contract, { workspace: shop.pi, thing: idOf(GdUiKind, row!)! });
		await withTicks(look, "edit")!.change(change, ctx);
	}, context);

async function sendFirst(answer = SPLIT): Promise<void> {
	await shop.page.browser.type(`${FIRST} [role=textbox]`, FIRST_WORDS);
	await click(`${FIRST} [data-composer-send]`);
	await says(TALK, answer);
}

const git = (cwd: string, ...args: readonly string[]) =>
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

const MEDIA = join(PLUGIN, "test", "media");
/** What a thread took of its work, put in the folder it works in. */
const takePictures = (folder: string) => {
	for (const { name } of readdirSync(MEDIA, { withFileTypes: true }).filter((each) => each.isFile()))
		copyFileSync(join(MEDIA, name), join(folder, name));
};

type Said = Omit<Parameters<typeof report>[1], "status" | "outcome">;

/** Commits as the ticket's thread, reports that, and passes it as Chief, also as what its approved design shows. */
async function finish({ id }: Ticket, outcome: string, said: Said = {}): Promise<void> {
	const { tasks, chief } = await boardWhen((now) => now.tasks[id]!.workState === "working");
	const folder = tasks[id]!.worktreePath!;
	writeFileSync(join(folder, "offline.ts"), `${outcome}\n`);
	takePictures(folder);
	git(folder, "add", ".");
	git(folder, "commit", "-qm", outcome);
	const commit = git(folder, "rev-parse", "HEAD");
	await report(tasks[id]!, {
		status: "done",
		outcome,
		notVerified: "Not tried on a slow connection.",
		testsPassed: 38,
		commit,
		checks: [{ command: "npm test", result: "passed" }],
		...said,
	});
	await says(rowOf(tasks[id]!), "Chief reviews it");
	const { revision = null } = (await boardWhen((now) => now.tasks[id]!.workState === "ready")).tasks[id]!
		.latestReport!;
	const designs = approvedRounds(tasks[id]!).map((round) => ({ round: round.id, ...COLUMNS_ALIKE }));
	await asAgent(chief.session!, (held, ctx) =>
		held.review({ taskId: id, revision, commit, pass: true, designs }, ctx),
	);
}

/** A view of the list in columns beside its design, with one of them pressed. */
const COLUMNS_VIEW = {
	caption: "The list says which decisions it shows",
	path: "columns-built-pressed.png",
	design: {
		path: "columns-design-pressed.png",
		width: 390,
		height: 480,
		state: "Replaced is shown",
		steps: "Press Replaced",
	},
};
const COLUMNS_ALIKE = {
	sizes: { result: "matches", note: "390 × 480" },
	states: { result: "matches", note: "Nothing chosen, and Replaced" },
	interactions: { result: "matches", note: "Press Replaced" },
} as const;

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
			// Chief reads simple work itself, so nothing here waits for a thread's own reviewer.
			slot: "worker" as const,
			...(title === LATER ? { design: { first: true, why: "The map could be a page or a panel." } } : {}),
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
	await says(rowOf(asks), "Chief looks at its question");
	await gone(`${SIDE} [data-chief-section="for-you"]`);
	await leftToPerson(asks);
	await finish(does, "Readings stay available offline for seven days.");
	await waits(
		`document.querySelectorAll(${js(`${SIDE} [data-chief-section="for-you"] [data-chief-ticket]`)}).length === 2`,
	);
	return { asks, does };
}

/** Chief brings the ticket's newest question to the person. */
const leftToPerson = async ({ id }: Ticket, technical = false) => {
	const { chief, tasks } = await boardWhen(() => true);
	const questionId = tasks[id]!.questions.at(-1)!.id;
	await asAgent(chief.session!, (held, ctx) => held.askPerson({ taskId: id, questionId, technical }, ctx));
};
const rowOf = (ticket: Ticket) => `${SIDE} [data-chief-ticket="${ticket.id}"]`;
/** Opens a row in the column, whichever way the pointer comes. */
const unfold = async (row: string) => {
	await click(`${row} [data-chief-unfold]`);
	await shows(`${row}[data-open]`);
};

it(
	"shows a deployment at work beside full places, and what the next one waits for",
	{ skip: BROWSER_SKIP },
	async () => {
		await openFirst(DESKTOP);
		await sendFirst();
		const [ONE, TWO] = ["Deploy the export", "Deploy the offline readings"];
		await asOwner((chief, ctx) => chief.setRules({ threads: 2 }, ctx));
		const add = (...tickets: Parameters<Held["add"]>[0]["tickets"]) =>
			asOwner((chief, ctx) => chief.add({ tickets: tickets.map((each) => ({ ...each, useWorktree: false })) }, ctx));
		const [merged] = await add({ title: LAST, goal: LAST });
		await boardWhen((now) => titled(now, LAST)?.workState === "working");
		await asOwner((chief, ctx) => chief.resolve({ taskId: merged!.id, reason: "Merged." }, ctx));
		await boardWhen((now) => titled(now, LAST)?.execution === "archived");
		const works = { deploy: "artemis", dependsOn: merged!.id };
		await add(
			{ title: ASKS, goal: ASKS },
			{ title: DOES, goal: DOES },
			{ title: LATER, goal: LATER },
			{ title: ONE, goal: "Put the export live on the pier's computer.", ...works },
			{ title: TWO, goal: "Put the offline readings live on the pier's computer.", ...works },
		);
		const board = await boardWhen((now) =>
			[ASKS, DOES, ONE].every((title) => titled(now, title)?.workState === "working"),
		);
		const [one, two] = [titled(board, ONE)!, titled(board, TWO)!];
		await says(rowOf(one), "Deployment to artemis");
		await says(rowOf(two), `Waits until this deployment is done: ${ONE}`);
		await says(rowOf(titled(board, LATER)!), "Up next");
		await unfold(rowOf(two));
		await says(rowOf(two), "One runs at a time.");
		const refusesNothing = async () =>
			assert.equal(
				await shop.page.browser.evaluate(
					`document.querySelector(${js(`${rowOf(two)} [data-chief-start]`)}) === null && document.querySelector(${js(`${rowOf(two)} [data-chief-setup]`)}).innerText.includes("Prototyping") === false`,
				),
				true,
				"nothing is offered that a deployment refuses",
			);
		await refusesNothing();
		await shot("deployments-dark");
		await assertButtonsReached(shop.page.browser, rowOf(two), ["[data-chief-hold]", "[data-chief-expedite]"]);
		await asOwner((chief, ctx) => chief.setTicket({ taskId: two.id, holdQueue: true }, ctx));
		await says(`${rowOf(two)} [data-chief-hold]`, "Release");
		await says(rowOf(two), `Waits until this deployment is done: ${ONE}`);
		await refusesNothing();
		assertNoErrors();
	},
);

it(
	"starts with the first message, keeps the board in a new conversation, and leads back",
	{ skip: BROWSER_SKIP },
	async () => {
		const pis = await openFirst(DESKTOP);
		const { browser } = shop.page;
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
			threads: [callAnswer("bash", { command: "tail -f /dev/null" }), "Late."],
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
	assert.equal(titled(await boardWhen(() => true), ASKS)?.questions[0]?.answer?.choice, "CSV");

	// What wakes Chief to look at a thread is not for the person.
	await asAgent(board.chief.session!, (chief, ctx) => chief.checkIn({ taskId: asks.id, minutes: 0.01 }, ctx));
	const check = `[data-chief-hidden="check"]`;
	await shows(check);
	assert.equal(
		await browser.evaluate(`document.querySelector(${js(check)}).closest("[data-row-key]").offsetHeight`),
		0,
	);

	await click(`${rowOf(does)} [data-chief-unfold]`);
	await says(`[data-chief-ask="${does.id}"]`, "Not everything was checked");
	await middle(`[data-chief-ask="${does.id}"] [data-chief-details] > summary`);
	await click(`[data-chief-ask="${does.id}"] [data-chief-details] > summary`);
	await says(`[data-chief-ask="${does.id}"]`, "Not tried on a slow connection.");
	await middle(`[data-chief-ask="${does.id}"] [data-chief-return]`);
	await click(`[data-chief-ask="${does.id}"] [data-chief-return]`);
	await browser.type(`[data-chief-ask="${does.id}"] [data-chief-words]`, "Try it on a slow connection.");
	await middle(`[data-chief-ask="${does.id}"] [data-chief-return-send]`);
	await click(`[data-chief-ask="${does.id}"] [data-chief-return-send]`);
	await finish(does, "Readings stay available on a slow connection too.");
	await middle(`[data-chief-ask="${does.id}"] [data-chief-accept]`);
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
	await shot("9-ticket-queued-dark");
	await click(`${row} [data-chief-write]`);
	await click(`${row} [data-chief-edit="title"]`);
	await browser.evaluate("document.activeElement.setSelectionRange(999, 999)");
	await browser.call("Input.insertText", { text: ", by hour" });
	await click(`${row} [data-chief-pop="slot"]`);
	await click('[data-chief-popup="slot"] [data-chief-choice="worker"]');
	await boardWhen(
		(now) => now.tasks[later.id]!.title === `${LATER}, by hour` && now.tasks[later.id]!.slot === "worker",
	);
	await pressEscape();
	await gone('[data-chief-popup="slot"]');
	await click(`${row} [data-chief-pop="mode"]`);
	await click('[data-chief-popup="mode"] [data-chief-choice="relay"]');
	await boardWhen((now) => now.tasks[later.id]!.mode === "relay");
	await shot("9-ticket-mode-dark");
	await pressEscape();
	await gone('[data-chief-popup="mode"]');
	await says(`${row} [data-chief-setup]`, "in relay");
	await says(`${row} [data-chief-setup]`, "It explores the design first: The map could be a page or a panel.");
	await says(`${row} [data-chief-unfold]`, "Design first");
	await click(`${row} [data-chief-pop="design"]`);
	await shot("9-ticket-design-dark");
	await click('[data-chief-popup="design"] [data-chief-choice="settled"]');
	await boardWhen((now) => js(now.tasks[later.id]!.design) === js({ first: false, why: "", asked: true }));
	await pressEscape();
	await gone('[data-chief-popup="design"]');
	await says(`${row} [data-chief-setup]`, "It goes straight to work.");
	await click(`${row} [data-chief-start]`);
	await shows(`${row} [data-chief-fixed]`);
	await gone(`${row} [data-chief-pop="slot"]`);

	await click("[data-chief-rules-open]");
	await click('[data-chief-radios="ship"] [data-chief-choice="merge"]');
	await boardWhen(({ rules }) => rules.ship === "merge");
	await click('[data-chief-rules] [data-chief-radios="ship"] ~ [data-chief-only-here] [data-chief-use-shared]');
	await boardWhen(({ rules }) => rules.ship === undefined);
	await assertButtonsReached(browser, "[data-chief-rules] [data-orchestrate-presets]", [
		'[data-orchestrate-preset="Tiered"]',
		"[data-orchestrate-preset-save]",
	]);
	await browser.click("[data-orchestrate-preset-save]");
	await browser.type("[data-orchestrate-preset-name]", "Station fleet");
	await browser.enter();
	const FLEET = '[data-orchestrate-preset="Station fleet"]';
	await shows(`${FLEET}[aria-pressed="true"]`);
	await click(FLEET);
	await boardWhen(({ rules }) => Object.keys(rules.models ?? {}).length === 3);
	await says('[data-chief-rule="lead"]', "Only here");
	await bothThemes("4-rules");
	await click('[data-chief-rule="lead"] [data-chief-use-shared]');
	await boardWhen(({ rules }) => rules.models?.lead === undefined && rules.models?.worker !== undefined);
	await pressEscape();
	await gone("[data-chief-drawer]");
	assert.equal(
		await browser.evaluate("document.activeElement.matches('[data-chief-rules-open]')"),
		true,
		"the focus is back on what opened the rules",
	);
	assertNoErrors();
});

for (const viewport of [DESKTOP, PHONE]) {
	const device = viewport === DESKTOP ? "desktop" : "phone";
	it(
		`sets the design rules of the project and of one ticket, and takes them back, on ${device}`,
		{ skip: BROWSER_SKIP },
		async () => {
			await openFirst(viewport);
			const { browser } = shop.page;
			const touch = viewport === PHONE;
			await sendFirst();
			const add = { title: LATER, goal: LATER, design: { first: false, why: "" } };
			await asOwner((chief, ctx) =>
				chief.setRules({ start: "hand" }, ctx).then(() => chief.add({ tickets: [add] }, ctx)),
			);
			const later = titled(await boardWhen((now) => titled(now, LATER) !== undefined), LATER)!;
			const press = async (selector: string) => {
				await middle(selector);
				await (touch ? tap(browser, selector) : click(selector));
			};
			const row = rowOf(later);
			const said = `${row} [data-chief-design-rules]`;
			const opens = async () => {
				if (touch) await turnTickets();
				await press(`${row} [data-chief-unfold]`);
				await shows(said);
			};
			const reload = () =>
				browser.evaluate<string>("location.pathname + location.search").then((at) => shop.page.open(at));
			const picks = async (name: string, choice: string, shotAs?: string) => {
				await press(`${row} [data-chief-pop="design-${name}"]`);
				const popup = `[data-chief-popup="design-${name}"]`;
				await press(`${popup} [data-chief-choice="${choice}"]`);
				if (shotAs !== undefined) await shot(`${shotAs}-${device}-dark`);
				await pressEscape();
				await gone(popup);
			};

			await opens();
			await says(said, "Prototyping is automatic with 3 alternatives and you choose.");
			await picks("when", "ui", "design-rules-when");
			await says(`${row} [data-chief-setup]`, "It explores the design first");
			await picks("variants", "4");
			await picks("approver", "chief", "design-rules-approver");
			await boardWhen(
				({ tasks }) => js(tasks[later.id]!.designRules) === js({ when: "ui", variants: 4, approver: "chief" }),
			);
			await reload();
			await opens();
			await says(said, "Prototyping is for every UI change with 4 alternatives and Chief chooses.");
			await rests(row);
			await shot(`design-rules-own-${device}-dark`);
			for (const name of ["when", "variants", "approver"]) await picks(name, "");
			await boardWhen(({ tasks }) => tasks[later.id]!.designRules === undefined);
			await reload();
			await opens();
			await says(said, "Prototyping is automatic with 3 alternatives and you choose.");

			await asOwner((chief, ctx) =>
				chief.setRules({ designRules: { when: "never", variants: 2, approver: "major" } }, ctx),
			);
			await says(said, "Prototyping is off with 2 alternatives and you choose, as the change is major.");
			await asOwner((chief, ctx) =>
				chief.setRules({ designRules: { when: null, variants: null, approver: null } }, ctx),
			);
			if (touch) return assertNoErrors();

			await click("[data-chief-rules-open]");
			await press('[data-chief-radios="design-when"] [data-chief-choice="asked"]');
			await press('[data-chief-segments="design-variants"] [data-chief-choice="5"]');
			await press('[data-chief-radios="design-approver"] [data-chief-choice="major"]');
			await boardWhen(
				({ rules: { designRules: now } }) =>
					now?.when === "asked" && now.variants === 5 && now.approver === "major",
			);
			await middle('[data-chief-segments="design-variants"]');
			await bothThemes("design-rules-project");
			await reload();
			if (!(await browser.evaluate<boolean>("document.querySelector('[data-chief-rules]') !== null")))
				await click("[data-chief-rules-open]");
			await shows('[data-chief-radios="design-when"] [data-chief-choice="asked"] input:checked');
			await shows('[data-chief-radios="design-approver"] [data-chief-choice="major"] input:checked');
			for (const group of ['radios="design-when"', 'segments="design-variants"', 'radios="design-approver"'])
				await press(`[data-chief-${group}] + [data-chief-only-here] [data-chief-use-shared]`);
			await boardWhen(({ rules }) => rules.designRules === undefined);
			await shows('[data-chief-radios="design-when"] [data-chief-choice="auto"] input:checked');
			assertNoErrors();
		},
	);
}

for (const [name, viewport] of [
	["desktop", DESKTOP],
	["phone", PHONE],
] as const)
	it(`expedites a queued ticket on a ${name}`, { skip: BROWSER_SKIP }, async () => {
		await withTickets(viewport);
		const { browser } = shop.page;
		const press = name === "phone" ? (selector: string) => tap(browser, selector) : click;
		if (name === "phone") await turnTickets();
		const LABEL = "Remove the sidebar label";
		await asOwner((chief, ctx) =>
			chief.add({ tickets: [{ title: LABEL, goal: "The sidebar no longer says Beta." }] }, ctx),
		);
		const label = titled(await boardWhen((now) => titled(now, LABEL) !== undefined), LABEL)!;
		const row = rowOf(label);
		await shows(row);
		await press(`${row} [data-chief-unfold]`);
		await shows(`${row}[data-open]`);
		await still();
		await browser.evaluate(`document.querySelector(${js(row)}).scrollIntoView({ block: "end" })`);
		await shot(`21-expedite-${name}-before`);
		await assertButtonsReached(browser, row, [
			"[data-chief-start]",
			"[data-chief-hold]",
			"[data-chief-expedite]",
			"[data-chief-write]",
			"[data-chief-up]",
			"[data-chief-delete-ticket]",
		]);
		await press(`${row} [data-chief-expedite]`);
		await waits(
			`document.querySelector(${js(`${SIDE} [data-chief-section="queued"] [data-chief-ticket]`)}).dataset.chiefTicket === ${js(label.id)}`,
		);
		await gone(`${row} [data-chief-expedite]`);
		await waits(`document.activeElement.matches(${js(`${row} [data-chief-unfold]`)})`);
		assert.equal(
			(await boardWhen(() => true)).tasks[label.id]!.workState,
			"queued",
			"the person starts tickets here",
		);
		await shot(`21-expedite-${name}-after`);
		assertNoErrors();
	});

for (const [name, viewport] of [
	["desktop", DESKTOP],
	["phone", PHONE],
] as const)
	it(`has a ticket wait on several others on a ${name}`, { skip: BROWSER_SKIP }, async () => {
		await withTickets(viewport);
		const { browser } = shop.page;
		const press = name === "phone" ? (selector: string) => tap(browser, selector) : click;
		if (name === "phone") await turnTickets();
		const SITE = "Publish the station site";
		const goal = "Everyone can open the map and the archive.";
		const queued = await boardWhen(() => true);
		const [map, archive] = [titled(queued, LATER)!.id, titled(queued, LAST)!.id];
		await asOwner((chief, ctx) => chief.add({ tickets: [{ title: SITE, goal, dependsOn: map }] }, ctx));
		const site = titled(await boardWhen((now) => titled(now, SITE) !== undefined), SITE)!;
		const row = rowOf(site);
		const popup = '[data-chief-popup="depends-on"]';
		const opens = async () => {
			await middle(`${row} [data-chief-pop="depends-on"]`);
			await press(`${row} [data-chief-pop="depends-on"]`);
			await browser.settled(popup);
		};
		const closes = async () => {
			await pressEscape();
			await gone(popup);
		};
		await shows(row);
		await press(`${row} [data-chief-unfold]`);
		await shows(`${row}[data-open]`);
		await says(`${row} [data-chief-setup]`, `It waits on ${LATER}.`);
		await gone(`${row} [data-chief-start]`);

		await opens();
		await press(`${popup} [data-chief-choice="${archive}"]`);
		await shows(`${popup} [data-chief-choice="${archive}"] input:checked`);
		await shot(`22-waits-${name}-several`);
		assert.deepEqual((await boardWhen(() => true)).tasks[site.id]!.dependsOn, [map], "saved once it is closed");
		await closes();
		await boardWhen(({ tasks }) => js(tasks[site.id]!.dependsOn) === js([map, archive]));
		await says(`${row} [data-chief-setup]`, "It waits on 2 other tickets.");
		await says(row, `Waits on: ${LATER} and 1 more`);
		await middle(`${row} [data-chief-pop="depends-on"]`);
		await shot(`22-waits-${name}-row-several`);

		await asOwner((chief, ctx) => chief.cancel({ taskId: map }, ctx));
		await says(row, `Can't start: ${LATER} was cancelled. Waits on 1 more`);
		await middle(`${row} [data-chief-pop="depends-on"]`);
		await shot(`22-waits-${name}-row-cancelled`);
		await opens();
		await says(popup, "Cancelled. Take it off");
		await shot(`22-waits-${name}-cancelled`);
		await press(`${popup} [data-chief-choice="${map}"]`);
		await press(`${popup} [data-chief-choice="${archive}"]`);
		await closes();
		await boardWhen(({ tasks }) => tasks[site.id]!.dependsOn === undefined);
		await says(`${row} [data-chief-setup]`, "It waits on no other ticket.");
		await shows(`${row} [data-chief-start]`);

		await shot(`22-waits-${name}-no-claims`);
		await asOwner(async (chief, ctx) => {
			await chief.setTicket({ taskId: archive, claims: ["Archive: stored format"] }, ctx);
			await chief.setTicket({ taskId: site.id, claims: ["archive stored format"] }, ctx);
		});
		await says(`${row} [data-chief-setup]`, `It waits on ${LAST}.`);
		await says(`${row} [data-chief-brief]`, "Changes alone");
		await shot(`22-waits-${name}-claims`);
		assertNoErrors();
	});

it("shows Chief only at the project heading alongside project documents", { skip: BROWSER_SKIP }, async () => {
	await openFirst(PHONE);
	await sendFirst();
	const { browser, server, as } = shop.page;
	await server.host.root(async (ctx) => {
		const { list } = await ctx.get(ThingsList, { workspace: shop.pi, kind: GdUiKind.name, from: "" });
		const [row] = (await until(list, ({ rows }) => rows.length > 0, within("gd-ui", ctx))).rows;
		const look = await ctx.get(GdUiKind.contract, { workspace: shop.pi, thing: idOf(GdUiKind, row!)! });
		await withTicks(look, "edit")!.change({ things: true }, ctx);
		const by = { kind: "person", person: as.person } as const;
		await makeThing(
			await ctx.get(Things, {}),
			DocumentKind,
			{ workspace: shop.shop, name: "Release plan", input: {}, by },
			ctx,
		);
	}, context);
	await tap(browser, "[data-coding-rail-open]");
	await browser.settled("[data-coding-drawer]");
	await tapInGear(browser, '[data-coding-things-switch="none"]');
	const project = `[data-gd-project="${shop.shop}"]`;
	const chief = `${project} [data-gd-sticks] a[data-coding-row]`;
	await shows(`${chief}[data-active]`);
	await says(project, "Release plan");
	await shot("project-heading-phone");
	assert.deepEqual(
		await browser.evaluate(
			`[...document.querySelectorAll('${project} [data-coding-item-of=thing] [data-coding-row-name]')].map(row => row.textContent)`,
		),
		["Release plan", "Tickets"],
	);
	await tap(browser, chief);
	await gone("[data-coding-drawer]:not([data-ending-style])");
	await says(TALK, FIRST_WORDS);
});

it("shows the conversation or the tickets on a phone", { skip: BROWSER_SKIP }, async () => {
	const { asks } = await withTickets(PHONE);
	const { browser } = shop.page;
	const hidden = (selector: string) => browser.evaluate(`document.querySelector(${js(selector)}).offsetHeight === 0`);
	assert.equal(await hidden(SIDE), true);
	await gone(DIVIDER);
	await assertButtonsReached(browser, BAR, [
		"[data-coding-rail-open]",
		"[data-gd-phone-title] button",
		"[data-chief-more]",
	]);
	await gone(`${PAGE} > header`);
	await tap(browser, "[data-chief-more]");
	await shows("[data-chief-menu]");
	await still();
	await shot("5-menu-phone-dark");
	await tap(browser, '[data-chief-pop="fresh"]');
	await shows("[data-chief-fresh-sheet] [data-chief-kept]");
	await still();
	await shot("5-fresh-phone-dark");
	await browser.back();
	await gone("[data-chief-fresh-sheet]");
	await turnTickets();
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
			return [box(${js(BAR)}).bottom, box(${js(`${TALK} [data-chief-ask="${asks.id}"]`)}).top];
		})()`);
	await waits(`document.activeElement.closest(${js(`[data-chief-ask="${asks.id}"]`)}) !== null`);
	// The transcript follows its end, and would pull the card back some frames after the focus arrived.
	await rests(`${TALK} [data-chief-ask="${asks.id}"]`);
	const [head, card] = await edges();
	assert.ok(card! >= head! && card! < head! + 40, `the card starts at ${card}, below the header's ${head}`);
	await browser.colorScheme("light");
	await shot("6-question-phone-light");

	await tap(browser, "[data-chief-more]");
	await tap(browser, "[data-chief-rules-open]");
	await shows('[data-chief-drawer="rules"]');
	await still();
	await assertButtonsReached(browser, "[data-chief-rules] [data-orchestrate-presets]", [
		'[data-orchestrate-preset="DeepSeek"]',
		"[data-orchestrate-preset-save]",
	]);
	await shot("10-rules-phone-light");
	await browser.back();
	await gone("[data-chief-drawer]");
	await shows(PAGE);
	await tap(browser, "[data-coding-rail-open]");
	await listShown();
	assertNoErrors();
});

const OUTLINE = "[data-coding-drawer] [data-chief-outline]";
const outlined = ({ id }: Ticket) => `${OUTLINE} [data-chief-ticket="${id}"]`;
const listShown = () => shop.page.browser.settled("[data-coding-drawer]");
const listGone = () => gone("[data-coding-drawer]:not([data-ending-style])");
const outlineTitles = () =>
	shop.page.browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll(${js(`${OUTLINE} [data-chief-unfold] > strong, ${OUTLINE} [data-chief-shelf]`)})].map((each) => each.textContent)`,
	);

it("works the tickets from a phone's list of sessions", { skip: BROWSER_SKIP }, async () => {
	const { asks, does } = await withTickets(PHONE);
	const { browser } = shop.page;
	const touch = (selector: string) => tap(browser, selector);
	await touch("[data-coding-rail-open]");
	await shows(outlined(asks));
	await listShown();
	assert.deepEqual(await outlineTitles(), [ASKS, DOES]);
	await shot("11-outline-dark");
	// The pill counts the tickets too, and opens them one after another.
	const pill = "[data-coding-drawer] [data-gd-need-you]";
	await shows(`${pill}[data-gd-need-you="3"]`);
	await touch(pill);
	await listGone();
	await says("[data-gd-phone-title]", STORAGE);
	await touch("[data-coding-rail-open]");
	await listShown();
	await touch(pill);
	await shows(`${outlined(asks)}[data-open]`);
	await touch(pill);
	await shows(`${outlined(does)}[data-open]`);
	await still();
	await touch(`${outlined(does)} [data-chief-unfold]`);
	await shows(`${outlined(does)}:not([data-open])`);
	await still();

	/** The title, its machine and the time, in that order and on one line, as on a session's row. */
	const assertLine = async (ticket: Ticket) => {
		const [title, badge, time] = await browser.evaluate<{ left: number; right: number; middle: number }[]>(`(() => {
			const row = document.querySelector(${js(outlined(ticket))});
			const words = document.createRange();
			words.selectNodeContents(row.querySelector("[data-chief-unfold] > strong"));
			const time = row.querySelector("[data-chief-unfold] > strong + span");
			return [words, row.querySelector("[data-gd-hosts]"), time].map((each) => {
				const { left, right, top, height } = each.getClientRects()[0];
				return { left, right, middle: top + height / 2 };
			});
		})()`);
		assert.ok(title!.right <= badge!.left && badge!.right <= time!.left, js([title, badge, time]));
		assert.ok(time!.left - badge!.right < 12, "the machine stands before the row's end");
		for (const { middle } of [badge!, time!])
			assert.ok(Math.abs(middle - title!.middle) <= 1, js([title, badge, time]));
	};
	await assertLine(asks);
	const heading = `[data-coding-drawer] [data-gd-project="${shop.shop}"] [data-gd-sticks]`;
	await assertButtonsReached(browser, heading, ["[data-gd-fold]", "[data-gd-new-in]"]);

	// One is open at a time: a question, then a review.
	await touch(`${outlined(asks)} [data-chief-unfold]`);
	await shows(`${outlined(asks)}[data-open]`);
	await still();
	await assertButtonsReached(browser, outlined(asks), [
		'[data-chief-option="1"]',
		"[data-chief-in-words]",
		"[data-chief-open]",
	]);
	await assertLine(asks);
	await shot("12-outline-question");
	await touch(`${outlined(does)} [data-chief-unfold]`);
	await shows(`${outlined(does)}[data-open]`);
	await gone(`${outlined(asks)}[data-open]`);
	await still();
	await assertButtonsReached(browser, outlined(does), [
		"[data-chief-accept]",
		"[data-chief-return]",
		"[data-chief-open]",
	]);
	await shot("13-outline-review");

	await touch(`${outlined(does)} [data-chief-return]`);
	await browser.type(`${outlined(does)} [data-chief-words]`, "Say how long it keeps them.");
	assert.equal(
		await browser.evaluate(
			`parseFloat(getComputedStyle(document.querySelector(${js(`${outlined(does)} [data-chief-words]`)})).fontSize) >= 16`,
		),
		true,
		"a phone does not zoom in on the field",
	);
	await touch(`${outlined(does)} [data-chief-return-cancel]`);

	// A ticket that folds with no motion leaves the page as well.
	const foldsAway = async (how: string) => {
		await shows(`${outlined(does)}[data-open] [data-chief-accept]`);
		await touch(`${outlined(does)} [data-chief-unfold]`);
		await shows(`${outlined(does)}:not([data-open])`);
		await still();
		assert.equal(
			await browser.evaluate(`document.querySelector(${js(`${outlined(does)} [data-chief-accept]`)}) === null`),
			true,
			how,
		);
	};
	const reduced = (value: string) =>
		browser.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
	await reduced("reduce");
	await foldsAway("with reduced motion");
	await reduced("no-preference");
	const pieces = await browser.evaluate<string>("document.documentElement.dataset.gdUi");
	const wear = (names: string) => browser.evaluate(`document.documentElement.dataset.gdUi = ${js(names)}`);
	await wear(pieces.replace(/\bmotion\b/, ""));
	await touch(`${outlined(does)} [data-chief-unfold]`);
	await foldsAway("with the motion piece off");
	await wear(pieces);

	// An answer can be taken back, and the question is then still open.
	await touch(`${outlined(asks)} [data-chief-unfold]`);
	await still();
	await touch(`${outlined(asks)} [data-chief-option="1"]`);
	await boardWhen(({ tasks }) => tasks[asks.id]!.questions[0]?.answer?.choice === "CSV");
	await shows(`${OUTLINE} [data-chief-undo]`);
	await still();
	await shot("15-outline-undo");
	await touch(`${OUTLINE} [data-chief-undo]`);
	await boardWhen(({ tasks }) => tasks[asks.id]!.workState === "needs_you");
	await touch(`${outlined(asks)}[data-open] [data-chief-option="2"]`);
	await boardWhen(({ tasks }) => tasks[asks.id]!.workState === "working");
	const branch = `${OUTLINE} [data-gd-thread][data-gd-session="${asks.childSession}"]`;
	await shows(branch);

	await touch(`${outlined(does)} [data-chief-unfold]`);
	await still();
	await touch(`${outlined(does)} [data-chief-accept]`);
	await boardWhen(({ tasks }) => tasks[does.id]!.workState === "resolved");
	await gone(outlined(does));
	assert.deepEqual(await outlineTitles(), []);
	await still();
	await shot("16-outline-running");

	await touch(`${branch} [data-coding-row]`);
	await listGone();
	await waits(`location.pathname.includes(${js(asks.childSession)})`);
	await browser.back();
	await listShown();
	await shows(branch);
	await touch(`${heading} [data-coding-row]`);
	await listGone();
	await shows(PAGE);
	await turnTickets();
	await says(SIDE, LATER);
	await shows(`${SIDE} [data-chief-shipped="${does.id}"]`);
	await touch("[data-coding-rail-open]");
	await listShown();
	await shows(branch);
	await browser.colorScheme("light");
	await shot("17-outline-light");
	assertNoErrors();
});

it(
	"keeps the session, the draft, the folds and a ticket's words as a phone unfolds",
	{ skip: BROWSER_SKIP },
	async () => {
		const { does } = await withTickets(PHONE);
		const { browser } = shop.page;
		const touch = (selector: string) => tap(browser, selector);
		const size = (width: number, height: number) => browser.size({ ...PHONE, width, height });
		await size(816, 616);
		await shows(`[data-coding-sidebar] [data-gd-sticks] [data-coding-row="${shop.shop}"][data-active]`);
		await assertButtonsReached(browser, `${PAGE} header`, ["[data-gd-phone-title] button", "[data-chief-more]"]);
		assert.deepEqual(
			await browser.evaluate(
				`[...document.querySelectorAll(${js(`${PAGE} header button`)})].filter((each) => each.checkVisibility() && Math.min(each.offsetWidth, each.offsetHeight) < 40).map((each) => each.ariaLabel || each.textContent)`,
			),
			[],
			"a finger's buttons beside the list",
		);
		await turnLook({ activity: false });
		await shows(`${PAGE} [data-chief-back]`);
		await turnLook({ activity: true });
		await shows(`${PAGE} [data-gd-phone-title]`);
		await touch(`[data-coding-sidebar] [data-gd-session="${shop.sessions[GAPS]}"] [data-coding-row]`);
		await gone(PAGE);
		await size(416, 657);
		const DRAFT = "Keep the units in the header.";
		await browser.type("[data-composer-field] [role=textbox]", DRAFT);
		const address = await browser.evaluate("location.pathname");
		await touch("[data-coding-rail-open]");
		await listShown();
		await touch(`[data-gd-project="${shop.notes}"] [data-gd-fold]`);
		await touch(`${outlined(does)} [data-chief-unfold]`);
		await touch(`${outlined(does)} [data-chief-return]`);
		const WORDS = "Say how long it keeps them.";
		await browser.type(`${outlined(does)} [data-chief-words]`, WORDS);
		await browser.evaluate(`(() => {
		window.moved = [];
		const look = () => {
			for (const { effect, playState } of document.getAnimations())
				if (playState === "running" && effect.getTiming().iterations !== Infinity && effect.target?.closest("[data-gd-sessions]"))
					window.moved.push(effect.target.outerHTML.slice(0, 120));
			requestAnimationFrame(look);
		};
		look();
	})()`);
		const row = `[data-chief-outline] [data-chief-ticket="${does.id}"]`;
		const shown = (selector: string) =>
			`[...document.querySelectorAll(${js(selector)})].find((each) => each.checkVisibility())`;
		const kept = async (width: number, height: number, list: boolean) => {
			await still();
			await browser.evaluate("window.moved.length = 0");
			await size(width, height);
			const beside = width >= 768;
			await waits(`document.querySelector('[data-coding-app="${beside ? "desktop" : "phone"}"]') !== null`);
			if (list || beside) {
				await waits(`${shown(`${row}[data-open] [data-chief-words]`)}?.value === ${js(WORDS)}`);
				await waits(`(() => {
				const { top, bottom } = ${shown(`${row} [data-chief-words]`)}.getBoundingClientRect();
				return bottom > 60 && top < innerHeight - 40;
			})()`);
				assert.equal(
					await browser.evaluate(
						`${shown(`[data-gd-project="${shop.notes}"]`)}.querySelectorAll("[data-gd-session]").length`,
					),
					0,
					`the project stays folded at ${width}`,
				);
			} else await gone("[data-coding-drawer]:not([data-ending-style], [data-coding-drawer-kept])");
			await says("[data-composer-field] [role=textbox]", DRAFT);
			assert.equal(await browser.evaluate("location.pathname"), address);
			assert.deepEqual(await browser.evaluate("window.moved"), [], `nothing slides at ${width}`);
		};
		await kept(616, 816, true);
		await assertButtonsReached(browser, row, ["[data-chief-return-send]", "[data-chief-return-cancel]"]);
		await kept(816, 616, true);
		await shot("20-unfolded-words");
		await assertButtonsReached(browser, row, ["[data-chief-return-send]", "[data-chief-return-cancel]"]);
		await kept(616, 816, false);
		await kept(416, 657, false);
		await touch("[data-coding-rail-open]");
		await listShown();
		await waits(`${shown(`${row}[data-open] [data-chief-words]`)}?.value === ${js(WORDS)}`);
		assertNoErrors();
	},
);

it("toggles the ticket column without disturbing the conversation", { skip: BROWSER_SKIP }, async () => {
	const wide = { ...DESKTOP, width: 940, height: 620 };
	await openFirst(wide);
	const { browser } = shop.page;
	await sendFirst();
	await asOwner(async (chief, ctx) => {
		await chief.setRules({ start: "hand" }, ctx);
		await chief.add(
			{ tickets: [DOES, LATER, LAST].map((title) => ({ title, goal: `${title}, for every station.` })) },
			ctx,
		);
	});
	await says(SIDE, LATER);
	const draft = "Can we show the last reading while the station is offline?";
	await browser.type(`${TALK} [role=textbox]`, draft);
	await says(TALK, draft);
	const toggle = "[data-chief-toggle-tickets]";
	const close = `${toggle}[aria-expanded="true"][aria-label="Hide tickets"]`;
	const open = `${toggle}[aria-expanded="false"][aria-label="Show tickets"]`;
	const width = (selector: string) => browser.evaluate<number>(`document.querySelector(${js(selector)}).offsetWidth`);
	const composer = `${TALK} [data-composer-field]`;
	const rail = "[data-coding-sidebar]";
	const header = ['[data-chief-pop="fresh"]', "[data-chief-rules-open]", "[data-chief-back]", toggle];
	await assertButtonsReached(browser, `${PAGE} header`, header);
	assert.equal(
		await browser.evaluate(
			`document.querySelector(${js(close)}).getAttribute("aria-controls") === document.querySelector(${js(SIDE)}).id`,
		),
		true,
	);
	const left = await width(rail);
	const field = await width(composer);
	const tickets = await width(SIDE);
	await bothThemes("tickets-open");
	await click(close);
	await gone(DIVIDER);
	await holdsFocus(open);
	assert.equal(await seen(SIDE), false);
	assert.equal(await width(TALK), await width(PAGE));
	assert.equal(await width(composer), field + tickets);
	assert.equal(await width(rail), left);
	await says(TALK, draft);
	await bothThemes("tickets-hidden");
	await browser.enter();
	await holdsFocus(close);
	await shows(DIVIDER);
	assert.equal(await width(SIDE), tickets);
	await shot("tickets-reopened-dark");
	await browser.enter();
	await holdsFocus(open);
	await click(open);
	await shows(DIVIDER);

	await browser.evaluate(`document.querySelector(${js(DIVIDER)}).focus()`);
	await pressKey("ArrowLeft", 37);
	assert.equal(await width(SIDE), tickets + 16);
	await click(close);
	await gone(DIVIDER);
	await shows(open);
	await browser.size(PHONE);
	await gone(toggle);
	await turnTickets();
	await waits(`document.querySelector(${js(SIDE)}).offsetWidth === ${PHONE.width}`);
	await says(SIDE, LATER);
	await turnTickets();
	await waits(`document.querySelector(${js(TALK)}).offsetWidth === ${PHONE.width}`);
	await says(TALK, draft);
	await browser.size({ ...PHONE, width: 816, height: PHONE.width });
	await gone(DIVIDER);
	await assertButtonsReached(browser, `${PAGE} header`, ["[data-gd-phone-title] button", "[data-chief-more]"]);
	await turnTickets();
	await shows(DIVIDER);
	assert.ok((await width(SIDE)) < tickets + 16);
	assert.equal(await width(TALK), 256);
	await shot("tickets-landscape-dark");
	await turnTickets();
	await gone(DIVIDER);
	await says(TALK, draft);
	await shot("tickets-landscape-hidden-dark");
	await browser.size({ ...wide, phone: true });
	await turnTickets();
	await shows(DIVIDER);
	assert.equal(await width(SIDE), tickets + 16);
	await unfold(`${SIDE} [data-chief-ticket]`);
	await says(TALK, FIRST_WORDS);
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
		await turnTickets();
		await waits(`document.querySelector(${js(SIDE)})?.offsetWidth === ${PHONE.width}`);
		await turnTickets();
		await waits(`document.querySelector(${js(TALK)})?.offsetWidth === ${PHONE.width}`);
		await browser.size(DESKTOP);
		await shows(DIVIDER);
		await waits(`Number(${handle}.ariaValueNow) === ${max}`);
		assertNoErrors();
	},
);

const BRIEFING =
	"The station page now shows when a station slept.\nThe chart draws a dashed line, and the table says so, where it showed zeros before.";
const EVIDENCE = "Replayed the outage of 12 May against the new gap rule.";
const LONG_COMMAND = `npm test -- --test-name-pattern="${"keeps-readings-while-the-station-is-offline-".repeat(3)}"`;
const PAIR = "The station page after an outage";
const PROOF: Said = {
	briefing: BRIEFING,
	evidence: EVIDENCE,
	notVerified: "Not tried on a slow connection.",
	followUps: ["Draw gaps in the weekly export too."],
	checks: [
		{ command: "npm test", result: "passed" },
		{ command: LONG_COMMAND, result: "passed", detail: "38 tests" },
	],
	diffAdded: 120,
	diffRemoved: 14,
	visuals: [
		{ caption: PAIR, path: "after.png", before: "before.png" },
		{ caption: "Readings sync back when the station wakes", path: "sync.gif" },
		{ caption: "A walk through the outage", path: "scroll.mp4" },
		{ caption: "The table says why a reading is missing", path: "after.png" },
		{ caption: "What it looked like before", path: "before.png" },
	],
};

const loaded = (within: string) =>
	waits(`(() => {
		const media = [...document.querySelectorAll(${js(`${within} [data-chief-visuals] :is(img, video)`)})];
		return media.length > 0 && media.every((each) => (each.naturalWidth ?? each.videoWidth) > 0)
			&& document.querySelector(${js(`${within} [data-chief-media]`)}) === null;
	})()`);
const seen = (selector: string) =>
	shop.page.browser.evaluate<boolean>(
		`document.querySelector(${js(selector)})?.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }) === true`,
	);
/** The transcript's own button back to its end floats over its last lines. */
const middle = async (selector: string) => {
	await shows(selector);
	await shop.page.browser.evaluate(
		`document.querySelector(${js(selector)}).scrollIntoView({ block: "center", behavior: "instant" })`,
	);
};
const holdsFocus = (selector: string) => waits(`document.activeElement === document.querySelector(${js(selector)})`);
const pressKey = async (key: string, windowsVirtualKeyCode: number) => {
	for (const type of ["keyDown", "keyUp"])
		await shop.page.browser.call("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
};
const bothThemes = async (name: string) => {
	await shot(`${name}-dark`);
	await shop.page.browser.colorScheme("light");
	await shot(`${name}-light`);
	await shop.page.browser.colorScheme("dark");
};

/** A ticket whose thread works in a worktree of its own, at work. */
async function atWork(viewport: Viewport): Promise<Ticket> {
	await openFirst(viewport);
	git(git(shop.folder, "remote", "get-url", "origin"), "config", "receive.denyCurrentBranch", "ignore");
	await sendFirst();
	await asOwner((chief, ctx) =>
		chief.add({ tickets: [{ title: DOES, goal: DOES, useWorktree: true, slot: "worker" }] }, ctx),
	);
	const board = await boardWhen(
		(now) => titled(now, DOES)?.workState === "working" && titled(now, DOES)!.childSession !== null,
	);
	return titled(board, DOES)!;
}

it("briefs the person on finished work, with pictures to open large", { skip: BROWSER_SKIP }, async () => {
	const ticket = await atWork(DESKTOP);
	const { browser } = shop.page;
	await finish(ticket, "Added a gap rule to the series reader.", PROOF);
	const card = `${TALK} [data-chief-ask="${ticket.id}"]`;
	await says(`${card} [data-chief-briefing]`, "where it showed zeros before.");
	const closed = `${card} [data-chief-details] > summary`;
	for (const fact of [
		"Technical details",
		"2 of 2 required checks passed",
		"+120",
		"−14",
		"Not everything was checked",
	])
		await says(closed, fact);
	assert.equal(await seen(`${card} [data-chief-detail="evidence"]`), false);
	await loaded(card);
	const pair = `${card} [data-chief-visual="pair"]`;
	const after = `${pair} [data-chief-frame="after"] button`;
	await assertButtonsReached(browser, pair, [
		`[data-chief-frame="before"] button`,
		`[data-chief-frame="after"] button`,
	]);
	const top = () =>
		browser.evaluate(`document.querySelector(${js(card)}).scrollIntoView({ block: "start", behavior: "instant" })`);
	await top();
	await bothThemes("briefing-card");

	await middle(closed);
	await click(closed);
	await says(card, EVIDENCE);
	await says(card, LONG_COMMAND.slice(0, 40));
	await assertButtonsReached(browser, `${card} [data-chief-details]`, ["summary"]);
	await browser.evaluate(
		`document.querySelector(${js(`${card} [data-chief-details]`)}).scrollIntoView({ block: "start", behavior: "instant" })`,
	);
	await bothThemes("briefing-details");
	await middle(closed);
	await click(closed);

	const viewer = "[data-chief-viewer]";
	const at = (place: number) => says(`${viewer} [data-chief-position]`, `${place} of 5`);
	const off = (side: string) => `${viewer} [data-chief-pane="${side}"][data-off]`;
	await click(after);
	await at(1);
	await waits(
		`[...document.querySelectorAll(${js(`${viewer} img`)})].filter((each) => each.naturalWidth > 0).length === 2`,
	);
	assert.equal(await browser.evaluate(`document.querySelector(${js(`${viewer} [data-off]`)})`), null);
	await bothThemes("viewer-pair");
	await click(`${viewer} [data-chief-sides="before"]`);
	await shows(off("after"));
	assert.equal(await seen(`${viewer} [data-chief-pane="after"] img`), false);
	await shot("viewer-before-dark");
	await click(`${viewer} [data-chief-sides="after"]`);
	await shows(off("before"));
	await click(`${viewer} [data-chief-next]`);
	await at(2);
	await pressKey("ArrowRight", 39);
	await at(3);
	await waits(`document.querySelector(${js(`${viewer} video`)})?.currentTime > 0.3`);
	await shot("viewer-video-dark");
	await click(`${viewer} [data-chief-next]`);
	await at(4);
	await pressKey("ArrowLeft", 37);
	await at(3);
	await pressEscape();
	await gone(viewer);
	await holdsFocus(after);
	await shows(card);

	await click(`${card} [data-chief-all]`);
	await at(5);
	await click(`${viewer} button[aria-label="Close"]`);
	await gone(viewer);
	await holdsFocus(`${card} [data-chief-all]`);

	// Without the conversation's card, the ticket opens in the column.
	await asOwner((chief, ctx) => chief.startFresh({}, ctx));
	await gone(card);
	const side = `${SIDE} [data-chief-ask="${ticket.id}"]`;
	const sidePair = `${side} [data-chief-visual="pair"]`;
	await unfold(rowOf(ticket));
	await loaded(side);
	await bothThemes("briefing-column");
	await browser.evaluate(`document.querySelector(${js(DIVIDER)}).focus()`);
	await pressKey("End", 35);
	await click(`${side} [data-chief-details] > summary`);
	await says(side, EVIDENCE);
	assert.equal(
		await browser.evaluate(
			`(({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth)(document.querySelector(${js(SIDE)}))`,
		),
		true,
		"a long command wraps inside the column",
	);
	await shot("briefing-column-wide-dark");

	// An address that no longer answers says so, and is asked for again.
	await click(`${rowOf(ticket)} [data-chief-unfold]`);
	await gone(`${side} [data-chief-visuals]`);
	await browser.call("Network.enable");
	await browser.call("Network.setCacheDisabled", { cacheDisabled: true });
	await browser.call("Network.setBlockedURLs", { urls: ["*gdezan.chief/proof*"] });
	await unfold(rowOf(ticket));
	await says(`${sidePair} [data-chief-media="failed"]`, "This picture could not load.");
	await says(side, "This video could not load.");
	await shot("briefing-broken-dark");
	await browser.call("Network.setBlockedURLs", { urls: [] });
	await click(`${sidePair} [data-chief-proof-retry]`);
	await loaded(side);
	// The browser says each blocked address in its console.
	browser.errors.length = 0;

	await click(`${side} [data-chief-accept]`);
	const receipt = `${SIDE} [data-chief-shipped="${ticket.id}"]`;
	await says(receipt, "Merged");
	await click(`${receipt} button`);
	const popup = '[data-chief-popup="receipt"]';
	await says(popup, "Accepted by");
	await loaded(popup);
	await bothThemes("briefing-receipt");
	await click(`${popup} [data-chief-frame="after"] button`);
	await says(`${viewer} [data-chief-position]`, "1 of 5");
	await click(`${viewer} [data-chief-next]`);
	await pressEscape();
	await gone(viewer);
	await shows(popup);
	await holdsFocus(`${popup} [data-chief-frame="after"] button`);
	await pressEscape();
	await gone(popup);
	assertNoErrors();
});

it("removes a merged ticket's worktree, and says so on its receipt", { skip: BROWSER_SKIP }, async () => {
	const ticket = await atWork(DESKTOP);
	const folder = ticket.worktreePath!;
	const row = `[data-git-worktrees] [data-git-worktree="${ticket.branch}"]`;
	const list = async (name: string) => {
		const place = `[data-gd-project="${shop.shop}"] [data-coding-item-of=place]`;
		await press(shop.page.browser, place, "[data-coding-more]");
		await waits(
			`[...document.querySelectorAll("[role=menuitem]")].some((each) => each.innerText.includes("Worktrees…"))`,
		);
		await still();
		await shop.page.browser.evaluate(
			`[...document.querySelectorAll("[role=menuitem]")].find((each) => each.innerText.includes("Worktrees…")).click()`,
		);
		await shows(row);
		await shot(name);
		const said = await shop.page.browser.evaluate(`document.querySelector(${js(row)}).innerText`);
		await pressEscape();
		await gone("[data-git-worktrees]");
		return String(said);
	};
	assert.match(await list("worktree-before-merge"), /clean/);

	await finish(ticket, "Added a gap rule to the series reader.");
	await click(`${TALK} [data-chief-ask="${ticket.id}"] [data-chief-accept]`);
	const receipt = `${SIDE} [data-chief-shipped="${ticket.id}"]`;
	await says(receipt, "Merged");
	await click(`${receipt} button`);
	await says('[data-chief-popup="receipt"] [data-chief-worktree]', "Worktree removed. Its branch stays.");
	assert.equal(existsSync(folder), false);
	await bothThemes("worktree-receipt");
	await pressEscape();
	await gone('[data-chief-popup="receipt"]');
	assert.match(await list("worktree-after-merge"), /missing/);
	assertNoErrors();
});

it("shows which checks count, and what a rerun replaced", { skip: BROWSER_SKIP }, async () => {
	const ticket = await atWork(DESKTOP);
	const { id: taskId } = ticket;
	const { browser } = shop.page;
	const fixture = "npm test -- readings-while-offline";
	await report(ticket, {
		status: "done",
		outcome: "Added a gap rule.",
		briefing: BRIEFING,
		commit: git(ticket.worktreePath!, "rev-parse", "HEAD"),
		checks: [
			{ command: fixture, result: "failed", detail: "The fixture still had zeros for the outage." },
			{ command: "npm run check", result: "failed", detail: "A type was missing." },
			{ command: "npm run check", result: "passed", rerunOf: "npm run check" },
			{ command: "npm run bench", result: "passed", purpose: "optional" },
			{ command: "Replay the outage", result: "passed" },
			{ command: "Read the export", result: "passed" },
		],
	});
	const { chief } = await boardWhen((now) => now.tasks[taskId]!.workState === "ready");
	const again = () =>
		asAgent(chief.session!, (held, ctx) => held.returnForFixes({ taskId, note: "Fix the fixture." }, ctx));
	await again();
	const good = [
		{ command: "npm test -- readings-with-gaps", result: "passed", rerunOf: fixture, detail: "38 tests" },
		{ command: "npm run check", result: "passed" },
		{
			command: "Open the live station page",
			result: "skipped",
			purpose: "optional",
			detail: "No station slept today.",
		},
		{
			command: "Compare the page's size",
			result: "failed",
			purpose: "informational",
			detail: "2 kB more than before.",
		},
	] as const;
	await finish(ticket, "Added a gap rule to the series reader.", {
		...PROOF,
		visuals: [],
		checks: [...good],
		stillApplies: ["Replay the outage", "Read the export"].map((command) => ({
			command,
			why: "Only the fixture changed.",
		})),
	});
	const card = `${TALK} [data-chief-ask="${taskId}"]`;
	const summary = `${card} [data-chief-details] > summary`;
	await says(summary, "4 of 4 required checks passed");
	assert.equal(await browser.evaluate(`document.querySelector(${js(`${summary} [data-warm]`)})`), null);
	await middle(summary);
	await click(summary);
	const runs = (within: string) =>
		browser.evaluate(
			`[...document.querySelectorAll(${js(`${within} [data-chief-check]`)})].map((each) => [each.querySelector("code").innerText, each.querySelector("span").innerText, each.querySelector("span[data-warm]") !== null])`,
		);
	assert.deepEqual(await runs(`${card} [data-chief-detail="checks"]`), [
		[good[0].command, "Passed", false],
		[fixture, "Superseded · Failed", false],
		["npm run check", "Passed", false],
		["npm run check", "Superseded · Passed", false],
		["npm run check", "Superseded · Failed", false],
		[good[2].command, "Optional · Skipped", false],
		[good[3].command, "Informational · Failed", false],
		["Replay the outage", "Passed earlier, still applies", false],
		["Read the export", "Passed earlier, still applies", false],
	]);
	assert.deepEqual(await runs(`${card} [data-chief-detail="earlier-checks"]`), [
		["npm run bench", "Optional · Passed", false],
	]);
	const checksInSight = () =>
		browser.evaluate(
			`document.querySelector(${js(`${card} [data-chief-detail="checks"]`)}).scrollIntoView({ block: "start", behavior: "instant" })`,
		);
	await checksInSight();
	await bothThemes("checks");
	await browser.size(PHONE);
	await checksInSight();
	await bothThemes("checks-phone");
	await browser.size(DESKTOP);

	await again();
	await boardWhen((now) => now.tasks[taskId]!.workState === "working");
	const loose = [{ command: "Open the archive", result: "passed" }] as const;
	await report(ticket, { status: "done", outcome: "The archive looks right.", checks: [...loose] });
	await boardWhen((now) => now.tasks[taskId]!.workState === "ready");
	await again();
	await boardWhen((now) => now.tasks[taskId]!.workState === "working");
	writeFileSync(join(ticket.worktreePath!, "title.ts"), "new\n");
	git(ticket.worktreePath!, "add", ".");
	git(ticket.worktreePath!, "commit", "-qm", "Title");
	await report(ticket, {
		status: "done",
		outcome: "Added a gap rule to the series reader.",
		commit: git(ticket.worktreePath!, "rev-parse", "HEAD"),
		checks: [
			{ command: good[0].command, result: "failed", detail: "One reading is missing." },
			{ command: "Install on a station", result: "skipped", detail: "No station is free." },
			{ command: "npm run check", result: "passed" },
		],
		stillApplies: [{ command: "Replay the outage", why: "Only the title changed." }],
	});
	await boardWhen((now) => now.tasks[taskId]!.workState === "ready");
	await asOwner((held, ctx) => held.resolve({ taskId, reason: "Not needed any more." }, ctx));
	const receipt = `[data-chief-popup="receipt"]`;
	await click(`${SIDE} [data-chief-shipped="${taskId}"] button`);
	await says(`${receipt} [data-chief-details] > summary [data-warm]`, "2 of 6 required checks passed");
	await click(`${receipt} [data-chief-details] > summary`);
	assert.deepEqual(((await runs(`${receipt} [data-chief-detail="checks"]`)) as unknown[]).slice(0, 4), [
		["Read the export", "Passed on another commit", true],
		["Open the archive", "Passed without a commit", true],
		[good[0].command, "Required · Failed", true],
		[good[0].command, "Superseded · Passed", false],
	]);
	await bothThemes("checks-unmet");
	assertNoErrors();
});

it(
	"keeps a merge that others' changes hold up with Chief, until it asks, on a phone",
	{ skip: BROWSER_SKIP },
	async () => {
		const ticket = await atWork(PHONE);
		const { browser } = shop.page;
		git(shop.folder, "remote", "remove", "origin");
		const mine = "half of an idea\n";
		writeFileSync(join(shop.folder, "store.ts"), mine);
		await asOwner((chief, ctx) => chief.setRules({ ship: "merge" }, ctx));
		await finish(ticket, "Readings stay available offline for seven days.");
		const { chief } = await boardWhen(({ tasks }) => tasks[ticket.id]!.shipProblem?.blockedBy !== undefined);
		const row = rowOf(ticket);
		await turnTickets();
		await says(row, "Waits to merge until other unsaved changes are out of the way");
		await gone(`${SIDE} [data-chief-section="for-you"]`);
		await shot("blocked-row-phone-dark");
		const open = async () => {
			await middle(`${row} [data-chief-unfold]`);
			await tap(browser, `${row} [data-chief-unfold]`);
			await shows(`${row} [data-chief-ship-problem="base-in-use"]`);
			await still();
		};
		await open();
		await says(row, `main is open in ${shop.folder} with unsaved changes in 1 file.`);
		await gone(`${row} [data-chief-ship-again]`);
		await bothThemes("blocked-phone");

		const question =
			"Nobody knows the half-finished store.ts in the project folder. Is it yours to finish, or may it go?";
		await asAgent(chief.session!, (held, ctx) => held.askAboutMerge({ taskId: ticket.id, question }, ctx));
		await says(`${SIDE} [data-chief-section="for-you"]`, question);
		if ((await browser.evaluate(`document.querySelector(${js(`${row}[data-open]`)}) === null`)) === true)
			await open();
		await gone(`${row} [data-chief-ship-again]`);
		await gone(`${row} [data-chief-ship-other]`);
		await assertButtonsReached(browser, row, ["[data-chief-keep-waiting]", "[data-chief-return]"]);
		await bothThemes("blocked-asked-phone");
		assert.equal(readFileSync(join(shop.folder, "store.ts"), "utf8"), mine);

		await middle(`${row} [data-chief-keep-waiting]`);
		await tap(browser, `${row} [data-chief-keep-waiting]`);
		await gone(`${SIDE} [data-chief-section="for-you"]`);
		await shows(row);
		assert.equal(readFileSync(join(shop.folder, "store.ts"), "utf8"), mine);
		assertNoErrors();
	},
);

it("clears a technical blocker from For you once its thread is done", { skip: BROWSER_SKIP }, async () => {
	const ticket = await atWork(DESKTOP);
	const forYou = `${SIDE} [data-chief-section="for-you"]`;
	const outcome = "Sending the build to the phone timed out twice.";
	await report(ticket, { status: "blocked", outcome });
	await leftToPerson(ticket, true);
	await says(forYou, outcome);
	await bothThemes("technical-blocker-asked");
	await report(ticket, { status: "done", outcome: "The build is on the phone." });
	await says(rowOf(ticket), "Chief reviews it");
	await gone(forYou);
	await bothThemes("technical-blocker-cleared");
	assertNoErrors();
});

it("briefs the person on a phone", { skip: BROWSER_SKIP }, async () => {
	const ticket = await atWork(PHONE);
	const { browser } = shop.page;
	await finish(ticket, "Added a gap rule to the series reader.", PROOF);
	const card = `${TALK} [data-chief-ask="${ticket.id}"]`;
	await loaded(card);
	await browser.evaluate(
		`document.querySelector(${js(card)}).scrollIntoView({ block: "start", behavior: "instant" })`,
	);
	await bothThemes("briefing-card-phone");
	await middle(`${card} [data-chief-details] > summary`);
	await tap(browser, `${card} [data-chief-details] > summary`);
	await says(card, EVIDENCE);
	await browser.evaluate(`document.querySelector(${js(`${card} [data-chief-details]`)}).scrollIntoView()`);
	await bothThemes("briefing-details-phone");

	const viewer = "[data-chief-viewer]";
	const before = `${card} [data-chief-visual="pair"] [data-chief-frame="before"] button`;
	await middle(before);
	await tap(browser, before);
	await shows(`${viewer} [data-chief-pane="after"][data-off]`);
	await waits(`document.querySelector(${js(`${viewer} [data-chief-pane="before"] img`)})?.naturalWidth > 0`);
	await shot("viewer-phone-before-dark");
	const box = (side: string) =>
		browser.evaluate<readonly number[]>(
			`(({ x, y, width, height }) => [x, y, width, height])(document.querySelector(${js(`${viewer} [data-chief-pane="${side}"] img`)}).getBoundingClientRect())`,
		);
	const beforeBox = await box("before");
	assert.equal(beforeBox[2], PHONE.width, "the picture fills the width");
	await tap(browser, `${viewer} [data-chief-sides="after"]`);
	await shows(`${viewer} [data-chief-pane="before"][data-off]`);
	assert.deepEqual(await box("after"), beforeBox, "after stands where before stood");
	await bothThemes("viewer-phone-after");
	await tap(browser, `${viewer} [data-chief-sides="both"]`);
	await gone(`${viewer} [data-off]`);
	await shot("viewer-phone-both-dark");
	await tap(browser, `${viewer} [data-chief-pane="after"] button`);
	await waits(
		`(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth)(document.querySelector(${js(`${viewer} [data-chief-pane="after"] button`)}).parentElement)`,
	);
	await shot("viewer-phone-full-dark");
	await tap(browser, `${viewer} [data-chief-pane="after"] button`);
	assert.deepEqual(
		await browser.evaluate(
			`[...document.querySelectorAll(${js(`${viewer} button`)})].filter((each) => each.checkVisibility() && Math.min(each.offsetWidth, each.offsetHeight) < 40).map((each) => each.outerHTML)`,
		),
		[],
		"each button is large enough for a finger",
	);
	await tap(browser, `${viewer} [data-chief-next]`);
	await tap(browser, `${viewer} [data-chief-next]`);
	await waits(`document.querySelector(${js(`${viewer} video`)})?.currentTime > 0.3`);
	await shot("viewer-phone-video-dark");
	await tap(browser, `${viewer} button[aria-label="Close"]`);
	await gone(viewer);

	await middle(before);
	await tap(browser, before);
	await shows(viewer);
	await browser.back();
	await gone(viewer);
	await shows(card);
	assertNoErrors();
});

it("shows an old report as words, and pictures beside a question", { skip: BROWSER_SKIP }, async () => {
	const { asks, does } = await withTickets(DESKTOP);
	const { browser } = shop.page;
	await click(`${rowOf(does)} [data-chief-unfold]`);
	const card = `[data-chief-ask="${does.id}"]`;
	await says(`${card} [data-chief-briefing]`, "Readings stay available offline for seven days.");
	await gone(`${card} [data-chief-visuals]`);
	await says(`${card} [data-chief-details] > summary`, "1 of 1 required check passed");
	await gone(`${card} [data-chief-detail="outcome"]`);
	await bothThemes("briefing-old");

	await middle(`${card} [data-chief-return]`);
	await click(`${card} [data-chief-return]`);
	await browser.type(`${card} [data-chief-words]`, "Say what changed.");
	await middle(`${card} [data-chief-return-send]`);
	await click(`${card} [data-chief-return-send]`);
	const long = Array.from({ length: 12 }, (_, at) => `${at + 1}. The reader keeps one more day of readings.`).join(
		"\n",
	);
	await finish(does, long, { checks: [{ command: "npm test", result: "passed" }] });
	await says(`${card} [data-chief-briefing]`, "1. The reader");
	await still();
	await middle(`${card} [data-chief-details] > summary`);
	await click(`${card} [data-chief-details] > summary`);
	await says(`${card} [data-chief-detail="outcome"]`, "12. The reader");
	assert.equal(
		await browser.evaluate(`document.querySelector(${js(`${card} [data-chief-briefing]`)}).offsetHeight < 140`),
		true,
		"a long outcome is cut off after six lines",
	);
	await shot("briefing-old-long-dark");

	takePictures(shop.folder);
	await click(`${rowOf(asks)} [data-chief-unfold]`);
	await report(asks, {
		status: "needs_decision",
		outcome: "Two layouts fit.",
		question: "Which layout should the station page use?",
		questionDetail: "Both are pictured.",
		options: [{ label: "Dashed line" }, { label: "Blank" }],
		visuals: [
			{ caption: "The dashed line", path: "after.png" },
			{ caption: "A recording in a format browsers can't play", path: "old-codec.mp4" },
		],
	});
	await leftToPerson(asks);
	const question = `[data-chief-ask="${asks.id}"]`;
	await says(question, "Which format should the export use?");
	await gone(`${question} [data-chief-visuals]`);
	const first = titled(await boardWhen(() => true), ASKS)!.questions[0]!.id;
	await asOwner((chief, ctx) => chief.answerDecision({ taskId: asks.id, questionId: first, choice: "CSV" }, ctx));
	await says(question, "Which layout should the station page use?");
	await says(`${question} [data-chief-media="failed"]`, "This browser can't play this video.");
	await waits(`document.querySelector(${js(`${question} img`)})?.naturalWidth > 0`);
	await browser.evaluate(
		`document.querySelector(${js(question)}).scrollIntoView({ block: "start", behavior: "instant" })`,
	);
	await bothThemes("briefing-question");
	assertNoErrors();
});

/** The sandboxed frame of the widget in sight, which the page itself can't look into. */
async function widgetFrame() {
	const { browser } = shop.page;
	const at = "[data-chief-prototype-viewer] iframe";
	let session: string | undefined;
	/** A process of its own runs the frame, so an expression is sent there and posts its value to the page. */
	const read = async <T>(expression: string): Promise<T | undefined> => {
		if (session === undefined) {
			const { targetInfos } = (await browser.call("Target.getTargets")) as {
				targetInfos: { targetId: string; type: string; url: string }[];
			};
			const origin = await browser.evaluate<string>("location.origin");
			const target = targetInfos.find(({ type, url }) => type === "iframe" && url.startsWith(origin));
			if (target === undefined) return undefined;
			({ sessionId: session } = (await browser.call("Target.attachToTarget", {
				targetId: target.targetId,
				flatten: false,
			})) as { sessionId: string });
			await browser.evaluate(
				"window.frameSaid ??= (addEventListener('message', ({ data }) => { if (data?.test) window.frameSaid[data.test] = data; }), {}), 0",
			);
		}
		const id = Date.now() * 1_000 + Math.floor(Math.random() * 1_000);
		const said = `{ let value; try { value = ${expression}; } catch (error) { value = null; } parent.postMessage({ test: ${id}, value }, "*"); }`;
		const params = { expression: said };
		await browser.call("Target.sendMessageToTarget", {
			sessionId: session,
			message: js({ id: 1, method: "Runtime.evaluate", params }),
		});
		await waits(`window.frameSaid[${id}] !== undefined`);
		return browser.evaluate<T>(`window.frameSaid[${id}].value`);
	};
	/** Where the middle of an element of the frame is on the page. */
	const point = async (found: string) => {
		const inside = (await read<{ x: number; y: number }>(
			`(() => { const { x, y, width, height } = (${found}).getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; })()`,
		))!;
		const { x, y } = await browser.evaluate<{ x: number; y: number }>(
			`(({ x, y }) => ({ x, y }))(document.querySelector(${js(at)}).getBoundingClientRect())`,
		);
		return { x: x + inside.x, y: y + inside.y };
	};
	return {
		until: async (expression: string) => {
			for (const waits = within(expression, context); ; await sleep(50, waits)) {
				if (await read<boolean>(`Boolean(${expression})`)) return;
			}
		},
		read,
		press: async (found: string, touch: boolean) => {
			const spot = await point(found);
			if (touch) {
				await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [spot] });
				await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
				return;
			}
			for (const type of ["mousePressed", "mouseReleased"])
				await browser.call("Input.dispatchMouseEvent", { type, ...spot, button: "left", clickCount: 1 });
		},
	};
}

const DIRECTIONS = [
	{ name: "Tabs", file: "tabs", axis: "One list at a time", wins: "A quick look", costs: "A press to compare" },
	{ name: "Columns", file: "columns", axis: "All side by side", wins: "Comparing", costs: "Narrow on a phone" },
	{ name: "Search", file: "search", axis: "Words first", wins: "Many decisions", costs: "You must know a word" },
];

for (const viewport of [DESKTOP, PHONE]) {
	const device = viewport === DESKTOP ? "desktop" : "phone";
	it(`prototypes a design ticket and waits for the choice, on ${device}`, { skip: BROWSER_SKIP }, async () => {
		const title = "Redesign the list of decisions";
		await openFirst(viewport);
		const { browser } = shop.page;
		const makes = DIRECTIONS.map(({ file, ...direction }) => ({ ...direction, file: `${file}.html` }));
		const designer = await modelFor("Designer", [
			callAnswer("codemode", {
				code: `
					const { ticket: { taskId, childSession } } = await tools.gdezan.chief.board.status({});
					const directions = [];
					for (const each of ${js(makes)}) {
						const file = ${js(join(tmpdir(), "prototype-"))} + childSession + "/" + each.file;
						await tools.write({ path: file, content: await tools.read({ path: ${js(join(MEDIA, "directions"))} + "/" + each.file }) });
						directions.push({ ...each, file });
					}
					return tools.gdezan.orchestrate.mode.make_prototype({ title: ${js(title)}, directions });`,
			}),
			"Three directions are in the widget.",
		]);
		const doer = await modelFor("Doer", [
			callAnswer("codemode", {
				code: `return tools.pi__subagents__tools__spawn({ name: "designer-prototyping-decisions", task: "Find a decision and see why it was made." });`,
			}),
			"The designer works.",
			callAnswer("codemode", {
				code: `
					const board = tools.gdezan.chief.board;
					const { ticket: { taskId, attemptId } } = await board.status({});
					const widget = (await tools.pi__things__workspace__things({})).findLast(({ kind }) => kind === "pi__html_widgets__widget").thing;
					const asks = { taskId, attemptId, status: "needs_decision", outcome: "Three directions work.", question: "Which direction should the list take?",
						options: ${js(DIRECTIONS.map(({ name, wins, costs }) => ({ label: name, detail: `Best for: ${wins}. Cost: ${costs}.` })))} };
					const refused = await board.report({ ...asks, prototype: "none" }).then(() => "", String);
					if (!refused.includes("no widget")) throw new Error(refused);
					return board.report({ ...asks, prototype: widget });`,
			}),
			"Asked.",
			"Building it.",
		]);
		await sendFirst();
		await asOwner((shared, ctx) => shared.setRules({ models: { lead: designer } }, ctx), shop.pi);
		const state = () => [
			git(shop.folder, "rev-parse", "HEAD"),
			git(shop.folder, "status", "--porcelain", "--ignored"),
			git(shop.folder, "diff"),
		];
		const before = state();
		const design = { first: true, why: "Tabs, columns or a search." };
		await asOwner((chief, ctx) =>
			chief.setRules({ threads: 1 }, ctx).then(() =>
				chief.add(
					{
						tickets: [
							{ title, goal: title, design, model: doer, slot: "worker" },
							{ title: DOES, goal: DOES, useWorktree: false },
						],
					},
					ctx,
				),
			),
		);
		const paused = await boardWhen(
			(now) => titled(now, title)?.workState === "needs_you" && titled(now, DOES)?.workState === "working",
		);
		const ticket = titled(paused, title)!;
		assert.equal(git(ticket.worktreePath!, "status", "--porcelain"), "");
		assert.equal(git(ticket.worktreePath!, "rev-parse", "HEAD"), git(shop.folder, "rev-parse", "origin/HEAD"));
		assert.deepEqual(state(), before, "a prototype leaves the project as it was");

		const ask = `[data-chief-ask="${ticket.id}"]`;
		const opener = `${ask} [data-chief-prototype]`;
		const viewer = "[data-chief-prototype-viewer]";
		const touch = viewport === PHONE;
		const press = touch ? (selector: string) => tap(browser, selector) : click;
		await middle(opener);
		await assertButtonsReached(browser, ask, ["[data-chief-prototype]"]);
		await shot(`prototype-ask-${device}-dark`);
		await press(opener);
		await shows(`${viewer} iframe`);
		await still();
		const frame = await widgetFrame();
		const picker = `document.querySelector("#prototype-chrome").shadowRoot`;
		const shown = async (place: number) => {
			const { name, file, wins, costs } = DIRECTIONS[place]!;
			await frame.until(
				`document.querySelectorAll("[data-direction]").length === 1 && document.querySelector('[data-direction="${file}"]') !== null`,
			);
			assert.deepEqual(
				await frame.read(
					`[${picker}.querySelector("[aria-current]").textContent, ...["name", "wins", "costs"].map((key) => ${picker}.querySelector("[data-" + key + "]").textContent)]`,
				),
				[name, name, wins, costs],
			);
			assert.equal(await frame.read("document.documentElement.scrollWidth <= innerWidth"), true);
			await sleep(400, context);
			await shot(`prototype-${place + 1}-${device}`);
		};
		const item = (place: number) => `${picker}.querySelectorAll(".proto-picker-item")[${place}]`;
		await shown(0);
		if (touch) {
			for (const place of [1, 2]) {
				await frame.press(item(place), true);
				await shown(place);
			}
		} else {
			// The frame has the focus as it opens, so the keys work at once.
			await pressKey("ArrowRight", 39);
			await shown(1);
			await pressKey("3", 51);
			await shown(2);
			await pressKey("ArrowRight", 39);
			await shown(0);
			await pressKey("ArrowLeft", 37);
			await shown(2);
			await frame.press(item(1), false);
			await shown(1);
			await pressKey("3", 51);
			await shown(2);
		}
		await frame.press(`document.querySelectorAll("[data-direction] nav button")[1]`, touch);
		await frame.until(`document.querySelector("[data-direction] p").textContent === "Replaced is shown."`);
		await frame.press(`document.querySelector("[data-direction] input")`, touch);
		await frame.until(`document.activeElement.tagName === "INPUT"`);
		await pressKey("1", 49);
		assert.equal(await frame.read(`${picker}.querySelector("[aria-current]").textContent`), "Search");

		if (touch) await browser.evaluate("history.back()");
		else await press(`${viewer} button[aria-label="Close"]`);
		await gone(viewer);
		await holdsFocus(opener);
		// It opens again on the direction that was left open.
		await press(opener);
		await shows(`${viewer} iframe`);
		await (await widgetFrame()).until(`document.querySelector('[data-direction="search"]') !== null`);
		await press(`${viewer} button[aria-label="Close"]`);
		await gone(viewer);

		await shop.page.open(await browser.evaluate<string>("location.pathname + location.search"));
		await says(`${ask} [data-chief-design-waits]`, "Nothing is built until you choose.");
		await says(`${ask} [data-chief-in-words]`, "Ask for other directions");
		if (!touch) await says(rowOf(titled(paused, DOES)!), DOES);
		await rests(ask);
		await middle(`${ask} [data-chief-option="1"]`);
		await assertButtonsReached(browser, ask, [
			"[data-chief-prototype]",
			"[data-chief-option]",
			"[data-chief-in-words]",
		]);
		await shot(`design-waits-${device}-dark`);
		await browser.colorScheme("light");
		await shot(`design-waits-${device}-light`);
		await browser.colorScheme("dark");
		await press(`${ask} [data-chief-option="2"]`);
		const answersIn = ({ tasks }: Board) => Object.values(tasks).flatMap(({ answers = [] }) => answers);
		const decided = await boardWhen((now) => answersIn(now).length > 0);
		assert.equal(answersIn(decided)[0]!.choice, "Columns");
		assert.deepEqual(state(), before);

		await boardWhen(({ tasks }) => tasks[ticket.id]!.execution === "idle");
		git(git(shop.folder, "remote", "get-url", "origin"), "config", "receive.denyCurrentBranch", "ignore");
		if (touch) await turnTickets();
		await finish(ticket, "The list shows its columns side by side.", {
			visuals: [COLUMNS_VIEW],
			briefing: "You see all decisions side by side, in columns.",
		});
		const { tasks } = await boardWhen((now) => now.tasks[ticket.id]!.review?.pass === true);
		const { workState, shipAs, approval, attempts } = tasks[ticket.id]!;
		assert.deepEqual([workState, shipAs, approval, attempts.length], ["ready", "ask", undefined, 1]);
		await press(`${rowOf(ticket)} [data-chief-unfold]`);
		await says(`${ask} [data-chief-design-chosen]`, "Design: Columns, chosen by");
		await says(`${ask} [data-chief-accept]`, "Accept and merge");
		await rests(ask);
		await shot(`design-ready-${device}-dark`);
		await middle(`${ask} [data-chief-accept]`);
		await press(`${ask} [data-chief-accept]`);
		await boardWhen((now) => now.tasks[ticket.id]!.shipped?.how === "merge");
		assertNoErrors();
	});
}

for (const viewport of [DESKTOP, PHONE]) {
	const device = viewport === DESKTOP ? "desktop" : "phone";
	it(`shows as many directions as were set, and who chooses now, on ${device}`, { skip: BROWSER_SKIP }, async () => {
		const title = "Redesign the list of decisions";
		await openFirst(viewport);
		const { browser } = shop.page;
		const names = ["Tabs", "Columns", "Search", "Drawer"];
		const doer = await modelFor("Doer", [
			callAnswer("codemode", {
				code: `
					const board = tools.gdezan.chief.board;
					const { ticket: { taskId, attemptId, childSession } } = await board.status({});
					const directions = [];
					for (const name of ${js(names)}) {
						const file = ${js(join(tmpdir(), "prototype-"))} + childSession + "/" + name + ".html";
						await tools.write({ path: file, content: "<h1>" + name + "</h1>" });
						directions.push({ name, axis: "Layout", wins: "A quick look", costs: "Some room", file });
					}
					const make = (some, more) => tools.gdezan.orchestrate.mode.make_prototype({ title: ${js(title)}, directions: some, ...more });
					const asks = (some, prototype, more) => board.report({ taskId, attemptId, status: "needs_decision",
						outcome: "They work.", question: "Which direction should the list take?", options: some.map(({ name }) => ({ label: name })), prototype, ...more });
					const three = directions.slice(0, 3);
					const { widget } = await make(three);
					const refused = await asks(three, widget).then(() => "", String);
					if (!refused.includes("exactly 4 directions")) throw new Error(refused || "three were taken");
					await make(directions, { widget });
					const first = await asks(directions, widget);
					const then = await asks(directions, widget, { approval: true });
					const chose = [first.designAs.approver, first.questions.at(-1).waitsFor, then.designAs.approver, then.questions.at(-1).waitsFor].join();
					if (chose !== "chief,chief,chief,person") throw new Error(chose);`,
			}),
			"Asked.",
			"The next round is being drawn.",
		]);
		await sendFirst();
		const design = { first: true, why: "Tabs or columns." };
		await asOwner((chief, ctx) =>
			chief
				.setRules({ designRules: { variants: 4, approver: "chief" } }, ctx)
				.then(() => chief.add({ tickets: [{ title, goal: title, design, model: doer }] }, ctx)),
		);
		const asked = await boardWhen((now) => titled(now, title)?.questions[0]?.waitsFor === "person");
		const ticket = titled(asked, title)!;
		assert.deepEqual(
			ticket.designRounds!.map(({ page }) => page?.directions),
			[names],
		);
		const touch = viewport === PHONE;
		const press = touch ? (selector: string) => tap(browser, selector) : click;
		const ask = `[data-chief-ask="${ticket.id}"]`;
		await shows(`${ask} [data-chief-option="4"]`);
		await says(`${ask} [data-chief-design-waits]`, "Nothing is built until you choose.");
		await middle(`${ask} [data-chief-prototype]`);
		await press(`${ask} [data-chief-prototype]`);
		await shows("[data-chief-prototype-viewer] iframe");
		await still();
		const frame = await widgetFrame();
		const items = `document.querySelector("#prototype-chrome").shadowRoot.querySelectorAll(".proto-picker-item")`;
		await frame.until(`${items}.length === 4`);
		await frame.press(`${items}[3]`, touch);
		await frame.until(`document.querySelector("#prototype-root h1, [data-direction] h1")?.textContent === "Drawer"`);
		await sleep(400, context);
		await shot(`four-directions-${device}`);
		await press('[data-chief-prototype-viewer] button[aria-label="Close"]');
		await gone("[data-chief-prototype-viewer]");
		const at = { taskId: ticket.id, questionId: ticket.questions[0]!.id };
		await asOwner((chief, ctx) => chief.answerDecision({ ...at, choice: "", customText: "Calmer" }, ctx));
		if (touch) await turnTickets();
		const row = rowOf(ticket);
		await press(`${row} [data-chief-unfold]`);
		const said = `${row} [data-chief-design-rules]`;
		await says(said, "with 4 alternatives and Chief chooses by default, but this design is yours to choose.");
		await rests(row);
		await middle(said);
		await shot(`chooser-now-${device}-dark`);
		assertNoErrors();
	});
}

/** A direction of how a list marks what is unread, as a designer makes one. */
const mark = (name: string, css: string, note = "") => ({
	name,
	axis: `The mark: ${name.toLowerCase()}`,
	wins: "Seeing it at a glance",
	costs: "A little room",
	html: `<style>:root{color-scheme:light dark}main{padding:24px;font:15px/22px system-ui;max-width:420px}li{position:relative;list-style:none;margin:0 0 8px;padding:12px 16px;border:1px solid #8885;border-radius:10px;overflow:hidden}ul{padding:0}small{display:none;color:#888}${css}</style><main data-mark="${name}"><h1>Threads</h1><ul>${["Import the readings", "Draw the station map", "Keep readings offline"].map((title, at) => `<li${at === 1 ? "" : " class=unread"}><b>${title}</b><small>${note}</small></li>`).join("")}</ul></main>`,
});
const DOT =
	".unread::after{content:'';position:absolute;right:14px;top:18px;width:10px;height:10px;border-radius:9px;background:#3b82f6}";
const CORNER =
	".unread::after{content:'';position:absolute;right:0;top:0;border:12px solid #3b82f6;border-left-color:#0000;border-bottom-color:#0000}";
const SUBTITLE = ".unread small,.read small{display:block}";
const ROUNDS = [
	[mark("Dot", DOT), mark("Corner", CORNER), mark("Subtitle", "small{display:block}", "2 new messages")],
	[
		mark("Calm dot", DOT.replace("#3b82f6", "#3b82f688")),
		mark("Corner", CORNER),
		mark("Subtitle", "small{display:block}", "2 new messages"),
	],
	[
		mark("Corner line", CORNER + SUBTITLE, "2 new messages"),
		mark("Tinted line", `${CORNER}${SUBTITLE}.unread small{color:#3b82f6}`, "2 new messages"),
	],
	[
		mark("Bold", ".unread b{font-weight:800}b{font-weight:400}"),
		mark("Side bar", ".unread{border-left:4px solid #3b82f6}"),
	],
];

for (const viewport of [DESKTOP, PHONE]) {
	const device = viewport === DESKTOP ? "desktop" : "phone";
	it(`refines a design from the conversation, round after round, on ${device}`, { skip: BROWSER_SKIP }, async () => {
		const title = "Mark unread threads";
		const wants = (how: string, directions: readonly string[], words: string, answer: string) => [
			callAnswer("codemode", {
				code: `const board = tools.gdezan.chief.board;
					const { tickets: [{ id: taskId, questions }] } = await board.overview({ workStates: ["needs_you", "working"] });
					return board.refine_design({ taskId, questionId: questions.at(-1).id, how: ${js(how)}, directions: ${js(directions)}, words: ${js(words)} });`,
			}),
			answer,
		];
		const WANTS = {
			riff: "Riff on Dot, but make it calmer.",
			combine: "Combine Corner with Subtitle.",
			adjust: "Show Subtitle only while unread.",
			restart: "None of these. Start over, without colour.",
		};
		const news = (round: number) => `Round ${round} of the marks is on the ticket.`;
		await openFirst(viewport, {
			chiefs: [
				PLAN,
				news(1),
				...wants("riff", ["Dot"], WANTS.riff, "A calmer dot is being drawn."),
				news(2),
				...wants("combine", ["Corner", "Subtitle"], WANTS.combine, "The corner gets the subtitle."),
				...wants("adjust", [], WANTS.adjust, "The subtitle will show only while unread."),
				news(3),
				...wants("restart", [], WANTS.restart, "New directions are on their way."),
				news(4),
				"Noted.",
			],
		});
		const { browser } = shop.page;
		const go = join(shop.folder, "..", "round-");
		const round = (at: number) => [
			callAnswer("codemode", {
				code: `
					const { ticket: { taskId, attemptId, childSession } } = await tools.gdezan.chief.board.status({});
					while (await tools.read({ path: ${js(`${go}${at}`)} }).then(() => false, () => true)) await tools.read({ path: "package.json" }).catch(() => {});
					const directions = [];
					for (const { html, ...each } of ${js(ROUNDS[at])}) {
						const file = ${js(join(tmpdir(), "prototype-"))} + childSession + "/" + each.name + ".html";
						await tools.write({ path: file, content: html });
						directions.push({ ...each, file });
					}
					const known = (await tools.pi__things__workspace__things({})).find(({ kind }) => kind === "pi__html_widgets__widget")?.thing;
					const { widget } = await tools.gdezan.orchestrate.mode.make_prototype({ title: ${js(title)}, directions, ...(known === undefined ? {} : { widget: known }) });
					return tools.gdezan.chief.board.report({ taskId, attemptId, status: "needs_decision", outcome: "They work.", question: "How should unread threads stand out?",
						options: directions.map(({ name, wins, costs }) => ({ label: name, detail: "Best for: " + wins + ". Cost: " + costs + "." })), prototype: widget });`,
			}),
			"Asked.",
		];
		const letGo = (at: number) => writeFileSync(`${go}${at}`, "");
		const doer = await modelFor("Doer", [...ROUNDS.flatMap((_round, at) => round(at)), "Building it."]);
		await sendFirst();
		const state = () => [
			git(shop.folder, "rev-parse", "HEAD"),
			git(shop.folder, "status", "--porcelain"),
			git(shop.folder, "diff"),
		];
		const before = state();
		letGo(0);
		await asOwner((chief, ctx) =>
			chief.add(
				{ tickets: [{ title, goal: title, design: { first: true, why: "A dot or a line." }, model: doer }] },
				ctx,
			),
		);
		const shownRound = (at: number) =>
			boardWhen((now) => {
				const { workState, questions = [] } = titled(now, title) ?? {};
				return workState === "needs_you" && questions.at(-1)?.options?.[0]?.label === ROUNDS[at]![0]!.name;
			});
		const ticket = titled(await shownRound(0), title)!;
		const talk = `${TALK} [data-composer-field] [role=textbox]`;
		const send = async (words: string, answer: string) => {
			await browser.type(talk, words);
			await click(`${TALK} [data-composer-send]`);
			await says(TALK, answer);
		};
		const open = `[data-chief-ask="${ticket.id}"]`;
		const wishes = `[data-chief-ticket="${ticket.id}"] [data-chief-design-wishes]`;
		const press = viewport === PHONE ? (selector: string) => tap(browser, selector) : click;
		/** A finger's page shows the tickets or the conversation. */
		const turn = async () => {
			if (viewport === PHONE) await turnTickets();
		};
		const untouched = async () => {
			const { tasks } = await boardWhen(() => true);
			assert.deepEqual(Object.keys(tasks), [ticket.id], "it stays the same ticket");
			assert.equal(tasks[ticket.id]!.designChoice, undefined);
			assert.equal(git(ticket.worktreePath!, "status", "--porcelain"), "");
			assert.equal(git(ticket.worktreePath!, "rev-parse", "HEAD"), git(shop.folder, "rev-parse", "origin/HEAD"));
			assert.deepEqual(state(), before);
		};

		await says(TALK, news(1));
		await says(open, "Subtitle");
		await gone(`${open} [data-chief-design-wishes]`);
		await middle(open);
		await shot(`refine-1-${device}-dark`);
		await send(WANTS.riff, "A calmer dot is being drawn.");
		await untouched();
		letGo(1);
		await shownRound(1);
		await says(TALK, news(2));
		await send(WANTS.combine, "The corner gets the subtitle.");
		await send(WANTS.adjust, "The subtitle will show only while unread.");
		await untouched();
		await turn();
		if ((await browser.evaluate(`document.querySelector(${js(wishes)}) === null`)) === true)
			await press(`${rowOf(ticket)} [data-chief-unfold]`);
		await says(wishes, WANTS.adjust);
		await says(`${rowOf(ticket)} [data-chief-next-round]`, "Nothing is built until you choose.");
		await rests(wishes);
		await shot(`refine-2-${device}-dark`);
		await turn();
		letGo(2);
		await shownRound(2);
		await says(`${open} [data-chief-design-wishes]`, WANTS.combine);
		await middle(`${open} [data-chief-option="1"]`);
		await assertButtonsReached(browser, open, [
			"[data-chief-prototype]",
			"[data-chief-option]",
			"[data-chief-in-words]",
		]);
		await browser.evaluate(
			`document.querySelector(${js(open)}).scrollIntoView({ block: "start", behavior: "instant" })`,
		);
		await shot(`refine-3-${device}-dark`);
		await browser.colorScheme("light");
		await shot(`refine-3-${device}-light`);
		await browser.colorScheme("dark");
		await press(`${open} [data-chief-prototype]`);
		await shows("[data-chief-prototype-viewer] iframe");
		await (await widgetFrame()).until(`document.querySelector('[data-mark="Corner line"]') !== null`);
		await sleep(400, context);
		await shot(`refine-3-tried-${device}`);
		await press('[data-chief-prototype-viewer] button[aria-label="Close"]');
		await gone("[data-chief-prototype-viewer]");
		await untouched();
		await says(TALK, news(3));
		await send(WANTS.restart, "New directions are on their way.");
		letGo(3);
		await shownRound(3);
		await untouched();
		await says(TALK, news(4));
		await says(`${open} [data-chief-design-wishes]`, WANTS.restart);
		assert.equal(
			await browser.evaluate(
				`document.querySelector(${js(`${open} [data-chief-design-wishes]`)}).querySelectorAll("li").length`,
			),
			1,
			"a restart sets the earlier wishes aside",
		);
		await shot(`refine-4-${device}-dark`);
		const rounds = `${open} [data-chief-design-rounds]`;
		await middle(`${rounds} > summary`);
		await press(`${rounds} > summary`);
		const said = `${rounds} [data-chief-round-said]`;
		for (const words of ["more like Dot", "combine Corner + Subtitle", "start over", WANTS.adjust])
			await says(rounds, words);
		assert.equal(await browser.evaluate(`document.querySelectorAll(${js(said)}).length`), 4);
		await browser.evaluate(
			`document.querySelectorAll(${js(`${rounds} [data-chief-round]`)})[1].scrollIntoView({ block: "start", behavior: "instant" })`,
		);
		await rests(rounds);
		await shot(`refine-rounds-${device}-dark`);
		await middle(`${open} [data-chief-option="2"]`);
		await press(`${open} [data-chief-option="2"]`);
		const { tasks } = await boardWhen(({ tasks }) => tasks[ticket.id]!.designChoice !== undefined);
		assert.equal(tasks[ticket.id]!.designChoice?.choice, "Side bar");
		assert.equal(tasks[ticket.id]!.attempts.length, 1);
		assertNoErrors();
	});
}

const PROTOTYPE_VIEWER = "[data-chief-prototype-viewer]";

/** A ticket at work whose thread shows prototypes of its design. */
async function designing(viewport: Viewport) {
	const { id: taskId, childSession, worktreePath } = await atWork(viewport);
	const own = childSession!;
	const { browser } = shop.page;
	const touch = viewport === PHONE;
	const press = touch ? (selector: string) => tap(browser, selector) : click;
	const asServer = <T>(run: (ctx: Call) => Promise<T>) => shop.page.server.host.root(run, context);
	const pageWith = (names: readonly string[]) =>
		prototypePage({
			title: DOES,
			picker: "bottom",
			replay: false,
			directions: DIRECTIONS.filter(({ name }) => names.includes(name)).map(({ file, ...direction }) => ({
				...direction,
				html: readFileSync(join(MEDIA, "directions", `${file}.html`), "utf8"),
			})),
		});
	const by = { kind: "person", person: shop.page.as.person } as const;
	takePictures(worktreePath!);
	const now = async () => (await boardWhen(() => true)).tasks[taskId]!;
	return {
		taskId,
		touch,
		press,
		now,
		make: (...names: readonly string[]) =>
			asServer(async (ctx) => {
				const args = { workspace: own, name: "Directions", input: { html: pageWith(names) }, by };
				return (await makeThing(await ctx.get(Things, {}), WidgetKind, args, ctx)).thing;
			}),
		write: (prototype: WidgetId, ...names: readonly string[]) =>
			asServer(async (ctx) => {
				const held = await ctx.get(WidgetKind.contract, { workspace: own, thing: prototype });
				await withTicks(held, "write")!.writeVersion({ html: pageWith(names) }, ctx);
			}),
		remove: (prototype: WidgetId) =>
			asServer(async (ctx) => {
				const place = withTicks(await ctx.get(Workspace, { workspace: own }), "move")!;
				await place.removeThing({ thing: prototype }, ctx);
			}),
		ask: async (
			prototype: WidgetId,
			names: readonly string[],
			path: string,
			question = "Which direction should the list take?",
		) =>
			report(await now(), {
				status: "needs_decision",
				outcome: "They work.",
				question,
				options: DIRECTIONS.filter(({ name }) => names.includes(name)).map(({ name, wins, costs }) => ({
					label: name,
					detail: `Best for: ${wins}. Cost: ${costs}.`,
				})),
				prototype,
				visuals: [{ caption: "The list with its directions", path }],
			}),
		answer: async (choice: string, customText: string) => {
			const questionId = (await now()).questions.at(-1)!.id;
			await asOwner((chief, ctx) => chief.answerDecision({ taskId, questionId, choice, customText }, ctx));
			await boardWhen(({ tasks }) => tasks[taskId]!.mail.length === 0 && tasks[taskId]!.halt === undefined);
		},
		/** Opens a kept prototype, sees which direction it opens on, uses it, and closes it. */
		opened: async (from: string, name: string, file: string, picture?: string) => {
			await middle(from);
			await press(from);
			await shows(`${PROTOTYPE_VIEWER} iframe`);
			await still();
			const frame = await widgetFrame();
			await frame.until(`document.querySelector('[data-direction="${file}"]') !== null`);
			const picker = 'document.querySelector("#prototype-chrome").shadowRoot';
			assert.equal(await frame.read(`${picker}.querySelector("[aria-current]").textContent`), name);
			const [address, referrer, origin] = (await frame.read<string[]>(
				"[location.href, document.referrer, String(self.origin)]",
			))!;
			assert.match(address!, /\/design-page(\?v=\d)?$/, "nothing in its address lets anybody in");
			assert.deepEqual([referrer, origin], ["", "null"]);
			await frame.press(`document.querySelectorAll("[data-direction] nav button")[1]`, touch);
			await frame.until(`document.querySelector("[data-direction] p").textContent === "Replaced is shown."`);
			if (picture !== undefined) await shot(picture);
			await frame.press(`${picker}.querySelector(".proto-picker-item:not([aria-current])")`, touch);
			await frame.until(`${picker}.querySelector("[aria-current]").textContent !== ${js(name)}`);
			if (touch) await browser.evaluate("history.back()");
			else await press(`${PROTOTYPE_VIEWER} button[aria-label="Close"]`);
			await gone(PROTOTYPE_VIEWER);
			await holdsFocus(from);
		},
	};
}

for (const viewport of [DESKTOP, PHONE]) {
	const device = viewport === DESKTOP ? "desktop" : "phone";
	it(
		`shows both design rounds and opens the approved one after its widget is gone, on ${device}`,
		{
			skip: BROWSER_SKIP,
		},
		async () => {
			const { taskId, now, make, write, remove, ask, answer, opened, press, touch } = await designing(viewport);
			const { browser } = shop.page;
			const prototype = await make("Tabs", "Search");
			await ask(prototype, ["Tabs", "Search"], "before.png");
			await answer("", "Let me compare the decisions side by side.");
			await write(prototype, "Tabs", "Columns");
			await ask(prototype, ["Tabs", "Columns"], "after.png");
			await answer("Columns", "Keep the filter on top.");
			await remove(prototype);
			const round = (await now()).designRounds!.at(-1)!.id;
			await finish(await now(), "The list shows its columns side by side.", {
				briefing: "You see all decisions side by side, in columns.",
				visuals: [COLUMNS_VIEW],
			});
			await shop.page.open(await browser.evaluate<string>("location.pathname + location.search"));
			const card = `${TALK} [data-chief-ask="${taskId}"]`;
			await says(`${card} [data-chief-design-chosen]`, "Design: Columns, chosen by");
			await middle(card);
			await rests(card);
			await shot(`design-kept-${device}-dark`);
			await says(`${card} [data-chief-compared="matches"]`, "and it matches.");
			const view = `${card} [data-chief-beside="design"]`;
			await says(view, "Approved design");
			await says(view, "Built");
			await says(`${view} [data-chief-view]`, "390 × 480 · Replaced is shown · Press Replaced");
			await loaded(card);
			await middle(view);
			await rests(view);
			await bothThemes(`design-compared-${device}`);
			await assertButtonsReached(browser, view, ["[data-chief-frame] button"]);
			const built = `${view} [data-chief-frame="after"] button`;
			await press(built);
			await says(`[data-chief-viewer] [data-chief-sides="before"]`, "Approved design");
			if (touch) await press(`[data-chief-viewer] [data-chief-sides="both"]`);
			await waits(
				`[...document.querySelectorAll("[data-chief-viewer] img")].filter((each) => each.naturalWidth > 0).length === 2`,
			);
			await shot(`design-compared-viewer-${device}-dark`);
			if (touch) await browser.evaluate("history.back()");
			else await press(`[data-chief-viewer] button[aria-label="Close"]`);
			await gone("[data-chief-viewer]");
			// Work that differs is the thread's again, so only the open ticket says what.
			if (!touch) {
				const { chief } = await boardWhen(() => true);
				const { commit, revision } = (await now()).latestReport!;
				const verdict = (pass: boolean, interactions: DesignVerdict["interactions"]) =>
					asAgent(chief.session!, (held, ctx) =>
						held.review(
							{
								taskId,
								revision: revision!,
								commit: commit!,
								pass,
								designs: [{ round, ...COLUMNS_ALIKE, interactions }],
							},
							ctx,
						),
					);
				await verdict(false, { result: "differs", note: "Pressing Replaced changes nothing." });
				const row = `${SIDE} [data-chief-ticket="${taskId}"]`;
				await press(`${row} [data-chief-unfold]`);
				const unlike = `${row} [data-chief-compared="unlike"]`;
				await says(unlike, "it doesn't match yet:");
				await says(`${unlike} li`, "Pressing Replaced changes nothing.");
				await rests(unlike);
				await shot(`design-unlike-${device}-dark`);
				await press(`${row} [data-chief-unfold]`);
				await verdict(true, COLUMNS_ALIKE.interactions);
				await shows(card);
			}
			const opener = `${card} [data-chief-design-chosen] [data-chief-saved-prototype]`;
			await opened(opener, "Columns", "columns", `design-kept-columns-${device}`);

			const rounds = `${card} [data-chief-design-rounds]`;
			await middle(`${rounds} > summary`);
			await press(`${rounds} > summary`);
			const places = (await now()).designRounds!.map(({ id }) => `${rounds} [data-chief-round="${id}"]`);
			const [first, second] = places as [string, string];
			await says(first, "asked for another round");
			await says(first, "Let me compare the decisions side by side.");
			await says(second, "chose Columns");
			await says(second, "Keep the filter on top.");
			await shows(`${second} [data-chief-round-approved]`);
			await gone(`${first} [data-chief-round-approved]`);
			for (const each of places) {
				await loaded(each);
				await middle(`${each} [data-chief-saved-prototype]`);
				await assertButtonsReached(browser, each, ["[data-chief-saved-prototype]", "[data-chief-frame] button"]);
			}
			await browser.evaluate(
				`document.querySelector(${js(rounds)}).scrollIntoView({ block: "start", behavior: "instant" })`,
			);
			await rests(rounds);
			await bothThemes(`design-rounds-${device}`);
			await opened(`${first} [data-chief-saved-prototype]`, "Tabs", "tabs", `design-kept-tabs-${device}`);

			await asOwner((chief, ctx) => chief.accept({ taskId }, ctx));
			await boardWhen(({ tasks }) => tasks[taskId]!.execution === "archived");
			if (touch) await turnTickets();
			const receipt = `${SIDE} [data-chief-shipped="${taskId}"] button`;
			await middle(receipt);
			await press(receipt);
			await press(`[data-chief-popup] [data-chief-design-chosen] [data-chief-saved-prototype]`);
			await shows(`${PROTOTYPE_VIEWER} iframe`);
			await (await widgetFrame()).until(`document.querySelector('[data-direction="columns"]') !== null`);
			assertNoErrors();
		},
	);

	it(
		`asks for one change of a design and says which of two designs each view stands beside, on ${device}`,
		{ skip: BROWSER_SKIP },
		async () => {
			const { taskId, now, make, ask, answer, press, touch } = await designing(viewport);
			const { browser } = shop.page;
			const names = ["Tabs", "Columns"];
			await ask(await make(...names), names, "before.png");
			await answer("Columns", "");
			await ask(await make(...names), names, "after.png", "Which menu should a row open?");
			await answer("Columns", "");
			const [list, menu] = (await now()).designRounds!.map(({ id }) => id) as [string, string];
			const differs = "A press on Replaced opens a page of its own, not the column.";
			await report(await now(), {
				status: "needs_decision",
				outcome: "The column is too narrow.",
				question: "Open replaced decisions on their own page?",
				reason: "Their text is long.",
				designChange: { round: list, side: "interactions", differs },
			});
			await shop.page.open(await browser.evaluate<string>("location.pathname + location.search"));
			const card = `${TALK} [data-chief-ask="${taskId}"]`;
			await says(card, 'Approved design: "Columns", for "Which direction should the list take?"');
			await says(card, differs);
			await says(card, CHANGE_OPTIONS.keep.label);
			await middle(card);
			await rests(card);
			await bothThemes(`design-change-${device}`);
			await answer(CHANGE_OPTIONS.agree.label, "");
			const agreed = (await now()).answers!.at(-1)!;
			assert.partialDeepStrictEqual(agreed.agreed, { round: list, side: "interactions", differs });

			const visuals = [list, menu].map((round) => ({ ...COLUMNS_VIEW, design: { ...COLUMNS_VIEW.design, round } }));
			await finish(await now(), "Replaced decisions have a page.", { visuals });
			const { latestReport } = await now();
			const { chief } = await boardWhen(() => true);
			const interactions = { result: "agreed" as const, note: "Chief's own words", answers: [agreed.id] };
			const designs = [
				{ round: list, ...COLUMNS_ALIKE, interactions },
				{ round: menu, ...COLUMNS_ALIKE },
			];
			const { revision, commit } = latestReport!;
			const verdict = { taskId, revision: revision!, commit: commit!, pass: true, designs };
			await asAgent(chief.session!, (held, ctx) => held.review(verdict, ctx));
			await says(`${card} [data-chief-compared="agreed"]`, differs);
			const text = await browser.evaluate<string>(`document.querySelector(${js(card)}).textContent`);
			assert.ok(!text.includes("Chief's own words"), "the card shows what the person agreed to");
			const views = `${card} [data-chief-view-of`;
			await says(`${views}="${list}"]`, "Which direction should the list take?");
			await says(`${views}="${menu}"]`, "Which menu should a row open?");
			await loaded(card);
			await middle(`${views}="${menu}"]`);
			await rests(card);
			await bothThemes(`design-two-${device}`);
			await middle(`${card} [data-chief-compared="agreed"]`);
			await shot(`design-agreed-${device}-dark`);
			await press(`${card} [data-chief-beside="design"] [data-chief-frame="after"] button`);
			await says(`[data-chief-viewer] [data-chief-view-of="${list}"]`, "Which direction should the list take?");
			await shot(`design-two-viewer-${device}-dark`);
			if (touch) await browser.evaluate("history.back()");
			else await press(`[data-chief-viewer] button[aria-label="Close"]`);
			await gone("[data-chief-viewer]");
			assertNoErrors();
		},
	);

	it(
		`keeps the pages of designs that still wait after Undo and cleanup, and shows no other direction as the chosen one, on ${device}`,
		{
			skip: BROWSER_SKIP,
		},
		async () => {
			const { taskId, now, make, remove, ask, answer, opened, press, touch } = await designing(viewport);
			const { browser } = shop.page;
			const list = await make("Tabs", "Search");
			await ask(list, ["Tabs", "Columns"], "before.png");
			await answer("Columns", "Side by side, please.");
			if (touch) await turnTickets();
			const row = `${SIDE} [data-chief-ticket="${taskId}"]`;
			await press(`${row} [data-chief-unfold]`);
			const chosen = `${row} [data-chief-design-chosen]`;
			await says(chosen, "Design: Columns, chosen by");
			await says(`${chosen} [data-chief-not-in-prototype]`, "finds no direction “Columns”");
			await says(`${chosen} [data-chief-saved-prototype]`, "Open the prototype");
			await rests(chosen);
			await shot(`design-not-in-prototype-${device}-dark`);
			await opened(`${chosen} [data-chief-saved-prototype]`, "Tabs", "tabs");

			const answered = (await now()).questions.at(-1)!;
			await asOwner((chief, ctx) =>
				chief.undoDecision({ taskId, questionId: answered.id, decisionId: answered.answer!.decisionId }, ctx),
			);
			const detail = await make("Tabs", "Columns");
			await ask(detail, ["Tabs", "Columns"], "after.png", "And how should one decision open?");
			assert.equal((await now()).questions.filter(({ answer }) => answer === undefined).length, 2);
			for (const each of [list, detail]) await remove(each);
			await shop.page.open(await browser.evaluate<string>("location.pathname + location.search"));

			const card = `${TALK} [data-chief-ask="${taskId}"]`;
			const rounds = `${card} [data-chief-design-rounds]`;
			await middle(`${rounds} > summary`);
			await press(`${rounds} > summary`);
			const places = (await now()).designRounds!.map(({ id }) => `${rounds} [data-chief-round="${id}"]`);
			assert.equal(places.length, 2);
			await says(`${places[0]} [data-chief-round-said="taken-back"]`, "Side by side, please.");
			for (const each of places) {
				await says(`${each} [data-chief-round-open]`, "Waits for a choice");
				await gone(`${each} [data-chief-round-approved]`);
				await gone(`${each} [data-chief-not-in-prototype]`);
				await loaded(each);
				await opened(`${each} [data-chief-saved-prototype]`, "Tabs", "tabs");
			}
			await browser.evaluate(
				`document.querySelector(${js(rounds)}).scrollIntoView({ block: "start", behavior: "instant" })`,
			);
			await rests(rounds);
			await shot(`design-rounds-wait-${device}-dark`);
			assertNoErrors();
		},
	);
}

for (const viewport of [DESKTOP, PHONE]) {
	const device = viewport === DESKTOP ? "desktop" : "phone";
	it(`shows Chief's own subagents on ${device}`, { skip: BROWSER_SKIP }, async () => {
		const reply = "I started two checks before we ship.";
		// Chief's subagents have no shell to wait in.
		const reading = callAnswer("codemode", { code: "await new Promise(() => {});" });
		const helpers = { reviewer: null, worker: null } as Record<"reviewer" | "worker", ModelChoice | null>;
		await openFirst(viewport, {
			threads: [callAnswer("bash", { command: "tail -f /dev/null" })],
			chiefs: async () => {
				helpers.reviewer = await modelFor("Reviewer", [reading]);
				helpers.worker = await modelFor("Writer", ["CSV export works offline.\n\nAll six sample files matched."]);
				return [
					callAnswer("codemode", {
						code: `
							const spawn = tools.pi__subagents__tools__spawn;
							await spawn({ name: "reviewer-export", task: "Check all formats." });
							await spawn({ name: "sample-files", task: "Compare the samples." });`,
					}),
					reply,
					"The samples match.",
					"Noted.",
				];
			},
		});
		await asOwner((shared, ctx) => shared.setRules({ models: helpers }, ctx), shop.pi);
		await sendFirst(reply);
		const { browser } = shop.page;
		const press = viewport === PHONE ? (selector: string) => tap(browser, selector) : click;
		await asOwner((chief, ctx) => chief.add({ tickets: [{ title: DOES, goal: DOES, useWorktree: false }] }, ctx));
		const board = await boardWhen((now) => titled(now, DOES)?.workState === "working");
		const ticket = rowOf(titled(board, DOES)!);
		await shows(ticket);
		const pill = `${TALK} [data-subagents-pill]`;
		const list = "[data-subagents-list]";
		const reviewer = `${list} [data-subagents-row="reviewer-export"]`;
		const writer = `${list} [data-subagents-row="sample-files"]`;
		const report = `${TALK} [data-subagent-end="sample-files"]`;
		const pane = '[data-chief-drawer="view"] [data-subagents-pane]';
		const stop = '[data-subagents-act="stop"]';
		const clear = '[data-subagents-act="clear"]';
		await says(pill, "1 working");
		await says(report, "CSV export works offline.");
		await still();
		await assertButtonsReached(browser, report, ["[data-subagent-more]", "[data-subagent-open]"]);
		await press(`${report} [data-subagent-more]`);
		await says(report, "All six sample files matched.");
		await shot(`subagents-${device}-dark`);
		await assertButtonsReached(browser, `${TALK} [data-subagents-bar]`, ["[data-subagents-pill]"]);
		await press(pill);
		await shows(`${reviewer} ${stop}`);
		await shows(`${writer} ${clear}`);
		await still();
		assert.equal(await browser.evaluate(`document.querySelectorAll('${list} [data-subagents-row]').length`), 2);
		await assertButtonsReached(browser, list, ["[data-subagents-close]"]);
		await assertButtonsReached(browser, reviewer, ["button:first-child", stop]);
		await assertButtonsReached(browser, writer, ["button:first-child", clear]);
		await assertButtonsReached(browser, `${list} footer`, [
			"[data-subagents-stop-all]",
			"[data-subagents-clear-all]",
		]);
		await browser.colorScheme("light");
		await shot(`subagents-${device}-light`);
		await press(`${writer} button:first-child`);
		await gone(list);
		await says(pane, "All six sample files matched.");
		await says('[data-chief-drawer="view"] h2', "sample-files");
		await shot(`subagent-pane-${device}-light`);
		await assertButtonsReached(browser, '[data-chief-drawer="view"] > header', ["[data-chief-close]"]);
		await press("[data-chief-close]");
		await gone(pane);
		await assertButtonsReached(browser, `${TALK} [data-subagent-line="working"]`, ["[data-subagent-open]"]);
		await press(`${TALK} [data-subagent-open="reviewer-export"]`);
		await shows(`${pane} [role=textbox]`);
		await says('[data-chief-drawer="view"] h2', "reviewer-export");
		await press("[data-chief-close]");
		await gone(pane);
		await press(pill);
		await press(`${writer} ${clear}`);
		await gone(writer);
		await press(`${reviewer} ${stop}`);
		await shows(`${reviewer} ${clear}`);
		await press(`${reviewer} ${clear}`);
		await gone(list);
		await gone(pill);
		await waits(`document.activeElement.matches('${TALK} [data-composer-field] [data-message]')`);
		if (viewport === PHONE) await turnTickets();
		await assertButtonsReached(browser, ticket, ["[data-chief-unfold]"]);
		assert.equal(titled(await boardWhen(() => true), DOES)?.workState, "working");
		assertNoErrors();
	});
}

const FIELD = `${SIDE} [data-chief-search-field]`;
const TANK = "Read the tank gauge at night";
const LIME = "The tank gauge at the north pier drifts when it rains.";

it(
	"finds earlier tickets and messages, opens a message, and drops what the reader may no longer read",
	{ skip: BROWSER_SKIP },
	async () => {
		const cites = callAnswer("codemode", {
			code: `
				const board = tools.gdezan.chief.board;
				for (;;) {
					const [hit] = (await board.search({ query: "tank gauge" })).hits;
					const cited = hit?.reach === "open" && await board.read_conversation({ session: hit.session, query: "drifts" })
						.then(({ page }) => board.cite({ messages: [page + "/1"] })).then(() => true, () => false);
					if (cited) return;
					await tools.bash({ command: "sleep 0.3" });
				}`,
		});
		await openFirst(DESKTOP, { chiefs: [PLAN, cites, "It was seen before."] });
		const { browser, server } = shop.page;
		await sendFirst();
		const { session: chiefs } = (await boardWhen(({ chief }) => chief.session !== null)).chief;
		const shared = (at: WorkspaceId, ctx: Call) =>
			ctx.get(Workspace, { workspace: at }).then((place) => withTicks(place, "share")!);
		const byOwner = { principal: shop.page.as };
		const party = { kind: "agent", session: chiefs! } as const;
		await server.host.root(
			async (ctx) => (await shared(shop.shop, ctx)).setRole({ party, role: "viewer" }, ctx),
			context,
			byOwner,
		);
		await asOwner(async (chief, ctx) => {
			await chief.setRules({ threads: 2 }, ctx);
			const tickets = [
				{ title: TANK, goal: "Show the level in the dark." },
				{ title: DOES, goal: "Store what every tank reports while the pier has no signal." },
				...Array.from({ length: 20 }, (_, at) => ({
					title: `Check the tank at pier ${at + 1}`,
					goal: "Compare it with the chart.",
					holdQueue: true,
				})),
				{ title: LATER, goal: "Draw each station.", holdQueue: true },
			];
			await chief.add({ tickets: tickets.map((each) => ({ ...each, useWorktree: false })) }, ctx);
		});
		const isRunning = (now: Board) => [TANK, DOES].every((title) => titled(now, title)?.workState === "working");
		const board = await boardWhen(isRunning);
		const [tank, does] = [titled(board, TANK)!, titled(board, DOES)!];
		await asOwner((chief, ctx) => chief.sendToChild({ taskId: tank.id, text: LIME }, ctx));
		await asOwner((chief, ctx) => chief.resolve({ taskId: does.id, reason: "Another team keeps it." }, ctx));
		await boardWhen((now) => now.tasks[does.id]!.execution === "archived");
		for (const waits = within("the message in the index", context); ; await sleep(200, waits)) {
			const { hits } = await asOwner((chief, ctx) => chief.search({ query: "drifts" }, ctx));
			if (hits.length > 0) break;
		}

		const searches = async (words: string) => {
			await click(FIELD);
			await browser.escape();
			await waits(`document.querySelector(${js(FIELD)}).value === ""`);
			await browser.type(FIELD, words);
		};
		await browser.type(`${TALK} [role=textbox]`, "Is the gauge right?");
		await click(`${TALK} [data-composer-send]`);
		await says(TALK, "It was seen before.");
		await says(`${TALK} [data-chief-source-message]`, LIME);
		assert.equal(
			await browser.evaluate(`document.querySelectorAll(${js(`${TALK} [data-chief-sources]`)}).length`),
			1,
			"those that failed before show nothing",
		);
		await shot("cited-dark");
		await searches("drifts");
		const found = `${SIDE} [data-chief-message]`;
		await says(found, "north pier drifts");
		await searches("signal");
		await shows(`${SIDE} [data-chief-found="${does.id}"] [data-chief-reach="archived"]`);
		await shot("search-archived-dark");
		await click(`${SIDE} [data-chief-found="${does.id}"] [data-chief-restore]`);
		await click(`${SIDE} [data-chief-found="${does.id}"] [data-chief-found-open]`);
		await waits(`location.pathname.includes(${js(does.childSession)})`);
		await shows("[data-coding-session]");

		const sam = await newPerson(server, { name: "Sam", in: [shop.shop], role: "viewer" }, context);
		// Pi Roam made Chief's session private as its agent was let into the project.
		const reader = { party: { kind: "person", person: sam.person }, role: "viewer" } as const;
		await server.host.root(async (ctx) => (await shared(chiefs!, ctx)).setRole(reader, ctx), context, byOwner);
		const { token } = await server.host.root(async (ctx) => {
			const by = { provider: "test", subject: sam.person, label: "browser test", kind: "browser" } as const;
			return (await ctx.get(SignIns, {})).issue({ person: sam.person, name: sam.name, ...by }, ctx);
		}, context);
		await browser.evaluate(`localStorage.setItem(${js(SIGN_IN_STORAGE)}, ${js(token)})`);
		const { thing } = await server.host.root((ctx) => nearest(shop.shop, ctx), context, { principal: shop.page.as });
		await shop.page.open(`/w/${shop.pi}/${shop.shop}/t/${thing}?app=pi.coding.app`);
		await shows(FIELD);
		await browser.type(FIELD, "tank");
		const hits = `document.querySelectorAll(${js(`${SIDE} [data-chief-found], ${found}`)}).length`;
		await waits(`${hits} === 20`);
		assert.equal(
			await browser.evaluate(`document.querySelector(${js(SIDE)}).innerText.includes(${js(LATER)})`),
			false,
		);
		await shot("search-dark");
		await click(`${SIDE} [data-chief-search-more]`);
		await says(found, "north pier drifts");
		await gone(`${SIDE} [data-chief-search-more]`);

		await searches("tank gauge");
		await says(found, "north pier drifts");
		const row = `${SIDE} [data-chief-found="${tank.id}"]`;
		await shows(`${row} [data-chief-found-open]`);
		await shot("search-few-dark");
		await browser.colorScheme("light");
		await shot("search-few-light");
		await browser.colorScheme("dark");
		await assertButtonsReached(browser, row, ["[data-chief-found-open]"]);
		await browser.size(PHONE);
		await turnTickets();
		await says(found, "north pier drifts");
		await assertButtonsReached(browser, row, ["[data-chief-found-open]"]);
		await shot("search-phone-dark");
		await browser.size(DESKTOP);
		// A page that counts as unseen holds no thread ahead, so the thread is as cold as on a first visit.
		const unseen = (await browser.call("Page.addScriptToEvaluateOnNewDocument", {
			source: `Object.defineProperty(Document.prototype, "visibilityState", { get: () => "hidden" })`,
		})) as { identifier: string };
		const { thing: chiefThing } = await server.host.root((ctx) => nearest(shop.shop, ctx), context, byOwner);
		const chiefPage = `/w/${shop.pi}/${shop.shop}/t/${chiefThing}?app=pi.coding.app`;
		/** Presses `link` while nothing sent arrives: what shows, and whether the thread's conversation was asked for. */
		const pressCold = async (link: string, name: string) => {
			await holdRequests(browser);
			await click(link);
			await waits(
				`document.querySelector("[data-gd-shapes], [data-transcript-loading]")?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`,
			);
			assert.deepEqual(
				await browser.evaluate(
					`[...document.querySelectorAll(${js(`${TALK}, ${FIELD}, [data-chief-source-message]`)})]
						.filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.outerHTML.slice(0, 80))`,
				),
				[],
				"nothing of Chief's page",
			);
			await waits(
				`sent.some((each) => each.includes("pi.sessions.agent-conversation") && each.includes(${js(tank.childSession)}))`,
			);
			await shot(name);
			await browser.evaluate("resume()");
			await waits(`location.pathname.includes(${js(tank.childSession)})`);
			await says("[data-coding-session]", LIME);
		};
		await shop.page.open(chiefPage);
		await shows(FIELD);
		await searches("tank gauge");
		await says(found, "north pier drifts");
		await pressCold(found, "search-cold-wait-dark");
		await shot("search-opened-dark");
		await browser.evaluate("history.back()");
		await says(found, "north pier drifts");

		const source = `${TALK} [data-chief-source-message]`;
		await shop.page.open(chiefPage);
		await says(source, LIME);
		await pressCold(source, "cited-cold-wait-dark");
		await browser.evaluate("history.back()");
		await says(source, TANK);
		await browser.call("Page.removeScriptToEvaluateOnNewDocument", unseen);
		await shop.page.open(chiefPage);
		await searches("tank gauge");
		await says(found, "north pier drifts");

		await click(`${row} [data-chief-unfold]`);
		await shows(`${row} [data-chief-open]`);
		await shows(`${row} [data-chief-found-open]`);
		await rests(`${row} [data-chief-found-open]`);
		await assertButtonsReached(browser, row, ["[data-chief-open]", "[data-chief-found-open]"]);
		const chip = `${TALK} [data-chief-go="${tank.id}"]`;
		await shows(`${chip}:enabled`);
		await shot("search-unfolded-dark");
		/** All that Pi Roam gives Sam's browser of Chief's conversation. */
		const feed = () =>
			server.host.root(
				async (ctx) => {
					const at = { session: chiefs!, conversation: ROOT_CONVERSATION };
					const held = withTicks(await ctx.get(AgentConversation, at), "read")!;
					return JSON.stringify(await held.entries({ order: "descending", limit: 100 }, ctx));
				},
				context,
				{ principal: sam },
			);
		assert.match(await feed(), /chief-page-/);
		assert.doesNotMatch(await feed(), /north pier/, "also while Sam may read the source");

		await server.host.root(
			async (ctx) => (await shared(tank.childSession!, ctx)).setPrivate({ private: true }, ctx),
			context,
			byOwner,
		);
		await gone(source);
		await says(TALK, "It was seen before.");
		await shows(`${TALK} [data-chief-source-gone]`);
		await gone(found);
		await shows(`${row} [data-chief-reach="unavailable"]`);
		await gone(`${row} [data-chief-found-open]`);
		await gone(`${row} [data-chief-open]`);
		await shows(`${row}:has([data-open])`);
		await shows(`${chip}:disabled`);
		assert.equal(await browser.evaluate(`document.body.innerText.includes("drifts")`), false);
		await shot("search-revoked-dark");

		await searches("submarine");
		await shows(`${SIDE} [data-chief-search-none]`);
		await shot("search-none-dark");
		assertNoErrors();
	},
);

it("shows more of a search past 500 tickets, each once", { skip: BROWSER_SKIP }, async () => {
	const COUNT = 505;
	await openFirst(DESKTOP);
	const { browser } = shop.page;
	await sendFirst();
	const tickets = Array.from({ length: COUNT }, (_, at) => ({
		title: `Check pier ${at + 1}`,
		goal: "Compare it with the chart.",
		holdQueue: true,
	}));
	await asOwner((chief, ctx) => chief.add({ tickets }, ctx));
	await browser.type(FIELD, "pier");
	const more = `${SIDE} [data-chief-search-more]`;
	const hits = `document.querySelectorAll(${js(`${SIDE} [data-chief-found]`)}).length`;
	for (let shown = 20; shown < COUNT; shown += 20) {
		await waits(`${hits} === ${shown}`);
		await browser.evaluate(`document.querySelector(${js(more)}).click()`);
	}
	await waits(`${hits} === ${COUNT}`);
	await gone(more);
	const ids = `new Set([...document.querySelectorAll(${js(`${SIDE} [data-chief-found]`)})].map((each) => each.dataset.chiefFound)).size`;
	assert.equal(await browser.evaluate(ids), COUNT);
	assert.equal(
		await browser.evaluate(`document.querySelector(${js(`${SIDE} [data-chief-search="failed"]`)}) === null`),
		true,
	);
	assertNoErrors();
});

it("opens a thread from Chief's own session only while it is in the project", { skip: BROWSER_SKIP }, async () => {
	await openFirst(DESKTOP);
	const { browser, server, as } = shop.page;
	await sendFirst();
	const { session: chiefs } = (await boardWhen(({ chief }) => chief.session !== null)).chief;
	await asOwner((chief, ctx) =>
		chief.add({ tickets: [{ title: TANK, goal: "Show the level.", useWorktree: false }] }, ctx),
	);
	const isWorking = (now: Board) => titled(now, TANK)?.workState === "working";
	const tank = titled(await boardWhen(isWorking), TANK)!;
	for (const waits = within("the message in the index", context); ; await sleep(200, waits)) {
		const { hits } = await asOwner((chief, ctx) => chief.search({ query: "export week" }, ctx));
		if (hits.some(({ kind }) => kind === "message")) break;
	}
	await browser.type(FIELD, "export week");
	await click(`${SIDE} [data-chief-message]`);
	await waits(`location.pathname.includes(${js(chiefs)}) && document.querySelector("[data-chief-page]") === null`);
	const chip = `[data-coding-session] [data-chief-go="${tank.id}"]`;
	await shows(`${chip}:enabled`);
	await shot("own-session-dark");
	await click(chip);
	await waits(`location.pathname.includes(${js(tank.childSession)})`);
	await browser.evaluate("history.back()");
	await shows(`${chip}:enabled`);

	await server.host.root(
		async (ctx) =>
			withTicks(await ctx.get(Workspace, { workspace: shop.shop }), "move")!.moveWorkspace(
				{ workspace: tank.childSession!, to: shop.notes },
				ctx,
			),
		context,
		{ principal: as },
	);
	await shows(`${chip}:disabled`);
	await shot("own-session-moved-dark");
	assertNoErrors();
});

for (const [where, viewport] of Object.entries({ desktop: DESKTOP, phone: PHONE }))
	it(`says on a resting ticket whose repair it waits for, on a ${where}`, { skip: BROWSER_SKIP }, async () => {
		await openFirst(viewport);
		await sendFirst();
		const atRest = async (title: string) => {
			const asked = { title, goal: `${title}, for every station.`, useWorktree: false };
			await asOwner((chief, ctx) => chief.add({ tickets: [asked] }, ctx));
			const isAtRest = (ticket?: Ticket) =>
				ticket?.workState === "working" && ticket.childSession !== null && ticket.execution === "idle";
			return titled(await boardWhen((now) => isAtRest(titled(now, title))), title)!;
		};
		const [does, later] = [await atRest(DOES), await atRest(LATER)];
		if (viewport === PHONE) await turnTickets();
		await shows(rowOf(later));
		await shot(`repair-before-${where}`);
		const claim = { command: "npm test", test: "adds up", error: "2 is not 3", base: "a".repeat(40) };
		for (const { id, childSession } of [does, later])
			await asAgent(childSession!, (chief, ctx) => chief.claimFailure({ taskId: id, ...claim }, ctx));
		await says(rowOf(later), `Waits on: ${DOES}`);
		assert.equal(
			await shop.page.browser.evaluate(`document.querySelector(${js(rowOf(does))}).innerText.includes("Waits on")`),
			false,
			"its owner is at work on it",
		);
		await shot(`repair-${where}`);
		assertNoErrors();
	});

const DESK_NAMED = "which can't be reached";
/** Has the project's work done on the desk. */
const workOnDesk = () =>
	shop.page.server.host.root(async (ctx) => {
		const nearestOf = async (kind: typeof Desk.name | typeof SessionDefaultsKind.name, workspace: WorkspaceId) => {
			const { list } = await ctx.get(ThingsList, { workspace, kind, from: "" });
			return (await until(list, ({ rows }) => rows.length > 0, within(kind, ctx))).rows.at(-1)!;
		};
		const machine = (await nearestOf(Desk.name, shop.pi)).thing as MachineId;
		const thing = idOf(SessionDefaultsKind, await nearestOf(SessionDefaultsKind.name, shop.shop))!;
		const defaults = await ctx.get(SessionDefaultsKind.contract, { workspace: shop.shop, thing });
		const location = { kind: "folder", location: { machine, folder: ids.folder(shop.deskFolder) } } as const;
		await withTicks(defaults, "edit")!.setFields({ location }, ctx);
	}, context);

for (const [where, viewport] of Object.entries({ desktop: DESKTOP, phone: PHONE }))
	it(`says on each ticket which machine it waits for, on a ${where}`, { skip: BROWSER_SKIP }, async () => {
		process.env[DESK_RUNS] = "1";
		try {
			await openFirst(viewport);
			await workOnDesk();
			await sendFirst();
			const add = (title: string, more: object = {}) =>
				asOwner((chief, ctx) =>
					chief.add(
						{ tickets: [{ title, goal: `${title}, for every station.`, useWorktree: false, ...more }] },
						ctx,
					),
				);
			await add(DOES);
			const { tasks } = await boardWhen((now) => titled(now, DOES)?.execution === "idle");
			const does = Object.values(tasks)[0]!;
			await shop.deskOff();
			await add(LATER);
			await add(LAST, { holdQueue: true });
			const later = titled(await boardWhen((now) => titled(now, LAST) !== undefined), LATER)!;
			await sleep(3_000, context);
			if (viewport === PHONE) await turnTickets();
			await shot(`outage-${where}`);
			await says(rowOf(does), DESK_NAMED);
			await says(rowOf(later), DESK_NAMED);
			await says(`${SIDE} [data-chief-standing="held"]`, "On hold");
			assertNoErrors();
		} finally {
			delete process.env[DESK_RUNS];
			delete process.env[DESK_OFF];
		}
	});

it("loads closed ticket details only when their receipt opens", { skip: BROWSER_SKIP }, async (t) => {
	await openFirst(DESKTOP);
	await sendFirst();
	const reason = "The ferries now share a single gauge.";
	const cancelled = "The tide chart was retired.";
	const [first, second] = await asOwner((chief, ctx) =>
		chief.add(
			{
				tickets: [DOES, LATER].map((title) => ({ title, goal: title, holdQueue: true })),
			},
			ctx,
		),
	);
	await asOwner(async (chief, ctx) => {
		await chief.resolve({ taskId: first!.id, reason }, ctx);
		await chief.cancel({ taskId: second!.id, reason: cancelled }, ctx);
	});
	const { browser } = shop.page;
	const received = await trackReceived(browser, reason, cancelled);
	await browser.reload();
	await says(TALK, SPLIT);
	const row = `${SIDE} [data-chief-shipped="${first!.id}"]`;
	await says(row, DOES);
	await assertButtonsReached(browser, row, ["button"]);
	await received.checkBytes(t);
	assert.deepEqual(await received.markers(), []);
	await click(`${row} button`);
	await says('[data-chief-popup="receipt"]', reason);
	assert.deepEqual(await received.markers(), [reason]);
	await shot("on-demand-receipt");
	assertNoErrors();
});

it("keeps unmentioned closed tickets off a phone until Tickets opens", { skip: BROWSER_SKIP }, async (t) => {
	await openFirst(PHONE);
	await sendFirst();
	const { browser } = shop.page;
	const archive = Array.from({ length: 24 }, (_, i) => ({
		title: `Past trip ${i}`,
		goal: "Reconcile the trip expenses.",
		context: "Archive this completed trip. ".repeat(500),
		holdQueue: true,
	}));
	await asOwner(async (chief, ctx) => {
		const old = await chief.add({ tickets: archive }, ctx);
		for (const ticket of old) await chief.cancel({ taskId: ticket.id }, ctx);
	});
	const [started, other] = await asOwner((chief, ctx) =>
		chief.add(
			{
				tickets: [
					{ title: DOES, goal: DOES, useWorktree: false },
					{ title: LATER, goal: LATER, holdQueue: true },
				],
			},
			ctx,
		),
	);
	await shows(`${TALK} [data-chief-go="${started!.id}"]`);
	await asOwner(async (chief, ctx) => {
		await chief.resolve({ taskId: started!.id, reason: "The onboard store is ready." }, ctx);
		await chief.cancel({ taskId: other!.id, reason: "We no longer need the chart." }, ctx);
	});
	await boardWhen((now) => now.tasks[started!.id]?.execution === "archived");
	const received = await trackReceived(browser, LATER, LAST, "Archive this completed trip.");
	await browser.reload();
	await says(TALK, SPLIT);
	const chip = `${TALK} [data-chief-dispatch] [data-chief-pop="receipt"]`;
	await says(chip, DOES);
	await tap(browser, chip);
	await says('[data-chief-popup="receipt"]', "The onboard store is ready.");
	await browser.escape();
	await gone('[data-chief-popup="receipt"]');
	await tap(browser, "[data-chief-more]");
	await shows("[data-chief-menu]");
	await tap(browser, '[data-chief-pop="fresh"]');
	await says("[data-chief-fresh-sheet] [data-chief-kept]", `${archive.length + 2} tickets`);
	await browser.back();
	await gone("[data-chief-fresh-sheet]");
	await received.checkBytes(t);
	assert.deepEqual(await received.markers(), []);
	await turnTickets();
	const row = `${SIDE} [data-chief-shipped="${other!.id}"]`;
	await says(row, LATER);
	assert.deepEqual(await received.markers(), [LATER]);
	await assertButtonsReached(browser, row, ["button"]);
	await tap(browser, `${row} button`);
	await says('[data-chief-popup="receipt"]', "We no longer need the chart.");
	await shot("phone-closed-on-demand");
	await browser.escape();
	await gone('[data-chief-popup="receipt"]');
	await turnTickets();
	await says(chip, DOES);
	const [added] = await asOwner((chief, ctx) =>
		chief.add({ tickets: [{ title: LAST, goal: LAST, holdQueue: true }] }, ctx),
	);
	await shows(rowOf(added!));
	await browser.evaluate("window.receivedMarkers.clear()");
	await asOwner((chief, ctx) => chief.cancel({ taskId: added!.id }, ctx));
	await gone(rowOf(added!));
	await still();
	assert.deepEqual(await received.markers(), []);
	await turnTickets();
	await says(row, LATER);
	await says(`${SIDE} [data-chief-shipped="${added!.id}"]`, LAST);
	assertNoErrors();
});
