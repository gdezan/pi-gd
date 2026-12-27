// Every plugin of ours on together, on a phone: what each puts in the message box and the command menu can be used.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BROWSER_SKIP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "./pointer.ts";
import { DESK, GAPS, NEXT, openShop, type Shop, STORAGE } from "./shop.ts";

const PLUGINS = join(import.meta.dirname, "..", "plugins");
/** `openShop` adds questions itself. */
const OURS = readdirSync(PLUGINS)
	.filter((name) => name !== "questions")
	.map((name) => join(PLUGINS, name));
const FIELD = "[data-composer-field]";
const PROMPT = `${FIELD} [data-message]`;
const BUTTON = "[data-orchestrate]";
const PANEL = "[data-orchestrate-panel]";
const modeButton = (mode: "solo" | "team") => `${PANEL} [data-orchestrate-mode="${mode}"]`;
const NOTE = "[data-chief-note]";
const USE = "[data-next-prompt-accept]";
const MENU = "[data-command-menu]";
const OFFLINE = "[data-gd-offline]";

let shop: Shop;
afterEach(() => shop?.close());

async function opened(session: string, more: readonly string[] = []): Promise<Shop["page"]["browser"]> {
	shop = await openShop([...OURS, ...more], PHONE);
	await open(session);
	return shop.page.browser;
}
async function open(session: string): Promise<void> {
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/${shop.sessions[session]}?app=pi.coding.app`);
	await shop.page.browser.wait(
		`document.querySelector('${FIELD} [data-providers-model-trigger], ${PROMPT}') !== null`,
	);
}
const shot = (name: string) => shop.page.browser.screenshot(join(SHOTS, `phone-${name}.png`));
const shows = (selector: string) =>
	shop.page.browser.wait(`document.querySelector(${JSON.stringify(selector)})?.checkVisibility()`);
const gone = (selector: string) =>
	shop.page.browser.wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
/** The command menu's step back in the history lands late, and would close it. */
async function stays(selector: string): Promise<void> {
	await new Promise((done) => setTimeout(done, 600));
	await shows(selector);
}
/** The desk has no page facet, which Pi Roam says in the console. */
const errors = () => shop.page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));
const written = () => shop.page.browser.text(PROMPT);
/** The menu shows that it is `mode`, and the button in the message box does too. */
async function chosen(mode: "solo" | "team"): Promise<void> {
	await shows(`${modeButton(mode)}[aria-pressed="true"]`);
	await shows(`${FIELD} [data-orchestrate="${mode}"]`);
}
/** The grey text of the empty message box. */
const greyText = (words: string) =>
	shop.page.browser.wait(
		`getComputedStyle(document.querySelector('${PROMPT}[data-empty]') ?? document.body, "::before").content.includes(${JSON.stringify(words)})`,
	);

/** Taps the command menu's row titled `title`. */
const pick = (title: string) => tap(shop.page.browser, `${MENU} [data-command-row=${JSON.stringify(title)}]`);

/** Runs `command` as a person on a phone does: ☰, Search, its name. */
async function run(command: string): Promise<void> {
	const { browser } = shop.page;
	await tap(browser, "[data-coding-rail-open]");
	// Not `settled`: a session at work moves in it for good.
	await browser.wait(`document.querySelector("[data-coding-drawer]")?.getAnimations().length === 0`);
	await tap(browser, "[data-coding-drawer] [data-command-menu-button]");
	await browser.settled(`${MENU} input`);
	await browser.type(`${MENU} input`, command);
	await pick(command);
}

it("shows the suggested prompt before it is used, and uses it", { skip: BROWSER_SKIP }, async () => {
	const browser = await opened(GAPS);
	await greyText(NEXT);
	await shot("1-suggestion");
	await tap(browser, `${FIELD} ${USE}`);
	await browser.wait(`document.querySelector('${PROMPT}').textContent === "${NEXT}"`);
	await browser.wait(`!document.querySelector('${USE}')?.checkVisibility()`);
});

it("opens and switches orchestration from the message box", { skip: BROWSER_SKIP }, async () => {
	const browser = await opened(GAPS);
	await shows(`${FIELD} ${BUTTON}`);
	await shows(`${FIELD} ${USE}`);
	assert.ok(await browser.evaluate("document.querySelector('[data-composer-more]') === null"), "all the buttons fit");
	await assertButtonsReached(browser, FIELD, [BUTTON, USE, "[data-composer-send]", "[data-composer-attach]"]);
	await tap(browser, `${FIELD} ${BUTTON}`);
	await browser.settled(PANEL);
	await shot("2-orchestrate");
	await tap(browser, modeButton("team"));
	await chosen("team");
	await tap(browser, modeButton("solo"));
	await chosen("solo");
	await tap(browser, `${FIELD} ${BUTTON}`);
	await gone(PANEL);
	await tap(browser, "[data-composer] [data-providers-model-trigger]");
	await shows("[data-providers-models]");
	await browser.escape();
	await gone("[data-providers-models]");
	assert.equal(await written(), "");
	assert.equal(
		await browser.evaluate("document.querySelector('[data-composer-below]')?.checkVisibility() ?? false"),
		false,
		"nothing below the box takes room",
	);
	assert.deepEqual(errors(), []);
});

it("runs each of our commands from the command menu", { skip: BROWSER_SKIP }, async () => {
	const browser = await opened(GAPS);
	await run("Orchestrate");
	await browser.settled(PANEL);
	await shot("7-by-command");
	await browser.escape();
	await gone(PANEL);

	await shop.page.open(`/w/${shop.pi}/${shop.shop}?app=pi.coding.app`);
	await shows(`[data-coding-start-composer] ${BUTTON}`);
	await run("Orchestrate");
	await browser.settled(PANEL);
	await stays(PANEL);
	await shot("8-start-by-command");
	await browser.escape();
	await gone(PANEL);
	await open(GAPS);

	await run("Quick note to Chief");
	await browser.settled(NOTE);
	await stays(NOTE);
	await browser.escape();
	await gone(NOTE);

	await run("Commit changes");
	await shows("[data-commits-dialog]");
	await shot("3-commit");
	await browser.escape();
	await gone("[data-commits-dialog]");

	await run("Regenerate session name");
	await pick("Regenerate session name");
	await browser.wait(`!document.querySelector("[data-title-bar]").textContent.includes(${JSON.stringify(GAPS)})`);

	await open(STORAGE);
	await browser.settled("[data-question-card]");
	await tap(browser, "[data-question-later]");
	await shows("[data-question-show]");
	await run("Answer the agent's question");
	await shows("[data-question-option]");
});

it("says a session's machine is off, and goes on elsewhere", { skip: BROWSER_SKIP }, async () => {
	const browser = await opened(GAPS);
	await shop.deskOff();
	await open(STORAGE);
	await shows(OFFLINE);
	await browser.wait(`document.querySelector('${OFFLINE}').textContent.includes("${DESK} is offline")`);
	await browser.wait(`document.querySelector('${OFFLINE} button')?.textContent.includes("Continue on")`);
	await browser.settled(OFFLINE);
	await shot("4-offline");
	await tap(browser, `${OFFLINE} button`);
	await gone(OFFLINE);
});

it("offers a session outside a project only the folders used outside one", { skip: BROWSER_SKIP }, async () => {
	const browser = await opened(GAPS);
	const folder = await mkdtemp(join(tmpdir(), "outside-"));
	await shop.start(shop.pi, "Plan the week", "here", ["Planned."], folder);
	const away = await shop.start(shop.pi, "Read the logs", "desk", ["Read."]);
	await shop.deskOff();
	await shop.page.open(`/w/${shop.pi}/${away}?app=pi.coding.app`);
	await shows(`${OFFLINE} button`);
	// Each folder is offered as soon as its session's location is read, all about at once.
	await new Promise((done) => setTimeout(done, 1500));
	await shot("6-offline-outside");
	assert.equal(await browser.evaluate(`document.querySelectorAll('${OFFLINE} button').length`), 1);
});

it("keeps orchestration in reach behind another plugin's buttons", { skip: BROWSER_SKIP }, async () => {
	const browser = await opened(GAPS, [join(import.meta.dirname, "crowd")]);
	await tap(browser, "[data-composer-more]");
	await tap(browser, `[data-composer-more-popup] ${BUTTON}`);
	await gone("[data-composer-more-popup]");
	await browser.settled(PANEL);
	await shot("5-behind-more");
	await tap(browser, modeButton("team"));
	await shows(`${modeButton("team")}[aria-pressed="true"]`);
	await browser.escape();
	await gone(PANEL);
	await tap(browser, "[data-composer-more]");
	await shows(`[data-composer-more-popup] [data-orchestrate="team"]`);
	await browser.escape();
	await gone(PANEL);
	await run("Orchestrate");
	await browser.settled(PANEL);
	assert.deepEqual(errors(), []);
});
