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
import { assertButtonsReached, longPress, tap, tapInGear } from "../../../test/pointer.ts";
import {
	CERTIFICATES,
	DESK,
	EXPORT,
	GAPS,
	holdRequests,
	OUTAGES,
	openShop,
	type Shop,
	STORAGE,
} from "../../../test/shop.ts";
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
/** The card's line in the list behind ⋯. */
const CARD = "[data-gd-views-sheet] [data-gd-card]";
const BODY = "[data-gd-card-body]";
/** The next step, on the branch's line of the open card. */
const STEP = `${BODY} [data-gd-section="gdezan.git.branch"] [data-gd-section-action]`;
/** Longer than any phone is wide. */
const LONG = "Keep readings from every tide station while the uplink is down";
const LAYER = "[role=dialog][data-open]:not([data-coding-drawer-kept])";
const HOME = "/?app=pi.coding.app";
const GEAR = "[data-gd-rail-menu]";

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
/** Waits until the bar's ⋯ is told of `count` open views. */
const counted = (count: number) => there(`${VIEWS}[data-gd-views="${count}"]`);
async function openCard(): Promise<void> {
	await press(VIEWS);
	await press(CARD);
	await page.browser.settled(BODY);
}
/** Shows or hides the Changes view from the session's card. */
async function changes(): Promise<void> {
	await openCard();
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
/** Coding's home on a phone: the list. */
async function openHome(): Promise<void> {
	await page.open(HOME);
	await listed();
}
async function openDrawer(): Promise<void> {
	await press("[data-coding-rail-open]");
	await listed();
}
const newSession = () => tapInGear(page.browser, "[data-gd-new]");
/** Swipes the list away by its head, back to the screen under it: on a session's row a swipe is the row's. */
async function closeList(): Promise<void> {
	await page.browser.swipe(330, 32, 60, 34);
	await gone("[data-coding-drawer-kept]");
}
async function listed(): Promise<void> {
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
	await longPress(page.browser, `${row(name)} [data-coding-row]`);
	await choose(words);
}
const fits = async () =>
	assert.equal(await page.browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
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

it(
	"lists the sessions by what they need, and does everything to one from its menu",
	{ skip: BROWSER_SKIP },
	async () => {
		const { shop, notes } = await world();
		await openHome();
		await says(`${DRAWER} [data-gd-rail-top]`, "Sessions1 needs you");
		await closeList();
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
		await assertButtonsReached(page.browser, `${DRAWER} [data-gd-rail-top]`, ["[data-gd-rail-more]"]);
		await assertPresses(`${DRAWER} [data-gd-need-you]`, "need-you");

		const place = `${DRAWER} [data-gd-project="${shop}"]`;
		await assertPresses(`${place} [data-gd-fold]`, "fold");
		await press(`${place} [data-gd-fold]`);
		await gone(`${place} [data-gd-session]`);
		await there(`${place} [data-gd-needs="1"]`);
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
		await gone(SHEET);
		await listed();
		for (const words of ["Move…", "Share…", "Delete…"]) {
			await act(GAPS, words);
			await gone(`${SHEET} [data-coding-action]`);
			await page.browser.back();
			await gone(LAYER);
			await listed();
		}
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
	},
);

it("opens a session from either line on a slow link", { skip: BROWSER_SKIP }, async () => {
	await world();
	const { browser } = page;
	await open(at(GAPS));
	await says("[data-transcript-answer]", "Done.");
	for (const [name, link, answer] of [
		[OUTAGES, "a:not([data-coding-row])", "Fixed."],
		[CERTIFICATES, "[data-coding-row]", "Rotated."],
	] as const) {
		await openDrawer();
		await holdRequests(browser);
		// From the press: when the shapes of messages first show, and when the words that they are still coming do.
		await browser.evaluate(`{
			const after = (window.after = {});
			document.addEventListener("pointerdown", () => {
				const from = performance.now();
				requestAnimationFrame(function look() {
					const shapes = document.querySelector("[data-gd-shapes]");
					if (shapes?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
						after.shapes ??= performance.now() - from;
						const still = getComputedStyle(shapes.parentElement, "::after");
						if (still.content.includes("Still loading") && still.opacity === "1") after.still ??= performance.now() - from;
					}
					if (after.still === undefined && performance.now() - from < 8000) requestAnimationFrame(look);
				});
			}, { capture: true, once: true });
		}`);
		await press(`${row(name)} ${link}`);
		await gone("[data-coding-drawer-kept]");
		const previous = `[data-transcript], ${FIELD}, ${NAME}`;
		const visible = await browser.evaluate<string[]>(`[...document.querySelectorAll('${previous}')]
			.filter(e => e.checkVisibility({visibilityProperty:true})).map(e => e.textContent)`);
		assert.deepEqual(visible, [], "no previous messages, title or composer");
		await says(BAR, name);
		await says(BAR, "shop");
		assert.equal(
			await browser.evaluate(
				`document.querySelector('[data-gd-session] [data-active]')?.closest('[data-gd-session]').dataset.gdSession`,
			),
			opens.sessions[name],
		);
		await browser.wait("window.after.shapes !== undefined");
		assert.ok((await browser.evaluate<number>("window.after.shapes")) >= 150, "no shapes for a quick load");
		if (name === OUTAGES) {
			await browser.wait("window.after.still !== undefined");
			assert.ok((await browser.evaluate<number>("window.after.still")) >= 4000);
			// Beside the one that shows them late.
			const sweeps = () =>
				browser.evaluate<boolean>(
					`getComputedStyle(document.querySelector("[data-gd-shapes]")).animationName.includes(",")`,
				);
			assert.equal(await sweeps(), true);
			await browser.call("Emulation.setEmulatedMedia", {
				features: [{ name: "prefers-reduced-motion", value: "reduce" }],
			});
			assert.equal(await sweeps(), false);
			await browser.call("Emulation.setEmulatedMedia", { features: [] });
			await turn({ motion: false });
			await browser.wait(`!document.documentElement.dataset.gdUi.split(" ").includes("motion")`);
			assert.equal(await sweeps(), false);
			await turn({ motion: true });
		}
		await shot(`opening-${name === OUTAGES ? "preview" : "title"}`);
		// The first requests must include the conversation, not just the address.
		await browser.evaluate("deliver()");
		await says("[data-transcript-answer]", answer);
		await browser.evaluate("resume()");
		await titled(name);
		await there(FIELD);
		await gone("[data-gd-shapes]");
	}
	await shot("opened");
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
	await closeList();
	await titled(OUTAGES);

	await open(`${at(OUTAGES)}&modal=pi.chrome.me`);
	await press("[data-me-close]");
	await gone("[data-me-close]");
	await back(OUTAGES, "Fixed.");
	await assertButtonsReached(browser, row(GAPS), []);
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
	await closeList();
	await back(OUTAGES, "Fixed.");
	await closeList();
	await titled(OUTAGES);
	await says("[data-transcript-answer]", "Fixed.");
	await gone("[data-coding-drawer-kept]");
	await shot("back-closed");
	// Back over a sheet closes the sheet, and only that.
	await openCard();
	await browser.back();
	await gone(BODY);
	await gone(DRAWER);
	await back(OUTAGES, "Fixed.");
	await closeList();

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

/** Where the list's right edge and the chat's left one are; without a list, where the chat is alone. */
const edges = () =>
	page.browser.evaluate<{ readonly list: number; readonly chat: number; readonly bar: number }>(`(() => {
		const box = (selector) => document.querySelector(selector).getBoundingClientRect();
		return {
			list: box("[data-coding-drawer-kept]").right,
			chat: box("[data-frame] > main").left,
			bar: box("${BAR}").left,
		};
	})()`);
const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
	page.browser.call("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: 400 }] });

it("shows the list as a page the chat moves beside, under a finger and let go", { skip: BROWSER_SKIP }, async () => {
	await world();
	const { browser } = page;
	await open(at(OUTAGES));
	await says("[data-transcript-answer]", "Fixed.");
	const together = async (name: string) => {
		const { list, chat, bar } = await edges();
		assert.ok(list > 0 && list < PHONE.width, `${name}: the list is halfway, at ${list}`);
		assert.ok(Math.abs(list - chat) < 1 && Math.abs(list - bar) < 1, `${name}: ${list}, ${chat}, ${bar}`);
		return list;
	};
	await touch("touchStart", 100);
	for (const x of [110, 150, 200, 250, 300]) await touch("touchMove", x);
	await there(DRAWER);
	const far = await together("swiped");
	await shot("24-swipe");
	for (const x of [260, 220]) await touch("touchMove", x);
	assert.ok(Math.abs(far - (await together("swiped back")) - 80) < 1, "it follows the finger back");
	// Every frame of a whole step, there and back.
	const frames = async (step: () => Promise<void>) => {
		await browser.evaluate(`{
			window.gaps = [];
			const look = () => {
				const list = document.querySelector("[data-coding-drawer-kept]").getBoundingClientRect().right;
				const chat = document.querySelector("[data-frame] > main").getBoundingClientRect().left;
				if (list > 0 && list < innerWidth) gaps.push(Math.abs(list - chat));
				window.watching = requestAnimationFrame(look);
			};
			look();
		}`);
		await step();
		return browser.evaluate<number[]>("cancelAnimationFrame(watching), gaps");
	};
	const watched = async (step: () => Promise<void>) => {
		const gaps = await frames(step);
		assert.ok(gaps.length > 3, `the step moves: ${gaps.length} frames`);
		assert.ok(Math.max(...gaps) < 1, `never apart: ${Math.max(...gaps)}`);
	};
	await watched(async () => {
		// Held still, so that it is let go with no speed, short of halfway.
		await new Promise((done) => setTimeout(done, 150));
		await touch("touchEnd");
		await gone("[data-coding-drawer-kept]");
	});
	await titled(OUTAGES);
	await watched(openDrawer);
	const shape = await browser.box(DRAWER);
	assert.deepEqual(shape, { x: 0, y: 0, width: PHONE.width, height: PHONE.height });
	assert.equal(await browser.evaluate(`document.querySelector("[data-frame] > main").style.transform`), "");
	await assertButtonsReached(browser, `${DRAWER} [data-gd-rail-top]`, [
		"[data-gd-need-you]",
		"[data-command-menu-button]",
		"[data-gd-rail-more]",
	]);
	await watched(async () => {
		await press(`${row(GAPS)} [data-coding-row]`);
		await gone(DRAWER);
		await gone("[data-coding-drawer-kept]");
	});
	await titled(GAPS);
	await press(`${FIELD} [data-message]`);
	await watched(async () => {
		await browser.swipe(100, 400, 370, 405);
		await listed();
	});
	await watched(closeList);
	assert.equal((await edges()).chat, 0);

	const thereAndBack = async () => {
		await openDrawer();
		await press(`${row(OUTAGES)} [data-coding-row]`);
		await gone("[data-coding-drawer-kept]");
	};
	const reduced = (value: string) =>
		browser.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
	await reduced("reduce");
	assert.deepEqual(await frames(thereAndBack), [], "reduced motion");
	await reduced("no-preference");
	await turn({ motion: false });
	await browser.wait(`!document.documentElement.dataset.gdUi.split(" ").includes("motion")`);
	assert.deepEqual(await frames(thereAndBack), [], "Motion off");
	await titled(OUTAGES);
	assert.deepEqual(errors(), []);
});

it("ends a swipe at once where nothing moves, and takes the next tap", { skip: BROWSER_SKIP }, async () => {
	await world();
	const { browser } = page;
	await open(at(OUTAGES));
	await says("[data-transcript-answer]", "Fixed.");
	await there(VIEWS);
	const more = await browser.box(VIEWS);
	const reduced = (value: string) =>
		browser.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
	/** Drags to `x` and lets go; answers where the list's edge and the chat's were in each frame, before and after. */
	const letGo = async (x: number, then?: () => Promise<unknown>) => {
		await browser.evaluate(`{
			window.seen = [];
			window.release = undefined;
			addEventListener("touchend", () => (release ??= seen.length), { capture: true, once: true });
			const look = () => {
				const list = document.querySelector("[data-coding-drawer-kept]").getBoundingClientRect().right;
				seen.push([Math.max(0, list), document.querySelector("[data-frame] > main").getBoundingClientRect().left]);
				window.watching = requestAnimationFrame(look);
			};
			look();
		}`);
		await touch("touchStart", 100);
		for (const each of [110, 140, 170]) await touch("touchMove", each);
		await there(DRAWER);
		await new Promise((done) => setTimeout(done, 50));
		for (const each of [190, x]) await touch("touchMove", each);
		await new Promise((done) => setTimeout(done, 150));
		const { list } = await edges();
		await touch("touchEnd");
		await then?.();
		await new Promise((done) => setTimeout(done, 500));
		const { seen, release } = await browser.evaluate<{
			readonly seen: readonly (readonly [number, number])[];
			readonly release: number;
		}>("cancelAnimationFrame(watching), { seen, release }");
		assert.ok(Math.max(...seen.slice(0, release).map(([at]) => at)) <= list + 1, "it comes in under the finger");
		return seen.slice(release).filter(([at]) => Math.abs(at - list) > 1);
	};
	const still = async (name: string) => {
		const shut = await letGo(220, async () => {
			const touchPoints = [{ x: more.x + more.width / 2, y: more.y + more.height / 2 }];
			await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
			await touch("touchEnd");
		});
		assert.deepEqual([...new Set(shut.map(String))], ["0,0"], `${name}: closed at once`);
		await browser.settled(SHEET);
		await browser.back();
		await gone(SHEET);
		const wide = await letGo(360);
		assert.deepEqual([...new Set(wide.map(([list]) => list))], [PHONE.width], `${name}: open at once`);
		await press(`${row(OUTAGES)} [data-coding-row]`);
		await gone("[data-coding-drawer-kept]");
	};
	/** Taps a session as soon as an opening swipe has let go: the list leaves for it at once. */
	const early = async (name: string, to: string) => {
		await openDrawer();
		const box = await browser.box(`${row(to)} [data-coding-row]`);
		await closeList();
		// The step back that the closed list makes in the history would end a swipe.
		await new Promise((done) => setTimeout(done, 300));
		await touch("touchStart", 60);
		for (const each of [80, 150, 250, 330, 385]) await touch("touchMove", each);
		await touch("touchEnd");
		await browser.evaluate(`{
			window.left = undefined;
			addEventListener("click", () => {
				const since = performance.now();
				const look = () => {
					if (document.querySelector("[data-coding-drawer-kept]").getBoundingClientRect().right > 0)
						return requestAnimationFrame(look);
					window.left = performance.now() - since;
				};
				requestAnimationFrame(look);
			}, { capture: true, once: true });
		}`);
		const touchPoints = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
		await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
		await touch("touchEnd");
		await browser.wait("window.left !== undefined");
		const left = await browser.evaluate<number>("window.left");
		assert.ok(left < 900, `${name}: the list left ${left} ms after the tap`);
		await titled(to);
		await gone("[data-coding-drawer-kept]");
	};
	await early("moving", GAPS);
	await reduced("reduce");
	await early("reduced motion", OUTAGES);
	await still("reduced motion");
	await reduced("no-preference");
	await turn({ motion: false });
	await browser.wait(`!document.documentElement.dataset.gdUi.split(" ").includes("motion")`);
	await still("Motion off");
	assert.deepEqual(errors(), []);
});

it("leaves Coding on Back from the list, whatever screen is under it", { skip: BROWSER_SKIP }, async () => {
	const { shop } = await world([GD_UI, join(PLUGINS, "..", "test", "lead")]);
	const { browser } = page;
	await browser.call("Page.addScriptToEvaluateOnNewDocument", {
		source: `window.lead = ${JSON.stringify({ [shop]: { label: "Chief in shop", waiting: 0 } })}`,
	});
	const way = `${DRAWER} [data-gd-project="${shop}"] [data-gd-sticks] a[data-coding-row][aria-label]`;
	const ways = {
		"by its button": openDrawer,
		"by a swipe": async () => {
			await browser.swipe(100, 500, 370, 505);
			await listed();
		},
	};
	for (const [screen, go, shows] of [
		["New session", newSession, "[data-coding-start-composer]"],
		["a lead's page", () => press(way), "[data-gd-lead-title]"],
	] as const) {
		for (const [way, opensList] of Object.entries(ways)) {
			await page.open("/");
			await browser.wait(`location.search !== ""`);
			const before = await browser.evaluate<string>("location.href");
			await browser.evaluate(`navigation.navigate("${HOME}")`);
			await listed();
			await go();
			await gone("[data-coding-drawer-kept]");
			await there(shows);
			await opensList();
			await browser.settled(DRAWER);
			// Back over a sheet on the list closes the sheet, and only that.
			await longPress(browser, `${row(GAPS)} [data-coding-row]`);
			await there(LAYER);
			await browser.settled(LAYER);
			await browser.back();
			await gone(LAYER);
			await listed();
			await browser.settled(DRAWER);
			await browser.back();
			await gone("[data-coding-app]");
			assert.equal(await browser.evaluate("location.href"), before, `over ${screen}, opened ${way}`);
		}
	}
	assert.deepEqual(errors(), []);
});

it("opens on the list, where Back leaves Coding, and keeps its place", { skip: BROWSER_SKIP }, async () => {
	const { notes, start } = await world();
	for (let each = 1; each <= 14; each += 1) await start(notes, `Station ${each}`, "here", ["Done."]);
	const { browser } = page;
	const last = `${DRAWER} [data-gd-project="${notes}"] [data-gd-session]:last-of-type [data-coding-row]`;
	const scrolled = () =>
		browser.evaluate<number>(`document.querySelector("${DRAWER} [data-coding-rail-scroll]").scrollTop`);
	// A page of Pi's before Coding.
	await page.open("/");
	await browser.evaluate(`navigation.navigate("${HOME}")`);
	await listed();
	await browser.settled(DRAWER);
	await shot("25-home");
	await browser.evaluate(`document.querySelector("${DRAWER} [data-coding-rail-scroll]").scrollTop = 200`);
	await press(last);
	await gone(DRAWER);
	const before = await browser.evaluate<string>("location.pathname");
	await browser.back();
	await listed();
	assert.ok((await scrolled()) > 100, "the list is where it was");
	assert.equal(await browser.evaluate("location.pathname"), before);

	await newSession();
	await gone(DRAWER);
	await there("[data-coding-start-composer]");
	await browser.back();
	await listed();
	assert.equal(await browser.evaluate("location.pathname"), before);
	await browser.back();
	await gone("[data-coding-app]");
	assert.equal(await browser.evaluate("location.pathname + location.search"), "/");
	assert.deepEqual(errors(), []);
});

it("asks for one more Back where Coding is all of the app's history", { skip: BROWSER_SKIP }, async () => {
	await world();
	const { browser } = page;
	await browser.call("Emulation.setUserAgentOverride", {
		userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome/159 Mobile",
	});
	await browser.call("Page.addScriptToEvaluateOnNewDocument", {
		source: `window.watchers = new Set();
			window.CloseWatcher = class extends CloseWatcher {
				constructor(...given) { super(...given); watchers.add(this); }
				destroy() { watchers.delete(this); super.destroy(); }
			};`,
	});
	// What Android's Back asks: the newest watcher, or with no touch before it every one, newest first.
	const ask = (all: boolean) =>
		browser.evaluate(`{
			const asked = [...watchers].reverse().slice(0, ${all ? "undefined" : 1});
			for (const each of asked) { watchers.delete(each); each.requestClose(); }
		}`);
	for (const all of [false, true]) {
		await openHome();
		await browser.call("Page.resetNavigationHistory");
		await press(`${row(OUTAGES)} [data-coding-row]`);
		await gone("[data-coding-drawer-kept]");
		await says("[data-transcript-answer]", "Fixed.");
		await ask(all);
		await listed();
		await titled(OUTAGES);
		await browser.settled(DRAWER);
		await ask(all);
		await gone("[data-coding-drawer-kept]");
		await there("[data-coding-start-composer]");
		assert.deepEqual(
			await browser.evaluate("[location.pathname, navigation.currentEntry.index, watchers.size]"),
			["/", 0, 0],
			"nothing of ours takes the next Back",
		);
		await openHome();
		await ask(all);
		await gone("[data-coding-drawer-kept]");
		assert.equal(await browser.evaluate("navigation.currentEntry.index"), 0);
		await openHome();
		await newSession();
		await gone("[data-coding-drawer-kept]");
		await openDrawer();
		await browser.settled(DRAWER);
		await ask(all);
		await gone("[data-coding-drawer-kept]");
		await browser.wait(`location.pathname === "/" && navigation.currentEntry.index === 0`);
	}
	assert.deepEqual(errors(), []);
});

it("archives and snoozes a row by a swipe, and opens its menu by a long press", { skip: BROWSER_SKIP }, async () => {
	await world();
	const { browser } = page;
	await openHome();
	await there(row(GAPS));
	const middle = async (name: string) => {
		await browser.evaluate(`document.querySelector('${row(name)}').scrollIntoView({ block: "nearest" })`);
		const { y, height } = await browser.box(row(name));
		return y + height / 2;
	};
	const finger = (type: string, x?: number, y?: number) =>
		browser.call("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y }] });
	const rest = () => new Promise((done) => setTimeout(done, 150));

	// Let go short of it, the row goes back and nothing happens, not even a tap.
	let y = await middle(GAPS);
	await finger("touchStart", 100, y);
	for (const x of [115, 130, 150]) await finger("touchMove", x, y);
	await there(`${row(GAPS)} [data-gd-swipe="right"]:not([data-acts])`);
	await rest();
	await finger("touchEnd");
	await browser.wait(`document.querySelector('${row(GAPS)} [data-gd-swipe=""]') !== null`);
	assert.equal(
		await browser.evaluate(
			`[...document.querySelector('${row(GAPS)}').children].every((each) => !each.style.transform)`,
		),
		true,
	);
	await listed();

	// On its way back it is caught where it is, in one task of the page, since the way takes a seventh of a second.
	const [caught, dragged] = await browser.evaluate<readonly number[]>(`(async () => {
		const row = document.querySelector('${row(GAPS)}');
		const send = (type, clientX) => row.dispatchEvent(new PointerEvent(type, {
			bubbles: true, pointerId: 9, pointerType: "touch", isPrimary: true, clientX, clientY: ${y},
		}));
		const x = () => new DOMMatrixReadOnly(getComputedStyle(row.firstElementChild).transform).m41;
		send("pointerdown", 100);
		send("pointermove", 185);
		await new Promise((done) => setTimeout(done, 250));
		send("pointerup", 185);
		while (x() === 75) await new Promise(requestAnimationFrame);
		const caught = x();
		send("pointerdown", 100);
		send("pointermove", 120);
		const dragged = x();
		await new Promise((done) => setTimeout(done, 250));
		send("pointerup", 120);
		return [caught, dragged];
	})()`);
	assert.ok(caught! > 0 && caught! < 75, `caught on its way: ${caught}`);
	assert.ok(Math.abs(dragged! - caught! - 10) < 1, `goes on from ${caught}: ${dragged}`);
	await browser.wait(`document.querySelector('${row(GAPS)} [data-gd-swipe=""]') !== null`);
	await listed();

	// Flicked back from far out and touched again before it is home, it still goes home.
	const far = await browser.evaluate<number>(`(async () => {
		const row = document.querySelector('${row(GAPS)}');
		const send = (type, clientX) => row.dispatchEvent(new PointerEvent(type, {
			bubbles: true, pointerId: 9, pointerType: "touch", isPrimary: true, clientX, clientY: ${y},
		}));
		send("pointerdown", 60);
		send("pointermove", 370);
		await new Promise((done) => setTimeout(done, 150));
		send("pointermove", 370);
		await new Promise((done) => setTimeout(done, 30));
		send("pointermove", 340);
		send("pointerup", 340);
		const far = new DOMMatrixReadOnly(getComputedStyle(row.firstElementChild).transform).m41;
		send("pointerdown", 200);
		send("pointerup", 200);
		return far;
	})()`);
	assert.ok(far > 88, `touched far out: ${far}`);
	await browser.wait(`document.querySelector('${row(GAPS)} [data-gd-swipe=""]') !== null`);
	assert.equal(
		await browser.evaluate("document.querySelector('[data-gd-undo]') === null"),
		true,
		"a touch archives nothing",
	);

	await finger("touchStart", 100, y);
	for (const x of [120, 160, 200, 230]) await finger("touchMove", x, y);
	await there(`${row(GAPS)} [data-gd-swipe="right"][data-acts]`);
	assert.equal(
		await browser.evaluate(
			`Math.round(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('${row(GAPS)} > div')).transform).m41)`,
		),
		120,
		"the words are under the finger",
	);
	await shot("swipe-archive");
	await finger("touchEnd");
	await gone(row(GAPS));
	await says("[data-gd-undo]", GAPS);
	await listed();
	await press("[data-gd-undo] button");
	await there(row(GAPS));

	y = await middle(GAPS);
	await finger("touchStart", 330, y);
	for (const x of [310, 260, 220, 190]) await finger("touchMove", x, y);
	await there(`${row(GAPS)} [data-gd-swipe="left"][data-acts]`);
	await shot("swipe-snooze");
	await finger("touchEnd");
	await gone(row(GAPS));
	await says("[data-gd-undo]", "Snoozed");
	await listed();
	await press("[data-gd-undo] button");
	await there(row(GAPS));

	// What a long press sends on Android, which the browser under test does not make of a touch.
	assert.equal(
		await browser.evaluate(
			`document.querySelector('${row(GAPS)} a').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`,
		),
		false,
		"the link's own menu stays away",
	);
	await there(SHEET);
	await browser.settled(SHEET);
	await says(SHEET, "Archive");
	await browser.back();
	await gone(SHEET);
	await listed();

	// Unfolded: in a card of two columns, and in the sidebar beside the chat.
	await browser.colorScheme("light");
	const name = `[data-gd-session="${opens.sessions[GAPS]}"]`;
	for (const [width, height, list] of [
		[616, 816, `${DRAWER} [data-gd-columns="2"]`],
		[816, 616, "[data-coding-sidebar]"],
	] as const) {
		await browser.size({ ...PHONE, width, height });
		const wide = `${list} ${name}`;
		await browser.settled(wide);
		const box = await browser.box(wide);
		const at = [box.x + 40, box.y + box.height / 2] as const;
		await finger("touchStart", ...at);
		for (const by of [20, 60, 90, 130]) await finger("touchMove", at[0] + by, at[1]);
		await there(`${wide} [data-gd-swipe="right"][data-acts]`);
		await fits();
		await shot(`swipe-${width}`);
		await finger("touchEnd");
		await gone(wide);
		await press("[data-gd-undo] button");
		await there(wide);
	}
	assert.deepEqual(errors(), []);
});

it("goes to the rest of the project from a chat's name", { skip: BROWSER_SKIP }, async () => {
	const { shop } = await world();
	const { browser } = page;
	await open(at(OUTAGES));
	await titled(OUTAGES);
	const menu = "[data-gd-session-menu]";
	const to = (name: string) => `${menu} [data-gd-to-session="${opens.sessions[name]}"]`;
	await press(NAME);
	await browser.settled(menu);
	await there(to(STORAGE));
	assert.equal(await browser.evaluate(`document.querySelector('${to(OUTAGES)}') === null`), true);
	await shot("switcher");
	await press(to(STORAGE));
	await titled(STORAGE);
	await press(NAME);
	await press(`${menu} [data-gd-start-session]`);
	await there(`[data-coding-start-composer="${shop}"]`);
	await browser.size({ ...PHONE, width: 816, height: 616 });
	await browser.evaluate(
		`history.pushState(null, "", ${JSON.stringify(at(OUTAGES))}), dispatchEvent(new PopStateEvent("popstate"))`,
	);
	const name = `button[aria-label^="${OUTAGES}"]`;
	await press(name);
	await there(to(STORAGE));
	await browser.settled(menu);
	await shot("switcher-wide");
	assert.deepEqual(errors(), []);
});

it("opens the next session as the one shown is archived, and Undo comes back", { skip: BROWSER_SKIP }, async () => {
	await world();
	await openHome();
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

it("holds the name and ⋯ in one bar, with the machine and the views behind it", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, start } = await world([GD_UI, ...COMMITS]);
	const session = await start(shop, LONG, "here", [
		callAnswer("bash", { command: "git status --short" }),
		"The gaps show as gaps.",
	]);
	const { browser } = page;
	await open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
	await counted(1);
	await press(VIEWS);
	await says(CARD, hostname());
	await browser.back();
	await gone(SHEET);
	await titled(LONG);
	await assertOneLine(110);
	await shot("5-bar");
	await assertButtonsReached(browser, HEAD, ["[data-gd-views]"]);
	await assertTargets([VIEWS], 21, 44);
	await assertPresses(NAME, "title");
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

	await openCard();
	await says(STEP, "Commit…");
	assert.ok((await browser.box(STEP)).height >= 44);
	await press(STEP);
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
	await counted(1);

	for (const words of ["Terminals", "Files"]) {
		await view(words);
		await says(viewing, words);
	}
	await counted(3);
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
	await counted(2);
	await press(`${SHEET} [data-gd-view-close]`);
	await gone(SHEET);
	await shown("transcript");
	await counted(1);
	for (const words of ["Files", "Terminals"]) await view(words);
	await view("Close all");
	await shown("transcript");
	await counted(1);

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
	await there(VIEWS);
	await there(`${BAR} [data-gd-waiting]`);
	await assertOneLine(100);
	await assertButtonsReached(browser, BAR, ["[data-gd-waiting]", "[data-gd-views]"]);
	await shot("19-narrow");
	await assertTargets([VIEWS], 21, 44);
	// The count ends where the name begins, and Chrome rounds a point 17.5px off its middle into the name.
	await assertTargets([`${BAR} [data-gd-waiting]`], 17);
	await view("Files");
	const height = () => browser.evaluate<number>(`document.querySelector("${BAR}").getBoundingClientRect().height`);
	assert.equal(await height(), 52);
	await turn({ sizes: { interface: { phone: 20 } } });
	await browser.wait(`document.documentElement.style.getPropertyValue("--gd-interface-phone") !== ""`);
	await assertOneLine(80);
	await shot("20-largest");
	await browser.evaluate(`document.documentElement.style.fontSize = "200%"`);
	await browser.wait(`document.querySelector("${BAR}").getBoundingClientRect().height > 60`);
	await there(`${VIEWS} svg`);
	await assertOneLine(70);
	await shot("21-largest-doubled");
	await changes();
	await says('[data-coding-strip-body="side:pi.vcs.changes"]', "store.ts");
	await changes();
	await shown("side:pi.files.pane");
	await browser.evaluate(`document.documentElement.style.fontSize = ""`);
	assert.deepEqual(errors(), []);
});

it("keeps the list behind ⋯ with the last view closed, where none can be added", { skip: BROWSER_SKIP }, async () => {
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
	await gone(`${SHEET} [data-gd-view-close]`);
	await counted(1);
	await there(CARD);
	await browser.back();
	await gone(SHEET);
	await changes();
	await shown("side:pi.vcs.changes");
	await counted(2);
	await new Promise((done) => setTimeout(done, 1000));
	assert.equal(await browser.evaluate(`document.querySelectorAll("${SHEET}").length`), 0, "the list stays closed");
	await press(VIEWS);
	await press(`${SHEET} [data-gd-view-close]`);
	await shown("transcript");
	await gone(SHEET);
	await counted(1);
	assert.deepEqual(errors(), []);
});

it("keeps the composer controls in reach over a phone keyboard", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, start } = await world([
		GD_UI,
		...["orchestrate", "gd-git", "text-generator"].map((name) => join(PLUGINS, name)),
	]);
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
	assert.deepEqual(
		await browser.evaluate(`(() => {
			const field = document.querySelector("${FIELD}");
			const pill = field.querySelector(":scope > :has([data-message])").getBoundingClientRect();
			const mid = (r) => (r.top + r.bottom) / 2;
			const attach = field.querySelector("[data-composer-attach]").getBoundingClientRect();
			const btn = field.querySelector("${stop}");
			const stopBox = btn.getBoundingClientRect();
			const circle = getComputedStyle(btn, "::before");
			const orch = field.querySelector("[data-orchestrate]").getBoundingClientRect();
			return [
				circle.width,
				circle.height,
				circle.paddingLeft,
				circle.paddingRight,
				Math.abs(mid(attach) - mid(pill)) <= 0.5,
				Math.abs(mid(stopBox) - mid(pill)) <= 0.5,
				orch.top - pill.bottom >= 4,
			];
		})()`),
		["36px", "36px", "0px", "0px", true, true, true],
		"attach and the circular stop button stay centred in the pill, clear of the controls below",
	);
	await press(stop);
	await there(send);
	await assertTargets([send]);
	await turn({ sizes: { conversation: { phone: 14 } } });
	await browser.wait(`document.documentElement.style.getPropertyValue("--gd-conversation-phone") !== ""`);
	assert.deepEqual(
		await browser.evaluate(`(() => {
			const field = document.querySelector("${FIELD}");
			const pill = field.querySelector(":scope > :has([data-message])").getBoundingClientRect();
			const mid = (r) => (r.top + r.bottom) / 2;
			const attach = field.querySelector("[data-composer-attach]").getBoundingClientRect();
			const sendBox = field.querySelector("${send}").getBoundingClientRect();
			return [Math.abs(mid(attach) - mid(pill)) <= 0.5, Math.abs(mid(sendBox) - mid(pill)) <= 0.5];
		})()`),
		[true, true],
		"attach and send stay centred at a smaller conversation text size",
	);
	await turn({ sizes: { conversation: { phone: 16 } } });
	await browser.wait(`document.documentElement.style.getPropertyValue("--gd-conversation-phone") === ""`);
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
	await tapInGear(browser, "[data-provider-usage]");
	await there("[data-provider-usage-card]");
	await browser.escape();
	await gone("[data-provider-usage-card]");
	await browser.escape();
	await gone(GEAR);
	await tapInGear(browser, "[data-coding-inbox-entry]");
	await browser.wait("location.pathname.includes('~inbox') || location.href.includes('inbox')");
	await openDrawer();
	await tapInGear(browser, "[data-coding-pi-settings]");
	await gone(DRAWER);
	await openDrawer();
	await tapInGear(browser, "[data-account]");
	await browser.wait("location.search.includes('modal=')");
	await open(at(OUTAGES));
	await openDrawer();
	await newSession();
	await there("[data-coding-start-composer]");
	await openDrawer();
	await press(`${DRAWER} [data-gd-rail-more]`);
	await browser.settled(GEAR);
	await assertFingers(GEAR);
	await assertPresses(`${GEAR} [data-gd-new][aria-current]`, "new-current");
	await press(`${GEAR} [data-coding-pi-mark]`);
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
	const own = await page.browser.box(DRAWER);
	assert.ok(own.width < PHONE.width * 0.86, `Pi Roam's own drawer: ${own.width}`);
	assert.equal(
		await page.browser.evaluate(`(() => {
			const drawer = document.querySelector("${DRAWER}");
			const probe = drawer.appendChild(document.createElement("i"));
			probe.style.color = "var(--gd-line)";
			const line = getComputedStyle(probe).color;
			probe.remove();
			return getComputedStyle(drawer).borderRightColor === line;
		})()`),
		true,
		"its edge is gd-ui's line",
	);
	await there(`${DRAWER} [data-coding-new]`);
	await gone("[data-gd-rail-top]");
	await turn({ sidebar: true, things: true, archive: true, newMenu: true });
	await there("[data-gd-rail-top]");
	await there(`${DRAWER} [data-command-menu-button]`);
	await assertFingers(DRAWER);
	await shot("9-extras");
	await press(`${DRAWER} [data-gd-rail-more]`);
	await there(`${GEAR} [data-coding-inbox-entry]`);
	await press(`${GEAR} [data-coding-things-switch]`);
	await press(`${DRAWER} [data-gd-rail-more]`);
	await there(`${GEAR} [data-coding-things-switch="content"]`);
	await browser.escape();
	await gone(GEAR);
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
	await openHome();
	await closeList();
	await there("[data-coding-start-composer]");
	await page.browser.swipe(90, 500, 370, 505);
	await page.browser.wait(`document.querySelector('${DRAWER}')?.getBoundingClientRect().left === 0`);
	await gone(`${DRAWER} [data-gd-session]`);
	await assertFingers(DRAWER);
	await shot("10-new-pi");
	assert.deepEqual(errors(), []);
});

it(
	"lists many projects, and folds one at the first press, which then counts what asks",
	{ skip: BROWSER_SKIP },
	async () => {
		const { notes, project, start } = await world();
		for (let each = 1; each <= 24; each += 1) await project(`Station ${each} of the northern coast and its islands`);
		const options = [{ label: "Keep" }, { label: "Delete" }];
		const asking = callAnswer("ask_user_question", {
			context: "Stuck.",
			questions: [{ question: "Keep?", options }],
		});
		for (let each = 1; each <= 5; each += 1) await start(notes, `Station ${each}`, "here", [asking]);
		const { browser } = page;
		await openHome();
		await closeList();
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
		const fold = head.querySelector("[data-gd-fold]");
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
		await page.browser.wait(`document.querySelector('${place} [data-gd-needs="5"]') !== null`);
		await shot("12-many");
		await assertButtonsReached(page.browser, place, ["[data-gd-fold]", "[data-gd-new-in]"]);
		await assertFingers(DRAWER);
		await page.browser.evaluate(
			`document.querySelector("[data-coding-drawer] [data-coding-rail-scroll]").scrollTop = 1e6`,
		);
		await shot("13-many-end");
		assert.deepEqual(errors(), []);
	},
);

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
		await there(VIEWS);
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
	const { shop } = await world(
		[GD_UI, ...["orchestrate", "gd-git", "text-generator"].map((name) => join(PLUGINS, name))],
		320,
	);
	const { browser } = page;
	await open(at(GAPS));
	await there(`${FIELD} [data-orchestrate]`);
	await press(VIEWS);
	await browser.settled(SHEET);
	// A name no phone has room for gives way to the row's own words.
	const lengthen = (selector: string) =>
		browser.evaluate(
			`{ const names = document.createTreeWalker(document.querySelector('${selector}'), NodeFilter.SHOW_TEXT); while (names.nextNode()) if (names.currentNode.data === ${JSON.stringify(hostname())}) names.currentNode.data = "gabriels-workstation-in-the-attic"; }`,
		);
	await lengthen(CARD);
	await assertButtonsReached(browser, SHEET, ["[data-gd-card]"]);
	await fits();
	await browser.back();
	await gone(SHEET);
	await assertButtonsReached(browser, FIELD, ["[data-orchestrate]", "[data-composer-send]", "[data-composer-attach]"]);
	await assertFingers(FIELD);
	await fits();
	await shot("16-run-on");

	await openCard();
	await press(`${BODY} [data-gd-section="machine"] [data-gd-section-toggle]`);
	await says("[data-gd-run-on-machine]", DESK);
	await browser.wait("document.getAnimations().every(({ effect }) => effect.getTiming().iterations === Infinity)");
	await assertFingers(BODY);
	await fits();
	await shot("17-run-on-card");
	await press(`${BODY} [data-gd-run-on-machine]`);
	// The card stays, with the new place on its line.
	await says(`${BODY} [data-gd-section="machine"]`, DESK);
	await browser.back();
	await gone(BODY);
	await press(VIEWS);
	await says(CARD, DESK);
	await browser.back();
	await gone(SHEET);
	await openDrawer();
	await browser.wait(`document.querySelector('${row(GAPS)} [data-gd-machine]')?.ariaLabel === "On ${DESK}"`);

	await longPress(browser, `${DRAWER} [data-gd-project="${shop}"] [data-coding-item-of=place] [data-coding-row]`);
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

	await page.browser.size(DESKTOP);
	await page.browser.wait(`document.querySelector('[data-coding-app="desktop"] ${MESSAGE}') !== null`);
	assert.equal(await px(MESSAGE), 15, "a computer keeps its size");
	await page.browser.size(PHONE);

	await openGdUi(page, pi, press);
	await press(`${row("conversation")} [data-gd-reset]`);
	await value("conversation", "16 px");
	await page.browser.wait(`document.documentElement.style.getPropertyValue("--gd-conversation-phone") === ""`);
	assert.equal((await read()).message, 16);
	assert.deepEqual(errors(), []);
});

const FOLD = { ...PHONE, width: 616, height: 816 };
const FLAT = { ...PHONE, width: 816, height: 616 };
const HEAD_BUTTONS = ["[data-gd-fold]", "[data-gd-new-in]"];

it("keeps each project in its column on an unfolded phone", { skip: BROWSER_SKIP }, async () => {
	const { notes, shop, project, start } = await world([GD_UI], 416);
	const { browser } = page;
	const heading = (id: string) => `${DRAWER} [data-gd-project="${id}"] [data-gd-sticks]`;
	const columns = () =>
		browser.evaluate<Record<string, number>>(
			`Object.fromEntries([...document.querySelectorAll('${DRAWER} [data-gd-project]')].map((each) => [each.dataset.gdProject, Math.round(each.getBoundingClientRect().left)]))`,
		);
	const hestia = await project("hestia");
	for (const name of ["Tune the pump schedule", "Name every valve", "Show gaps"])
		await start(hestia, name, "here", ["Done."]);
	const registro = await project("registro");
	await start(registro, "Export receipts as CSV", "here", ["Done."]);
	await openHome();
	await there(heading(registro));
	assert.equal(new Set(Object.values(await columns())).size, 1, "one column on a folded phone");
	// While a page that just opened fills, its columns still follow.
	await browser.evaluate("new Promise((done) => setTimeout(done, 1600))");

	await browser.size(FOLD);
	await browser.wait(`document.querySelector('${DRAWER} [data-gd-columns="2"]') !== null`);
	const placed = await columns();
	assert.deepEqual(
		[...new Set(Object.values(placed))].sort((a, b) => a - b),
		[12, 314],
	);
	for (const id of [notes, shop, hestia, registro]) await assertButtonsReached(browser, heading(id), HEAD_BUTTONS);
	await assertFingers(`${DRAWER} [data-gd-sessions]`);
	await fits();
	await shot("20-columns");

	// The tallest gives its column up, and still nothing crosses.
	await press(`${heading(shop)} [data-gd-fold]`);
	await gone(row(STORAGE));
	assert.deepEqual(await columns(), placed);
	await start(registro, "Fix duplicate receipts", "here", ["Done."]);
	await says(`${DRAWER} [data-gd-project="${registro}"]`, "Fix duplicate receipts");
	assert.deepEqual(await columns(), placed);
	await press(`${heading(shop)} [data-gd-fold]`);
	await there(row(STORAGE));
	assert.deepEqual(await columns(), placed);

	await browser.size({ ...FOLD, height: 320 });
	await browser.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))");
	const [stuck, under] = await browser.evaluate<readonly number[]>(`(() => {
		const box = (selector) => document.querySelector(selector).getBoundingClientRect();
		const scroller = document.querySelector("${DRAWER} [data-coding-rail-scroll]");
		const actions = "${DRAWER} [data-coding-rail-actions]";
		scroller.scrollTop += box('${DRAWER} [data-gd-project="${shop}"]').top - box(actions).bottom + 60;
		return [box('${heading(shop)}').top, box(actions).bottom].map(Math.round);
	})()`);
	assert.ok(Math.abs(stuck! - under!) <= 1, `the heading stays at ${under}: ${stuck}`);

	await turn({ activity: false });
	await browser.wait(`document.querySelector('${DRAWER} [data-gd-columns="2"]') === null`);
	assert.deepEqual(errors(), []);
});

