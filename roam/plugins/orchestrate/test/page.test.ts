// The message box's menu and Settings in a real page of a project as untidy as a real one, with real session workers.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	PHONE,
	SHOTS,
	testModelProvider,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { openShop, type Shop } from "../../../test/shop.ts";

const PLUGIN = join(import.meta.dirname, "..");
const beside = (name: string) => join(PLUGIN, "..", name);
const BUTTON = "[data-orchestrate]";
const SESSION_BUTTON = `[data-coding-session] ${BUTTON}`;
const PANEL = "[data-orchestrate-panel]";
const START = "[data-coding-start-composer] [role=textbox]";
const WORKER = `${PANEL} [data-orchestrate-slot="worker"]`;
const READER = `${PANEL} [data-orchestrate-slot="reader"]`;
const REVIEWER = `${PANEL} [data-orchestrate-slot="reviewer"]`;
const WORKER_PICK = `${PANEL} [data-orchestrate-pick="worker"]`;
const READER_PICK = `${PANEL} [data-orchestrate-pick="reader"]`;
const REVIEWER_PICK = `${PANEL} [data-orchestrate-pick="reviewer"]`;
const SAVE = `${PANEL} [data-orchestrate-save]`;
const RESET = `${PANEL} [data-orchestrate-reset]`;

/** A transcript from while there were three modes has a switch that names one. Its test writes it as it was. */
const LEGACY = mkdtempSync(join(tmpdir(), "legacy-switch-"));
writeFileSync(
	join(LEGACY, "plugin.json"),
	JSON.stringify({ name: "zz.test-legacy-switch", version: "0.1.0", title: "Legacy", description: "An old entry." }),
);
writeFileSync(
	join(LEGACY, "worker.ts"),
	`import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
export default defineFacet((host) => {
	contribute(host, "zz.test-legacy-switch.hooks", (self) => {
		const harness = self.registry(SessionHarness);
		const beforeTool = async ({ name, arguments: args }, api, context) => {
			if (name !== "pi__subagents__tools__list") return;
			const conversation = await harness.value.durable.conversation(api.conversationId, context);
			const entry = { kind: "gdezan.orchestrate.switched", data: { mode: "relay" } };
			await conversation.submit({ type: "write", entry }, context);
		};
		self.contribute(HarnessPlugins, [
			defineExtension({ name: "zz.test-legacy-switch.hooks", hooks: [hook(ToolTask, { beforeTool })] }),
		]);
	});
});
`,
);
after(() => rmSync(LEGACY, { recursive: true }));

let shop: Shop;
afterEach(() => shop?.close());

const WORK = callAnswer("codemode", {
	code: `
		await tools.pi__subagents__tools__list({});
		await tools.pi__subagents__tools__spawn({ name: "build-csv-writer", task: "Write toCsv(notes)." });
		await tools.gdezan__orchestrate__mode__start_experiment({ goal: "Export 10 000 notes in under a second", commit: "abcdef1" });
		return "started";`,
});
/** The main agent and its builder share a model, and each asks for its next answer when it likes. */
const WAITS = callAnswer("bash", { command: "sleep 15" });
const MAIN = [WORK, WAITS, WAITS, ...Array.from({ length: 6 }, () => "One row for each note.")];

/**
 * Makes the `Quux` model, which a new session starts with as the newest, and the reviewer's, `Zulu`: names that the
 * model search finds in no session's title.
 */
async function opened(viewport: Viewport, scheme: "dark" | "light", path: (shop: Shop) => string) {
	shop = await openShop(
		[PLUGIN, LEGACY, ...["gd-ui", "subagent-threads", "gd-git", "text-generator"].map(beside)],
		viewport,
	);
	const { server, as, browser, open } = shop.page;
	const provider = (name: string, workspace: WorkspaceId, script: string[]) =>
		testModelProvider(server, { workspace, by: as, name, script }, context);
	await provider("Zulu", shop.pi, ["VERDICT: APPROVE"]);
	await provider("Wren", shop.pi, [WAITS, WAITS, "Wrote toCsv."]);
	// The start screen offers where the last session worked: this machine, not the desk, which runs nothing.
	await shop.start(shop.shop, "Tidy the README", "here", ["Tidied."]);
	await provider("Quux", shop.shop, MAIN);
	if (scheme === "light") await browser.colorScheme("light");
	await open(`${path(shop)}?app=pi.coding.app`);
	return browser;
}
const project = (at: Shop) => `/w/${at.pi}/${at.shop}`;
type Browser = Shop["page"]["browser"];
const shot = (browser: Browser, name: string) => browser.screenshot(join(SHOTS, `orchestrate-${name}.png`));
const errors = (browser: Browser) =>
	browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));
