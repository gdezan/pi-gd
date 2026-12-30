// A project's Chief outside its page, on a real server: its state at the project's name, the way to its page, and the
// quick note.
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
import { assertButtonsReached, hover, tap } from "../../../test/pointer.ts";
import { CERTIFICATES, EXPORT, GAPS, holdRequests, OUTAGES, openShop, type Shop } from "../../../test/shop.ts";
import { SessionWords } from "../../gd-ui/contract.ts";
import { type Board, ChiefKind, type Ticket } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [
	PLUGIN,
	...["tickets", "orchestrate", "gd-ui", "gd-git", "text-generator"].map((name) => join(PLUGIN, "..", name)),
];
const js = JSON.stringify;

const NOTE = "[data-chief-note]";
const FIELD = `${NOTE} [role="textbox"]`;
const PAGE = "[data-chief-page]";
/** The ⋯ of a session's bar on a phone. */
const MORE = "[data-gd-phone-head] [data-gd-views]";
const ANSWER = "That is a ticket now, 4th in line.";

type Call = Ctx<PiRoamPrincipal>;

let shop: Shop;
afterEach(() => shop?.close());

const waits = (expression: string) => shop.page.browser.wait(expression);
const shows = (selector: string) => waits(`document.querySelector(${js(selector)}) !== null`);
const gone = (selector: string) => waits(`document.querySelector(${js(selector)}) === null`);
const says = (selector: string, words: string) =>
	waits(`document.querySelector(${js(selector)})?.innerText.includes(${js(words)})`);
const focused = (selector: string) => waits(`document.activeElement?.matches(${js(selector)})`);
const key = (name: string, code: string, windowsVirtualKeyCode: number, modifiers = 0) =>
	shop.page.browser.call("Input.dispatchKeyEvent", {
		type: "keyDown",
		key: name,
		code,
		windowsVirtualKeyCode,
		modifiers,
	});
const pressNote = () => key("j", "KeyJ", 74, 2);
const pressEscape = () => key("Escape", "Escape", 27);
/** In each color scheme: the pages are dark at first. */
async function shots(name: string): Promise<void> {
	const { browser } = shop.page;
	for (const value of ["light", "dark"]) {
		await browser.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
		await waits(
			"document.getAnimations().every((each) => each.playState !== 'running' || each.effect.getTiming().iterations === Infinity)",
		);
		await browser.screenshot(join(SHOTS, `chief-note-${name}-${value}.png`));
	}
}
async function snapAt(name: string): Promise<void> {
	await waits(
		"document.getAnimations().every((each) => each.playState !== 'running' || each.effect.getTiming().iterations === Infinity)",
	);
	await shop.page.browser.screenshot(join(SHOTS, `chief-${name}.png`));
}
/**
 * The desk has no page facet, which Pi Roam says in the console. It also warns of what gd-ui reads of the project's
 * folders and draws only later, and of a list of models that goes with its part of the page before it is drawn.
 */
const assertNoErrors = () =>
	assert.deepEqual(
		shop.page.browser.errors.filter(
			(text) =>
				!text.startsWith("chord page: Object { kind: host") &&
				!/reads "(clones|folders|removed|models|providerName)" but never uses it/.test(text),
		),
		[],
	);

/** The nearest Chief as `ctx`'s caller holds it: Pi's, until the project has its own. */
async function nearest(workspace: WorkspaceId, ctx: Call) {
	const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "" });
	const { rows } = await until(things.list, (now) => now.rows.length > 0, within("Chief", ctx));
	return withTicks(await ctx.get(ChiefKind.contract, { workspace, thing: idOf(ChiefKind, rows.at(-1)!)! }), "edit")!;
}
type Held = Awaited<ReturnType<typeof nearest>>;
const asOwner = <T>(run: (chief: Held, ctx: Call) => Promise<T>, at: WorkspaceId = shop.shop) =>
	shop.page.server.host.root(async (ctx) => run(await nearest(at, ctx), ctx), context, { principal: shop.page.as });
/** Has a ticket's thread ask `question`, and Chief leave it to the person. */
const asks = async ({ childSession, id: taskId, attempts }: Ticket, question: string) => {
	const { questions } = await shop.page.server.host.root(
		async (ctx) =>
			(await nearest(childSession!, ctx)).report(
				{ taskId, attemptId: attempts.at(-1)!.id, status: "needs_decision", outcome: "Two fit.", question },
				ctx,
			),
		context,
		{ principal: { kind: "worker", session: childSession! } },
	);
	await asOwner((chief, ctx) => chief.askPerson({ taskId, questionId: questions[0]!.id, technical: false }, ctx));
};
const boardWhen = (test: (board: Board) => boolean) =>
	asOwner(async (chief, ctx) => (await until(chief.project, test, within("the board", ctx)))!);

