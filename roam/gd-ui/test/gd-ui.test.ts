// gd-ui in a real page over a real server: the parts it replaces keep everything the built-in ones had in reach.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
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
import { PIECE_NAMES } from "../pieces.ts";

const PLUGIN = join(import.meta.dirname, "..");
const START = "[data-coding-start-composer] [role=textbox]";
const SHEETS = "[data-pane-group]";

let page: OpenedPage;
async function opened(viewport: Viewport, colorScheme: "light" | "dark"): Promise<void> {
	page = await openPage({ plugins: [PLUGIN, TEST_MODEL_PROVIDER], as: owner, viewport, colorScheme }, context);
	const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await testModelProvider(page.server, { workspace: pi, by: page.as, name: "Faux" }, context);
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
		assert.equal(await visible(`${box} ${part}`), 1, `${part} is in the message box`);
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

it("gives Pi Roam's own part back when its piece is turned off", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "light");
	const { browser } = page;
	await browser.wait("document.querySelector('[data-gd-new]') !== null");
	const settings = await browser.evaluate<string>("location.href");

	const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await page.open(`/w/${pi}/settings`);
	const row = `[...document.querySelectorAll("[data-things-row]")].find((each) => each.textContent.includes("gd-ui"))`;
	await browser.wait(`${row} !== undefined`);
	await browser.click(`[data-things-row="${await browser.evaluate<string>(`${row}.dataset.thingsRow`)}"]`);
	await browser.wait(`document.querySelectorAll("[data-gd-switch]").length === ${PIECE_NAMES.length}`);
	const flip = async (piece: string) => {
		const before = await browser.evaluate<string>("document.documentElement.dataset.gdUi");
		await browser.click(`[data-gd-switch="${piece}"]`);
		await browser.wait(`document.documentElement.dataset.gdUi !== ${JSON.stringify(before)}`);
	};
	await flip("archive");
	await flip("box");
	await flip("menu");
	await flip("activity");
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

it("leaves a phone its own bar and footer", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE, "light");
	const { browser } = page;
	await browser.wait(`document.querySelector('${START}') !== null`);
	await started("Water the plants");
	await browser.wait(`document.querySelector("[data-composer-footer] [data-providers-model-trigger]") !== null`);
	assert.equal(await visible("[data-title-bar] [data-account]"), 1);
	await shot("5-phone");
	assert.deepEqual(browser.errors, []);
});