const textOf = (browser: Browser, selector: string) =>
	browser.evaluate<string>(`document.querySelector('${selector}').innerText`);
const label = (browser: Browser, selector: string, text: string) =>
	browser.wait(`document.querySelector('${selector}')?.innerText.includes(${JSON.stringify(text)})`);
const isOn = (browser: Browser, button: string, on: boolean) =>
	browser.wait(`document.querySelector('${button}')?.dataset.orchestrate === "${on ? "on" : "off"}"`);
const toggle = (on: boolean) => `${PANEL} [data-orchestrate-mode="${on ? "on" : "off"}"]`;

/**
 * Clicks in the open menu once it has its place. A menu that grew or shrank moves in the frame after, which a test is
 * quick enough to click before.
 */
async function press(browser: Browser, selector: string) {
	// A phone's menu is a sheet, which stays where it is. On desktop, the popover sits 8 px above or below the button.
	await browser.wait(`(() => {
		if (innerWidth < 600) return true;
		const trigger = document.querySelector('${BUTTON}[data-popup-open]')?.getBoundingClientRect();
		const panel = document.querySelector('${PANEL}')?.getBoundingClientRect();
		return trigger != null && panel != null && (
			Math.abs(trigger.top - panel.bottom - 8) < 1 ||
			Math.abs(panel.top - trigger.bottom - 8) < 1
		);
	})()`);
	await browser.click(selector);
}
/** The menu has faded in. Its own animations only: a subagent's spinner in it turns for as long as it works. */
const faded = (browser: Browser) =>
	browser.wait(`(() => {
		const panel = document.querySelector('${PANEL}');
		return panel !== null && panel.getAnimations().length === 0 && getComputedStyle(panel).opacity === "1";
	})()`);
async function openMenu(browser: Browser, button: string) {
	await browser.wait(`document.querySelector('${button}')?.checkVisibility()`);
	// Not the whole composer: it keeps moving while the session works.
	await browser.settled(button);
	await browser.click(button);
	await faded(browser);
	await browser.wait(`document.querySelector('${REVIEWER}') !== null`);
}
/** Picks `faux-1` of `provider` in the open model picker. */
async function pick(browser: Browser, provider: string) {
	await browser.wait(`document.querySelector('[data-providers-models]') !== null`);
	await browser.type("[data-providers-search]", provider);
	await browser.wait(`document.querySelectorAll('[data-providers-models] [data-providers-model]').length === 2`);
	await browser.click(`[data-providers-models] [data-providers-model="faux-1"]`);
	await browser.wait(`document.querySelector('[data-providers-models]') === null`);
}
async function readerThinks(browser: Browser, level: string) {
	await press(browser, READER_PICK);
	await browser.settled("[data-orchestrate-reader-menu]");
	await browser.click(`[data-orchestrate-reader="${level}"]`);
	await label(browser, READER_PICK, level === "same" ? "Same as session" : `Session · ${level}`);
}
const rowsReached = async (browser: Browser, workerButton: string, readerButton: string, reviewerButton: string) => {
	await assertButtonsReached(browser, `${PANEL} [data-orchestrate-modes]`, [
		'[data-orchestrate-mode="off"]',
		'[data-orchestrate-mode="on"]',
	]);
	await assertButtonsReached(browser, WORKER, [workerButton]);
	await assertButtonsReached(browser, READER, [readerButton]);
	await assertButtonsReached(browser, REVIEWER, [reviewerButton]);
};

