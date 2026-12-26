// The pill above the message box in a real page, over subagents a real session worker runs.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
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
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached } from "../../../test/pointer.ts";
import { newSession, say } from "./world.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [PLUGIN, join(PLUGIN, "..", "gd-ui"), join(PLUGIN, "..", "questions"), TEST_MODEL_PROVIDER];
const PILL = "[data-subagents-pill]";
const LIST = "[data-subagents-list]";
const row = (name: string) => `${LIST} [data-subagents-row="${name}"]`;

const asks = callAnswer("ask_user_question", {
	context: "The list hides archived notes.",
	questions: [{ question: "Should archived notes be in the export?", options: [{ label: "Yes" }, { label: "No" }] }],
});
const works = callAnswer("bash", { command: "sleep 90" });
/** An answer the provider cannot read: the run fails. */
const BROKEN = works.slice(0, -1);

let page: OpenedPage;
afterEach(() => page?.close(context));

async function opened(
	viewport: Viewport,
	colorScheme: "dark" | "light",
	subagents: Readonly<Record<string, readonly string[]>>,
) {
	page = await openPage({ plugins: PLUGINS, as: owner, viewport, colorScheme }, context);
	const world = { server: page.server, owner: page.as };
	const { session, address } = await newSession(world, subagents, (models) => [
		callAnswer("codemode", {
			code: Object.keys(subagents)
				.map(
					(name) =>
						`await tools.pi__subagents__tools__spawn({ name: "${name}", task: "Work.", model: ${JSON.stringify(models(name))} });`,
				)
				.join("\n"),
		}),
		"They are at work.",
		...Array.from({ length: 8 }, () => "Noted."),
	]);
	await page.open(address);
	await page.browser.wait(`document.querySelector('[data-composer] [data-message]') !== null`);
	assert.equal(await page.browser.evaluate(`document.querySelector('${PILL}')`), null);
	await say(world, session, "Add CSV export for notes.");
}
/** Waits for the pill to say `words`, whatever its time. */
const says = (words: string) =>
	page.browser.wait(
		`(document.querySelector('${PILL}')?.innerText ?? "").replace(/\\s+/g, " ").replace(/ \\d+:\\d\\d$/, "").trim() === ${JSON.stringify(words)}`,
	);
/** Its marks turn for ever, so only what ends is waited for. */
const still = (selector: string) =>
	page.browser.wait(
		`document.querySelector('${selector}')?.getAnimations({ subtree: true }).every((each) => each.effect.getTiming().iterations === Infinity)`,
	);
const gone = () => page.browser.wait(`document.querySelector('${PILL}') === null`);
const count = (selector: string, is: number) =>
	page.browser.wait(`document.querySelectorAll('${selector}').length === ${is}`);
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `subagents-pill-${name}.png`));
/** Pi Roam says in the console that a plugin's card stands in for its own. */
const errors = () => page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));

it("says how many work, what one came to, and leaves", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark", {
		"csv-writer": [callAnswer("bash", { command: "sleep 9" }), "One row for each note, 6 tests pass\n\nMore."],
		"export-button": [works],
		"mobile-diagnosis": [works],
	});
	const { browser } = page;
	await says("3 working");
	await still(PILL);
	await shot("1-working");
	await says("Csv writer One row for each note, 6 tests pass");
	await still(PILL);
	await shot("2-ended");
	await says("2 working");

	await browser.click(PILL);
	await count(`${LIST} [data-subagents-row]`, 3);
	await still(LIST);
	await shot("3-list");
	await assertButtonsReached(browser, row("export-button"), ['[data-subagents-act="stop"]']);
	await browser.escape();
	await count(LIST, 0);
	await browser.click(PILL);
	await still(LIST);
	await browser.click(`${row("export-button")} [data-subagents-act="stop"]`);
	await count(`${LIST} [data-subagents-state="done"]`, 2);
	await assertButtonsReached(browser, row("csv-writer"), ['[data-subagents-act="clear"]']);
	await browser.click(`${row("csv-writer")} [data-subagents-act="clear"]`);
	await count(`${LIST} [data-subagents-row]`, 2);
	assert.ok(await browser.evaluate(`document.activeElement.matches('${row("export-button")} button:first-child')`));
	await browser.click(`${LIST} [data-subagents-clear-all]`);
	await count(`${LIST} [data-subagents-row]`, 1);
	assert.ok(await browser.evaluate(`document.activeElement.matches('[data-subagents-close]')`));
	await browser.click(`${LIST} [data-subagents-stop-all]`);
	await says("Mobile diagnosis Stopped");
	await gone();
	assert.deepEqual(errors(), []);
});

it("asks for a person, and opens the one that asks", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE, "light", {
		"export-button": [asks, "Settings has an Export CSV button"],
		"csv-writer": [works],
	});
	const { browser } = page;
	await says("Export button needs you · 1 working");
	await still(PILL);
	await shot("4-phone-asks");
	await browser.click(PILL);
	await count(`${LIST} [data-subagents-row]`, 2);
	await still(LIST);
	await shot("5-phone-list");
	assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	await browser.click(`${LIST} [data-subagents-stop-all]`);
	await count(LIST, 0);
	await gone();
	assert.deepEqual(errors(), []);
});

it("opens a lone question at once, and keeps a failure until it is cleared", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "light", { "export-button": [asks, BROKEN] });
	const { browser } = page;
	await says("Export button needs you");
	await browser.click(PILL);
	await browser.wait(`document.querySelector('[data-subagents-pane] [data-question-option]') !== null`);
	assert.equal(await browser.evaluate(`document.querySelector('${LIST}')`), null);
	const aside = await browser.evaluate<number>(
		`(() => { const middle = (at) => { const box = document.querySelector(at).getBoundingClientRect(); return box.left + box.width / 2; }; return Math.abs(middle('${PILL}') - middle("[data-composer-field]")); })()`,
	);
	assert.ok(aside < 1.5, `the pill stands ${aside}px beside the message box's middle`);
	await shot("6-pane");
	await browser.click("[data-question-option]");
	await says("Export button failed");
	await browser.click(PILL);
	await still(LIST);
	await shot("7-failed");
	await browser.evaluate(`document.documentElement.style.fontSize = "125%"`);
	for (const selector of [PILL, "[data-subagents-close] h2", `${row("export-button")} button`]) {
		const font = await browser.evaluate(`getComputedStyle(document.querySelector('${selector}')).fontSize`);
		assert.equal(font, "16.25px", selector);
	}
	await browser.evaluate(`document.documentElement.style.fontSize = ""`);
	await browser.click(`${row("export-button")} [data-subagents-act="clear"]`);
	await browser.wait(`document.querySelectorAll('${LIST} [data-subagents-row]').length === 0`);
	await gone();
	assert.ok(await browser.evaluate(`document.activeElement.matches('[data-composer-field] [data-message]')`));
	assert.deepEqual(errors(), []);
});