const open = (session: SessionId, project = shop.shop) =>
	shop.page.open(`/w/${shop.pi}/${project}/${session}?app=pi.coding.app`);

/** A session of the shop, whose Chief and threads answer by a script. */
async function opened(
	viewport: Viewport,
	script: readonly string[] = [ANSWER],
	more: readonly string[] = [],
): Promise<void> {
	shop = await openShop([...more, ...PLUGINS], viewport);
	const model = async (name: string, script: readonly string[]): Promise<ModelChoice> => ({
		provider: await testModelProvider(
			shop.page.server,
			{ workspace: shop.pi, by: shop.page.as, name, script },
			context,
		),
		model: ids.model("faux-1"),
		thinking: "off",
	});
	const chief = await model("Chief's", script);
	const quiet = await model("Threads'", ["Fine."]);
	await asOwner(
		(shared, ctx) =>
			shared.setRules({ chiefModel: chief, models: { lead: quiet, worker: quiet, reviewer: quiet } }, ctx),
		shop.pi,
	);
	await open(shop.sessions[GAPS]!);
	await shows("[data-coding-session] [role=textbox]");
}

/** Records what the page asks of the server from here on, for `asked`. */
const records = () =>
	shop.page.browser.evaluate(`{
		window.asked = [];
		const send = WebSocket.prototype.send;
		const text = new TextDecoder();
		WebSocket.prototype.send = function (data) {
			asked.push(typeof data === "string" ? data : text.decode(data));
			return send.call(this, data);
		};
	}`);
/** Those of `ids` whose `contract` the page has asked about since `records`. */
const asked = (contract: string, ids: readonly SessionId[]) =>
	`${js(ids)}.filter((id) => asked.some((each) => each.includes(${js(contract)}) && each.includes(id)))`;

const heading = () => `[data-gd-slides="place ${shop.shop}"]`;
/** The project's link says how its Chief stands; the heading doesn't show it. */
const stands = async (state: string) => {
	const label = `Chief in shop: ${state}`;
	await waits(
		`${js([label, `${label}, Unread update`])}.includes(document.querySelector(${js(`${heading()} a`)})?.ariaLabel)`,
	);
	const shown = await shop.page.browser.evaluate<string>(`document.querySelector(${js(heading())}).textContent`);
	assert.ok(!shown.includes(state), shown);
};

it(
	"tells a screen reader at the project's name how Chief stands, and lists its threads without its conversation",
	{ skip: BROWSER_SKIP },
	async () => {
		const question = "Which format do you prefer?";
		await opened(DESKTOP, [ANSWER, question]);
		await stands("Not used yet");
		const { session } = await asOwner((chief, ctx) => chief.tell({ text: "Get the export out." }, ctx));
		await stands("Quiet");
		await asOwner((chief, ctx) =>
			chief.add(
				{
					tickets: [
						{ title: "Pick a format", goal: "Pick.", useWorktree: false },
						{ title: "Check the column names", goal: "Check the names.", useWorktree: false },
					],
				},
				ctx,
			),
		);
		const working = (board: Board) =>
			Object.values(board.tasks).filter(
				({ workState, childSession }) => workState === "working" && childSession !== null,
			);
		const thread = working(await boardWhen((board) => working(board).length === 2))[0]!;
		await stands("2 at work");
		const { browser } = shop.page;
		const project = `[data-gd-project="${shop.shop}"]`;
		const rows = `document.querySelectorAll('${project} [data-gd-thread]')`;
		const order = () => browser.evaluate(`[...${rows}].map(row => row.dataset.gdSession)`);
		await waits(`${rows}.length === 2`);
		const desktop = await order();
		await browser.screenshot(join(SHOTS, "chief-heading-working.png"));
		await browser.size(PHONE);
		await tap(browser, "[data-coding-rail-open]");
		await browser.settled("[data-coding-drawer]");
		const row = (id: SessionId) => `[data-gd-session="${id}"]`;
		const child = `${row(thread.childSession!)}[data-gd-thread]`;
		assert.equal(await browser.evaluate(`document.querySelectorAll('${project} [data-chief-open-page]').length`), 0);
		await stands("2 at work");
		await waits(`${rows}.length === 2`);
		assert.deepEqual(await order(), desktop);
		await gone(row(session));
		await browser.screenshot(join(SHOTS, "chief-heading-working-phone.png"));
		await tap(browser, `${heading()} [data-coding-row]`);
		await gone("[data-coding-drawer]:not([data-ending-style])");
		await says(`${PAGE} main`, "Get the export out.");
		await browser.size({ ...PHONE, width: 816, height: 616 });
		await shows(`[data-coding-sidebar] ${child}`);
		await browser.colorScheme("light");
		await browser.settled(child);
		assert.deepEqual(await order(), desktop);
		await browser.screenshot(join(SHOTS, "chief-heading-working-wide.png"));
		await tap(browser, `${child} [data-coding-row]`);
		await waits(`location.pathname.endsWith(${js(thread.childSession)})`);
		await browser.colorScheme("dark");
		await browser.size(DESKTOP);
		await asks(thread, "Which format?");
		await says(`${heading()} [data-gd-lead-preview]`, question);
		await stands("1 for you");
		await gone(row(session));
		await shows(child);
		await hover(shop.page.browser, child);
		await says("[data-coding-tip]", "Which format?");
		await shop.page.browser.click(`${child} [data-coding-row]`);
		await shows(`${child} [data-active]`);
		await gone(row(session));
		assert.ok(await shop.page.browser.evaluate(`location.pathname.endsWith(${js(thread.childSession)})`));

		// The conversation's own address leads to the page while it is the current one, and shows itself afterwards.
		await open(session);
		await says(`${PAGE} main`, "Get the export out.");
		await waits("location.pathname.includes('/t/')");
		await says(`${PAGE} main`, question);
		await gone(`${heading()}[data-gd-lead-unread]`);
		await stands("1 for you");
		await asOwner((chief, ctx) => chief.startFresh({}, ctx));
		await open(session);
		await says("[data-coding-session]", "Get the export out.");
		assert.ok(await shop.page.browser.evaluate(`location.pathname.endsWith(${js(session)})`));
		await gone(row(session));
		assertNoErrors();
	},
);