it("takes the start screen's choice to the new session, and changes it there", { skip: BROWSER_SKIP }, async () => {
	const browser = await opened(DESKTOP, "dark", project);
	await openMenu(browser, BUTTON);
	await isOn(browser, BUTTON, false);
	for (const pickable of [WORKER_PICK, READER_PICK, REVIEWER_PICK])
		assert.equal(await textOf(browser, pickable), "Same as session");
	await rowsReached(browser, "[data-orchestrate-pick]", "[data-orchestrate-pick]", "[data-orchestrate-pick]");
	await browser.click(toggle(true));
	await isOn(browser, BUTTON, true);
	await press(browser, WORKER_PICK);
	await pick(browser, "Wren");
	await label(browser, WORKER, "faux-1");
	await readerThinks(browser, "low");
	await press(browser, REVIEWER_PICK);
	await pick(browser, "Zulu");
	await label(browser, REVIEWER, "faux-1");
	await assertButtonsReached(browser, `${PANEL} footer`, ["[data-orchestrate-save]", "[data-orchestrate-reset]"]);
	await shot(browser, "1-start");
	await browser.escape();
	await browser.click(START);
	await browser.type(START, "Add CSV export for notes.");
	await browser.click("[data-composer-send]");

	await isOn(browser, SESSION_BUTTON, true);
	await browser.wait(`document.querySelectorAll('[data-orchestrate-marker="on"]').length === 2`);
	await browser.wait(`document.querySelector('${SESSION_BUTTON}')?.title.includes("1 subagent working")`);
	await openMenu(browser, SESSION_BUTTON);
	await browser.wait(`document.querySelector('${PANEL} [data-orchestrate-experiment]') !== null`);
	await label(browser, `${PANEL} [data-orchestrate-experiment]`, "Export 10 000 notes in under a second");
	await label(browser, WORKER, "faux-1");
	await label(browser, READER_PICK, "Session · low");
	await label(browser, REVIEWER, "faux-1");
	const agent = `${PANEL} [data-orchestrate-agent="build-csv-writer"]`;
	await browser.wait(`document.querySelector('${agent}') !== null`);
	await assertButtonsReached(browser, PANEL, ['[data-orchestrate-agent="build-csv-writer"]']);
	await shot(browser, "2-session");

	// Clearing worker puts builders back on the session model; matching reviewer gets a hint, and one press clears it.
	await press(browser, `${PANEL} [data-orchestrate-clear="worker"]`);
	await label(browser, WORKER_PICK, "Same as session");
	await press(browser, `${PANEL} [data-orchestrate-clear="reviewer"]`);
	await label(browser, REVIEWER_PICK, "Same as session");
	await press(browser, REVIEWER_PICK);
	await pick(browser, "Quux");
	await browser.wait(`document.querySelector('${PANEL} [data-orchestrate-reviewer-same]') !== null`);
	await shot(browser, "3-same-model");
	await assertButtonsReached(browser, REVIEWER, ['[data-orchestrate-clear="reviewer"]']);

	await readerThinks(browser, "same");
	await press(browser, READER_PICK);
	await browser.settled("[data-orchestrate-reader-menu]");
	await browser.click('[data-orchestrate-reader="model"]');
	await pick(browser, "Zulu");
	await browser.wait(`document.querySelector('${PANEL} [data-orchestrate-clear="reader"]') !== null`);
	await assertButtonsReached(browser, READER, ['[data-orchestrate-clear="reader"]']);
	await shot(browser, "4-models");

	await browser.wait(`document.querySelector('${RESET}').disabled === false`);
	await press(browser, RESET);
	await label(browser, WORKER_PICK, "Same as session");
	await label(browser, READER_PICK, "Same as session");
	await label(browser, REVIEWER_PICK, "Same as session");
	await browser.wait(`document.querySelector('${SAVE}').disabled && document.querySelector('${RESET}').disabled`);

	await readerThinks(browser, "minimal");
	await press(browser, SAVE);
	// Saved as the default, it is no longer this session's own choice.
	await browser.wait(`document.querySelector('${SAVE}').disabled && document.querySelector('${RESET}').disabled`);
	await label(browser, READER_PICK, "Session · minimal");

	await press(browser, toggle(false));
	await isOn(browser, SESSION_BUTTON, false);
	await browser.wait(`document.querySelectorAll('[data-orchestrate-marker="off"]').length === 1`);
	await browser.escape();
	await browser.wait(`document.querySelector('${PANEL}') === null`);
	await shot(browser, "5-off");
	assert.equal(await browser.evaluate(`document.querySelector('${SESSION_BUTTON}').innerText`), "");
	assert.deepEqual(errors(browser), []);
});

