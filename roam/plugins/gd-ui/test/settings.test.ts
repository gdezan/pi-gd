// gd-ui's page in Settings, on a Pi as untidy as a real one: folded groups, resets, the text sizes and a viewer.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, person, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached } from "../../../test/pointer.ts";
import { openShop, type Shop } from "../../../test/shop.ts";
import { openGdUi } from "./open-gd-ui.ts";

const PLUGIN = join(import.meta.dirname, "..");
const head = (group: string) => `[data-gd-group="${group}"]`;
const row = (piece: string) => `[data-gd-row="${piece}"]`;
const flip = (piece: string) => `[data-gd-switch="${piece}"]`;
const size = (area: string, device: string) => `[data-gd-size="${area}"] [data-gd-device="${device}"]`;
const RESET_ALL = "[data-gd-reset-all]";

let shop: Shop | undefined;
let page: OpenedPage;
afterEach(async () => {
	if (shop === undefined) await page?.close(context);
	else await shop.close();
	shop = undefined;
});

const there = (expression: string) => page.browser.wait(expression);
const says = (selector: string, words: string) =>
	there(`document.querySelector('${selector}')?.textContent.includes(${JSON.stringify(words)})`);
const gone = (selector: string) => there(`document.querySelector('${selector}') === null`);
const count = (selector: string) => page.browser.evaluate<number>(`document.querySelectorAll('${selector}').length`);
const shown = (selector: string) =>
	page.browser.evaluate<boolean>(
		`document.querySelector('${selector}')?.checkVisibility({ visibilityProperty: true }) ?? false`,
	);
const checked = (piece: string, on: boolean) =>
	there(`document.querySelector('${flip(piece)}')?.getAttribute("aria-checked") === "${on}"`);
const open = (group: string, on: boolean) =>
	there(`document.querySelector('${head(group)}')?.getAttribute("aria-expanded") === "${on}"`);
async function press(key: string, windowsVirtualKeyCode: number, text?: string): Promise<void> {
	await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", key, windowsVirtualKeyCode, text });
	await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode });
}

async function shopSettings(): Promise<Shop> {
	shop = await openShop([PLUGIN], DESKTOP);
	page = shop.page;
	await openGdUi(page, shop.pi);
	return shop;
}

it("folds the switches by group, counts them, and remembers which are open", { skip: BROWSER_SKIP }, async () => {
	const { pi } = await shopSettings();
	const { browser } = page;
	assert.equal(await count("[data-gd-switch]"), 0, "all are folded at first");
	await says(head("sidebar"), "6 of 9 on");
	assert.equal(await shown(RESET_ALL), false, "nothing is changed yet");

	await browser.evaluate(`document.querySelector('${head("sidebar")}').focus()`);
	await press("Enter", 13, "\r");
	await open("sidebar", true);
	await there(`document.querySelector('${flip("home")}') !== null`);
	await press("Tab", 9);
	await there(`document.activeElement.matches('${flip("sidebar")}')`);
	await there(`document.activeElement.matches(":focus-visible")`);
	const left = (piece: string) =>
		browser.evaluate<number>(
			`document.querySelector('${row(piece)} [data-gd-switch]').closest("li").firstElementChild.getBoundingClientRect().x`,
		);
	assert.ok((await left("home")) > (await left("sidebar")), "a part is indented under its piece");

	await press(" ", 32, " ");
	await checked("sidebar", false);
	await there(`document.querySelector('${flip("home")}').hasAttribute("data-disabled")`);
	await says(head("sidebar"), "5 of 9 on");
	await says(head("sidebar"), "1 changed");

	// A press on the row's words turns the switch, as on the switch itself.
	await browser.click(`${row("sidebar")} label`);
	await checked("sidebar", true);
	await there(`!document.querySelector('${flip("home")}').hasAttribute("data-disabled")`);

	await browser.click(head("look"));
	await open("look", true);
	await open("sidebar", true);
	await openGdUi(page, pi);
	await open("look", true);
	await open("sidebar", true);
	await open("chat", false);
	await browser.click(head("chat"));
	await says(row("worked"), "Completed step summary");
	await says(
		row("worked"),
		"A finished run shows its step and failure totals and duration; open it to see the steps.",
	);
	await browser.evaluate(`document.querySelector('${row("worked")}').scrollIntoView({block: "center"})`);
	await browser.screenshot(join(SHOTS, "gd-ui-settings-completed-summary.png"));
	await browser.click(head("look"));
	await open("look", false);
	await gone(flip("motion"));
	await openGdUi(page, pi);
	await open("look", false);
	await open("sidebar", true);
	assert.deepEqual(browser.errors, []);
});