it(
	"sends a note over a session, shows the answer there, and opens the page with a second press",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened(DESKTOP);
		const { browser } = shop.page;
		await browser.click("[data-coding-session] [role=textbox]");
		await pressNote();
		await focused(FIELD);
		const centered = `(() => {
			const [note, main] = [${js(NOTE)}, "[data-coding-app] > main"].map((at) => {
				const { left, width } = document.querySelector(at).getBoundingClientRect();
				return left + width / 2;
			});
			return Math.abs(note - main) < 1;
		})()`;
		await waits(centered);
		await shots("desktop");
		const fold = `[...document.querySelectorAll("[data-coding-rail-collapse]")].find((each) => each.checkVisibility()).click()`;
		await browser.evaluate(fold);
		await shows("[data-coding-sidebar][data-collapsed]");
		await waits(centered);
		await shots("desktop-folded");
		await browser.evaluate(fold);
		await browser.click(FIELD);
		await pressEscape();
		await gone(NOTE);
		await focused("[data-coding-session] [role=textbox]");

		// The first note to a project makes its Chief.
		await pressNote();
		await focused(FIELD);
		await browser.call("Input.insertText", { text: "Also show the age of a sample" });
		await browser.enter();
		await says(`${NOTE} [data-chief-note-answer]`, ANSWER);
		await says(NOTE, "Also show the age of a sample");
		assert.ok(await browser.evaluate(`location.pathname.endsWith(${js(shop.sessions[GAPS])})`));
		await shots("desktop-answer");

		await pressNote();
		await gone(NOTE);
		await says(`${PAGE} main`, "Also show the age of a sample");
		await focused(`${PAGE} main [role=textbox]`);
		// Chief itself never orchestrates, so its message box has none of it.
		await shows(`${PAGE} [data-composer] [data-providers-model-trigger]`);
		await gone(`${PAGE} [data-composer] [data-orchestrate]`);

		// The note is for the project of the page, and can go to another.
		await open(shop.sessions[EXPORT]!, shop.notes);
		await shows("[data-coding-session] [role=textbox]");
		await pressNote();
		await says(NOTE, "Field notes");
		await browser.click(`${NOTE} [data-chief-pop="note-to"]`);
		await browser.click(`[data-chief-note-to="${shop.shop}"]`);
		await shows(`[data-chief-note="${shop.shop}"]`);
		await focused(FIELD);
		await browser.click(`${NOTE} [data-chief-note-page]`);
		await says(`${PAGE} main`, "Also show the age of a sample");
		assertNoErrors();
	},
);

