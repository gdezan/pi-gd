// gd-ui in a real page over a real server: the parts it replaces keep everything the built-in ones had in reach.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tapInGear } from "../../../test/pointer.ts";
import { PIECES, type Piece } from "../pieces.ts";
import { openGdUi } from "./open-gd-ui.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PROVIDER_USAGE = join(PLUGIN, "../provider-usage");
const START = "[data-coding-start-composer] [role=textbox]";
const SHEETS = "[data-pane-group]";

let page: OpenedPage;
async function opened(viewport: Viewport, colorScheme: "light" | "dark", script?: readonly string[]): Promise<void> {
	page = await openPage(
		{ plugins: [PLUGIN, PROVIDER_USAGE, TEST_MODEL_PROVIDER], as: owner, viewport, colorScheme },
		context,
	);
	const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await testModelProvider(page.server, { workspace: pi, by: page.as, name: "Faux", script }, context);
	await page.open("/?app=pi.coding.app");
}
afterEach(() => page?.close(context));

const visible = (selector: string) =>
	page.browser.evaluate<number>(
		`[...document.querySelectorAll('${selector}')].filter((element) => element.checkVisibility()).length`,
	);
async function press(key: string, windowsVirtualKeyCode: number, modifiers = 0): Promise<void> {
	for (const type of ["rawKeyDown", "keyUp"])
		await page.browser.call("Input.dispatchKeyEvent", { type, key, windowsVirtualKeyCode, modifiers });
}
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `gd-ui-${name}.png`));
async function started(message: string): Promise<void> {
	await page.browser.click(START);
	await page.browser.type(START, message);
	await page.browser.click("[data-composer-send]");
	await page.browser.wait(`document.querySelector('[data-transcript]') !== null`);
}

async function openSettings(): Promise<void> {
	const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await openGdUi(page, pi);
}
async function flip(...pieces: readonly Piece[]): Promise<void> {
	for (const piece of pieces) {
		// A group still unfolding moves the heads under it, and a press on one would miss.
		await page.browser.wait(
			`document.querySelector("[data-gd-settings-entry]").getAnimations({ subtree: true }).length === 0`,
		);
		const folded = `[data-gd-group="${PIECES[piece].group}"][aria-expanded="false"]`;
		if (await page.browser.evaluate<boolean>(`document.querySelector('${folded}') !== null`))
			await page.browser.click(folded);
		const before = await page.browser.evaluate<string>("document.documentElement.dataset.gdUi");
		await page.browser.click(`[data-gd-switch="${piece}"]`);
		await page.browser.wait(`document.documentElement.dataset.gdUi !== ${JSON.stringify(before)}`);
	}
}

it("draws the design, with every control still in reach", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark");
	const { browser } = page;
	await browser.wait(`document.querySelector('${START}') !== null`);
	await browser.wait("document.querySelector('[data-gd-new]') !== null");
	for (const left of ["[data-coding-archive]", "[data-coding-things-switch]", "[data-coding-new-more]"])
		assert.equal(await visible(left), 0, `${left} is left out`);
	await shot("1-start");
	await started("Water the plants");
	await browser.wait(`document.querySelector("[data-pane-tabs]")?.textContent.includes("Water the plants")`);

	const box = "[data-composer-field]";
	await browser.wait(`document.querySelector('${box} [data-providers-model-trigger]') !== null`);
	for (const part of ["[data-providers-model-trigger]", '[data-figure="context"]'])
		assert.equal(await visible(`${box} ${part}`), 1, `${part} is in the controls below the draft`);
	assert.equal(await visible("[data-composer-footer]"), 0, "no empty row is left below it");
	assert.equal(await visible("[data-account]"), 1, "the person shows once, in the sidebar");
	assert.equal(await visible("[data-title-bar] [data-account]"), 0);
	await shot("2-session");

	await browser.click('[data-figure="context"]');
	await browser.wait(`document.querySelector('[data-figure-detail="context"]') !== null`);
	await browser.escape();

	await browser.click("[data-coding-add]");
	await browser.click("[role=menuitem]");
	await browser.wait(`document.querySelectorAll('${SHEETS}').length === 2`);
	await shot("3-two-sheets");

	await browser.evaluate(
		`[...document.querySelectorAll("[data-coding-rail-collapse]")].find((button) => button.checkVisibility()).click()`,
	);
	await browser.wait(`document.querySelector("[data-coding-sidebar]").hasAttribute("data-collapsed")`);
	await browser.wait(`document.activeElement.matches("[data-coding-rail-foot] [data-coding-rail-collapse]")`);
	assert.equal(await visible("[data-coding-new]"), 1, "the collapsed sidebar still starts a session");
	assert.equal(await visible("[data-account]"), 1, "and still shows the person");
	assert.deepEqual(browser.errors, []);
});