it("shows a finger the phone's list beside the chat, and a mouse the computer's", { skip: BROWSER_SKIP }, async () => {
	const { shop, notes } = await world();
	const { browser } = page;
	const SIDEBAR = "[data-coding-sidebar]";
	const heading = (id: string) => `${SIDEBAR} [data-gd-project="${id}"] [data-gd-sticks]`;
	const wide = () =>
		browser.evaluate<number>(`Math.round(document.querySelector("${SIDEBAR}").getBoundingClientRect().width)`);
	const touched = (is: boolean) => browser.wait(`document.documentElement.hasAttribute("data-gd-touch") === ${is}`);
	await browser.size(FLAT);
	await page.open(at(OUTAGES));
	await there(heading(shop));
	await touched(true);
	assert.equal(await wide(), 320);
	await says(SIDEBAR, "Sessions");
	for (const id of [shop, notes]) {
		await assertButtonsReached(browser, heading(id), HEAD_BUTTONS);
		assert.equal(await browser.evaluate(`document.querySelector('${heading(id)}').offsetHeight`), 52);
	}
	await assertTargets(
		["[data-gd-rail-more]", "[data-command-menu-button]"].map((each) => `${SIDEBAR} ${each}`),
		17.5,
		40,
	);
	const session = `${SIDEBAR} [data-gd-session="${opens.sessions[OUTAGES]}"]`;
	await there(`${session} [aria-current="page"]`);
	await assertFingers(`${SIDEBAR} [data-gd-sessions]`);
	assert.deepEqual(
		await browser.evaluate(`(() => {
			const small = [...document.querySelectorAll("[data-pane-id] button, main button, [data-composer] button")].filter((each) =>
				each.checkVisibility() && each.closest("[data-transcript], [data-coding-sidebar]") === null && each.closest("[data-composer], [data-top-band]") !== null && each.offsetHeight < 40);
			return small.map((each) => each.ariaLabel || each.textContent);
		})()`),
		[],
	);
	assert.equal(
		await browser.evaluate(
			`parseFloat(getComputedStyle(document.querySelector("${FIELD} [data-message]")).fontSize) >= 16`,
		),
		true,
	);
	await fits();
	await shot("21-beside");
	await turn({ sizes: { interface: { phone: 14 }, conversation: { phone: 14 } } });
	await browser.wait(`document.documentElement.style.getPropertyValue("--gd-interface-phone") !== ""`);
	await fits();
	await assertFingers(`${SIDEBAR} [data-gd-sessions]`);
	await shot("21-beside-small");

	await browser.evaluate(`document.querySelector("[data-coding-splitter]").focus()`);
	await browser.call("Input.dispatchKeyEvent", {
		type: "keyDown",
		key: "ArrowRight",
		code: "ArrowRight",
		windowsVirtualKeyCode: 39,
	});
	await browser.wait(`document.querySelector("${SIDEBAR}").getBoundingClientRect().width > 321`);
	const set = await wide();
	await tapInGear(browser, "[data-coding-rail-collapse]");
	await browser.wait(`document.querySelector("${SIDEBAR}").getBoundingClientRect().width < 100`);
	await press(`${SIDEBAR} [data-coding-rail-collapse][aria-expanded=false]`);
	await browser.wait(`Math.round(document.querySelector("${SIDEBAR}").getBoundingClientRect().width) === ${set}`);

	await browser.size({ ...FLAT, phone: false });
	await touched(false);
	await browser.wait(
		`document.querySelector('${heading(shop)}') === null || document.querySelector('${heading(shop)}').offsetHeight < 52`,
	);
	assert.notEqual(await wide(), 320);
	await shot("22-beside-mouse");
	await browser.size(FLAT);
	await touched(true);
	await turn({ activity: false });
	await touched(false);
	assert.deepEqual(errors(), []);
});