it("writes a note in a phone's sheet", { skip: BROWSER_SKIP }, async () => {
	const asks = {
		context: "Both fit.",
		questions: [{ question: "Which menu?", options: [{ label: "Phone" }, { label: "Both" }] }],
	};
	await opened(
		PHONE,
		[callAnswer("bash", { command: "sleep 3" }), ANSWER, callAnswer("ask_user_question", asks)],
		[join(PLUGIN, "..", "..", "test", "crowd")],
	);
	const { browser } = shop.page;
	await tap(browser, MORE);
	await browser.settled("[data-gd-views-sheet]");
	assert.ok(
		await browser.evaluate(
			`new Promise((done) => {
				const row = document.querySelector("[data-gd-lead-button]");
				const channel = new MessageChannel();
				channel.port1.onmessage = () => done(document.activeElement.matches(${js(FIELD)}));
				channel.port2.postMessage(null);
				row.click();
			})`,
		),
		"the field has the focus within the press, or an iPhone keeps its keyboard down",
	);
	await browser.settled(NOTE);
	await shots("phone");
	await browser.call("Input.insertText", { text: "Also show the age of a sample" });
	await tap(browser, `${NOTE} [data-composer-send]`);
	await says(NOTE, "Sent. Chief is at work.");
	await says(`${NOTE} [data-chief-note-answer]`, ANSWER);
	await shots("phone-answer");
	await browser.type(FIELD, "In every menu");
	await tap(browser, `${NOTE} [data-composer-send]`);
	await says(NOTE, "Chief asks you something.");
	await says(`${NOTE} [data-chief-note-page]`, "1 for you");
	await shots("phone-asks");
	await browser.evaluate("history.back()");
	await gone(NOTE);
	await open(shop.sessions[GAPS]!);
	await tap(browser, MORE);
	await tap(browser, "[data-gd-lead-button]");
	await browser.settled(NOTE);
	// The step back that the closed list makes in the history lands late, and must leave the note open.
	await new Promise((done) => setTimeout(done, 600));
	await focused(FIELD);
	await browser.back();
	await gone(NOTE);
	await focused(MORE);
	await tap(browser, MORE);
	await tap(browser, "[data-gd-lead-button]");
	await tap(browser, `${NOTE} [data-chief-note-page]`);
	await says(`${PAGE} main`, "Also show the age of a sample");
	// Pi Roam draws the buttons a phone has no room for in a popup outside the page.
	await tap(browser, `${PAGE} [data-composer-more]`);
	await browser.settled("[data-composer-more-popup]");
	assert.ok(
		await browser.evaluate("document.querySelector('[data-composer-more-popup] [data-orchestrate]') === null"),
	);
	assertNoErrors();
});

