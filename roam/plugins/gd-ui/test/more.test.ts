// The ⋯ at the end of a session's bar on a phone, and the list it opens.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { GAPS, openShop, type Shop } from "../../../test/shop.ts";

const HERE = import.meta.dirname;
const TESTS = join(HERE, "..", "..", "..", "test");
const PLUGINS = [join(HERE, ".."), join(TESTS, "lead"), join(TESTS, "header")];
const MORE = "[data-gd-phone-head] [data-gd-views]";
const DOT = `${MORE} [data-gd-views-new]`;
const SHEET = "[data-gd-views-sheet]";
const CLOSE = `${SHEET} [data-gd-views-dismiss]`;
const THING = `${SHEET} [data-coding-add-thing]`;
const NOTE = `${SHEET} [data-gd-lead-button]`;
const CARD = `${SHEET} [data-gd-card]`;
const FILES = `${SHEET} [data-coding-add-item="pi.files.pane"]`;
const SHOWN = "[data-gd-phone-head] [data-gd-view-shown]";
/** Longer than any phone is wide, with a word that has no place to break. */
const LAYOUTS = "Pi on the Fold: three phone layouts for tide-station-readings-over-an-unreliable-uplink";

/** The buttons of each row, with a file that isn't kept and Files open, and a view that is new. */
const ROWS = [
	"gdViewsDismiss",
	"gdView",
	"gdView+gdViewKeep+gdViewClose",
	"gdView+gdViewClose",
	"codingAddThing",
	"gdViewsCloseAll",
	"codingAddItem",
	"codingAddItem",
	"codingAddNew",
	"gdLeadButton",
	"gdCard",
	"headerAction",
];

let opens: Shop;
afterEach(() => opens?.close());
const browser = () => opens.page.browser;
const press = (selector: string) => tap(browser(), selector);
const q = JSON.stringify;
const has = (selector: string) => browser().wait(`document.querySelector(${q(selector)}) !== null`);
const gone = (selector: string) => browser().wait(`document.querySelector(${q(selector)}) === null`);
const count = (selector: string) => browser().evaluate<number>(`document.querySelectorAll(${q(selector)}).length`);
const focused = (selector: string) => browser().wait(`document.activeElement?.matches(${q(selector)})`);
const shot = (name: string) => browser().screenshot(join(SHOTS, `gd-ui-more-${name}.png`));
const errors = () => browser().errors.filter((each) => !each.startsWith("chord page: Object { kind: host"));

/** A session with a widget its agent made and the person has not opened. */
async function world(): Promise<void> {
	opens = await openShop(PLUGINS, PHONE);
	const { page, pi, shop, sessions } = opens;
	const by = { kind: "person", person: page.as.person } as const;
	const input = { html: "<h2>Three phone layouts</h2>" };
	await page.server.host.root(async (ctx) => {
		const args = { workspace: sessions[GAPS]!, name: LAYOUTS, input, by } as const;
		await makeThing(await ctx.get(Things, {}), WidgetKind, args, ctx);
	}, context);
	await browser().call("Page.addScriptToEvaluateOnNewDocument", {
		source: `window.lead = ${q({ [shop]: { label: "Lead in shop: 2 for you", waiting: 2 } })}`,
	});
	await page.open(`/w/${pi}/${shop}/${sessions[GAPS]}?app=pi.coding.app`);
	await has(DOT);
}
async function openMore(): Promise<void> {
	await press(MORE);
	await browser().settled(SHEET);
}

/**
 * Every row of the open list, each in view when it is checked: all of its buttons show, can be pressed and stand clear
 * of its words. Answers what buttons each has.
 */
async function assertRowsReached(): Promise<readonly string[]> {
	const rows = await browser().evaluate<readonly { readonly kinds: string; readonly buttons: number }[]>(`(() => {
		const sheet = document.querySelector("${SHEET}");
		return [document.querySelector("${CLOSE}").parentElement, ...sheet.querySelectorAll("section li")].map((row, at) => {
			row.dataset.probed = at;
			const buttons = [...row.querySelectorAll("button, a")];
			const kind = ({ dataset }) => Object.keys(dataset).find((key) => key !== "probedButton");
			const kinds = buttons.map(kind).join("+");
			buttons.forEach((button, each) => (button.dataset.probedButton = each));
			return { kinds, buttons: buttons.length };
		});
	})()`);
	for (const [at, { buttons }] of rows.entries()) {
		assert.ok(buttons > 0, `row ${at} has a button`);
		const all = Array.from({ length: buttons }, (_, each) => `[data-probed-button="${each}"]`);
		await assertButtonsReached(browser(), `${SHEET} [data-probed="${at}"]`, all);
	}
	return rows.map(({ kinds }) => kinds);
}

