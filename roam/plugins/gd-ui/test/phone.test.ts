// gd-ui on a phone, worked with a finger: every control its drawer and its bar show does what it says.
import assert from "node:assert/strict";
import { hostname } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { CERTIFICATES, DESK, EXPORT, GAPS, OUTAGES, openShop, type Shop, STORAGE } from "../../../test/shop.ts";
import { GdUiKind, type LookChange } from "../contract.ts";
import { openGdUi } from "./open-gd-ui.ts";

const PLUGINS = join(import.meta.dirname, "..", "..");
const GD_UI = join(PLUGINS, "gd-ui");
const COMMITS = [join(PLUGINS, "gd-git"), join(PLUGINS, "text-generator")];
const DRAWER = "[data-coding-drawer]";
const BAR = "[data-title-bar]";
const HEAD = `${BAR} [data-gd-phone-head]`;
const NAME = `${HEAD} [data-gd-phone-title] button`;
const VIEWS = `${HEAD} [data-gd-views]`;
const SHEET = "[data-things-row-sheet]";
const FIELD = "[data-composer-field]";
const CARD = `${HEAD} [data-gd-card]`;
const NEXT = `${HEAD} [data-gd-next]`;
const BODY = "[data-gd-card-body]";
/** Longer than any phone is wide. */
const LONG = "Keep readings from every tide station while the uplink is down";
const HOME = "/?app=pi.coding.app";

let opens: Shop;
let page: OpenedPage;
let close: (() => Promise<void>) | undefined;
afterEach(() => close?.());
async function world(plugins: readonly string[] = [GD_UI], width = PHONE.width): Promise<Shop> {
	opens = await openShop(plugins, { ...PHONE, width });
	({ page, close } = opens);
	return opens;
}

const shot = (name: string) => page.browser.screenshot(join(SHOTS, `gd-ui-phone-${name}.png`));
const press = (selector: string) => tap(page.browser, selector);
/** Waits until what shows of `selector`, joined, holds `words`. */
const says = (selector: string, words: string) =>
	page.browser.wait(
		`[...document.querySelectorAll(${JSON.stringify(selector)})].some((each) => each.checkVisibility() && each.textContent.includes(${JSON.stringify(words)}))`,
	);
const there = (selector: string) => says(selector, "");
const gone = (selector: string) =>
	page.browser.wait(
		`![...document.querySelectorAll(${JSON.stringify(selector)})].some((each) => each.checkVisibility())`,
	);
const shown = (view: string) => there(`[data-coding-strip-body="${view}"]`);
/** Shows or hides the Changes view from the session's card. */
async function changes(): Promise<void> {
	await press(CARD);
	await page.browser.settled(BODY);
	await press(`${BODY} [data-gd-section="changes"] [data-gd-section-action]`);
	await gone(BODY);
}
/** Opens the list of views and presses `words` there. */
async function view(words: string): Promise<void> {
	await press(VIEWS);
	await choose(words);
	await gone(SHEET);
}
const titled = (name: string) => says("[data-gd-phone-title]", name);
const row = (name: string) => `${DRAWER} [data-gd-sessions] [data-gd-session="${opens.sessions[name]}"]`;
const at = (name: string) => `/w/${opens.pi}/${opens.shop}/${opens.sessions[name]}?app=pi.coding.app`;

async function open(address: string): Promise<void> {
	await page.open(address);
	await there("[data-coding-rail-open]");
}
async function openDrawer(): Promise<void> {
	await press("[data-coding-rail-open]");
	await page.browser.wait(`document.querySelector('${DRAWER}')?.getBoundingClientRect().left === 0`);
}
/** Taps the row of the open sheet or menu that starts with `words`. */
async function choose(words: string): Promise<void> {
	await page.browser.wait(`(() => {
		const rows = [...document.querySelectorAll('${SHEET} :is(button, a), [role=menuitem], [data-command-menu] [role=option]')];
		const row = rows.find((each) => each.checkVisibility() && each.textContent.startsWith(${JSON.stringify(words)}));
		// A menu is drawn anew as it opens: the row that stays is the one to press.
		const stays = row?.hasAttribute("data-probe") === true && performance.now() - Number(row.dataset.probe) > 100;
		if (!stays) for (const old of document.querySelectorAll("[data-probe]")) if (old !== row) delete old.dataset.probe;
		if (row !== undefined && !row.hasAttribute("data-probe")) row.dataset.probe = performance.now();
		return stays;
	})()`);
	await press("[data-probe]");
}
async function act(name: string, words: string): Promise<void> {
	await press(`${row(name)} [data-coding-more]`);
	await choose(words);
}
/** Turns pieces on and off, as an agent does while the page is open. */
const turn = (change: LookChange) =>
	page.server.host.root(async (ctx) => {
		const { list } = await ctx.get(ThingsList, { workspace: opens.pi, kind: GdUiKind.name, from: "" });
		const [row] = (await until(list, ({ rows }) => rows.length > 0, within("gd-ui's look", ctx)))!.rows;
		const look = await ctx.get(GdUiKind.contract, { workspace: opens.pi, thing: idOf(GdUiKind, row!)! });
		await withTicks(look, "edit")!.change(change, ctx);
	}, context);