it(
	"shows the steering cue only on an empty draft and keeps the composer shortcuts",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened(DESKTOP, "dark", [callAnswer("bash", { command: "sleep 30" })]);
		const { browser } = page;
		await browser.wait(`document.querySelector('${START}') !== null`);
		await started("Watch the uplink");
		const field = "[data-composer-field]";
		const input = `${field} [data-message]`;
		const stop = "[data-composer-stop]";
		const send = "[data-composer-send]";
		await browser.wait(
			`document.querySelector('${stop}') && document.querySelector('${field} [data-providers-model-trigger]')`,
		);
		await browser.settled(field);
		await assertButtonsReached(browser, field, ["[data-composer-attach]", "[data-providers-model-trigger]", stop]);
		assert.deepEqual(
			await browser.evaluate(`(() => {
				const draft = document.querySelector('${input}');
				const button = document.querySelector('${stop}');
				return [draft.ariaPlaceholder, getComputedStyle(button, '::before').content, getComputedStyle(button, '::after').content];
			})()`),
			["Steer the agent…", '"Esc"', '"Stop"'],
		);
		await shot("steering");
		const draft = "Keep the files.\nUse a copy.";
		await browser.type(input, draft);
		await browser.escape();
		assert.equal(await browser.evaluate(`document.querySelector('${input}').innerText`), draft);
		assert.equal(
			await browser.evaluate(`getComputedStyle(document.querySelector('${input}'), '::before').content`),
			"none",
		);
		await assertButtonsReached(browser, field, [send]);
		await browser.enter();
		await browser.wait(`document.querySelector('[data-transcript-note]')?.textContent.includes('Queued (steer)')`);
		await browser.type(input, "Check the logs afterwards.");
		await press("Enter", 13, 1);
		await browser.wait(`document.querySelector('[data-transcript]')?.textContent.includes('Queued (follow-up)')`);
		await browser.wait(`document.querySelector('${stop}') !== null`);
		await browser.escape();
		await browser.wait(
			`document.querySelector('${send}') && document.querySelector('${input}').ariaPlaceholder === 'Message Pi…'`,
		);
		assert.deepEqual(browser.errors, []);
	},
);

it(
	"opens the command menu on recent sessions, and finds sessions and commands in it",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened(DESKTOP, "dark");
		const { browser } = page;
		const menu = "[data-command-menu]";
		const chosen = (title: string) =>
			browser.wait(
				`document.querySelector('${menu} [data-highlighted]')?.textContent.includes(${JSON.stringify(title)})`,
			);
		for (const message of ["Water the plants", "Feed the cat"]) {
			await browser.wait(`document.querySelector('${START}') !== null`);
			await started(message);
			await browser.wait(`document.querySelector("[data-pane-title]")?.textContent.includes("${message}")`);
			await press("k", 75, 2);
			await browser.wait(`document.querySelector('[data-gd-menu] [role=option]') !== null`);
			if (message === "Feed the cat") break;
			await browser.type(`${menu} input`, "new session");
			await chosen("New session");
			await browser.enter();
		}
		await chosen("Water the plants");
		await shot("6-menu");
		await assertButtonsReached(browser, `${menu} form`, ["[data-command-close]"]);
		await browser.click(`${menu} [data-command-close]`);
		await browser.wait(`!document.querySelector('${menu}')`);
		await press("k", 75, 2);
		await chosen("Water the plants");
		await press("Backspace", 8);
		assert.equal(await visible(menu), 1, "Backspace in the empty field leaves the menu open");

		await browser.type(`${menu} input`, "change model");
		await chosen("Change model");
		await browser.enter();
		await browser.wait(`document.querySelector('${menu} [data-command-chip]') !== null`);
		// Pi Roam focuses the field again a moment after it draws the page; a key pressed before that is lost.
		await browser.wait(`document.activeElement.matches('${menu} input')`);
		await press("Backspace", 8);
		await browser.wait("document.querySelector('[data-gd-menu]') !== null");

		await browser.type(`${menu} input`, "plants");
		await chosen("Water the plants");
		await browser.enter();
		await browser.wait(`document.querySelector("[data-pane-title]")?.textContent.includes("Water the plants")`);
		assert.equal(await visible(menu), 0);
		assert.deepEqual(browser.errors, []);
	},
);

