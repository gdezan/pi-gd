// Settings → Compaction in a real page.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, DESKTOP, type OpenedPage, openPage, owner, SHOTS } from "@earendil-works/pi-roam/v1/testing";

const PLUGINS = [join(import.meta.dirname, ".."), join(import.meta.dirname, "..", "..", "gd-ui")];
const FIELD = "[data-compaction-limit]";

let page: OpenedPage;
afterEach(async () => {
	await page?.close(context);
});

it("changes the limit and refuses one that is too small", { skip: BROWSER_SKIP }, async () => {
	page = await openPage({ plugins: PLUGINS, as: owner, viewport: DESKTOP, colorScheme: "dark" }, context);
	const { browser, server } = page;
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await page.open(`/w/${pi}/settings`);
	const sessions = '[data-gd-settings-category="sessions"]';
	await browser.click(`${sessions} > button`);
	const entry = `[...document.querySelectorAll('${sessions} [data-gd-settings-item]')].find((each) => each.firstElementChild?.textContent === "Compaction")`;
	await browser.wait(`${entry} !== undefined`);
	await browser.click(
		`[data-gd-settings-item="${await browser.evaluate<string>(`${entry}.dataset.gdSettingsItem`)}"]`,
	);
	await browser.wait(`document.querySelector("${FIELD}")?.value === "300,000"`);
	const type = async (text: string) => {
		await browser.evaluate(`document.querySelector("${FIELD}").select()`);
		await browser.click(FIELD);
		await browser.evaluate(`document.querySelector("${FIELD}").select()`);
		await browser.call("Input.insertText", { text });
	};
	await type("12");
	await browser.wait(`document.body.textContent.includes("A whole number from 50,000")`);
	await browser.screenshot(join(SHOTS, "compaction-refused.png"));
	await type("250000");
	await browser.enter();
	await browser.wait(`document.body.textContent.includes("at about 250,000 tokens")`);
	await browser.wait(`document.querySelector("${FIELD}").value === "250,000"`);
	await browser.screenshot(join(SHOTS, "compaction.png"));
	assert.deepEqual([browser.errors, server.errors], [[], []]);
});
