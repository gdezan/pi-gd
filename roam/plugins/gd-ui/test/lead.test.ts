// A project that another plugin leads, over the shop with a stand-in for that plugin (`test/lead`).
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BROWSER_SKIP, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import type { Leads } from "../../../test/lead/web.tsx";
import { assertButtonsReached, press, tap } from "../../../test/pointer.ts";
import { CERTIFICATES, EXPORT, GAPS, OUTAGES, openShop, type Shop, STORAGE } from "../../../test/shop.ts";

let opens: Shop;
afterEach(() => opens?.close());

const LIST = "[data-gd-sessions]";
const CALLS = { label: "Chief in shop: 2 for you", waiting: 2, note: { text: "2 for you", tone: "calls" } } as const;
const QUIET = { label: "Chief: not used yet", waiting: 0, note: { text: "Not used yet", tone: "quiet" } } as const;
const project = (id: string) => `${LIST} [data-gd-project="${id}"]`;
const head = (id: string) => `${project(id)} [data-coding-item-of=place]`;
const link = (id: string) => `${head(id)} [data-coding-row="${id}"]`;
const session = (name: string) => `${LIST} [data-gd-session="${opens.sessions[name]}"]`;
const browser = () => opens.page.browser;
const shot = (name: string) => browser().screenshot(join(SHOTS, `gd-ui-lead-${name}.png`));
const has = (selector: string) => browser().wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);
const gone = (selector: string) => browser().wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
const count = (selector: string) =>
	browser().evaluate<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const text = (selector: string) =>
	browser().evaluate<string | undefined>(`document.querySelector(${JSON.stringify(selector)})?.textContent`);
const names = (within: string) =>
	browser().evaluate<readonly string[]>(
		`[...document.querySelectorAll(${JSON.stringify(`${within} [data-gd-session] [data-coding-row-name]`)})].map((each) => each.textContent)`,
	);
const away = () => browser().call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 900, y: 400 });
const lead = (leads: Leads) =>
	browser().evaluate(`window.lead = ${JSON.stringify(leads)}; dispatchEvent(new Event("lead"))`);

async function world(viewport = DESKTOP): Promise<Shop> {
	const here = import.meta.dirname;
	opens = await openShop([join(here, ".."), join(here, "..", "..", "..", "test", "lead")], viewport);
	return opens;
}
const at = (name: string) => `/w/${opens.pi}/${opens.shop}/${opens.sessions[name]}?app=pi.coding.app`;
const atLead = () => browser().wait("document.querySelector('[data-lead-page]') !== null");

it("opens a project's lead from its heading, and folds and starts beside it", { skip: BROWSER_SKIP }, async () => {
	const { shop, notes } = await world();
	await opens.page.open(at(OUTAGES));
	await has("[data-gd-shared]");
	await lead({ [shop]: CALLS, [notes]: QUIET });
	await has(`${head(notes)} [data-gd-lead-note]`);
	await shot("1-rest");
	await browser().colorScheme("light");
	await browser().settled(LIST);
	await shot("1-rest-light");
	await browser().colorScheme("dark");
	assert.equal(await text(`${head(shop)} [data-gd-lead-note="calls"]`), "2 for you");
	assert.equal(await browser().evaluate(`document.querySelector('${link(shop)}').ariaLabel`), CALLS.label);
	for (const [place, more] of [
		[shop, ["[data-gd-shared]"]],
		[notes, []],
	] as const)
		await assertButtonsReached(browser(), head(place), [
			"[data-gd-new-in]",
			"[data-gd-lead-fold]",
			"[data-coding-more]",
			...more,
		]);
	await shot("1-hover");

	await press(browser(), head(shop), "[data-gd-lead-fold]");
	await has(`${project(shop)} [data-gd-lead-fold][aria-expanded=false]`);
	assert.deepEqual(await names(project(shop)), []);
	await has(`${head(shop)} [data-gd-sign="asks"]`);
	await assertButtonsReached(browser(), head(shop), ["[data-gd-new-in]", "[data-gd-lead-fold]", "[data-coding-more]"]);
	await away();
	await shot("1-folded");
	await press(browser(), head(shop), "[data-gd-lead-fold]");
	await has(`${project(shop)} [data-gd-session]`);

	await browser().click(link(shop));
	await atLead();
	await has(`${link(shop)}[data-active]`);
	await away();
	await shot("1-page");
	assert.equal(await count(`${link(notes)}[data-active]`), 0);
	await press(browser(), head(shop), "[data-gd-new-in]");
	await has("[data-coding-start-composer]");
	assert.deepEqual(browser().errors, []);
});