for (const [width, viewport] of [
	["wide", DESKTOP],
	["narrow", PHONE],
] as const)
	it(
		`keeps the focused draft and its selection through light and dark, ${width}`,
		{ skip: BROWSER_SKIP },
		async () => {
			await opened(viewport, "dark", ["Done."]);
			const { browser } = page;
			// A phone opens on the list, and the start screen slides in beside it.
			if (width === "narrow") {
				await tapInGear(browser, "[data-gd-new]");
				await browser.wait(`document.querySelector("[data-coding-drawer-kept]")?.checkVisibility() === false`);
			}
			await browser.wait(`document.querySelector('${START}') !== null`);
			await started("Water the plants");
			await browser.wait(`document.querySelector("[data-transcript-answer=final]") !== null`);
			const box = "[data-composer-field]";
			const field = `${box} [data-message]`;
			await browser.wait(`document.querySelector('${box} [data-providers-model-trigger]') !== null`);
			const draft = "Move the ferns into the shade.\nKeep the cactus in the sun.";
			const selected = "shade.\nKeep the cactus";
			await browser.type(field, draft);
			await press("End", 35);
			for (const _ of " in the sun.") await press("ArrowLeft", 37);
			// Shift makes a selection that runs backwards, over the line break.
			for (const _ of selected) await press("ArrowLeft", 37, 8);
			await browser.evaluate(`void (window.field = document.querySelector('${field}'))`);
			const writing = () =>
				browser.evaluate(`(() => {
				const { anchorOffset, focusOffset } = getSelection();
				const focused = document.activeElement === window.field;
				return { focused, draft: window.field.innerText, selected: String(getSelection()), anchorOffset, focusOffset };
			})()`);
			const before = await writing();
			assert.partialDeepStrictEqual(before, { focused: true, draft, selected });
			const frame = width === "wide" ? box : `${box} > :has([data-message])`;
			const surround = width === "wide" ? "[data-composer]" : box;
			const background = `getComputedStyle(document.querySelector('${frame}')).backgroundColor`;
			const dark = await browser.evaluate<string>(background);
			assert.notEqual(
				dark,
				await browser.evaluate(`getComputedStyle(document.querySelector('${surround}')).backgroundColor`),
			);
			for (const scheme of ["light", "dark"] as const) {
				await browser.colorScheme(scheme);
				await browser.wait(
					`${background} ${scheme === "light" ? "!==" : "==="} ${JSON.stringify(dark)} && document.querySelector('${frame}').getAnimations().length === 0`,
				);
				assert.deepEqual(await writing(), before, `after the change to ${scheme}`);
				await shot(`theme-${width}-${scheme}`);
			}
			// The editor's own selection held too: what is typed next takes its place.
			await browser.call("Input.insertText", { text: "porch" });
			assert.equal(await browser.evaluate("window.field.innerText"), draft.replace(selected, "porch"));
			assert.deepEqual(browser.errors, []);
		},
	);

it("wears the same dark for a dark device and for a person who chose Dark", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark");
	const { browser } = page;
	const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await page.open(`/w/${pi}/settings`);
	const choice = (name: string) =>
		`[...document.querySelectorAll("button[aria-pressed]")].find((b) => b.textContent === "${name}")`;
	await browser.wait(`${choice("Dark")} !== undefined`);
	const choose = async (name: "System" | "Light" | "Dark") => {
		await browser.evaluate(`${choice(name)}.click()`);
		const scheme = name === "System" ? undefined : name.toLowerCase();
		await browser.wait(`document.documentElement.dataset.colorScheme === ${JSON.stringify(scheme)}`);
	};
	const colors = () =>
		browser.evaluate<Readonly<Record<string, string>>>(
			`Object.fromEntries([...document.documentElement.computedStyleMap()].filter(([name]) => name.startsWith("--semantic-color-")).map(([name, value]) => [name, String(value)]))`,
		);
	const device: Record<string, Readonly<Record<string, string>>> = {};
	for (const scheme of ["light", "dark"] as const) {
		await browser.colorScheme(scheme);
		device[scheme] = await colors();
	}
	const canvas = "--semantic-color-background-canvas";
	assert.notEqual(device.dark![canvas], device.light![canvas]);
	await choose("Light");
	assert.deepEqual(await colors(), device.light, "Light on a dark device");
	await shot("chosen-light");
	await browser.colorScheme("light");
	await choose("Dark");
	assert.deepEqual(await colors(), device.dark, "Dark on a light device");
	await shot("chosen-dark");
	await choose("System");
	assert.deepEqual(await colors(), device.light, "back to the device");
	assert.deepEqual(browser.errors, []);
});

