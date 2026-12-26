// Sessions a plugin nests under another one in the sidebar (`SessionTreeHooks`).
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BROWSER_SKIP, DESKTOP, PHONE, SHOTS, type Viewport } from "@earendil-works/pi-roam/v1/testing";
import type { Family } from "../../../test/family/web.tsx";
import { assertButtonsReached, hover, tap } from "../../../test/pointer.ts";
import { GAPS, OUTAGES, openShop, QUESTION, type Shop, STORAGE } from "../../../test/shop.ts";
import type { TreeChild } from "../contract.web.ts";

let opens: Shop | undefined;
afterEach(() => opens?.close());

const WORKING = "Rebuild the index of every sensor at every tide station";
const DONE = "Remove the old importer";
const LIST = "[data-gd-sessions]";

/** The shop with `GAPS` leading four sessions, and `at` on the screen. */
async function family(viewport: Viewport, at: string) {
	const plugins = [join(import.meta.dirname, ".."), join(import.meta.dirname, "../../../test/family")];
	opens = await openShop(plugins, viewport);
	const { page, pi, shop, start } = opens;
	const { browser } = page;
	const sessions: Record<string, string> = {
		...opens.sessions,
		[WORKING]: await start(shop, WORKING, "here", ["Rebuilt."]),
		[DONE]: await start(shop, DONE, "here", ["Removed."]),
	};
	const parent = sessions[GAPS]!;
	const under = (state: TreeChild["state"], more: Partial<TreeChild> = {}) =>
		({ parent, state, noSnooze: true, ...more }) as TreeChild;
	const told: Family = {
		parents: {
			[parent]: {
				subtitle: "3 open threads",
				foldedFact: "1 needs you",
				warm: true,
				noSnooze: true,
				blockArchive: "3 threads still open",
			},
		},
		children: {
			[sessions[WORKING]!]: under("working", { detail: "2 subagents at work" }),
			[sessions[DONE]!]: under("resolved"),
			[sessions[STORAGE]!]: under("needs", { detail: QUESTION, warm: true }),
			[sessions[OUTAGES]!]: under("ready", { detail: "Ready for review" }),
		},
	};
	await browser.call("Page.addScriptToEvaluateOnNewDocument", { source: `window.family = ${JSON.stringify(told)};` });
	const row = (name: string) => `${LIST} [data-gd-session="${sessions[name]}"]`;
	const names = (selector: string) =>
		browser.evaluate<readonly string[]>(
			`[...document.querySelectorAll(${JSON.stringify(`${selector} [data-coding-row-name]`)})].map((name) => name.textContent)`,
		);
	const shows = (selector: string, is = true) =>
		browser.wait(`(document.querySelector(${JSON.stringify(selector)}) !== null) === ${is}`);
	const shot = (name: string) => browser.screenshot(join(SHOTS, `gd-ui-tree-${name}.png`));
	const kids = `${LIST} [data-gd-tree-children="${parent}"]`;
	const fold = `${row(GAPS)} [data-gd-tree-fold]`;
	await page.open(`/w/${pi}/${shop}/${sessions[at]}?app=pi.coding.app`);
	return { browser, told, shop, row, names, shows, shot, kids, fold, shelf: `${kids} [data-gd-shelf] button` };
}