it("keeps a lead's hidden sessions out of sight, and its threads until they open", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions } = await world();
	const threads = { [sessions[GAPS]!]: "Running its browser tests" };
	const hidden = [sessions[STORAGE]!, sessions[CERTIFICATES]!];
	await opens.page.open(at(OUTAGES));
	await has("[data-gd-need-you]");
	await has("[data-gd-pinned]");
	await lead({ [shop]: null });
	await browser().wait(`document.querySelectorAll('${project(shop)} [data-gd-session]').length === 0`);
	await lead({ [shop]: { ...CALLS, hidden, threads } });
	await has(session(OUTAGES));
	assert.deepEqual(await names(LIST), [EXPORT, OUTAGES]);
	assert.equal(await count("[data-gd-need-you], [data-gd-pinned]"), 0);
	await press(browser(), head(shop), "[data-gd-lead-fold]");
	await gone(session(OUTAGES));
	assert.equal(await count(`${project(shop)} [data-gd-sign]`), 0);
	await press(browser(), head(shop), "[data-gd-lead-fold]");

	await browser().evaluate(
		`dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, bubbles: true }))`,
	);
	await browser().wait(`document.querySelector("[data-gd-menu]")?.textContent.includes("${EXPORT}")`);
	const menu = await text("[data-gd-menu]");
	for (const name of [GAPS, STORAGE, CERTIFICATES]) assert.equal(menu!.includes(name), false, name);
	await browser().escape();
	await gone("[data-gd-menu]");

	await browser().call("Page.addScriptToEvaluateOnNewDocument", {
		source: `window.lead = ${JSON.stringify({ [shop]: { ...CALLS, hidden, threads } })}`,
	});
	await opens.page.open(at(GAPS));
	await has(`${session(GAPS)}[data-gd-thread]`);
	assert.equal(await text(`${session(GAPS)} [data-gd-thread-line]`), "Running its browser tests");
	assert.deepEqual(await names(project(shop)), [OUTAGES, GAPS]);
	await away();
	await shot("2-thread");
	await assertButtonsReached(browser(), session(GAPS), ["[data-gd-archive]", "[data-coding-more]"]);

	// The header's way to the lead, from the thread and from any other session of the project.
	await browser().click("[data-gd-lead-crumb]");
	await atLead();
	await gone(session(GAPS));
	await browser().click(`${session(OUTAGES)} [data-coding-row]`);
	await has("[data-gd-lead-crumb]");
	assert.equal(await text("[data-gd-lead-crumb]"), "shop2");
	assert.deepEqual(browser().errors, []);
});

it("leads to a project's lead on a phone", { skip: BROWSER_SKIP }, async () => {
	const { shop, notes, sessions } = await world(PHONE);
	const threads = { [sessions[GAPS]!]: "Running its browser tests" };
	await browser().call("Page.addScriptToEvaluateOnNewDocument", {
		source: `window.lead = ${JSON.stringify({ [shop]: { ...CALLS, threads }, [notes]: QUIET })}`,
	});
	const touch = (selector: string) => tap(browser(), selector);
	await opens.page.open(at(OUTAGES));
	await has("[data-gd-lead-button]");
	assert.equal(await text("[data-gd-lead-button]"), "2");
	await has("[data-transcript-answer]");
	await shot("3-phone");
	await touch("[data-gd-lead-button]");
	await browser().wait("window.notes === 1");

	await touch("[data-coding-rail-open]");
	await has(`${head(shop)} [data-gd-lead-note]`);
	await browser().settled("[data-coding-drawer]");
	const buttons = ["[data-gd-new-in]", "[data-gd-lead-fold]", "[data-coding-more]"];
	await assertButtonsReached(browser(), head(shop), [...buttons, "[data-gd-shared]"]);
	await assertButtonsReached(browser(), head(notes), buttons);
	await shot("3-drawer");
	await browser().colorScheme("light");
	await browser().settled(LIST);
	await shot("3-drawer-light");
	await browser().colorScheme("dark");
	await touch(link(shop));
	await atLead();
	await browser().wait(`document.querySelector("[data-gd-lead-title]")?.textContent === "shop"`);
	await gone("[data-coding-drawer]:not([data-ending-style])");
	await browser().settled("[data-gd-lead-title]");
	await shot("3-page");

	await opens.page.open(at(GAPS));
	await has("[data-gd-lead-back]");
	assert.equal(await count("[data-gd-lead-button]"), 0);
	await shot("3-thread");
	await touch("[data-gd-lead-back]");
	await atLead();

	await browser().size({ width: 820, height: 1180, phone: true });
	await has(`${head(shop)} [data-gd-shared]`);
	await assertButtonsReached(browser(), head(shop), [...buttons, "[data-gd-shared]"]);
	await assertButtonsReached(browser(), head(notes), buttons);
	await shot("4-tablet");
	assert.deepEqual(browser().errors, []);
});
