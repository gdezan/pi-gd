// The sidebar's sessions by activity, over the shop.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BROWSER_SKIP, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, hover, press } from "../../../test/pointer.ts";
import { CERTIFICATES, EXPORT, GAPS, OUTAGES, openShop, QUESTION, type Shop, STORAGE } from "../../../test/shop.ts";

let opens: Shop;
afterEach(() => opens?.close());
async function world(): Promise<Shop> {
	opens = await openShop([join(import.meta.dirname, "..")]);
	return opens;
}

/** Notes what the page's rows are moved by from now on, for `moved` to read. */
const watchMoves = () =>
	opens.page.browser.evaluate(`(() => {
		const animate = Element.prototype.animate;
		window.moved = [];
		Element.prototype.animate = function (frames, options) {
			if (this.closest("[data-coding-browse]")) window.moved.push(Object.keys(frames[0])[0]);
			return animate.call(this, frames, options);
		};
	})()`);
const moved = () => opens.page.browser.evaluate<readonly string[]>("window.moved.splice(0)");

/** The page's clock `ms` ahead, from its next load: a day, for sessions to go quiet. */
async function ahead(ms: number): Promise<void> {
	await opens.page.browser.call("Page.addScriptToEvaluateOnNewDocument", {
		source: `{ const now = Date.now; Date.now = () => now() + ${ms}; }`,
	});
}
/** Presses the item of the open menu that starts with `words`. */
async function choose(words: string): Promise<void> {
	await opens.page.browser.settled("[role=menuitem]");
	await opens.page.browser.evaluate(
		`[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.startsWith(${JSON.stringify(words)})).click()`,
	);
}
const shot = (name: string) => opens.page.browser.screenshot(join(SHOTS, `gd-ui-sessions-${name}.png`));
const LIST = "[data-gd-sessions]";
/** Every row of the list as people read it: how it stands, its name, where it works, what it asks. */
const rows = () =>
	opens.page.browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll('${LIST} [data-gd-session]')].map((row) => [row.dataset.gdStanding, row.querySelector("[data-coding-row-name]").textContent, ...[...row.querySelectorAll("[data-gd-place-of], [data-gd-machine], [data-gd-branch], [data-gd-call]")].map((e) => e.textContent)].join(" | "))`,
	);

async function opened(sessions: Shop["sessions"], at = "/?app=pi.coding.app"): Promise<(name: string) => string> {
	await opens.page.open(at);
	await opens.page.browser.wait(`document.querySelectorAll('${LIST} [data-gd-session] [data-gd-machine]').length > 0`);
	return (name) => `${LIST} [data-gd-session="${sessions[name]}"]`;
}

it("tells which machine a session is on, and what two copies both changed", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, sessions } = await world();
	const { browser } = opens.page;
	const row = await opened(sessions);
	await browser.wait(`document.querySelectorAll('${LIST} [data-gd-machine]').length === 5`);
	await browser.wait(`document.querySelector('${row(STORAGE)} [data-gd-call]') !== null`);
	await browser.wait("document.querySelector('[data-gd-shared]') !== null");
	const host = (await rows())[0]!.split(" | ").at(-1)!;
	assert.deepEqual(await rows(), [
		`recent | ${CERTIFICATES} | shop | ${host}`,
		`recent | ${EXPORT} | ${host}`,
		`asks | ${STORAGE} | artemis | ${QUESTION}`,
		`recent | ${OUTAGES} | ${host}`,
		`recent | ${GAPS} | ${host}`,
	]);
	assert.notEqual(host, "This device");
	await shot("1-list");
	await hover(browser, `[data-gd-project="${shop}"] [data-coding-item-of=place]`);
	await shot("1-project");
	await browser.colorScheme("light");
	await shot("1-list-light");
	await browser.colorScheme("dark");

	await browser.click("[data-gd-shared]");
	await browser.wait("document.querySelector('[data-shared]')?.textContent === 'store.ts'");
	await browser.settled("[data-shared]");
	await shot("2-shared");
	await browser.escape();

	await hover(browser, row(OUTAGES));
	await browser.click(`[data-gd-project="${shop}"] [data-gd-new-in]`);
	await browser.settled("[role=menuitem]");
	await shot("3-new-on");
	await choose("New on artemis");
	await browser.wait(`document.querySelectorAll('[data-gd-project="${shop}"] [data-gd-session]').length === 4`);
	await browser.wait(
		`document.querySelector('${LIST} [data-gd-session]:has([data-active]) [data-gd-machine]')?.textContent === "artemis"`,
	);

	const project = `[data-gd-project="${shop}"]`;
	const address = await browser.evaluate<string>("location.href");
	await browser.click(`${project} [data-coding-row="${shop}"]`);
	await browser.wait(`document.querySelector('${project} [data-gd-session]') === null`);
	await browser.click(`${project} [data-coding-row="${shop}"]`);
	await browser.wait(`document.querySelector('${project} [data-gd-session]') !== null`);
	assert.equal(await browser.evaluate<string>("location.href"), address, "a project's name only folds it");

	await browser.click(`[data-gd-project="${shop}"] [data-coding-fold]`);
	await browser.wait(`document.querySelector('[data-gd-project="${shop}"] [data-gd-sign="asks"]') !== null`);
	await browser.click("[data-gd-need-you]");
	await browser.wait(`document.querySelector("[data-pane-title]")?.textContent.includes("${STORAGE}")`);
	assert.match(await browser.evaluate<string>("location.pathname"), new RegExp(pi));
	assert.deepEqual(browser.errors, []);
});

it("archives and snoozes from the row, and takes both back", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, sessions } = await world();
	const { browser } = opens.page;
	const row = await opened(sessions, `/w/${pi}/${shop}/${sessions[OUTAGES]}?app=pi.coding.app`);
	const shows = (name: string) =>
		browser.wait(`document.querySelector("[data-pane-title]")?.textContent.includes(${JSON.stringify(name)})`);
	await shows(OUTAGES);
	await hover(browser, `${row(OUTAGES)} [data-gd-machine]`);
	await shot("4-hover");
	await press(browser, row(OUTAGES), "[data-gd-archive]");
	await browser.wait("document.querySelector('[data-gd-undo]') !== null");
	await shows(GAPS);
	await browser.settled("[data-gd-undo]");
	await shot("5-archived");
	await browser.click("[data-gd-undo] button");
	await browser.wait(`document.querySelector('${row(OUTAGES)}') !== null`);
	await shows(OUTAGES);

	await press(browser, row(GAPS), "[data-gd-snooze]");
	await browser.settled("[role=menuitem]");
	await shot("6-snooze");
	await choose("Tomorrow");
	await browser.wait(`document.querySelector('[data-gd-shelf="${shop}"]')?.textContent.includes("1 snoozed")`);
	assert.equal(await browser.evaluate(`document.querySelector('${row(GAPS)}')`), null);
	await browser.click(`[data-gd-shelf="${shop}"] button`);
	await browser.wait(`document.querySelector('${row(GAPS)}')?.dataset.gdStanding === "snoozed"`);
	await shot("7-snoozed");
	await press(browser, row(GAPS), "[data-gd-wake]");
	await browser.wait(`document.querySelector('${row(GAPS)}')?.dataset.gdStanding === "recent"`);
	assert.deepEqual(browser.errors, []);
});

it("folds quiet sessions, and brings a snoozed one back when its time has come", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions } = await world();
	const { browser } = opens.page;
	const row = await opened(sessions);
	await press(browser, row(GAPS), "[data-gd-snooze]");
	await choose("In an hour");
	await browser.wait(`document.querySelector('[data-gd-shelf="${shop}"]') !== null`);
	await ahead(30 * 3_600_000);
	await opened(sessions);
	await browser.wait(`document.querySelector('${row(GAPS)}')?.dataset.gdStanding === "woke"`);
	assert.match(
		await browser.evaluate<string>(`document.querySelector('[data-gd-shelf="${shop}"]').textContent`),
		/^1 quiet/,
	);
	assert.equal(await browser.evaluate("document.querySelector('[data-gd-need-you]').dataset.gdNeedYou"), "2");
	await shot("8-quiet");
	await browser.click(`${row(GAPS)} [data-coding-row]`);
	await browser.wait(`document.querySelector("[data-gd-need-you]").dataset.gdNeedYou === "1"`);
	assert.equal(
		await browser.evaluate(
			`document.querySelector('${LIST} [data-gd-project="${shop}"] [data-gd-session]').dataset.gdSession`,
		),
		sessions[GAPS],
		"the session just opened keeps its place",
	);
	await press(browser, `[data-gd-shelf="${shop}"]`, "[data-gd-archive-quiet]");
	await browser.wait(`document.querySelector('[data-gd-shelf="${shop}"]') === null`);
	assert.deepEqual(browser.errors, []);
});

it("goes on elsewhere while a machine is offline", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, sessions, deskOff } = await world();
	const { browser } = opens.page;
	await deskOff();
	const row = await opened(sessions, `/w/${pi}/${shop}/${sessions[STORAGE]}?app=pi.coding.app`);
	await browser.wait(
		`document.querySelector('${row(STORAGE)} [data-gd-machine][data-off]')?.textContent === "artemis offline"`,
	);
	await browser.wait("document.querySelector('[data-gd-offline] button') !== null");
	await shot("9-offline");
	await browser.click("[data-gd-offline] button");
	await browser.wait(`document.querySelector('${row(STORAGE)} [data-gd-machine]:not([data-off])') !== null`);
	await browser.wait("document.querySelector('[data-gd-offline]') === null");
	assert.deepEqual(browser.errors, []);
});

it("moves rows to their place, but not for a key or with reduced motion", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions } = await world();
	const { browser } = opens.page;
	const row = await opened(sessions);
	await browser.wait(`document.querySelectorAll('${LIST} [data-gd-machine]').length === 5`);
	await watchMoves();
	// Rows stay still until the page has had the time to fill.
	await new Promise((done) => setTimeout(done, 1600));
	const gone = (name: string) => browser.wait(`document.querySelector('${row(name)}') === null`);
	const back = (name: string) => browser.wait(`document.querySelector('${row(name)}') !== null`);
	const undo = async () => {
		await browser.click("[data-gd-undo] button");
		await back(OUTAGES);
	};

	await press(browser, row(OUTAGES), "[data-gd-archive]");
	await gone(OUTAGES);
	const closing = await moved();
	assert.ok(closing.length > 0 && closing.every((by) => by === "transform"), `${closing}`);
	await undo();
	const opening = await moved();
	assert.ok(opening.includes("opacity") && opening.includes("transform"), `${opening}`);
	await browser.wait("document.querySelector('[data-gd-undo]') === null");

	await browser.evaluate(`document.querySelector('${row(OUTAGES)} [data-gd-archive]').focus()`);
	await browser.enter();
	await gone(OUTAGES);
	assert.deepEqual(await moved(), [], "a key moves nothing");
	await undo();

	await browser.call("Emulation.setEmulatedMedia", {
		features: [
			{ name: "prefers-reduced-motion", value: "reduce" },
			{ name: "prefers-color-scheme", value: "dark" },
		],
	});
	await moved();
	await press(browser, row(OUTAGES), "[data-gd-archive]");
	await gone(OUTAGES);
	assert.ok(!(await moved()).includes("transform"));
	assert.equal(await browser.evaluate(`document.querySelectorAll('[data-gd-project="${shop}"]').length`), 1);
	assert.deepEqual(browser.errors, []);
});

it("keeps every row's buttons within reach and clear of its words", { skip: BROWSER_SKIP }, async () => {
	const { shop, notes, sessions } = await world();
	const { browser } = opens.page;
	const row = await opened(sessions);
	await browser.wait(`document.querySelectorAll('${LIST} [data-gd-machine]').length === 5`);
	await browser.wait("document.querySelector('[data-gd-shared]') !== null");
	const place = (project: string) => `[data-gd-project="${project}"] [data-coding-item-of=place]`;
	const buttons = ["[data-gd-snooze]", "[data-gd-archive]", "[data-coding-more]"];
	for (const name of [CERTIFICATES, STORAGE, OUTAGES, EXPORT]) await assertButtonsReached(browser, row(name), buttons);
	await assertButtonsReached(browser, place(shop), ["[data-gd-new-in]", "[data-gd-shared]", "[data-coding-more]"]);
	await assertButtonsReached(browser, place(notes), ["[data-gd-new-in]", "[data-coding-more]"]);
	assert.deepEqual(browser.errors, []);
});

it("treats a pinned session as the others, and gives it back to its project", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions } = await world();
	const { browser } = opens.page;
	const row = await opened(sessions);
	const inPins = `[data-gd-pinned] [data-gd-session="${sessions[CERTIFICATES]}"]`;
	const visible = (selector: string) =>
		browser.evaluate<boolean>(`document.querySelector('${selector}')?.checkVisibility() === true`);
	await browser.wait(`document.querySelector('${inPins} [data-gd-machine]') !== null`);
	assert.equal(await visible("[data-coding-pinned-item]"), false, "Pi Roam's own Pinned is out of sight");
	await hover(browser, inPins);
	await shot("10-pinned");

	await press(browser, inPins, "[data-gd-snooze]");
	await choose("Tomorrow");
	await browser.wait(`document.querySelector('[data-gd-pinned]')?.textContent.includes("1 snoozed")`);
	await browser.click("[data-gd-undo] button");
	await browser.wait(`document.querySelector('${inPins}') !== null`);

	await press(browser, inPins, "[data-gd-archive]");
	await browser.wait("document.querySelector('[data-gd-pinned]') === null");
	await browser.click("[data-gd-undo] button");
	await browser.wait(`document.querySelector('${inPins}') !== null`);

	await press(browser, inPins, "[data-coding-more]");
	await choose("Unpin");
	await browser.wait(
		`document.querySelector('[data-gd-project="${shop}"] [data-gd-session="${sessions[CERTIFICATES]}"]') !== null`,
	);
	assert.equal(await visible("[data-gd-pinned]"), false);
	await press(browser, row(CERTIFICATES), "[data-coding-more]");
	await choose("Pin");
	await browser.wait(`document.querySelector('${inPins}') !== null`);
	assert.deepEqual(browser.errors, []);
});
