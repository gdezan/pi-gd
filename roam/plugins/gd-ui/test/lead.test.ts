// A project that another plugin leads, over the shop with a stand-in for that plugin (`test/lead`).
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, ThingsList, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { BROWSER_SKIP, DESKTOP, PHONE, SHOTS, within } from "@earendil-works/pi-roam/v1/testing";
import { Desk } from "../../../test/desk/contract.ts";
import type { Leads } from "../../../test/lead/web.tsx";
import { assertButtonsReached, press, tap } from "../../../test/pointer.ts";
import { CERTIFICATES, EXPORT, GAPS, OUTAGES, openShop, type Shop, STORAGE } from "../../../test/shop.ts";

let opens: Shop;
afterEach(() => opens?.close());

const LIST = "[data-gd-sessions]";
const CALLS = { label: "Chief in shop: 2 for you", waiting: 2 } as const;
const QUIET = { label: "Chief: not used yet", waiting: 0 } as const;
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
const names = (within: string, row = "[data-gd-session]") =>
	browser().evaluate<readonly string[]>(
		`[...document.querySelectorAll(${JSON.stringify(`${within} ${row} [data-coding-row-name]`)})].map((each) => each.textContent)`,
	);
const away = () => browser().call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 900, y: 400 });
const lead = (leads: Leads) =>
	browser().evaluate(`window.lead = ${JSON.stringify(leads)}; dispatchEvent(new Event("lead"))`);

/** A heading is one line, and says nothing of the lead beside the name and the machines. */
async function readsOnlyNames(shop: string, notes: string) {
	for (const place of [shop, notes]) {
		const { name, words, height, line } = await browser().evaluate<Record<string, string & number>>(`(() => {
			const head = document.querySelector('${head(place)}');
			const of = (selector) => head.querySelector(selector)?.textContent ?? "";
			return {
				name: of("[data-coding-row-name]") + of("[data-gd-hosts]") + of("[data-gd-shared]"),
				words: head.textContent,
				height: head.offsetHeight,
				line: parseFloat(getComputedStyle(head).minHeight),
			};
		})()`);
		assert.equal(words, name);
		assert.ok(height! <= line! + 1, `${height} high, for a line of ${line}`);
	}
}

/** Aim before hover reveals the actions. Never follow the badge if it moves. */
async function clickRestingBadge(row: string, capture = false) {
	const badge = `${row} [data-gd-hosts]`;
	const popup = "[data-gd-host-names]";
	await away();
	await browser().settled(badge);
	const rest = await browser().box(badge);
	const at = { x: rest.x + rest.width / 2, y: rest.y + rest.height / 2 };
	await browser().call("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
	await browser().settled(row);
	const hover = await browser().box(badge);
	if (capture) await shot("hosts-hover");
	const hit = await browser().evaluate(`document.elementFromPoint(${at.x}, ${at.y}).closest("button")?.ariaLabel`);
	for (const type of ["mousePressed", "mouseReleased"]) {
		await browser().call("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
	}
	assert.deepEqual(hover, rest, `at ${at.x}, ${at.y} the pointer hit ${hit}`);
	await browser().settled(popup);
	if (capture) await shot("hosts-click");
	assert.equal(await browser().evaluate(`document.querySelector('${popup}').ariaLabel`), hit);
	assert.equal(await count("[data-gd-undo]"), 0);
	const host = await text(`${popup} bdi`);
	await browser().escape();
	await gone(popup);
	return host;
}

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
	await has(`${head(notes)} [data-gd-lead-fold]`);
	await readsOnlyNames(shop, notes);
	await shot("1-rest");
	await browser().colorScheme("light");
	await browser().settled(LIST);
	await shot("1-rest-light");
	await browser().colorScheme("dark");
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

it("branches a lead's threads above ordinary sessions", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions } = await world();
	const threads = { [sessions[GAPS]!]: "Running its browser tests", [sessions[CERTIFICATES]!]: "Checking dates" };
	const hidden = [sessions[STORAGE]!];
	await opens.page.open(at(OUTAGES));
	await has("[data-gd-need-you]");
	await has("[data-gd-pinned]");
	await lead({ [shop]: null });
	await browser().wait(`document.querySelectorAll('${project(shop)} [data-gd-session]').length === 0`);
	await lead({ [shop]: { ...CALLS, hidden, threads } });
	await has(session(OUTAGES));
	assert.deepEqual((await names(project(shop), "[data-gd-thread]")).toSorted(), [CERTIFICATES, GAPS]);
	assert.deepEqual((await names(project(shop))).slice(2), [OUTAGES]);
	assert.equal(await count("[data-gd-need-you], [data-gd-pinned]"), 0);
	await press(browser(), head(shop), "[data-gd-lead-fold]");
	await gone(session(OUTAGES));
	await gone(session(GAPS));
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

	await browser().click(`${session(GAPS)} [data-coding-row]`);
	await has(`${session(GAPS)} [data-active]`);
	assert.equal(await count(`${session(GAPS)}[data-gd-thread]`), 1);
	await away();
	await shot("2-thread");
	const right = async (selector: string) => {
		const { x, width } = await browser().box(selector);
		return x + width;
	};
	// A thread's name ends where any other session's does.
	assert.ok(
		Math.abs(
			(await right(`${session(GAPS)} [data-gd-hosts]`)) - (await right(`${session(OUTAGES)} [data-gd-hosts]`)),
		) <= 1,
	);
	await clickRestingBadge(session(GAPS));
	await assertButtonsReached(browser(), session(GAPS), ["[data-gd-hosts]", "[data-gd-archive]", "[data-coding-more]"]);

	// The header's way to the lead, from the thread and from any other session of the project.
	await browser().click("[data-gd-lead-crumb]");
	await atLead();
	await has(session(GAPS));
	await browser().click(`${session(OUTAGES)} [data-coding-row]`);
	await has("[data-gd-lead-crumb]");
	assert.equal(await text("[data-gd-lead-crumb]"), "shop2");
	assert.deepEqual(browser().errors, []);
});