it("gives Pi Roam's own part back when its piece is turned off", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "light");
	const { browser } = page;
	await browser.wait("document.querySelector('[data-gd-new]') !== null");
	const settings = await browser.evaluate<string>("location.href");

	await openSettings();
	await flip("archive", "box", "menu", "activity");
	await shot("4-settings");

	await page.open(new URL(settings).pathname + new URL(settings).search);
	await browser.wait(`document.querySelector("[data-coding-archive]")?.checkVisibility()`);
	const aboveFoot = () =>
		browser.evaluate<number>(
			`document.querySelector("[data-coding-rail-foot]").getBoundingClientRect().top - document.querySelector("[data-coding-archive]").getBoundingClientRect().bottom`,
		);
	assert.ok(Math.abs(await aboveFoot()) < 10, "Archive stands above the sidebar's foot");
	await browser.wait(`document.querySelector('${START}') !== null`);
	await started("Water the plants");
	await browser.wait(`document.querySelector("[data-composer-footer] [data-providers-model-trigger]") !== null`);
	assert.equal(await visible("[data-composer-footer] [data-sessions-location]"), 1);
	assert.equal(await visible("[data-gd-new]"), 1, "the other pieces stay");
	assert.equal(await visible("[data-gd-sessions]"), 0);
	assert.ok(
		(await visible("[data-coding-places] [data-coding-item-of=session]")) > 0,
		"the sessions are Pi Roam's own",
	);
	await press("k", 75, 2);
	await browser.wait("document.querySelector('[data-command-menu] [role=option]') !== null");
	assert.equal(await visible("[data-gd-menu]"), 0, "the command menu is Pi Roam's own");
	assert.deepEqual(browser.errors, []);
});

it("turns favorites and comments off and on, and keeps sent citations", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark", ["Buffer readings locally.", "I will."]);
	const { browser } = page;
	const answer = "[data-transcript-answer=final]:has([data-transcript-answer-foot]) [data-transcript-markdown]";
	const action = "[data-cite-action]";
	const editor = "[data-cite-editor] textarea";
	const sent = '[data-cite-chip="transcript"]';
	// Another plugin's button: none of the switches takes it away.
	const usage = "[data-coding-rail-foot] [data-provider-usage]";
	const stars = "[data-providers-models] [data-favorite-star]";
	const there = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);
	const gone = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
	const selectAnswer = () =>
		browser.evaluate(`{
			const range = document.createRange();
			range.selectNodeContents(document.querySelector('${answer}'));
			getSelection().removeAllRanges();
			getSelection().addRange(range);
		}`);
	const cite = async (comment: string) => {
		await selectAnswer();
		await browser.click(`${action} button`);
		await browser.settled("[data-cite-editor]");
		await browser.type(editor, comment);
		await browser.enter();
		await gone(editor);
	};
	const searchModels = async () => {
		await browser.click("[data-composer] [data-providers-model-trigger]");
		await browser.type("[data-providers-search]", "faux");
		await there("[data-providers-models] [data-providers-model]");
	};
	const closeModels = async () => {
		await browser.escape();
		await gone("[data-providers-models]");
	};

	await there(START);
	await started("Water the plants");
	await there(answer);
	const session = await browser.evaluate<string>("location.pathname + location.search");
	await cite("Keep one day.");
	await browser.click("[data-composer-send]");
	await there(sent);
	await there(usage);
	await searchModels();
	await there(stars);
	await closeModels();
	// Left in the draft, to be sent while comments are off.
	await cite("Sent while off.");

	await openSettings();
	await flip("favorites", "cite");
	await shot("7-switched-off");
	await page.open(session);
	await there("[data-coding-rail-foot] [data-coding-inbox-entry]");
	await there(sent);
	await there(usage);
	await searchModels();
	assert.equal(await visible(stars), 0, "the model picker is Pi Roam's own");
	await closeModels();
	await selectAnswer();
	await browser.evaluate("new Promise((resolve) => setTimeout(resolve, 500))");
	assert.equal(await visible(action), 0, "a selection offers no comment");
	await browser.click(sent);
	await browser.settled("[data-cite-preview]");
	const preview = await browser.text("[data-cite-preview]");
	assert.ok(preview.includes("Buffer readings locally.") && preview.includes("Keep one day."), preview);
	await shot("8-sent-citation");
	await browser.escape();
	await gone("[data-cite-preview]");
	await browser.click("[data-composer-send]");
	await browser.wait(`document.querySelectorAll('${sent}').length === 2`);
	// A sent chip is marked "!" when the agent didn't get its citation.
	assert.equal(
		await browser.evaluate(
			`[...document.querySelectorAll('${sent}')].some((chip) => chip.textContent.endsWith("!"))`,
		),
		false,
	);

	await openSettings();
	await flip("favorites", "cite");
	await page.open(session);
	await there(usage);
	await searchModels();
	await there(stars);
	await closeModels();
	await selectAnswer();
	await there(action);
	assert.deepEqual(browser.errors, []);
});