/** Check the actual touch target before tap or assertButtonsReached can scroll a button into view. */
async function assertTargets(buttons: string[], radius = 17.5, minimum = 36): Promise<void> {
	const wrong = await page.browser.evaluate<string[]>(`(() => {
		const misses = [];
		for (const selector of ${JSON.stringify(buttons)}) {
			const button = document.querySelector(selector);
			const { x, y, width, height } = button.getBoundingClientRect();
			const cx = x + width / 2, cy = y + height / 2;
			const hit = (x, y) => button.contains(document.elementFromPoint(x, y));
			const radius = ${radius};
			const small = radius >= 17 && (width < ${minimum} || height < ${minimum});
			if (small || !hit(cx, cy) || !hit(cx - radius, cy) || !hit(cx + radius, cy) || !hit(cx, cy - radius) || !hit(cx, cy + radius))
				misses.push(selector + " at " + [x, y, width, height].join(", "));
		}
		return misses;
	})()`);
	assert.deepEqual(wrong, []);
}
/** Fails for a control in `scope` too small for a finger, or with something over it. */
async function assertFingers(scope: string): Promise<void> {
	const wrong = await page.browser.evaluate<readonly string[]>(`(() => {
		const root = [...document.querySelectorAll(${JSON.stringify(scope)})].find((each) => each.checkVisibility());
		return [...root.querySelectorAll("button, a, [role=tab]")].flatMap((each) => {
			if (!each.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || each.tabIndex < 0 && each.role !== "tab") return [];
			each.scrollIntoView({ block: "nearest", inline: "nearest" });
			const { x, y, width, height } = each.getBoundingClientRect();
			const name = each.ariaLabel || each.textContent;
			const line = each.closest("[data-coding-item] > div:first-child");
			const tall = line === null ? height : Math.max(height, line.getBoundingClientRect().height);
			if (width < 24 || tall < 24) return [name + ": " + Math.round(width) + "x" + Math.round(tall)];
			const hit = document.elementFromPoint(x + width / 2, y + height / 2);
			return each.contains(hit) ? [] : [name + " is under " + (hit?.outerHTML.slice(0, 80) ?? "nothing")];
		});
	})()`);
	assert.deepEqual(wrong, []);
}
/** Fails unless `selector` pressed shows our own fill, with no flash of the browser's and no double-tap wait. */
async function assertPresses(selector: string, name: string): Promise<void> {
	const { browser } = page;
	const style = `getComputedStyle(document.querySelector(${JSON.stringify(selector)}))`;
	const [touch, flash, rest] = await browser.evaluate<readonly string[]>(
		`[${style}.touchAction, ${style}.webkitTapHighlightColor, ${style}.backgroundColor]`,
	);
	assert.deepEqual([touch, flash], ["manipulation", "rgba(0, 0, 0, 0)"], selector);
	await browser.call("DOM.enable");
	await browser.call("CSS.enable");
	const { root } = (await browser.call("DOM.getDocument")) as { root: { nodeId: number } };
	const { nodeId } = (await browser.call("DOM.querySelector", { nodeId: root.nodeId, selector })) as {
		nodeId: number;
	};
	// A touch sent through DevTools never makes an element :active, so the state is forced.
	await browser.call("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["active"] });
	await browser.wait(`${style}.backgroundColor !== "${rest}"`);
	await browser.settled(selector);
	await shot(`pressed-${name}`);
	await browser.call("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
	await browser.wait(`${style}.backgroundColor === "${rest}"`);
}
/** Fails unless the bar is one line whose parts stand apart inside it, with `room` px or more for the name. */
async function assertOneLine(room: number): Promise<void> {
	await assertFingers(BAR);
	const found = await page.browser.evaluate<{ readonly wrong: readonly string[]; readonly name: number }>(`(() => {
		const header = document.querySelector("${BAR}");
		const bar = header.getBoundingClientRect();
		const parts = [...header.querySelectorAll("button, a")].filter((each) => each.checkVisibility())
			.map((each) => ({ name: each.ariaLabel || each.textContent, box: each.getBoundingClientRect() }))
			.sort((a, b) => a.box.left - b.box.left);
		const wrong = parts.flatMap(({ name, box }, at) => [
			...(box.left < 0 || box.right > innerWidth || box.top < bar.top - 0.5 || box.bottom > bar.bottom + 0.5 ? [name + " leaves the bar"] : []),
			...(at > 0 && box.left < parts[at - 1].box.right - 0.5 ? [name + " stands on " + parts[at - 1].name] : []),
		]);
		for (const each of header.querySelectorAll("button *, a *")) {
			const { top, bottom } = each.getBoundingClientRect();
			if (each.checkVisibility() && (top < bar.top - 0.5 || bottom > bar.bottom + 0.5)) wrong.push((each.textContent || each.tagName) + " is cut by the bar");
		}
		const text = document.querySelector("${NAME} [data-pane-title]");
		if (document.querySelector("${BAR} [data-title-bar-more]")?.checkVisibility()) wrong.push("the bar folds a part");
		if (text.scrollHeight > text.clientHeight + 1) wrong.push("the name is cut at its foot");
		return { wrong, name: document.querySelector("${NAME}").getBoundingClientRect().width };
	})()`);
	assert.deepEqual(found.wrong, []);
	assert.ok(found.name >= room, `the name has ${found.name}px`);
}
/** The desk has no page facet, which Pi Roam says in the console. */
const errors = () => page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));