it("leads to a project's lead on a phone", { skip: BROWSER_SKIP }, async () => {
	const { shop, notes, sessions } = await world(PHONE);
	const threads = { [sessions[GAPS]!]: "Running its browser tests", [sessions[CERTIFICATES]!]: "Checking dates" };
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
	await has(`${head(shop)} [data-gd-lead-fold]`);
	await browser().settled("[data-coding-drawer]");
	await readsOnlyNames(shop, notes);
	const buttons = ["[data-gd-new-in]", "[data-gd-lead-fold]", "[data-coding-more]"];
	await assertButtonsReached(browser(), head(shop), [...buttons, "[data-gd-shared]"]);
	await assertButtonsReached(browser(), head(notes), buttons);
	await assertButtonsReached(browser(), session(GAPS), ["[data-coding-more]"]);
	const height = (name: string) =>
		browser().evaluate<number>(`document.querySelector('${session(name)}').offsetHeight`);
	assert.ok((await height(GAPS)) < (await height(OUTAGES)));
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

	await touch("[data-coding-rail-open]");
	await touch(`${session(GAPS)} [data-coding-row]`);
	await has("[data-gd-lead-back]");
	assert.equal(await count("[data-gd-lead-button]"), 0);
	await shot("3-thread");
	await touch("[data-gd-lead-back]");
	await atLead();

	await browser().size({ width: 820, height: 1180, phone: true });
	await has(`${head(shop)} [data-gd-shared]`);
	await assertButtonsReached(browser(), head(shop), [...buttons, "[data-gd-shared]"]);
	await assertButtonsReached(browser(), head(notes), buttons);
	await assertButtonsReached(browser(), session(GAPS), ["[data-coding-more]"]);
	await shot("4-tablet");
	assert.deepEqual(browser().errors, []);
});

it("distinguishes similar machine names beside projects and sessions", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, notes, page } = await world();
	await (await page.server.client(page.as, context)).root(async (ctx) => {
		const rename = withTicks(await ctx.get(Workspace, { workspace: pi }), "rename")!;
		for (const [kind, name] of [
			[ThisDevice.name, "atlas-east"],
			[Desk.name, "atlas-edge"],
		] as const) {
			const { list } = await ctx.get(ThingsList, { workspace: pi, kind, from: "" });
			const [row] = (await until(list, ({ rows }) => rows.length > 0, within(name, ctx)))!.rows;
			await rename.renameThing({ thing: row!.thing, name }, ctx);
		}
	}, context);
	await browser().call("Page.addScriptToEvaluateOnNewDocument", {
		source: `window.lead = ${JSON.stringify({ [shop]: CALLS, [notes]: QUIET })}`,
	});
	for (const [screen, size] of [
		["desktop", DESKTOP],
		["phone", PHONE],
	] as const) {
		await browser().size(size);
		await opens.page.open(at(OUTAGES));
		await has("[data-transcript-answer]");
		if (screen === "phone") {
			await tap(browser(), "[data-coding-rail-open]");
			await browser().settled("[data-coding-drawer]");
		}
		await has(`${head(shop)} [data-gd-shared]`);
		await browser().settled(LIST);
		await away();
		await readsOnlyNames(shop, notes);
		await shot(`hosts-${screen}`);
		const badge = "[data-gd-hosts]";
		const names = "[data-gd-host-names]";
		const both = `${head(shop)} ${badge}`;
		const home = `${head(notes)} ${badge}`;
		assert.equal(await text(home), "ae1");
		assert.equal(await text(both), "ae1ae2");
		assert.equal(await text(`${session(EXPORT)} ${badge}`), "ae1");
		assert.equal(await text(`${session(STORAGE)} ${badge}`), "ae2");
		assert.equal(
			await browser().evaluate(`document.querySelector('${both}').ariaLabel`),
			"On atlas-east, atlas-edge",
		);
		const url = await browser().evaluate("location.href");
		if (screen === "phone") await tap(browser(), both);
		else {
			assert.equal(await clickRestingBadge(session(EXPORT), true), "atlas-east");
			assert.equal(await clickRestingBadge(session(CERTIFICATES)), "atlas-east");
			assert.equal(await clickRestingBadge(session(STORAGE)), "atlas-edge");
			assert.equal(await clickRestingBadge(head(notes)), "atlas-east");
			await browser().evaluate(`document.querySelector('${both}').focus()`);
			await browser().enter();
		}
		await browser().settled(names);
		assert.match((await text(names))!, /ae1 atlas-east.*ae2 atlas-edge/);
		await shot(`hosts-${screen}-names`);
		await browser().escape();
		await gone(names);
		assert.equal(await browser().evaluate("location.href"), url);
		const buttons = [badge, "[data-gd-new-in]", "[data-gd-lead-fold]", "[data-coding-more]"];
		await assertButtonsReached(browser(), head(shop), [...buttons, "[data-gd-shared]"]);
		await assertButtonsReached(browser(), head(notes), buttons);
		await assertButtonsReached(browser(), session(EXPORT), [
			badge,
			"[data-coding-more]",
			...(screen === "phone" ? [] : ["[data-gd-archive]", "[data-gd-snooze]"]),
		]);
		await shot(`hosts-${screen}-actions`);
		const target = `${session(EXPORT)} [data-coding-row]`;
		if (screen === "phone") await tap(browser(), target);
		else await browser().click(target);
		await browser().wait(`location.pathname.includes('${opens.sessions[EXPORT]}')`);
	}
	assert.deepEqual(browser().errors, []);
});