it("marks a finished ticket unread until Chief's answer is visible", { skip: BROWSER_SKIP }, async () => {
	const first = "I’ll check all 24 stations.";
	const update = "All 24 stations are in the export. Each has its own column.";
	const next = "I checked the timestamps too.";
	const review = callAnswer("codemode", {
		code: `const board = tools.gdezan.chief.board;
			const { tickets: [{ id, latestReport: { revision } }] } = await board.overview({});
			await board.review({ taskId: id, revision, commit: null, pass: true });
			await board.all_well({});`,
	});
	const table = "| Time | Zone |\n|---|---|\n| 09:00 | UTC |";
	await opened(DESKTOP, [first, review, `${update}\n\nThe times are in UTC.`, next, table]);
	const { browser, server } = shop.page;
	const { session } = await asOwner((chief, ctx) => chief.tell({ text: "Check the station export." }, ctx));
	const head = heading();
	const link = `${head} a[data-coding-row]`;
	const preview = `${head} [data-gd-lead-preview]`;
	const snap = async (name: string) => {
		await browser.settled(head);
		await browser.screenshot(join(SHOTS, `chief-unread-${name}.png`));
	};
	await says(preview, first);
	await browser.click(link);
	await says(`${PAGE} main`, first);
	await gone(preview);
	await open(shop.sessions[GAPS]!);
	await shows("[data-coding-session] [role=textbox]");
	const [task] = await asOwner((chief, ctx) =>
		chief.add({ tickets: [{ title: "Check the CSV export", goal: "Check all stations.", useWorktree: false }] }, ctx),
	);
	const id = task!.id;
	const ticket = (
		await boardWhen(({ tasks }) => tasks[id]?.workState === "working" && tasks[id].childSession !== null)
	).tasks[id]!;
	await gone(`${head}[data-gd-lead-unread]`);
	await server.host.root(
		async (ctx) =>
			(await nearest(ticket.childSession!, ctx)).report(
				{ taskId: id, attemptId: ticket.attempts.at(-1)!.id, status: "done", outcome: "Checked the CSV file." },
				ctx,
			),
		context,
		{ principal: { kind: "worker", session: ticket.childSession! } },
	);
	const resolved = (await boardWhen(({ tasks }) => tasks[id]?.workState === "resolved")).tasks[id]!;
	assert.equal(resolved.review?.pass, true);
	assert.equal(resolved.approval, undefined);
	await says(preview, update);
	await stands("Quiet");
	const answer = await asOwner(async (_, ctx) => {
		const ref = withTicks(await ctx.get(SessionWords, { session }), "read")!;
		return ref.answer.value;
	});
	assert.ok(answer && answer.at >= resolved.shipped!.at);
	assert.equal(answer.words, update);

	// Replay the worker report from a later tool step. Ordinary rows get new words, Chief keeps the answer.
	const progress = "Checking the file size.";
	await server.host.root(
		async (ctx) => {
			const ref = withTicks(await ctx.get(SessionWords, { session }), "report")!;
			await ref.tell({ words: progress, answer }, ctx);
		},
		context,
		{ principal: { kind: "worker", session } },
	);
	const checkUnread = async (name: string) => {
		await says(preview, update);
		await shows(`${head}[data-gd-lead-unread]`);
		assert.equal(await browser.evaluate(`document.querySelector(${js(preview)}).textContent`), update);
		assert.ok(
			await browser.evaluate(`(() => {
			const tile = document.querySelector(${js(`${head} [data-gd-project-icon]`)});
			const dot = getComputedStyle(tile, "::after");
			const line = document.querySelector(${js(preview)});
			const {x,y,width,height} = line.getBoundingClientRect();
			const target = document.elementFromPoint(x + width / 2, y + height / 2);
			return parseFloat(dot.width) >= 8 && line.clientWidth > 0 && line.scrollHeight === line.clientHeight
				&& target?.closest(${js(link)}) !== null;
		})()`),
		);
		await waits(`document.querySelector(${js(link)})?.ariaLabel.includes("Unread update")`);
		await snap(name);
		await assertButtonsReached(
			browser,
			head,
			name === "desktop"
				? ["[data-gd-lead-fold]", "[data-gd-new-in]", "[data-gd-quick-link]", "[data-coding-more]"]
				: ["[data-gd-fold]", "[data-gd-new-in]"],
		);
	};
	await checkUnread("desktop");
	await shows("[data-gd-lead-crumb] [data-gd-lead-unread]");
	await browser.size(PHONE);
	const shortcut = "[data-gd-lead-update]";
	await says(shortcut, update);
	await browser.settled(shortcut);
	await browser.screenshot(join(SHOTS, "chief-unread-progress.png"));
	await browser.size({ ...PHONE, width: 844, height: 390 });
	await browser.colorScheme("light");
	await shows(`${head} [data-gd-fold]`);
	await checkUnread("landscape");
	await browser.size({ ...PHONE, width: 720 });
	await tap(browser, "[data-coding-rail-open]");
	await browser.settled("[data-coding-drawer]");
	await checkUnread("tablet");
	await browser.size(PHONE);
	await browser.colorScheme("dark");
	await checkUnread("phone");
	await tap(browser, `${head} [data-gd-fold]`);
	await shows(`${head} [data-gd-fold][aria-expanded=false]`);
	await says(preview, update);
	await tap(browser, `${head} [data-gd-fold]`);
	await tap(browser, link);
	await says(`${PAGE} main`, update);
	await gone("[data-coding-drawer]:not([data-ending-style])");
	await browser.settled(`${PAGE} main`);
	await browser.screenshot(join(SHOTS, "chief-unread-open.png"));
	await tap(browser, "[data-coding-rail-open]");
	await browser.settled("[data-coding-drawer]");
	await gone(preview);
	await gone(`${head}[data-gd-lead-unread]`);
	await snap("phone-read");
	await browser.size(DESKTOP);
	await shows(`${head} [data-gd-lead-fold]`);
	await gone(preview);
	await snap("desktop-read");

	// A phone can go straight to the unread answer from another session, even after a reload.
	await browser.size(PHONE);
	await open(shop.sessions[GAPS]!);
	await shows(MORE);
	await says("[data-coding-session]", "Done.");
	await gone(shortcut);
	await browser.screenshot(join(SHOTS, "chief-unread-chat-read.png"));
	await asOwner((chief, ctx) => chief.tell({ text: "Check the times too." }, ctx));
	await says(shortcut, next);
	await open(shop.sessions[GAPS]!);
	await says(shortcut, next);
	await tap(browser, MORE);
	await shows("[data-gd-lead-button] [data-gd-lead-unread]");
	await browser.back();
	await gone("[data-gd-views-sheet]");
	await says("[data-coding-session]", "Done.");
	await browser.settled(shortcut);
	await browser.screenshot(join(SHOTS, "chief-unread-chat.png"));
	await tap(browser, shortcut);
	await says(`${PAGE} main`, next);
	await gone(shortcut);
	await tap(browser, "[data-coding-rail-open]");
	await browser.settled("[data-coding-drawer]");
	await gone(`${head}[data-gd-lead-unread]`);
	await open(shop.sessions[GAPS]!);
	await shows(MORE);
	await gone(shortcut);

	// A table has no preview line. Never put the previous answer under the new dot.
	await asOwner((chief, ctx) => chief.tell({ text: "Show the table." }, ctx));
	await tap(browser, MORE);
	await shows("[data-gd-lead-button] [data-gd-lead-unread]");
	await browser.back();
	await gone("[data-gd-views-sheet]");
	await tap(browser, "[data-coding-rail-open]");
	await browser.settled("[data-coding-drawer]");
	await shows(`${head}[data-gd-lead-unread]`);
	await snap("table");
	assert.equal(await browser.evaluate(`document.querySelectorAll(${js(`${shortcut}, ${preview}`)}).length`), 0);
	assertNoErrors();
});

