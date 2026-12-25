// The text generator's UI in real pages: writer models in Settings, and next-prompt persistence in the composer.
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
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { dropAgy, fakeAgy, makeAntigravity, TEST_ANTIGRAVITY } from "../../../test/fake-agy/agy.ts";
import { assertButtonsReached } from "../../../test/pointer.ts";
import { GAPS, NEXT, openShop, type Shop } from "../../../test/shop.ts";

const PLUGIN = join(import.meta.dirname, "..");
const LIST = "[data-providers-models]";
const FIELD = "[data-composer-field]";
const PROMPT = `${FIELD} [data-message]`;
const USE = "[data-next-prompt-accept]";

let page: OpenedPage | undefined;
let shop: Shop | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
	await shop?.close();
	shop = undefined;
	await dropAgy();
});

async function press(
	browser: Shop["page"]["browser"],
	key: {
		readonly key: string;
		readonly code: string;
		readonly windowsVirtualKeyCode: number;
		readonly modifiers?: number;
	},
): Promise<void> {
	await browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...key });
	await browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

async function clearPrompt(browser: Shop["page"]["browser"]): Promise<void> {
	await browser.click(PROMPT);
	// Control (2) + A, then Backspace empties Elanor's contenteditable prompt cleanly.
	await press(browser, { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
	await press(browser, { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
	await browser.wait(`document.querySelector('${PROMPT}[data-empty]') !== null`);
}

it("offers no model that only holds conversations as the writer", { skip: BROWSER_SKIP }, async () => {
	const plugins = [PLUGIN, TEST_MODEL_PROVIDER, ...TEST_ANTIGRAVITY];
	await fakeAgy();
	page = await openPage({ plugins, as: owner, viewport: DESKTOP, colorScheme: "dark" }, context);
	const { browser, server, as } = page;
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await testModelProvider(server, { workspace: pi, by: as }, context);
	await makeAntigravity(server, pi, as, context);
	await page.open(`/w/${pi}/settings`);
	const row = `[...document.querySelectorAll("[data-things-row]")].find((each) => each.textContent.includes("Text generator"))`;
	await browser.wait(`${row} !== undefined`);
	await browser.click(`[data-things-row="${await browser.evaluate<string>(`${row}.dataset.thingsRow`)}"]`);
	await browser.wait(`document.querySelector("[data-providers-model-trigger]") !== null`);
	await browser.click("[data-providers-model-trigger]");
	await browser.wait(`document.querySelector("${LIST}")?.textContent.includes("faux-1")`);
	await new Promise((resolve) => setTimeout(resolve, 400));
	await browser.screenshot(join(SHOTS, "text-generator-writers.png"));
	assert.doesNotMatch(await browser.evaluate<string>(`document.querySelector("${LIST}").textContent`), /Gemini/);
	assert.deepEqual([browser.errors, server.errors], [[], []]);
});

it(
	"keeps the next prompt suggestion across typing, menus, and empty sends until Escape",
	{ skip: BROWSER_SKIP },
	async () => {
		shop = await openShop([PLUGIN], DESKTOP);
		const { browser, server } = shop.page;
		await shop.page.open(`/w/${shop.pi}/${shop.shop}/${shop.sessions[GAPS]}?app=pi.coding.app`);
		const hasSuggestion = () =>
			browser.wait(
				`document.querySelector('${PROMPT}[data-empty]')?.getAttribute("data-next-prompt") === ${JSON.stringify(NEXT)} && document.querySelector('${USE}')?.checkVisibility()`,
			);
		await hasSuggestion();
		await browser.settled(USE);
		await browser.screenshot(join(SHOTS, "text-generator-next-prompt.png"));
		await assertButtonsReached(browser, FIELD, [USE, "[data-composer-send]", "[data-composer-attach]"]);

		// Clicking disabled Send while empty must not dismiss the suggestion.
		const send = await browser.evaluate<{ readonly x: number; readonly y: number }>(
			`(() => { const r = document.querySelector("[data-composer-send]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
		);
		await browser.call("Input.dispatchMouseEvent", {
			type: "mousePressed",
			x: send.x,
			y: send.y,
			button: "left",
			clickCount: 1,
		});
		await browser.call("Input.dispatchMouseEvent", {
			type: "mouseReleased",
			x: send.x,
			y: send.y,
			button: "left",
			clickCount: 1,
		});
		assert.equal(
			await browser.evaluate(`document.querySelector('${PROMPT}')?.getAttribute("data-next-prompt")`),
			NEXT,
		);

		// Typing hides the suggestion; clearing the box brings it back.
		await browser.type(PROMPT, "draft");
		await browser.wait(`!document.querySelector('${USE}')?.checkVisibility()`);
		await clearPrompt(browser);
		await hasSuggestion();

		// Pressing Enter to accept a completion popup must not dismiss the suggestion.
		await browser.type(PROMPT, "/comp");
		await browser.wait(`document.querySelector('${PROMPT}[data-popup-open]') !== null`);
		await browser.enter();
		await browser.wait(`document.querySelector('${PROMPT}[data-popup-open]') === null`);
		await clearPrompt(browser);
		assert.equal(
			await browser.evaluate(`document.querySelector('${PROMPT}')?.getAttribute("data-next-prompt")`),
			NEXT,
		);

		// ArrowRight accepts in an empty composer without dismissing.
		await browser.click(PROMPT);
		await press(browser, { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
		await browser.wait(`document.querySelector('${PROMPT}')?.textContent === ${JSON.stringify(NEXT)}`);
		await clearPrompt(browser);
		await hasSuggestion();

		// Tab accepts in an empty composer without dismissing.
		await press(browser, { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
		await browser.wait(`document.querySelector('${PROMPT}')?.textContent === ${JSON.stringify(NEXT)}`);
		await clearPrompt(browser);
		await hasSuggestion();

		// Clicking the accept button inserts the suggestion without dismissing.
		await browser.click(USE);
		await browser.wait(`document.querySelector('${PROMPT}')?.textContent === ${JSON.stringify(NEXT)}`);
		await clearPrompt(browser);
		await hasSuggestion();

		// Escape in an empty composer dismisses the suggestion.
		await browser.escape();
		await browser.wait(`document.querySelector('${USE}') === null`);
		assert.equal(
			await browser.evaluate(`document.querySelector('${PROMPT}')?.getAttribute("data-next-prompt")`),
			null,
		);

		const browserErrors = browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));
		assert.deepEqual([browserErrors, server.errors], [[], []]);
	},
);