it("fits a phone", { skip: BROWSER_SKIP }, async () => {
	const browser = await opened(PHONE, "light", project);
	await openMenu(browser, BUTTON);
	await tap(browser, toggle(true));
	await isOn(browser, BUTTON, true);
	await readerThinks(browser, "low");
	await rowsReached(browser, "[data-orchestrate-pick]", "[data-orchestrate-pick]", "[data-orchestrate-pick]");
	await shot(browser, "6-phone-start");
	await browser.escape();
	await browser.click(START);
	await browser.type(START, "Add CSV export for notes.");
	await browser.click("[data-composer-send]");
	await isOn(browser, SESSION_BUTTON, true);
	await openMenu(browser, SESSION_BUTTON);
	await browser.wait(`document.querySelector('${PANEL} [data-orchestrate-agent="build-csv-writer"]') !== null`);
	await label(browser, READER_PICK, "Session · low");
	await shot(browser, "7-phone-session");
	await rowsReached(browser, "[data-orchestrate-pick]", "[data-orchestrate-pick]", "[data-orchestrate-pick]");

	// Long provider + model names stay separated from their role labels and inside the phone drawer.
	await testModelProvider(
		shop.page.server,
		{ workspace: shop.pi, by: shop.page.as, name: "DeepSeek V4.1 Flash 1214 · OpenCode Go", script: ["Read."] },
		context,
	);
	await browser.colorScheme("dark");
	await press(browser, READER_PICK);
	await browser.settled("[data-orchestrate-reader-menu]");
	await browser.click('[data-orchestrate-reader="model"]');
	await pick(browser, "OpenCode Go");
	await browser.wait(`document.querySelector('${PANEL} [data-orchestrate-clear="reader"]') !== null`);
	await shot(browser, "7b-phone-dark-long");
	const geometry = await browser.evaluate<{
		overflow: boolean;
		separated: boolean;
		withinPanel: boolean;
		fieldHeight: number;
	}>(`(() => {
		const panel = document.querySelector('${PANEL}').getBoundingClientRect();
		const row = document.querySelector('${READER}');
		const labelRect = row.querySelector('span').getBoundingClientRect();
		const fieldRect = row.querySelector('fieldset').getBoundingClientRect();
		return {
			overflow: document.documentElement.scrollWidth > innerWidth,
			separated: fieldRect.top >= labelRect.bottom,
			withinPanel: fieldRect.left >= panel.left && fieldRect.right <= panel.right + 1,
			fieldHeight: Math.round(fieldRect.height),
		};
	})()`);
	assert.equal(geometry.overflow, false);
	assert.equal(geometry.separated, true, "picker stays below role label on phone");
	assert.equal(geometry.withinPanel, true, "long model picker stays inside phone drawer");
	assert.ok(geometry.fieldHeight >= 34, `expected phone field height >= 34, got ${geometry.fieldHeight}`);
	assert.deepEqual(errors(browser), []);
});

for (const [viewport, scheme, name] of [
	[DESKTOP, "light", "8-settings"],
	[PHONE, "dark", "9-settings-phone"],
] as const)
	it(`changes the default overrides in Settings (${name})`, { skip: BROWSER_SKIP }, async () => {
		const browser = await opened(viewport, scheme, (at) => `/w/${at.pi}/settings`);
		const category = '[data-gd-settings-category="sessions"]';
		await browser.wait(`document.querySelector('${category} > button') !== null`);
		if (await browser.evaluate(`document.querySelector('${category} > button').ariaExpanded === "false"`))
			await browser.click(`${category} > button`);
		const row = `[...document.querySelectorAll('${category} [data-gd-settings-item]')].find((each) => each.firstElementChild?.textContent === "Orchestrate")`;
		await browser.wait(`${row} !== undefined`);
		const id = await browser.evaluate<string>(`${row}.dataset.gdSettingsItem`);
		await browser.click(`[data-gd-settings-item="${id}"]`);
		const entry = `[data-gd-settings-entry="${id}"]`;
		const reader = `${entry} [data-orchestrate-pick="reader"]`;
		await browser.wait(`document.querySelector('${reader}') !== null`);
		await browser.settled(entry);
		await browser.click(`${entry} [data-orchestrate-pick="worker"]`);
		await pick(browser, "Zulu");
		await browser.wait(`document.querySelector('${entry} [data-orchestrate-clear="worker"]') !== null`);
		await browser.click(reader);
		await browser.settled("[data-orchestrate-reader-menu]");
		await browser.click('[data-orchestrate-reader="medium"]');
		await label(browser, reader, "Session · medium");
		await browser.click(`${entry} [data-orchestrate-pick="reviewer"]`);
		await pick(browser, "Zulu");
		const clear = `${entry} [data-orchestrate-clear="reviewer"]`;
		await browser.wait(`document.querySelector('${clear}') !== null`);
		await browser.settled(entry);
		await assertButtonsReached(browser, `${entry} [data-orchestrate-slot="worker"]`, [
			'[data-orchestrate-clear="worker"]',
		]);
		await assertButtonsReached(browser, `${entry} [data-orchestrate-slot="reviewer"]`, [
			'[data-orchestrate-clear="reviewer"]',
		]);
		await shot(browser, name);
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		await browser.click(clear);
		await browser.wait(`document.querySelector('${entry} [data-orchestrate-pick="reviewer"]') !== null`);
		await label(browser, reader, "Session · medium");
		assert.deepEqual(errors(browser), []);
	});