it(
	"keeps a review, a conflict and a retry out of the chat, and shows the outcome and a blocker at once",
	{ skip: BROWSER_SKIP },
	async () => {
		const works = "Keep readings while offline";
		const asks = "Import the old archive";
		const outcome = "Readings now stay available offline for seven days. A slow connection is not tried yet.";
		const question = "Two stations in the old archive have the number 12. Which one should keep it?";
		const code = (script: string) =>
			callAnswer("codemode", { code: `const board = tools.gdezan.chief.board; ${script}` });
		const adds = (title: string, useWorktree: boolean) =>
			code(
				`await board.queue({ tickets: [${js({ title, goal: `${title}, for every station.`, useWorktree, slot: "worker" })}] });`,
			);
		const passes =
			code(`const { tickets: [{ id, latestReport: { revision, commit } }] } = await board.overview({ workStates: ["ready"] });
			await board.review({ taskId: id, revision, commit, pass: true });
			await board.all_well({});`);
		await opened(DESKTOP, [
			adds(works, true),
			"I started on it.",
			passes,
			outcome,
			adds(asks, false),
			"That started too.",
			code(`const { tickets: [{ id, questions }] } = await board.overview({ workStates: ["needs_you"] });
			await board.ask_person({ taskId: id, questionId: questions[0].id, technical: false });`),
			question,
		]);
		const { browser } = shop.page;
		const git = (cwd: string, ...args: readonly string[]) =>
			execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
		const origin = git(shop.folder, "remote", "get-url", "origin");
		git(origin, "config", "receive.denyCurrentBranch", "ignore");
		await asOwner((chief, ctx) => chief.setRules({ ship: "merge" }, ctx));
		const unread = `${heading()}[data-gd-lead-unread]`;
		const preview = `${heading()} [data-gd-lead-preview]`;
		const readsChief = async (words: string) => {
			await browser.click(`${heading()} a[data-coding-row]`);
			await says(`${PAGE} main`, words);
			await gone(unread);
		};
		const leaves = async () => {
			await open(shop.sessions[GAPS]!);
			await shows("[data-coding-session] [role=textbox]");
		};
		const working = async (title: string) =>
			Object.values(
				(
					await boardWhen(({ tasks }) =>
						Object.values(tasks).some((each) => each.title === title && each.workState === "working"),
					)
				).tasks,
			).find((each) => each.title === title)!;
		const reports = ({ id: taskId, attempts, childSession }: Ticket, said: object) =>
			shop.page.server.host.root(
				async (ctx) =>
					(await nearest(childSession!, ctx)).report(
						{ taskId, attemptId: attempts.at(-1)!.id, status: "done", outcome: "Done.", ...said },
						ctx,
					),
				context,
				{ principal: { kind: "worker", session: childSession! } },
			);
		const finishes = (ticket: Ticket) =>
			reports(ticket, {
				briefing: "Readings stay available offline for seven days.",
				notVerified: "Not tried on a slow connection.",
				commit: git(ticket.worktreePath!, "rev-parse", "HEAD"),
				checks: [{ command: "npm test", result: "passed" }],
			});

		await asOwner((chief, ctx) => chief.tell({ text: "Keep the readings while offline." }, ctx));
		await says(preview, "I started on it.");
		await readsChief("I started on it.");
		await leaves();
		await browser.evaluate(`void (window.marks = 0, new MutationObserver(() => {
			if (document.querySelector(${js(unread)})) window.marks++;
		}).observe(document.body, { subtree: true, childList: true, attributes: true }))`);

		// The base gets the same file while the thread works, so the work can't merge.
		const ticket = await working(works);
		writeFileSync(join(origin, "offline.ts"), "theirs\n");
		git(origin, "add", ".");
		git(origin, "commit", "-qm", "Theirs");
		writeFileSync(join(ticket.worktreePath!, "offline.ts"), "ours\n");
		git(ticket.worktreePath!, "add", ".");
		git(ticket.worktreePath!, "commit", "-qm", "Ours");
		await finishes(ticket);
		await boardWhen(({ tasks }) => tasks[ticket.id]!.history!.at(-1)!.kind === "conflict");
		await new Promise((done) => setTimeout(done, 1_000));
		await snapAt("quiet-retry");
		assert.equal(await browser.evaluate("window.marks"), 0, "a conflict marks nothing unread");

		git(ticket.worktreePath!, "fetch", "-q");
		git(ticket.worktreePath!, "merge", "-q", "-X", "ours", "origin/main");
		await finishes(await working(works));
		await says(preview, outcome);
		await snapAt("quiet-outcome");
		await readsChief(outcome);
		const transcript = () => browser.evaluate<string>(`document.querySelector(${js(`${PAGE} main`)}).innerText`);
		assert.equal((await transcript()).split("While you were away").length, 2, "one card, of what shipped");
		assert.ok(!(await transcript()).includes("Ready for review"));
		await snapAt("quiet-chat");
		const receipt = `[data-chief-shipped="${ticket.id}"]`;
		await browser.click(`${receipt} button`);
		const activity = '[data-chief-popup="receipt"] [data-chief-activity]';
		await browser.settled('[data-chief-popup="receipt"]');
		await browser.click(`${activity} > summary`);
		await says(activity, "Sent back to resolve a merge conflict");
		assert.deepEqual(
			await browser.evaluate(
				`[...document.querySelectorAll(${js(`${activity} [data-chief-event]`)})].map((each) => each.dataset.chiefEvent)`,
			),
			["shipped", "passed", "reported", "conflict", "reported", "started"],
		);
		await snapAt("quiet-activity");
		await browser.colorScheme("light");
		await snapAt("quiet-activity-light");
		await browser.colorScheme("dark");

		await leaves();
		await asOwner((chief, ctx) => chief.tell({ text: "Import the archive too." }, ctx));
		await says(preview, "That started too.");
		await readsChief("That started too.");
		await leaves();
		const blocked = await working(asks);
		const began = Date.now();
		await reports(blocked, { status: "blocked", outcome: "Two stations have the number 12." });
		await says(preview, question);
		assert.ok(Date.now() - began < 10_000, "a blocker comes at once");
		await stands("1 for you");
		await snapAt("blocker-unread");
		await readsChief(question);
		await shows(`${PAGE} main [data-chief-ask="${blocked.id}"]`);
		await gone(`${PAGE} main [data-chief-digest=live] [data-chief-go="${ticket.id}"]`);
		await snapAt("blocker-chat");
		await browser.size(PHONE);
		await browser.settled(`${PAGE} main`);
		await snapAt("blocker-phone");
		assertNoErrors();
	},
);