it("resets one switch, and everything after a confirm", { skip: BROWSER_SKIP }, async () => {
	await shopSettings();
	const { browser } = page;
	const reset = `${row("archive")} [data-gd-reset]`;
	await browser.click(head("sidebar"));
	await browser.click(flip("archive"));
	await checked("archive", true);
	await there(`document.querySelector('${reset}') !== null`);
	assert.equal(await count("[data-gd-reset]"), 1, "only what changed has a reset");
	await assertButtonsReached(browser, row("archive"), ["[data-gd-reset]", "[data-gd-switch]"]);
	await browser.click(reset);
	await checked("archive", false);
	await gone(reset);
	await there(`document.activeElement.matches('${flip("archive")}')`);
	assert.equal(await shown(RESET_ALL), false);

	await browser.click(flip("archive"));
	await browser.click(flip("home"));
	await checked("home", false);
	await browser.click(`${size("code", "computer")} [data-gd-bigger]`);
	await says(`${size("code", "computer")} output`, "15 px");
	await browser.click(RESET_ALL);
	await says("[data-things-confirm-popover]", "Reset 3 changes?");
	await says("[data-things-confirm-popover]", "Home, Archive, Code text on a computer");
	await browser.click("[data-things-confirm-cancel]");
	await gone("[data-things-confirm-popover]");
	await checked("archive", true);
	await browser.click(RESET_ALL);
	await browser.click("[data-things-confirm-go]");
	await checked("archive", false);
	await checked("home", true);
	await says(`${size("code", "computer")} output`, "14 px");
	await gone("[data-gd-reset]");
	await there(`!document.querySelector('${RESET_ALL}').checkVisibility({ visibilityProperty: true })`);
	await browser.screenshot(join(SHOTS, "gd-ui-settings.png"));
	assert.deepEqual(browser.errors, []);
});

it("sets each text size for either screen, and previews it", { skip: BROWSER_SKIP }, async () => {
	await shopSettings();
	const { browser } = page;
	await says('[data-gd-column="computer"]', "this screen");
	assert.equal(await browser.text('[data-gd-column="phone"]'), "Phone");
	const code = size("conversation", "phone");
	assert.equal(await count("[data-gd-reset]"), 0);
	await says("[data-gd-preview=computer]", "Preview on a computer");

	await browser.click(`${code} [data-gd-bigger]`);
	await says(`${code} output`, "17 px");
	await says("[data-gd-preview=phone] figcaption", "Preview on a phone");
	await there(`document.querySelector("[data-gd-preview] p").style.fontSize === "${17 / 16}rem"`);
	await there(`document.documentElement.style.getPropertyValue("--gd-conversation-phone") !== ""`);
	assert.equal(await count("[data-gd-reset]"), 1);
	await assertButtonsReached(browser, code, ["[data-gd-reset]", "[data-gd-smaller]", "[data-gd-bigger]"]);

	await browser.click(`${code} [data-gd-reset]`);
	await says(`${code} output`, "16 px");
	await gone("[data-gd-reset]");
	await there(`document.activeElement.matches('${code} [data-gd-smaller]')`);
	assert.deepEqual(browser.errors, []);
});

it("shows a viewer the values without controls", { skip: BROWSER_SKIP }, async () => {
	let pi = "" as WorkspaceId;
	page = await openPage(
		{
			plugins: [PLUGIN],
			viewport: DESKTOP,
			as: async (server, ctx) => {
				const at = await server.host.root(async (own) => (await own.get(Things, {})).pi({}, own), ctx);
				pi = at;
				return person(server, { name: "Vera", in: [at], role: "viewer" }, ctx);
			},
		},
		context,
	);
	await openGdUi(page, pi);
	const { browser } = page;
	await browser.click(head("sidebar"));
	await says(`${row("home")} [data-gd-value]`, "On");
	await says(`${row("archive")} [data-gd-value]`, "Off");
	await says(`${size("interface", "computer")} output`, "14 px");
	assert.equal(await count("[data-gd-switch], [data-gd-smaller], [data-gd-bigger], [data-gd-reset-all]"), 0);
	assert.deepEqual(browser.errors, []);
});
