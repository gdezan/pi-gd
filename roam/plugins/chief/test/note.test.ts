// A project's Chief outside its page, on a real server: its state at the project's name, the way to its page, and the
// quick note.
import assert from "node:assert/strict";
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
import { hover, tap } from "../../../test/pointer.ts";
import { EXPORT, GAPS, openShop, type Shop } from "../../../test/shop.ts";
import { type Board, ChiefKind, type Ticket } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [
	PLUGIN,
	...["orchestrate", "gd-ui", "gd-git", "text-generator"].map((name) => join(PLUGIN, "..", name)),
];
const js = JSON.stringify;

const NOTE = "[data-chief-note]";
const FIELD = `${NOTE} [role="textbox"]`;
const PAGE = "[data-chief-page]";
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
const asThread = ({ childSession, id: taskId, attempts }: Ticket, question: string) =>
	shop.page.server.host.root(
		async (ctx) =>
			(await nearest(childSession!, ctx)).report(
				{ taskId, attemptId: attempts.at(-1)!.id, status: "needs_decision", outcome: "Two fit.", question },
				ctx,
			),
		context,
		{ principal: { kind: "worker", session: childSession! } },
	);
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

const heading = () => `[data-gd-slides="place ${shop.shop}"]`;
/** The project's link says how its Chief stands; the heading doesn't show it. */
const stands = async (state: string) => {
	await waits(`document.querySelector(${js(`${heading()} a`)})?.ariaLabel === ${js(`Chief in shop: ${state}`)}`);
	const shown = await shop.page.browser.evaluate<string>(`document.querySelector(${js(heading())}).textContent`);
	assert.ok(!shown.includes(state), shown);
};

it(
	"tells a screen reader at the project's name how Chief stands, and lists its threads without its conversation",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened(DESKTOP);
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
		await asThread(thread, "Which format?");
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
	await shows("[data-gd-lead-button]");
	assert.ok(
		await browser.evaluate(
			`(document.querySelector("[data-gd-lead-button]").click(), document.activeElement.matches(${js(FIELD)}))`,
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
