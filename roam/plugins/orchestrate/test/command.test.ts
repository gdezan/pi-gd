// Orchestrate in the command menu, on a phone: the pick's step back in the history must neither close the menu it opens
// nor be waited for where there is none.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BROWSER_SKIP, type OpenedPage, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { GAPS, openShop } from "../../../test/shop.ts";

const PLUGIN = join(import.meta.dirname, "..");
const beside = (name: string) => join(PLUGIN, "..", name);
const BUTTON = "[data-orchestrate]";
const PANEL = "[data-orchestrate-panel]";

async function pressKey(browser: OpenedPage["browser"], key: string, code: string, modifiers: number): Promise<void> {
	const pressed = { key, code, modifiers, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
	await browser.call("Input.dispatchKeyEvent", { type: "rawKeyDown", ...pressed });
	await browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...pressed });
}

for (const [name, more] of [
	["with gd-ui, whose phone chat holds a sheet of its own", ["gd-ui"]],
	["without gd-ui", []],
] as const) {
	it(`opens from the command menu and stays open, ${name}`, { skip: BROWSER_SKIP }, async (test) => {
		const shop = await openShop([PLUGIN, ...["gd-git", "text-generator", ...more].map(beside)], PHONE);
		test.after(shop.close);
		const { browser, open } = shop.page;
		const place = `/w/${shop.pi}/${shop.shop}`;
		for (const [screen, path] of [
			["start", place],
			["chat", `${place}/${shop.sessions[GAPS]}`],
		] as const) {
			await open(`${path}?app=pi.coding.app`);
			await browser.wait(`document.querySelector('${BUTTON}')?.checkVisibility()`);
			await browser.settled("[data-composer-field]");
			await pressKey(browser, "k", "KeyK", 2);
			await browser.settled("[data-command-menu] input");
			await browser.type("[data-command-menu] input", "Orchestrate");
			await browser.click('[data-command-menu] [data-command-row="Orchestrate"]');
			await browser.settled(PANEL);
			// The menu's step back in the history would close it.
			await new Promise((done) => setTimeout(done, 600));
			assert.ok(await browser.evaluate(`document.querySelector('${PANEL}')?.checkVisibility()`), screen);
			await browser.screenshot(
				join(SHOTS, `orchestrate-command-${screen}-${more.length === 0 ? "alone" : "gd-ui"}.png`),
			);
			await browser.escape();
			await browser.wait(`document.querySelector('${PANEL}') === null`);
		}
		assert.deepEqual(
			browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host")),
			[],
		);
	});
}
