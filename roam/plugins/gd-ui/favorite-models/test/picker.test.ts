// The picker in a real page over a real server: the favorites alone before a search, every model in one, and the stars
// kept across a page load. The faux provider offers two models each.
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
import { tapInGear } from "../../../../test/pointer.ts";

const PLUGIN = join(import.meta.dirname, "../..");
const PROVIDERS = ["Alpha", "Beta", "Gamma"];
const TRIGGER = "[data-coding-start-composer] [data-providers-model-trigger]";
const LIST = "[data-providers-models]";
const SEARCH = "[data-providers-search]";

let page: OpenedPage;
async function opened(viewport: Viewport, colorScheme: "light" | "dark"): Promise<void> {
	page = await openPage({ plugins: [PLUGIN, TEST_MODEL_PROVIDER], as: owner, viewport, colorScheme }, context);
	const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	for (const name of PROVIDERS) await testModelProvider(page.server, { workspace: pi, by: page.as, name }, context);
	await page.open("/?app=pi.coding.app");
}
afterEach(() => page?.close(context));

const rows = () =>
	page.browser.evaluate<string[]>(
		`[...document.querySelectorAll('${LIST} [data-providers-model]')].map((row) => row.textContent)`,
	);
const count = (n: number) =>
	page.browser.wait(`document.querySelectorAll('${LIST} [data-providers-model]').length === ${n}`);
const stars = (n: number) =>
	page.browser.wait(`document.querySelectorAll('${LIST} [data-favorite-star]').length === ${n}`);
const noStars = () => stars(0);
const starred = (n: number) =>
	page.browser.wait(`document.querySelectorAll('${LIST} [data-favorite-star][aria-pressed="true"]').length === ${n}`);
const closed = () => page.browser.wait(`document.querySelector('${LIST}') === null`);
const star = (at: number) =>
	page.browser.evaluate(`document.querySelectorAll('${LIST} [data-favorite-star]')[${at}].click()`);
const shot = async (name: string) => {
	await page.browser.settled(LIST);
	await page.browser.screenshot(join(SHOTS, `favorite-models-${name}.png`));
};
const clearSearch = () =>
	page.browser.evaluate(`{
		const input = document.querySelector('${SEARCH}');
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "");
		input.dispatchEvent(new Event("input", { bubbles: true }));
	}`);

it("lists the favorites alone until something is typed", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark");
	const { browser } = page;
	await browser.click(TRIGGER);
	await count(6);
	await noStars();
	await shot("1-no-favorites");
	await browser.type(SEARCH, "faux");
	await stars(6);
	await browser.click(`${LIST} [data-favorite-star]`);
	await star(3);
	await starred(2);
	const favorites = (await rows()).filter((_, at) => at === 0 || at === 3);
	assert.equal((await rows()).length, 6, "a star neither picks its model nor hides a result");
	await shot("3-search");

	await clearSearch();
	await count(2);
	await noStars();
	assert.deepEqual(await rows(), favorites);
	await shot("2-favorites");

	await page.open("/?app=pi.coding.app");
	await browser.click(TRIGGER);
	await count(2);
	await browser.type(SEARCH, "faux");
	await stars(6);
	await star(5);
	await starred(3);
	await star(0);
	await starred(2);
	await clearSearch();
	await count(2);

	await browser.click(`${LIST} [data-providers-group] [data-providers-model="faux-thinking"]`);
	await closed();
	assert.equal(await browser.text(TRIGGER), "faux-thinking(Beta)");
	assert.deepEqual(browser.errors, []);
});

it("lists them on a phone, in a popover and in a settings sheet", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE, "light");
	const { browser } = page;
	// A phone opens on the list; New session is behind the gear and slides the start screen in beside it.
	await tapInGear(browser, "[data-gd-new]");
	await browser.wait(`document.querySelector("[data-coding-drawer-kept]")?.checkVisibility() === false`);
	await browser.click(TRIGGER);
	await count(6);
	await browser.type(SEARCH, "faux");
	await browser.click(`${LIST} [data-favorite-star]`);
	await starred(1);
	await browser.escape();
	await closed();
	await browser.click(TRIGGER);
	await count(1);
	await shot("4-phone");

	const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await page.open(`/w/${pi}/settings`);
	const sessions = '[data-gd-settings-category="sessions"]';
	await browser.click(`${sessions} > button`);
	await browser.click(`${sessions} [data-gd-settings-item]`);
	await browser.click("[data-providers-model-trigger]");
	await count(1);
	await shot("5-sheet");
	await browser.type(`${LIST} ${SEARCH}`, "beta");
	await count(2);
	assert.deepEqual(browser.errors, []);
});