it(
	"keeps every action of a phone's bar behind one ⋯, and its dot until the new view opens",
	{
		skip: BROWSER_SKIP,
	},
	async () => {
		await world();
		const said = () =>
			browser().evaluate<readonly unknown[]>(`(() => {
			const more = document.querySelector(${q(MORE)});
			return [more.ariaLabel, more.getAttribute("aria-description"), more.textContent];
		})()`);
		assert.deepEqual(await said(), ["More", "1 open, 1 new", ""]);
		assert.equal(await count("[data-gd-phone-head] :is(button, a)"), 2, "the name and ⋯");
		await shot("closed-new");

		await openMore();
		const rows = await browser().evaluate(`[...document.querySelectorAll("${SHEET} section")].map((group) => [
		group.querySelector("h3").textContent,
		...[...group.querySelectorAll("li > button:first-child")].map((row) => row.textContent),
	])`);
		assert.deepEqual((rows as string[][]).map((group) => group.slice(0, 5)).slice(0, 2), [
			["Views", "Chat", `${LAYOUTS}New`],
			["Add a view", "Files12 files", "Terminals", "Changes", "New…"],
		]);
		assert.deepEqual((rows as string[][])[2]!.slice(0, 2), ["Session", "Quick note to Lead2"]);
		assert.ok((rows as string[][])[2]![2]!.startsWith("Machine and work"));
		await shot("open-new");
		await press(CLOSE);
		await gone(SHEET);
		assert.equal(await count(DOT), 1, "the list alone reads nothing");

		await openMore();
		await press(FILES);
		await browser().wait(`document.querySelector(${q(SHOWN)})?.textContent === "Files"`);
		assert.equal(await count(DOT), 1, "another view reads nothing");
		await openMore();
		await press(THING);
		await browser().wait(`document.querySelector(${q(SHOWN)})?.textContent.startsWith("Pi on the Fold")`);
		await gone(DOT);
		assert.deepEqual(await said(), ["More", "3 open", ""]);
		await openMore();
		assert.equal(await count(`${SHEET} [data-fresh]`), 0);
		assert.equal(await count(`${SHEET} [aria-current=true]`), 1);
		await shot("open-read");
		await press(`${SHEET} [data-gd-views-close-all]`);
		await gone(SHEET);
		await gone(SHOWN);
		assert.deepEqual(errors(), []);
	},
);

it("closes the list every way a sheet closes, and gives the focus back to ⋯", { skip: BROWSER_SKIP }, async () => {
	await world();
	const url = await browser().evaluate("location.href");
	const ways = {
		button: () => press(CLOSE),
		escape: () => browser().escape(),
		back: () => browser().back(),
		outside: async () => {
			const touchPoints = [{ x: 195, y: 90 }];
			await browser().call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
			await browser().call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		},
		swipe: async () => {
			const { x, y } = await browser().box(SHEET);
			await browser().swipe(x + 120, y + 40, x + 120, y + 480);
		},
	};
	for (const [name, leave] of Object.entries(ways)) {
		await openMore();
		await leave();
		await gone(SHEET);
		await focused(MORE);
		assert.equal(await browser().evaluate("location.href"), url, name);
	}

	await openMore();
	await press(NOTE);
	await browser().wait("window.notes === 1");
	await gone(SHEET);
	await openMore();
	await press(CARD);
	await browser().settled("[data-gd-card-body]");
	await gone(SHEET);
	await browser().back();
	await gone("[data-gd-card-body]");
	await focused(MORE);
	await openMore();
	await press(`${SHEET} [data-coding-add-new]`);
	await has("[data-things-add-thing]");
	await gone(SHEET);
	await browser().back();
	await gone("[data-things-add-thing]");
	assert.deepEqual(errors(), []);
});

it("fits the list on narrow, sideways and unfolded phones", { skip: BROWSER_SKIP }, async () => {
	await world();
	await openMore();
	await press(FILES);
	await press("[data-files-entry]");
	await openMore();
	await has(`${SHEET} [data-gd-view-keep]`);
	await press(CLOSE);
	await gone(SHEET);
	await browser().call("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, bottom: 34 } });
	for (const [name, width, height] of [
		["narrow", 320, 568],
		["phone", 390, 844],
		["sideways", 718, 320],
		["fold", 616, 816],
		["fold-wide", 748, 804],
	] as const) {
		await browser().size({ width, height, phone: true });
		await has(MORE);
		await openMore();
		const { small, inside, head, wide, end } = await browser().evaluate<Record<string, unknown>>(`(() => {
			const sheet = document.querySelector("${SHEET}");
			const head = document.querySelector("${CLOSE}");
			const groups = sheet.querySelector("section").parentElement;
			const small = [document.querySelector(${q(MORE)}), ...sheet.querySelectorAll("button")].filter((each) => {
				const { width, height } = each.getBoundingClientRect();
				return width < 44 || height < 44;
			}).map((each) => each.ariaLabel || each.textContent);
			const at = head.getBoundingClientRect().y;
			groups.scrollTop = groups.scrollHeight;
			const last = [...groups.querySelectorAll("button")].at(-1).getBoundingClientRect();
			const box = sheet.getBoundingClientRect();
			return {
				small,
				inside: box.top >= 47 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
				head: head.getBoundingClientRect().y === at,
				wide: groups.scrollWidth <= groups.clientWidth && document.documentElement.scrollWidth <= innerWidth,
				end: last.bottom < innerHeight - 33,
			};
		})()`);
		assert.deepEqual(
			{ small, inside, head, wide, end },
			{ small: [], inside: true, head: true, wide: true, end: true },
			name,
		);
		assert.deepEqual(await assertRowsReached(), ROWS, name);
		await shot(name);
		await press(CARD);
		await browser().settled("[data-gd-card-body]");
		await browser().back();
		await gone("[data-gd-card-body]");
	}

	await browser().size(PHONE);
	await browser().call("Emulation.setEmulatedMedia", {
		features: [{ name: "prefers-reduced-motion", value: "reduce" }],
	});
	await press(MORE);
	const moved = await browser().evaluate<readonly number[]>(`(async () => {
		const tops = new Set();
		for (let frame = 0; frame < 20; frame += 1) {
			await new Promise(requestAnimationFrame);
			const sheet = document.querySelector("${SHEET}");
			if (sheet) tops.add(Math.round(sheet.getBoundingClientRect().top));
		}
		return [...tops];
	})()`);
	assert.ok(moved.length <= 1, `it stands still with reduced motion: ${moved}`);
	assert.deepEqual(errors(), []);
});