it("lists the sessions by what they need, and does everything to one from its ⋯", { skip: BROWSER_SKIP }, async () => {
	const { shop, notes } = await world();
	await open(HOME);
	await says("[data-gd-waiting]", "1");
	await assertPresses("[data-gd-waiting]", "waiting");
	await openDrawer();
	await there(`${DRAWER} [data-gd-shared]`);
	await there(`${row(STORAGE)} [data-gd-call]`);
	const order = await page.browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll('${DRAWER} [data-gd-session] [data-coding-row-name]')].map((each) => each.textContent)`,
	);
	assert.deepEqual(order, [CERTIFICATES, EXPORT, STORAGE, OUTAGES, GAPS]);
	await assertFingers(DRAWER);
	await shot("1-drawer");
	await assertButtonsReached(page.browser, `${DRAWER} [data-gd-rail-top]`, ["[data-gd-new]"]);
	await assertPresses(`${DRAWER} [data-gd-new]`, "new");

	const place = `${DRAWER} [data-gd-project="${shop}"]`;
	await press(`${place} [data-coding-fold]`);
	await gone(`${place} [data-gd-session]`);
	await there(`${place} [data-gd-sign="asks"]`);
	await press(`${place} [data-coding-row="${shop}"]`);
	await there(`${place} [data-gd-session]`);
	await press(`${DRAWER} [data-gd-pinned] > div button`);
	await gone(row(CERTIFICATES));
	await press(`${DRAWER} [data-gd-pinned] > div button`);
	await there(row(CERTIFICATES));

	await press(`${DRAWER} [data-gd-shared]`);
	await says("[data-shared]", "store.ts");
	await page.browser.escape();
	await gone("[data-shared]");

	await act(GAPS, "Snooze…");
	await there("[data-gd-snooze-sheet]");
	await shot("2-snooze");
	await choose("Tomorrow");
	await gone(SHEET);
	await gone(row(GAPS));
	await shot("3-snoozed");
	await press("[data-gd-undo] button");
	await there(row(GAPS));

	await act(GAPS, "Snooze…");
	await there("[data-gd-snooze-sheet]");
	await choose("Pick a time…");
	await press("form:has([type=datetime-local]) button[type=submit]");
	await gone(row(GAPS));
	const shelf = `${DRAWER} [data-gd-shelf="${shop}"]`;
	await says(shelf, "1 snoozed");
	await press(`${shelf} button`);
	await there(`${row(GAPS)}[data-gd-standing="snoozed"]`);
	await act(GAPS, "Wake now");
	await there(`${row(GAPS)}[data-gd-standing="recent"]`);

	await act(GAPS, "Archive");
	await gone(row(GAPS));
	await press("[data-gd-undo] button");
	await there(row(GAPS));
	await act(GAPS, "Rename");
	await there(`${SHEET} input`);
	await page.browser.back();
	await gone(DRAWER);
	for (const words of ["Move…", "Share…", "Delete…"]) {
		await openDrawer();
		await act(GAPS, words);
		await gone(`${SHEET} [data-coding-action]`);
		await page.browser.back();
		await gone(DRAWER);
	}
	await openDrawer();
	await act(GAPS, "Pin");
	await there(`${DRAWER} [data-gd-pinned] [data-gd-session="${opens.sessions[GAPS]}"]`);
	await act(GAPS, "Unpin");
	await there(`${place} [data-gd-session="${opens.sessions[GAPS]}"]`);

	// + opens the start screen on the machine each project was last worked on.
	const starts = "[data-coding-start-composer] [data-gd-run-on]";
	await press(`${DRAWER} [data-gd-project="${notes}"] [data-gd-new-in]`);
	await gone(DRAWER);
	await says(starts, hostname());
	await gone("[data-gd-run-on-machine]");
	await openDrawer();
	await press(`${place} [data-gd-new-in]`);
	await gone(DRAWER);
	await says(starts, DESK);
	await openDrawer();
	await press(`${DRAWER} [data-gd-need-you]`);
	await gone(DRAWER);
	await titled(STORAGE);
	await gone("[data-gd-waiting]");
	assert.deepEqual(errors(), []);
});

it("returns to the sessions list on Back in the phone PWA", { skip: BROWSER_SKIP }, async () => {
	await world();
	const { browser } = page;
	await browser.call("Emulation.setUserAgentOverride", {
		userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome/159 Mobile",
	});
	// Chromium's media emulation does not support display-mode. Keep real viewport queries and history.
	await browser.call("Page.addScriptToEvaluateOnNewDocument", {
		source: `const match = window.matchMedia.bind(window);
			window.matchMedia = query => match(query === "(display-mode: standalone)" ? "all" : query);`,
	});
	async function back(name: string, answer: string, closeRequest = false) {
		await titled(name);
		await says("[data-transcript-answer]", answer);
		// A trip to another chat and straight back could look right in the end but mark it read.
		await browser.evaluate(`{
			window.visited = [];
			window.track = () => visited.push(location.pathname + location.search);
			navigation.addEventListener("currententrychange", track);
		}`);
		// Escape in headless Chromium sends the same close request as Android's Back key.
		if (closeRequest) await browser.escape();
		else await browser.back();
		await there(row(name));
		await browser.settled(DRAWER);
		const visited = await browser.evaluate<string[]>(`{
			navigation.removeEventListener("currententrychange", track);
			track();
			[...new Set(visited)];
		}`);
		assert.deepEqual(visited, [at(name)]);
		await titled(name);
		await says("[data-transcript-answer]", answer);
	}
	await open(at(OUTAGES));
	await back(OUTAGES, "Fixed.", true);
	// No touch since the page opened: each close request still finds someone to take it.
	await browser.escape();
	await gone(DRAWER);
	await back(OUTAGES, "Fixed.", true);
	await browser.back();
	await gone(DRAWER);
	await titled(OUTAGES);

	await open(`${at(OUTAGES)}&modal=pi.chrome.me`);
	await press("[data-me-close]");
	await gone("[data-me-close]");
	await back(OUTAGES, "Fixed.");
	await assertButtonsReached(browser, row(GAPS), ["[data-coding-more]"]);
	for (const [name, answer] of [
		[GAPS, "Done."],
		[CERTIFICATES, "Rotated."],
		[OUTAGES, "Fixed."],
	] as const) {
		await press(`${row(name)} [data-coding-row]`);
		await gone(DRAWER);
		await back(name, answer);
	}
	await shot("back");
	await browser.back();
	await gone(DRAWER);
	await back(OUTAGES, "Fixed.");
	await browser.back();
	await gone(DRAWER);
	await titled(OUTAGES);
	await says("[data-transcript-answer]", "Fixed.");
	await gone("[data-coding-drawer-kept]");
	await shot("back-closed");
	// Back over a sheet closes the sheet, and only that.
	await press(CARD);
	await browser.settled(BODY);
	await browser.back();
	await gone(BODY);
	await gone(DRAWER);
	await back(OUTAGES, "Fixed.");
	await browser.back();
	await gone(DRAWER);

	await browser.size(DESKTOP);
	await there('[data-coding-app="desktop"]');
	for (const name of [OUTAGES, GAPS]) {
		await browser.click(`[data-gd-session="${opens.sessions[name]}"] [data-coding-row]`);
		await says("[data-pane-title]", name);
	}
	await browser.back();
	await says("[data-pane-title]", OUTAGES);
	await browser.forward();
	await says("[data-pane-title]", GAPS);
	assert.deepEqual(errors(), []);
});

it("opens the next session as the one shown is archived, and Undo comes back", { skip: BROWSER_SKIP }, async () => {
	await world();
	await open(HOME);
	await openDrawer();
	await press(`${row(OUTAGES)} [data-coding-row]`);
	await gone(DRAWER);
	await titled(OUTAGES);
	await openDrawer();
	await act(OUTAGES, "Archive");
	await gone(DRAWER);
	await titled(GAPS);
	await there("[data-gd-undo][data-page]");
	await shot("4-archived");
	await press("[data-gd-undo] button");
	await titled(OUTAGES);
	await press("[data-gd-waiting]");
	await titled(STORAGE);
	await page.browser.back();
	await there(row(STORAGE));
	await titled(STORAGE);
	assert.deepEqual(errors(), []);
});

it("holds the name, the machine, Commit and the views in one bar", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, start } = await world([GD_UI, ...COMMITS]);
	const session = await start(shop, LONG, "here", [
		callAnswer("bash", { command: "git status --short" }),
		"The gaps show as gaps.",
	]);
	const { browser } = page;
	await open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
	await says(CARD, hostname());
	await says(`${HEAD} [data-commits-button]`, "Commit…");
	await says(VIEWS, "1");
	await titled(LONG);
	await assertOneLine(110);
	await shot("5-bar");
	await assertButtonsReached(browser, HEAD, ["[data-gd-card]", "[data-gd-next]", "[data-gd-views]"]);
	await assertTargets([CARD, NEXT, VIEWS], 19, 40);
	await assertPresses(NAME, "title");
	await assertPresses(CARD, "machine");
	assert.equal(
		await browser.evaluate(
			`document.querySelector("[data-coding-session]").getBoundingClientRect().top - document.querySelector("${BAR}").getBoundingClientRect().bottom`,
		),
		0,
		"the conversation starts under the bar",
	);

	await press(NAME);
	await choose("shop · main");
	await says("[data-gd-place-sheet]", "main");
	await browser.settled("[data-gd-place-sheet]");
	await shot("5-place");
	await browser.back();
	await gone("[data-gd-place-sheet]");
	for (const [words, opened] of [
		["Rename…", "[data-command-menu]"],
		["Share…", "[data-sheet-close]"],
		["Archive…", "[data-command-menu]"],
	] as const) {
		await press(NAME);
		await choose(words);
		await there(opened);
		await browser.back();
		await gone(opened);
	}

	await press(`${HEAD} [data-commits-button]`);
	await there("[data-commits-dialog]");
	await browser.escape();
	await gone("[data-commits-dialog]");

	const viewing = `${HEAD} [data-gd-view-shown]`;
	await changes();
	await shown("side:pi.vcs.changes");
	await says(viewing, "Changes");
	await shot("6-changes");
	await view("Chat");
	await shown("transcript");
	await gone(viewing);
	await changes();
	await shown("side:pi.vcs.changes");
	await changes();
	await shown("transcript");
	await says(VIEWS, "1");

	for (const words of ["Terminals", "Files"]) {
		await view(words);
		await says(viewing, words);
	}
	await says(VIEWS, "3");
	await titled(LONG);
	await assertOneLine(110);
	await shot("7-several");
	await browser.back();
	await shown("transcript");
	await gone(viewing);
	await view("Files");
	await says(viewing, "Files");
	await press(VIEWS);
	await browser.settled(SHEET);
	await assertFingers(SHEET);
	await shot("8-views");
	// Closing another view leaves the list open; closing the one shown goes back to what was under it.
	await press(`${SHEET} [data-gd-view-close*="terminals"]`);
	await gone(`${SHEET} [data-gd-view*="terminals"]`);
	await says(VIEWS, "2");
	await press(`${SHEET} [data-gd-view-close]`);
	await gone(SHEET);
	await shown("transcript");
	await says(VIEWS, "1");
	for (const words of ["Files", "Terminals"]) await view(words);
	await view("Close all");
	await shown("transcript");
	await says(VIEWS, "1");

	// A file opens as a preview, which the next one replaces until it is kept.
	await view("Files");
	await press("[data-files-entry]");
	await says(viewing, "store.ts");
	await press(VIEWS);
	await press("[data-gd-view-keep]");
	await gone("[data-gd-view-keep]");
	await browser.back();
	await gone(SHEET);
	await view("New…");
	await there("[data-things-add], [role=dialog]");
	await browser.back();
	await view("Chat");

	await press("[data-transcript-activity]");
	await says("[data-step]", "git status");
	await press("[data-transcript-activity]");
	await gone("[data-step]");
	await press(NAME);
	await choose("Settings");
	await gone(HEAD);
	assert.deepEqual(errors(), []);
});

it("keeps its bar in one line on a narrow phone, at the largest text size too", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, start } = await world([GD_UI, ...COMMITS], 320);
	const { browser } = page;
	await browser.size({ width: 320, height: 568, phone: true });
	const session = await start(shop, LONG, "here", ["Done."]);
	await open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
	for (const part of ["[data-gd-card]", "[data-commits-button]"]) await there(`${HEAD} ${part}`);
	await there(`${BAR} [data-gd-waiting]`);
	await assertOneLine(100);
	await assertButtonsReached(browser, BAR, [
		"[data-gd-waiting]",
		"[data-gd-card]",
		"[data-gd-next]",
		"[data-gd-views]",
	]);
	await shot("19-narrow");
	await assertTargets([CARD, NEXT, VIEWS], 19, 40);
	// The count ends where the name begins, and Chrome rounds a point 17.5px off its middle into the name.
	await assertTargets([`${BAR} [data-gd-waiting]`], 17);
	await view("Files");
	const height = () => browser.evaluate<number>(`document.querySelector("${BAR}").getBoundingClientRect().height`);
	assert.equal(await height(), 44);
	await turn({ sizes: { interface: { phone: 20 } } });
	await browser.wait(`document.documentElement.style.getPropertyValue("--gd-interface-phone") !== ""`);
	await assertOneLine(80);
	await shot("20-largest");
	await browser.evaluate(`document.documentElement.style.fontSize = "200%"`);
	await browser.wait(`document.querySelector("${BAR}").getBoundingClientRect().height > 60`);
	await there(`${CARD} svg`);
	await assertOneLine(70);
	await shot("21-largest-doubled");
	await changes();
	await says('[data-coding-strip-body="side:pi.vcs.changes"]', "store.ts");
	await changes();
	await shown("side:pi.files.pane");
	await browser.evaluate(`document.documentElement.style.fontSize = ""`);
	assert.deepEqual(errors(), []);
});

it("closes the list of views with the last view, where none can be added", { skip: BROWSER_SKIP }, async () => {
	await world();
	const { browser } = page;
	await open(at(GAPS));
	await view("Files");
	await view("Chat");
	await shown("transcript");
	await turn({ addView: false });
	await press(VIEWS);
	await gone("[data-coding-add-menu]");
	await press(`${SHEET} [data-gd-view-close]`);
	await gone(SHEET);
	await gone(VIEWS);
	await changes();
	await shown("side:pi.vcs.changes");
	await says(VIEWS, "2");
	await new Promise((done) => setTimeout(done, 1000));
	assert.equal(await browser.evaluate(`document.querySelectorAll("${SHEET}").length`), 0, "the list stays closed");
	await press(VIEWS);
	await press(`${SHEET} [data-gd-view-close]`);
	await shown("transcript");
	await gone(SHEET);
	await gone(VIEWS);
	assert.deepEqual(errors(), []);
});

it("keeps the composer controls in reach over a phone keyboard", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, start } = await world([GD_UI, join(PLUGINS, "orchestrate")]);
	const { browser } = page;
	const composer = "[data-coding-start-composer]";
	const send = "[data-composer-send]";
	const stop = "[data-composer-stop]";
	const controls = ["[data-composer-attach]", "[data-providers-model-trigger]", "[data-orchestrate]"];
	const places = ["[data-coding-where]", "[data-gd-run-on]", "[data-coding-start-reset]"];
	const screens = [
		[390, 844, 365],
		[320, 568, 280],
	] as const;
	async function chooseModel(scope: string): Promise<void> {
		await press(`${scope} [data-providers-model-trigger]`);
		await press('[data-providers-models] [data-providers-model="faux-thinking"]');
		await gone("[data-providers-models]");
		await says(`${scope} [data-providers-name]`, "faux-thinking");
	}
	/** At 320px the picker gives up its chevron before its name is cut. */
	async function picksThinking(scope: string, beside: readonly string[]): Promise<void> {
		await chooseModel(scope);
		await assertTargets([...controls, "[data-providers-thinking]", ...beside]);
		assert.deepEqual(
			await browser.evaluate(`(() => {
				const name = document.querySelector("${scope} [data-providers-name]");
				const level = document.querySelector("${scope} [data-providers-thinking] > span");
				return [name.scrollWidth <= name.clientWidth, getComputedStyle(level, "::after").content];
			})()`),
			[true, "none"],
			"the model's name fits beside the thinking level",
		);
	}
	await open(`/w/${pi}/${shop}?app=pi.coding.app`);
	await there(`${composer} [data-orchestrate]`);
	await there(`${composer} [data-gd-run-on]`);
	await there(`${composer} [data-providers-model-trigger]`);
	for (const [width, height] of screens) {
		await browser.size({ width, height, phone: true });
		await browser.settled(FIELD);
		await assertTargets([...controls, send]);
	}
	await picksThinking(composer, [send]);
	await shot("thinking-new");
	await browser.type(`${FIELD} [data-message]`, "List the gaps between readings from each station.\n".repeat(12));
	for (const [width, height, short] of screens) {
		await browser.size({ width, height, phone: true });
		await browser.size({ width, height: short, phone: true });
		await browser.settled(FIELD);
		assert.ok(await browser.evaluate(`document.activeElement.matches("[data-message]")`));
		await assertTargets([send, ...controls, "[data-providers-thinking]"]);
		await assertTargets(places, 8);
		await shot(`draft-${width}`);
		await assertButtonsReached(browser, composer, [send, ...places]);
	}

	const session = await start(shop, "Watch the uplink", "here", [callAnswer("bash", { command: "sleep 30" })]);
	await open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
	await there(stop);
	await there(`${FIELD} [data-orchestrate]`);
	const row = [...controls, '[data-figure="context"]', stop];
	for (const [width, height] of screens) {
		await browser.size({ width, height, phone: true });
		await browser.settled(FIELD);
		await assertTargets(row);
		await assertButtonsReached(browser, FIELD, row);
	}
	await press(stop);
	await there(send);
	await assertTargets([send]);
	await picksThinking(FIELD, ['[data-figure="context"]', send]);
	await shot("thinking");

	await open(at(STORAGE));
	await there("[data-question-card]");
	await there(`${FIELD} [data-orchestrate]`);
	await chooseModel(FIELD);
	await browser.evaluate(
		`document.querySelector('${FIELD} [data-providers-name]').firstChild.data = "Claude Opus 5.5 with a million tokens of context"`,
	);
	const buttons = [...controls, "[data-providers-thinking]", '[data-figure="context"]'];
	await browser.settled(FIELD);
	await assertTargets([...buttons, stop]);
	await assertButtonsReached(browser, FIELD, [...buttons, stop]);
	await shot("question-stop");
	await browser.type(
		`${FIELD} [data-message]`,
		"Keep the original files.\nUse a copy of the data.\nCheck all the readings.",
	);
	await browser.size({ width: 320, height: 390, phone: true });
	await browser.settled(FIELD);
	await assertTargets([...buttons, send]);
	await assertButtonsReached(browser, FIELD, [...buttons, send]);
	await there("[data-question-card]");
	await shot("question-draft");
	await press(send);
	await there(stop);
	assert.deepEqual(errors(), []);
});

it("keeps the drawer's head and foot, and one message box over the keyboard", { skip: BROWSER_SKIP }, async () => {
	await world([GD_UI, join(PLUGINS, "provider-usage")], 320);
	const { browser } = page;
	await open(at(OUTAGES));
	await titled(OUTAGES);
	await there(`${FIELD} [data-gd-tray] [data-providers-model-trigger]`);
	await assertFingers(FIELD);
	await browser.evaluate(
		`{ const names = document.createTreeWalker(document.querySelector('${FIELD} [data-providers-model-trigger]'), NodeFilter.SHOW_TEXT); while (names.nextNode()) if (names.currentNode.data === "faux-1") names.currentNode.data = "Claude Opus 5.5 with a million tokens of context"; }`,
	);
	await assertFingers(FIELD);
	await shot("7-long-model");
	await press(`${FIELD} [data-figure="context"]`);
	await there('[data-figure-detail="context"]');
	await browser.escape();
	await press(`${FIELD} [data-providers-model-trigger]`);
	await there("[data-providers-models]");
	await browser.escape();
	await gone("[data-providers-models]");
	await press(`${FIELD} [data-message]`);
	await browser.size({ width: 320, height: 430, phone: true });
	await browser.type(`${FIELD} [data-message]`, "Keep one day, and say in the chart when a reading was sent late.");
	await press(`${FIELD} [data-composer-send]`);
	await says("[data-transcript-user]", "Keep one day");
	await browser.size({ width: 320, height: 844, phone: true });

	await openDrawer();
	await assertFingers(DRAWER);
	await press(`${DRAWER} [data-command-menu-button]`);
	await gone(DRAWER);
	await there("[data-gd-menu] [role=option]");
	await browser.type("[data-command-menu] input", "gaps");
	await choose(GAPS);
	await titled(GAPS);
	await openDrawer();
	await press(`${DRAWER} [data-provider-usage]`);
	await there("[data-provider-usage-card]");
	await browser.escape();
	await gone("[data-provider-usage-card]");
	await press(`${DRAWER} [data-coding-inbox-entry]`);
	await browser.wait("location.pathname.includes('~inbox') || location.href.includes('inbox')");
	await openDrawer();
	await press(`${DRAWER} [data-coding-pi-settings]`);
	await gone(DRAWER);
	await openDrawer();
	await press(`${DRAWER} [data-account]`);
	await browser.wait("location.search.includes('modal=')");
	await open(at(OUTAGES));
	await openDrawer();
	await press(`${DRAWER} [data-gd-new]`);
	await there("[data-coding-start-composer]");
	await openDrawer();
	await assertPresses(`${DRAWER} [data-gd-new][aria-current]`, "new-current");
	await press(`${DRAWER} [data-coding-pi-mark]`);
	await gone("[data-coding-app]");
	assert.deepEqual(errors(), []);
});

it("gives a phone Pi Roam's own parts back while their pieces are off", { skip: BROWSER_SKIP }, async () => {
	const { deskOff } = await world();
	const { browser } = page;
	await open(at(GAPS));
	await there(HEAD);
	await there(`${FIELD} [data-providers-model-trigger]`);
	await turn({ header: false, box: false, account: false, activity: false });
	await there("[data-coding-strip]");
	await gone(HEAD);
	await there("[data-composer-footer] [data-providers-model-trigger]");
	await there("[data-title-bar] [data-account]");
	await openDrawer();
	await there(`${DRAWER} [data-coding-places] [data-coding-item-of="session"]`);
	await gone("[data-gd-sessions]");
	await deskOff();
	await open(at(STORAGE));
	await says("[data-gd-offline]", "is offline");
	await says("[data-gd-offline] button", "Continue on");

	await turn({ header: true, box: true, account: true, activity: true, search: false, inbox: false });
	await there(HEAD);
	await there(`${FIELD} [data-providers-model-trigger]`);
	await turn({ sidebar: false });
	await openDrawer();
	await there(`${DRAWER} [data-coding-new]`);
	await gone("[data-gd-rail-top]");
	await turn({ sidebar: true, things: true, archive: true, newMenu: true });
	await there("[data-gd-rail-top]");
	for (const kept of ["[data-command-menu-button]", "[data-coding-inbox-entry]"]) await there(`${DRAWER} ${kept}`);
	await assertFingers(DRAWER);
	await shot("9-extras");
	await press(`${DRAWER} [data-coding-things-switch]`);
	await there(`${DRAWER} [data-coding-things-switch="content"]`);
	await press(`${DRAWER} [data-coding-archive-fold]`);
	await there(`${DRAWER} [data-coding-archive-fold][aria-expanded="true"]`);
	await press(`${DRAWER} [data-coding-new-more]`);
	await there(SHEET);
	assert.deepEqual(errors(), []);
	assert.equal(await browser.evaluate(`document.querySelector("[data-composer-more]")`), null);
});

it("opens its drawer by a swipe, with no session yet", { skip: BROWSER_SKIP }, async () => {
	page = await openPage({ plugins: [GD_UI], as: owner, viewport: PHONE, colorScheme: "light" }, context);
	close = () => page.close(context);
	await open(HOME);
	await page.browser.swipe(90, 500, 330, 505);
	await page.browser.wait(`document.querySelector('${DRAWER}')?.getBoundingClientRect().left === 0`);
	await gone(`${DRAWER} [data-gd-session]`);
	await assertFingers(DRAWER);
	await shot("10-new-pi");
	assert.deepEqual(errors(), []);
});

it("lists many projects, and every sign of a folded one under its name", { skip: BROWSER_SKIP }, async () => {
	const { notes, project, start } = await world();
	for (let each = 1; each <= 24; each += 1) await project(`Station ${each} of the northern coast and its islands`);
	const options = [{ label: "Keep" }, { label: "Delete" }];
	const asking = callAnswer("ask_user_question", { context: "Stuck.", questions: [{ question: "Keep?", options }] });
	for (let each = 1; each <= 5; each += 1) await start(notes, `Station ${each}`, "here", [asking]);
	await open(HOME);
	const { browser } = page;
	const place = `${DRAWER} [data-gd-project="${notes}"] [data-coding-item-of=place]`;
	// Open after the startup grace period, even on a fast machine.
	await browser.evaluate(`addEventListener("click", () => {
		const now = performance.now.bind(performance);
		performance.now = () => now() + 3000;
	}, { capture: true, once: true })`);
	await openDrawer();
	// A late list refresh, with no change of layout. Press immediately, without tap's wait for a still target.
	const touchPoints = await browser.evaluate(`(async () => {
		const head = document.querySelector('${place}');
		head.append(document.createComment("refresh"));
		await Promise.resolve();
		delete performance.now;
		const fold = head.querySelector("[data-coding-fold]");
		const { x, y, width, height } = fold.getBoundingClientRect();
		window.foldTap = [];
		for (const type of ["pointerdown", "click"]) addEventListener(type, (event) => {
			window.foldTap.push(fold.contains(event.target) ? type : event.target.tagName);
		}, { capture: true, once: true });
		return [{ x: x + width / 2, y: y + height / 2 }];
	})()`);
	await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
	await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	assert.deepEqual(await browser.evaluate("window.foldTap"), ["pointerdown", "click"]);
	await page.browser.wait(`document.querySelectorAll('${place} [data-gd-sign="asks"]').length === 5`);
	await shot("12-many");
	await assertButtonsReached(page.browser, place, ["[data-gd-new-in]", "[data-coding-more]"]);
	await assertFingers(DRAWER);
	assert.equal(
		await page.browser.evaluate(`(() => {
			const bottom = document.querySelector('${place} [data-coding-row-name]').getBoundingClientRect().bottom;
			return [...document.querySelectorAll('${place} [data-gd-sign]')].every((sign) => sign.getBoundingClientRect().top >= bottom);
		})()`),
		true,
		"the signs are under the name",
	);
	await page.browser.evaluate(
		`document.querySelector("[data-coding-drawer] [data-coding-rail-scroll]").scrollTop = 1e6`,
	);
	await shot("13-many-end");
	assert.deepEqual(errors(), []);
});

it(
	"shares the bar with Radius: its menu stays beside the session's name and views",
	{ skip: BROWSER_SKIP },
	async () => {
		await world([GD_UI, ...COMMITS, join(PLUGINS, "..", "test", "radius-bar")]);
		const { browser } = page;
		// Radius says where its own controls leave the bar free.
		await page.browser.call("Page.addScriptToEvaluateOnNewDocument", {
			source: `addEventListener("DOMContentLoaded", () => {
			const { style } = document.documentElement;
			for (const [name, value] of [["x", "48px"], ["y", "47px"], ["width", "294px"], ["height", "48px"]])
				style.setProperty("--titlebar-area-" + name, value);
			for (const [side, inset] of [["top", "47px"], ["right", "0px"], ["bottom", "34px"], ["left", "0px"]])
				style.setProperty("--safe-area-inset-" + side, inset);
		})`,
		});
		await open(at(OUTAGES));
		await there("[data-shared-phone-bar] [data-phone-menu]");
		await titled(OUTAGES);
		await assertOneLine(100);
		await shot("10-radius");
		await openDrawer();
		await gone(`${DRAWER} [data-account]`);
		await shot("11-radius-drawer");
		await press(`${row(GAPS)} [data-coding-row]`);
		await titled(GAPS);
		for (const words of ["Files", "Terminals"]) await view(words);
		await says(`${HEAD} [data-gd-view-shown]`, "Terminals");
		await titled(GAPS);
		await assertOneLine(100);
		await shot("14-radius-several");
		await there(`${HEAD} [data-commits-button]`);
		await turn({ sizes: { interface: { phone: 20 } } });
		await browser.wait(`document.documentElement.style.getPropertyValue("--gd-interface-phone") !== ""`);
		await assertOneLine(70);
		await shot("22-radius-largest");
		await turn({ sizes: { interface: { phone: 15 } } });
		await browser.evaluate(`document.documentElement.style.fontSize = "200%"`);
		await browser.wait(`getComputedStyle(document.documentElement).fontSize === "32px"`);
		await browser.wait(`document.documentElement.style.getPropertyValue("--gd-interface-phone") === ""`);
		await assertOneLine(70);
		await shot("23-radius-doubled");
		await browser.evaluate(`document.documentElement.style.fontSize = ""`);
		await press(NAME);
		await choose("Rename…");
		await there("[data-command-menu]");
		assert.deepEqual(errors(), []);
	},
);

it("runs a session on another machine by touch, and opens its project's folders", { skip: BROWSER_SKIP }, async () => {
	const { shop } = await world([GD_UI, join(PLUGINS, "orchestrate")], 320);
	const { browser } = page;
	await open(at(GAPS));
	await there(CARD);
	await there(`${FIELD} [data-orchestrate]`);
	const fits = async () =>
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	// A name no phone has room for gives way to the session's and to the views.
	const lengthen = (selector: string) =>
		browser.evaluate(
			`{ const names = document.createTreeWalker(document.querySelector('${selector}'), NodeFilter.SHOW_TEXT); while (names.nextNode()) if (names.currentNode.data === ${JSON.stringify(hostname())}) names.currentNode.data = "gabriels-workstation-in-the-attic"; }`,
		);
	await lengthen(CARD);
	await assertButtonsReached(browser, HEAD, ["[data-gd-card]", "[data-gd-views]"]);
	await assertButtonsReached(browser, FIELD, ["[data-orchestrate]", "[data-composer-send]", "[data-composer-attach]"]);
	await assertFingers(FIELD);
	await fits();
	await shot("16-run-on");

	await press(CARD);
	await browser.settled(BODY);
	await press(`${BODY} [data-gd-section="machine"] [data-gd-section-toggle]`);
	await says("[data-gd-run-on-machine]", DESK);
	await browser.wait("document.getAnimations().every(({ effect }) => effect.getTiming().iterations === Infinity)");
	await assertFingers(BODY);
	await fits();
	await shot("17-run-on-card");
	await press(`${BODY} [data-gd-run-on-machine]`);
	// The card stays, with the new place on its line.
	await says(`${BODY} [data-gd-section="machine"]`, DESK);
	await says(CARD, DESK);
	await browser.back();
	await gone(BODY);
	await openDrawer();
	await browser.wait(`document.querySelector('${row(GAPS)} [data-gd-machine]')?.ariaLabel === "On ${DESK}"`);

	await press(`${DRAWER} [data-gd-project="${shop}"] [data-coding-item-of=place] [data-coding-more]`);
	await choose("Folders…");
	const dialog = "[data-gd-folders-dialog]";
	await says(dialog, "New sessions start in the chosen folder.");
	const rows = await browser.evaluate<number>(`document.querySelectorAll('${dialog} [data-gd-folder]').length`);
	assert.ok(rows >= 2, "both machines have a folder");
	await browser.settled(dialog);
	await shot("18-folders");
	for (let each = 0; each < rows; each += 1) {
		await browser.evaluate(
			`document.querySelectorAll('${dialog} [data-gd-folder]')[${each}].dataset.probed = "${each}"`,
		);
		await assertButtonsReached(browser, `${dialog} [data-probed="${each}"]`, ["[aria-haspopup]"]);
	}
	await assertFingers(dialog);
	await fits();
	assert.equal(
		await browser.evaluate(
			`Math.round(document.querySelector('${dialog}').getBoundingClientRect().bottom) === innerHeight`,
		),
		true,
		"the dialog is a sheet at the bottom",
	);

	await page.open(`/w/${opens.pi}/${shop}?app=pi.coding.app`);
	const start = "[data-coding-start-composer]";
	await there(`${start} [data-gd-run-on]`);
	await lengthen(`${start} [data-gd-run-on]`);
	await assertButtonsReached(browser, start, ["[data-gd-run-on]", "[data-composer-send]", "[data-composer-attach]"]);
	await fits();
	await shot("19-start");
	assert.deepEqual(errors(), []);
});

it("changes a text size by touch, for a phone alone, and keeps it over a reload", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, start } = await world();
	const session = await start(shop, "Buffer readings", "here", ["Each station keeps the last day in `store`."]);
	const conversation = `/w/${pi}/${shop}/${session}?app=pi.coding.app`;
	const MESSAGE = "[data-transcript-answer] p";
	const px = (selector: string) =>
		page.browser.evaluate<number>(`parseFloat(getComputedStyle(document.querySelector('${selector}')).fontSize)`);
	const read = async () => {
		await open(conversation);
		await there(MESSAGE);
		return {
			message: await px(MESSAGE),
			box: await px(`${FIELD} [data-message]`),
			code: await px(`${MESSAGE} code`),
		};
	};
	assert.deepEqual(await read(), { message: 16, box: 16, code: 16 });

	await openGdUi(page, pi, press);
	const row = (area: string) => `[data-gd-size="${area}"] [data-gd-device="phone"]`;
	const value = (area: string, words: string) => says(`${row(area)} output`, words);
	const step = async (area: string, to: "smaller" | "bigger", words: string) => {
		await press(`${row(area)} [data-gd-${to}]`);
		await value(area, words);
	};
	await value("conversation", "16 px");
	await step("conversation", "bigger", "17 px");
	await step("conversation", "bigger", "18 px");
	await step("code", "smaller", "13 px");
	await assertFingers('[data-gd-size="conversation"]');
	await page.browser.wait(`document.documentElement.style.getPropertyValue("--gd-conversation-phone") === "1.125"`);
	await shot("9-text-sizes");

	const grown = await read();
	assert.equal(grown.message, 18);
	assert.equal(grown.box, 18);
	assert.ok(Math.abs(grown.code - (16 * 13) / 14) < 0.1, `inline code has the code size: ${grown.code}`);

	await page.browser.call("Emulation.setDeviceMetricsOverride", { ...DESKTOP, deviceScaleFactor: 1, mobile: false });
	await page.browser.wait(`document.querySelector('[data-coding-app="desktop"] ${MESSAGE}') !== null`);
	assert.equal(await px(MESSAGE), 15, "a computer keeps its size");
	await page.browser.call("Emulation.setDeviceMetricsOverride", { ...PHONE, deviceScaleFactor: 1, mobile: true });

	await openGdUi(page, pi, press);
	await press(`${row("conversation")} [data-gd-reset]`);
	await value("conversation", "16 px");
	await page.browser.wait(`document.documentElement.style.getPropertyValue("--gd-conversation-phone") === ""`);
	assert.equal((await read()).message, 16);
	assert.deepEqual(errors(), []);
});