it(
	"loads Chief and two of its threads before a tap, without reading or showing them",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened(PHONE);
		const { browser } = shop.page;
		const { session } = await asOwner((chief, ctx) => chief.tell({ text: "Get the export out." }, ctx));
		await asOwner((chief, ctx) =>
			chief.add(
				{
					tickets: ["Pick a format", "Check the column names", "Check the dates"].map((title) => ({
						title,
						goal: title,
						useWorktree: false,
					})),
				},
				ctx,
			),
		);
		const working = (board: Board) =>
			Object.values(board.tasks).filter(
				({ workState, childSession }) => workState === "working" && childSession !== null,
			);
		const tickets = working(await boardWhen((board) => working(board).length === 3));
		const threads = tickets.map(({ childSession }) => childSession!);
		// The last one waits, which puts it before the two ahead of it.
		const asking = tickets.at(-1)!;
		await asks(asking, "Which format?");
		await records();
		const conversations = (ids: readonly SessionId[]) => asked("pi.sessions.agent-conversation", ids);
		await tap(browser, "[data-coding-rail-open]");
		await browser.settled("[data-coding-drawer]");
		await shows(`${heading()}[data-gd-lead-unread]`);
		await waits(`${conversations([session])}.length === 1`);
		assert.deepEqual(await browser.evaluate(asked("pi.sessions.presence", [session, ...threads])), []);
		await shows(`${heading()}[data-gd-lead-unread]`);
		await browser.screenshot(join(SHOTS, "chief-preload-heading.png"));

		await tap(browser, `${heading()} [data-coding-row]`);
		await says(`${PAGE} main`, ANSWER);
		// Shown, Chief's answer is marked read, so the record below does catch a read mark.
		await waits(`${asked("pi.sessions.read-at", [session])}.length === 1`);
		await waits(`${conversations(threads)}.length === 2`);
		await new Promise((done) => setTimeout(done, 1_000));
		assert.equal((await browser.evaluate<string[]>(conversations(threads))).length, 2);
		assert.deepEqual(await browser.evaluate(asked("pi.sessions.presence", threads)), []);
		assert.equal(await browser.evaluate(`document.querySelectorAll("[data-coding-session]").length`), 1);
		assert.deepEqual(await browser.evaluate(asked("pi.sessions.read-at", threads)), []);
		await browser.screenshot(join(SHOTS, "chief-preload-page.png"));
		const warmed = await browser.evaluate<SessionId[]>(conversations(threads));
		assert.ok(warmed.includes(asking.childSession!), "the thread that waits is one of the two");
		const held = warmed.find((id) => id !== asking.childSession)!;
		await tap(browser, `[data-chief-go="${tickets.find(({ childSession }) => childSession === held)!.id}"]`);
		await says(`[data-coding-session="${held}"]`, "Fine.");
		await browser.screenshot(join(SHOTS, "chief-preload-thread.png"));
		assertNoErrors();
	},
);