it("nests sessions under their parent, and folds them but the open one", { skip: BROWSER_SKIP }, async () => {
	const { browser, told, shop, row, names, shows, shot, kids, fold, shelf } = await family(DESKTOP, OUTAGES);
	const line = `${row(GAPS)} [data-gd-tree-line]`;
	const says = (selector: string) =>
		browser.evaluate<string>(`document.querySelector(${JSON.stringify(selector)}).textContent`);
	await shows(kids);
	assert.deepEqual(await names(kids), [STORAGE, OUTAGES, WORKING]);
	const left = (name: string) =>
		browser.evaluate<number>(`document.querySelector(${JSON.stringify(row(name))}).getBoundingClientRect().left`);
	assert.equal((await left(STORAGE)) - (await left(GAPS)), 23, "children stand in from their parent");
	assert.equal(await says(line), "3 open threads");
	assert.equal(await says(shelf), "1 resolved");
	await browser.settled(row(GAPS));
	await assertButtonsReached(browser, row(GAPS), ["[data-gd-tree-fold]", "[data-gd-archive]", "[data-coding-more]"]);
	await shot("parent");
	for (const name of [STORAGE, OUTAGES, WORKING])
		await assertButtonsReached(browser, row(name), ["[data-gd-archive]", "[data-coding-more]"]);
	await shows(`${LIST} [data-gd-project="${shop}"] [data-gd-snooze]`, false);

	await browser.click(shelf);
	await shows(row(DONE));
	await browser.settled(row(DONE));
	await assertButtonsReached(browser, row(DONE), ["[data-gd-archive]", "[data-coding-more]"]);
	await shot("resolved");
	await browser.colorScheme("light");
	await shot("light");
	await browser.colorScheme("dark");

	await hover(browser, row(GAPS));
	await browser.click(`${row(GAPS)} [data-gd-archive]`);
	await browser.click(`${row(GAPS)} [data-coding-more]`);
	await browser.settled("[role=menuitem]");
	const archive = '[data-coding-action="pi.coding.archive"]';
	assert.equal(await says(archive), "Can’t archive: 3 threads still open");
	await browser.click(archive);
	await shows("[role=menuitem]", false);
	await shows("[data-gd-undo]", false);
	await shows(row(GAPS));

	await browser.click(fold);
	await shows(row(STORAGE), false);
	assert.deepEqual(await names(kids), [OUTAGES], "the open session stays in sight");
	assert.equal(await says(line), "1 needs you");
	await assertButtonsReached(browser, row(GAPS), ["[data-gd-tree-fold]", "[data-gd-archive]", "[data-coding-more]"]);
	await shot("folded");
	await browser.call("Page.reload");
	await shows(line);
	assert.equal(await says(line), "1 needs you", "a fold is kept");

	const withoutParent = { ...told, children: Object.fromEntries(Object.entries(told.children).slice(0, 1)) };
	const orphan = Object.values(withoutParent.children).map((child) => ({ ...child, parent: "elsewhere" }))[0];
	const orphans = { parents: {}, children: { [Object.keys(withoutParent.children)[0]!]: orphan } };
	await browser.evaluate(`window.family = ${JSON.stringify(orphans)}; dispatchEvent(new Event("family"))`);
	await shows(kids, false);
	await shows("[data-gd-tree-parent], [data-gd-tree-child]", false);
	assert.equal((await names(`${LIST} [data-gd-project="${shop}"] [data-gd-session]`)).length, 5);
	assert.deepEqual(browser.errors, []);
});

it("folds and opens a tree with a finger", { skip: BROWSER_SKIP }, async () => {
	const { browser, row, names, shows, shot, kids, fold, shelf } = await family(PHONE, STORAGE);
	await tap(browser, "[data-title-bar] [data-coding-drawer-trigger], [data-title-bar] button");
	await shows(kids);
	await tap(browser, shelf);
	await shows(row(DONE));
	await browser.settled(row(DONE));
	await shot("phone");
	await assertButtonsReached(browser, row(GAPS), ["[data-gd-tree-fold]", "[data-coding-more]"]);
	for (const name of [STORAGE, WORKING, DONE]) await assertButtonsReached(browser, row(name), ["[data-coding-more]"]);
	await tap(browser, fold);
	await shows(row(WORKING), false);
	assert.deepEqual(await names(kids), [STORAGE]);
	await tap(browser, fold);
	await shows(row(WORKING));
	assert.deepEqual(browser.errors, []);
});

it("keeps a tree's buttons in reach on a tablet", { skip: BROWSER_SKIP }, async () => {
	const { browser, row, shows, shot, kids } = await family({ ...PHONE, width: 1024, height: 768 }, GAPS);
	await shows(kids);
	await browser.settled(row(GAPS));
	await shot("tablet");
	await assertButtonsReached(browser, row(GAPS), ["[data-gd-tree-fold]", "[data-coding-more]"]);
	for (const name of [STORAGE, WORKING]) await assertButtonsReached(browser, row(name), ["[data-coding-more]"]);
	assert.deepEqual(browser.errors, []);
});
