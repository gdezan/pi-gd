// The text generator's Settings part in a real page: the models it offers as the writer.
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

const PLUGIN = join(import.meta.dirname, "..");
const LIST = "[data-providers-models]";

let page: OpenedPage;
afterEach(async () => {
	await page?.close(context);
	await dropAgy();
});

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