it(
	"shows the held shape and asks for the conversation on a cold tap to Chief and its thread",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened(PHONE);
		const { browser } = shop.page;
		const { session } = await asOwner((chief, ctx) => chief.tell({ text: "Get the export out." }, ctx));
		await asOwner((chief, ctx) =>
			chief.add(
				{
					tickets: ["Pick a format", "Check the column names", "Check the dates"].map((title) => ({
						title,
						goal: title,
						useWorktree: false,
					})),
				},
				ctx,
			),
		);
		const working = (board: Board) =>
			Object.values(board.tasks).filter(
				({ workState, childSession }) => workState === "working" && childSession !== null,
			);
		const tickets = working(await boardWhen((board) => working(board).length === 3));
		const threads = tickets.map(({ childSession }) => childSession!);
		const old = `[data-transcript-answer], [data-composer-field], [data-gd-phone-title] button, [data-chief-more]`;
		// The destination's own heading may stand already.
		const shown = (but: string) =>
			browser.evaluate<string[]>(`[...document.querySelectorAll('${old}')]
				.filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.ariaLabel?.startsWith(${js(but)}))
				.map((e) => e.outerHTML.slice(0, 80))`);
		const shapes = `document.querySelector("[data-gd-shapes], [data-transcript-loading]")?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`;
		const fetches = (id: SessionId) =>
			`sent.some((each) => each.includes("pi.sessions.agent-conversation") && each.includes(${js(id)}))`;
		const header = (words: string) =>
			waits(
				`[...document.querySelectorAll("[data-title-bar]")].some((each) => each.innerText.includes(${js(words)}))`,
			);

		// Held before the project's heading has stood long enough to be loaded ahead.
		await holdRequests(browser);
		await tap(browser, "[data-coding-rail-open]");
		// Its threads' signs turn for as long as they work, so it never stops moving.
		await waits(`document.querySelector("[data-coding-drawer]")?.getBoundingClientRect().left === 0`);
		await tap(browser, `${heading()} [data-coding-row]`);
		await gone("[data-coding-drawer]:not([data-ending-style])");
		assert.deepEqual(await shown("Chief"), [], "nothing of the page before");
		await header("Chief");
		await waits(shapes);
		await waits(fetches(session));
		await snapAt("cold-wait");
		await browser.evaluate("resume()");
		await records();
		await says(`${PAGE} main`, ANSWER);

		// Two of its three threads load ahead. The third is cold.
		const conversations = asked("pi.sessions.agent-conversation", threads);
		await waits(`${conversations}.length === 2`);
		const warmed = await browser.evaluate<SessionId[]>(conversations);
		const cold = tickets.find(({ childSession }) => !warmed.includes(childSession!))!;
		await holdRequests(browser);
		await tap(browser, `[data-chief-go="${cold.id}"]`);
		await header(cold.title);
		assert.deepEqual(await shown(cold.title), [], "nothing of Chief's page");
		await waits(shapes);
		await waits(fetches(cold.childSession!));
		await snapAt("cold-thread-wait");
		// What the press asked for first answers, without another round.
		await browser.evaluate("deliver()");
		await says(`[data-coding-session="${cold.childSession}"]`, "Fine.");
		await browser.evaluate("resume()");
		assertNoErrors();
	},
);

it(
	"keeps the last session and Chief's page held past Pi Roam's half minute",
	{ skip: BROWSER_SKIP, timeout: 100_000 },
	async () => {
		await opened(PHONE);
		const { browser } = shop.page;
		const { session } = await asOwner((chief, ctx) => chief.tell({ text: "Get the export out." }, ctx));
		const row = (id: SessionId) => `[data-gd-session="${id}"] [data-coding-row]`;
		const goes = async (link: string, shown: string) => {
			await tap(browser, "[data-coding-rail-open]");
			await browser.settled("[data-coding-drawer]");
			await tap(browser, link);
			await gone("[data-coding-drawer]:not([data-ending-style])");
			await says(shown, "");
		};
		const [first, second, third] = [shop.sessions[GAPS]!, shop.sessions[OUTAGES]!, shop.sessions[CERTIFICATES]!];
		const chiefs = `${heading()} [data-coding-row]`;
		const visits = async (id: SessionId, words: string) => {
			await goes(row(id), `[data-coding-session="${id}"]`);
			await says(`[data-coding-session="${id}"]`, words);
		};
		const visitsChief = async () => {
			await goes(chiefs, `${PAGE} main`);
			await says(`${PAGE} main`, ANSWER);
		};
		await visitsChief();
		await visits(second, "Fixed.");
		await visits(third, "Rotated.");
		// Longer than Pi Roam keeps what a screen left held.
		await new Promise((done) => setTimeout(done, 32_000));
		await records();
		await visitsChief();
		await visits(second, "Fixed.");
		// The first one shown is past the last two, so it is asked for anew: the record does catch that.
		await visits(first, "Done.");
		assert.deepEqual(await browser.evaluate(asked("pi.sessions.agent-conversation", [session, second, first])), [
			first,
		]);
		assertNoErrors();
	},
);
