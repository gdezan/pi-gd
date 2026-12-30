// Browser E2E tests for Tickets in an untidy project (`openShop`):
// Kanban board (desktop default), grouped list (phone & desktop toggle), filters, settings (prefix + labels),
// detail drawer (brief, status/priority/labels/comments, Start session), gd-ui sidebar quick link, Chief overlay,
// and in-session Tickets side pane. Captures dark and light screenshots.

import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, PHONE, SHOTS, within } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, press, tap } from "../../../test/pointer.ts";
import { CERTIFICATES, EXPORT, GAPS, OUTAGES, openShop, type Shop, STORAGE } from "../../../test/shop.ts";
import { trackReceived } from "../../../test/traffic.ts";
import { type Ticket, TrackerKind } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [
	PLUGIN,
	...["chief", "orchestrate", "gd-ui", "gd-git", "text-generator"].map((name) => join(PLUGIN, "..", name)),
];
const js = JSON.stringify;
const ONE_PIXEL_PNG =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

type Call = Ctx<PiRoamPrincipal>;

let shop: Shop;
afterEach(() => shop?.close());

const waits = (expression: string) => shop.page.browser.wait(expression);
const shows = (selector: string) => waits(`document.querySelector(${js(selector)}) !== null`);
const gone = (selector: string) => waits(`document.querySelector(${js(selector)}) === null`);
const says = (selector: string, words: string) =>
	waits(`document.querySelector(${js(selector)})?.innerText.includes(${js(words)})`);
const still = () =>
	waits(
		"document.getAnimations().every((each) => each.playState !== 'running' || each.effect.getTiming().iterations === Infinity)",
	);

async function shot(name: string): Promise<void> {
	await still();
	assert.equal(
		await shop.page.browser.evaluate("document.documentElement.scrollWidth <= innerWidth"),
		true,
		`${name} fits the screen's width`,
	);
	await shop.page.browser.screenshot(join(SHOTS, `tickets-${name}.png`));
}

const assertNoErrors = () =>
	assert.deepEqual(
		shop.page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host")),
		[],
	);

async function nearest(workspace: WorkspaceId, ctx: Call) {
	const things = await ctx.get(ThingsList, { workspace, kind: TrackerKind.name, from: "" });
	const { rows } = await until(things.list, (now) => now.rows.length > 0, within("tracker", ctx));
	const thing = idOf(TrackerKind, rows.at(-1)!)!;
	return { thing, held: withTicks(await ctx.get(TrackerKind.contract, { workspace, thing }), "edit")! };
}

const asOwner = <T>(run: (tracker: Awaited<ReturnType<typeof nearest>>["held"], ctx: Call) => Promise<T>) =>
	shop.page.server.host.root(async (ctx) => run((await nearest(shop.shop, ctx)).held, ctx), context, {
		principal: shop.page.as,
	});

async function seedBoard() {
	await asOwner(async (tracker, ctx) => {
		await tracker.configure(
			{
				prefix: "SHOP",
				labels: [
					{ id: "ui", name: "UI", color: "blue" },
					{ id: "bug", name: "Bug", color: "red" },
					{ id: "infra", name: "Infra", color: "purple" },
				],
			},
			ctx,
		);
		const [first] = await tracker.create(
			{
				tickets: [
					{
						title: "Cache tide readings locally during offline periods",
						goal: "Store readings in SQLite when the link drops and replay once back online.",
						context: "Stations lose connectivity for up to 6 hours during storms.",
						done: "Zero dropped samples across a 10-minute simulated outage.",
						status: "in_progress",
						priority: "urgent",
						labels: ["infra", "bug"],
						assignee: { kind: "person", person: "me", name: "Me" },
					},
					{
						title: "Add keyboard shortcuts for status transitions",
						goal: "Let users move cards across columns without reaching for the mouse.",
						status: "todo",
						priority: "high",
						labels: ["ui"],
					},
					{
						title: "Audit CSV export timezone headers",
						goal: "Ensure every exported timestamp uses ISO-8601 UTC.",
						status: "in_review",
						priority: "medium",
						labels: ["bug"],
					},
					{
						title: "Explore station map clustering for dense coastlines",
						goal: "Keep the map responsive with 500+ stations.",
						status: "backlog",
						priority: "low",
						labels: ["ui"],
					},
					{
						title: "Rotate tunnel certificates before expiry",
						goal: "Automated rotation with zero downtime.",
						status: "done",
						priority: "none",
						labels: ["infra"],
					},
				],
			},
			ctx,
		);
		await tracker.comment({ ticket: first!.id, text: "Verified SQLite WAL mode handles power cuts cleanly." }, ctx);
	});
}

it("shows linked work without downloading the tracker until opened", { skip: BROWSER_SKIP }, async (t) => {
	shop = await openShop(PLUGINS, DESKTOP);
	await seedBoard();
	const session = shop.sessions[GAPS]!;
	await asOwner((tracker, ctx) => tracker.update({ ticket: "SHOP-2", linkSession: session }, ctx));
	const { browser } = shop.page;
	const comment = "Verified SQLite WAL mode";
	const unrelated = "A separate review on the keyboard shortcuts.";
	await asOwner((tracker, ctx) => tracker.comment({ ticket: "SHOP-2", text: unrelated }, ctx));
	const received = await trackReceived(browser, comment, unrelated);
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/${session}?app=pi.coding.app`);
	await says("[data-tickets-linked-banner]", "SHOP-2");
	const link = `[data-gd-project="${shop.shop}"] [data-gd-quick-link="gdezan.tickets.quick-link"]`;
	await shows(link);
	await assertButtonsReached(browser, `[data-gd-project="${shop.shop}"] [data-coding-item="${shop.shop}"]`, [
		'[data-gd-quick-link="gdezan.tickets.quick-link"]',
		"[data-gd-new-in]",
	]);
	await received.checkBytes(t);
	assert.deepEqual(await received.markers(), []);
	await browser.click(link);
	await shows("[data-tickets-board]");
	assert.deepEqual(await received.markers(), []);
	await browser.click('[data-tickets-column="in_progress"] [data-ticket-card]');
	await says("[data-tickets-drawer]", comment);
	const update = "Checked from another session.";
	await asOwner((tracker, ctx) => tracker.comment({ ticket: "SHOP-1", text: update }, ctx));
	await says("[data-tickets-drawer]", update);
	assert.deepEqual(await received.markers(), [comment]);
	await shot("only-selected-details");
	assertNoErrors();
});

it(
	"renders the desktop Kanban board, detail drawer, List toggle, and captures dark and light screenshots",
	{ skip: BROWSER_SKIP },
	async () => {
		shop = await openShop(PLUGINS, DESKTOP);
		await seedBoard();
		const { browser } = shop.page;

		await shop.page.open(`/w/${shop.pi}/${shop.shop}/${shop.sessions[GAPS]}?app=pi.coding.app`);
		await shows("[data-coding-session] [role=textbox]");

		// Navigate via gd-ui's project quick-link button in the sidebar!
		const quickLink = `[data-gd-project="${shop.shop}"] [data-gd-quick-link="gdezan.tickets.quick-link"]`;
		await shows(quickLink);
		await assertButtonsReached(browser, `[data-gd-project="${shop.shop}"] [data-coding-item="${shop.shop}"]`, [
			'[data-gd-quick-link="gdezan.tickets.quick-link"]',
			"[data-gd-new-in]",
		]);
		await browser.click(quickLink);

		await shows("[data-tickets-board]");
		await says('[data-tickets-column="in_progress"]', "SHOP-1");
		await says('[data-tickets-column="todo"]', "SHOP-2");
		await says('[data-tickets-column="in_review"]', "SHOP-3");
		await says('[data-tickets-column="backlog"]', "SHOP-4");
		await says('[data-tickets-column="done"]', "SHOP-5");
		await shot("kanban-dark");
		await assertButtonsReached(browser, "[data-tickets-page] > header", [
			"[data-tickets-filters]",
			"[data-tickets-settings]",
			"[data-tickets-new]",
			"[data-tickets-view=board]",
			"[data-tickets-view=list]",
		]);
		await assertButtonsReached(browser, "[data-tickets-column=backlog] > div:first-child", [
			"[data-tickets-column-add]",
		]);

		// Open detail drawer for SHOP-1 and post a comment.
		await browser.click('[data-tickets-column="in_progress"] [data-ticket-card]');
		await shows("[data-tickets-drawer]");
		await says("[data-tickets-drawer]", "SHOP-1");
		await says("[data-tickets-drawer]", "Verified SQLite WAL mode");
		await says("[data-ticket-row][aria-current=true]", "SHOP-1");
		await assertButtonsReached(browser, "[data-tickets-drawer] aside > header", [
			"[data-tickets-step=previous]",
			"[data-tickets-step=next]",
			"[data-tickets-drawer-close]",
		]);
		await assertButtonsReached(browser, "div:has(> [data-tickets-detail-title])", ["[data-tickets-detail-edit]"]);
		await assertButtonsReached(browser, "div:has(> [data-tickets-detail-labels])", ["[data-tickets-detail-labels]"]);
		await assertButtonsReached(browser, "div:has(> [data-tickets-start-session])", [
			"[data-tickets-start-session]",
			"[data-tickets-start-worktree]",
		]);
		await shot("detail-dark");
		await browser.click("[data-tickets-detail-edit]");
		await browser.type("[data-tickets-edit=goal]", " Include weather readings.");
		await assertButtonsReached(browser, "div:has(> [data-tickets-detail-save])", [
			"button:first-child",
			"[data-tickets-detail-save]",
		]);
		await browser.click("[data-tickets-detail-save]");
		await says("[data-tickets-detail-goal]", "Include weather readings.");

		await browser.type("[data-tickets-comment-input]", "Ready to wire into replay loop.");
		await assertButtonsReached(browser, "form:has([data-tickets-comment-submit])", ["[data-tickets-comment-submit]"]);
		await browser.click("[data-tickets-comment-submit]");
		await says("[data-tickets-drawer]", "Ready to wire into replay loop.");

		// Close drawer, switch to light mode, capture light Kanban & List views.
		await browser.click("[data-tickets-drawer-close]");
		await gone("[data-tickets-drawer]");
		await browser.colorScheme("light");
		await shot("kanban-light");

		await browser.click('[data-tickets-view="list"]');
		await shows("[data-tickets-list]");
		await says("[data-tickets-list]", "SHOP-1");
		await shot("list-light");

		// Create a new ticket from the toolbar (defaults to Backlog).
		await browser.click("[data-tickets-new]");
		await shows("[data-tickets-create-popover]");
		await browser.type("[data-tickets-create-title]", "Add weather radar overlay");
		await browser.type("[data-tickets-create-goal]", "Show precipitation tiles on station map.");
		await assertButtonsReached(browser, "div:has(> [data-tickets-create-submit])", [
			"[data-tickets-create-submit]",
			"button:last-child",
		]);
		await browser.click("[data-tickets-create-submit]");
		await shows("[data-tickets-drawer]");
		await says("[data-tickets-drawer]", "SHOP-6");

		// An uploaded proof picture loads without reopening the ticket.
		await browser.click("details:has(input[type=file]) > summary");
		await assertButtonsReached(browser, "div:has(> input[type=file])", ["button"]);
		await browser.evaluate(`(() => {
			const input = document.querySelector("[data-tickets-drawer] input[type=file]");
			const picked = new DataTransfer();
			const data = Uint8Array.from(atob(${js(ONE_PIXEL_PNG)}), (each) => each.charCodeAt(0));
			picked.items.add(new File([data], "radar.png", { type: "image/png" }));
			input.files = picked.files;
			input.dispatchEvent(new Event("change", { bubbles: true }));
		})()`);
		await waits("document.querySelector('[data-tickets-drawer] figure img')?.naturalWidth > 0");

		// Launch a normal session directly from the ticket.
		await browser.click("[data-tickets-start-session]");
		await shows("[data-tickets-linked-banner]");
		await says("[data-tickets-linked-banner]", "SHOP-6");
		await shows("[data-tickets-start-working]");
		await shot("linked-session-light");

		// A linked session that already has messages keeps the banner and drops the kickoff button.
		await asOwner((tracker, ctx) => tracker.update({ ticket: "SHOP-2", linkSession: shop.sessions[GAPS]! }, ctx));
		await shop.page.open(`/w/${shop.pi}/${shop.shop}/${shop.sessions[GAPS]}?app=pi.coding.app`);
		await says("[data-tickets-linked-banner]", "SHOP-2");
		await shows("[data-coding-session] [role=textbox]");
		await gone("[data-tickets-start-working]");
		await shot("linked-busy-session-light");
		assertNoErrors();
	},
);

it("shows the first settings and tickets of an empty project at once", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop(PLUGINS, DESKTOP);
	const { browser } = shop.page;
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/${shop.sessions[GAPS]}?app=pi.coding.app`);
	const openTickets = (project: WorkspaceId) =>
		press(
			browser,
			`[data-gd-project="${project}"] [data-coding-item="${project}"]`,
			'[data-gd-quick-link="gdezan.tickets.quick-link"]',
		);
	await openTickets(shop.shop);
	await says("[data-tickets-page]", "No tickets yet");

	await browser.click("[data-tickets-new]");
	await shows("[data-tickets-create-popover]");
	await browser.type("[data-tickets-create-title]", "Add weather radar overlay");
	await browser.click("[data-tickets-create-submit]");
	// The write moves the page to the project's own tracker; the new ticket stays open across that.
	await says('[data-tickets-column="backlog"]', "#1");
	await says("[data-tickets-drawer]", "#1");
	await shows('[data-tickets-column="backlog"] [data-ticket-card][data-selected="true"]');
	await shot("first-ticket-dark");
	await browser.click("[data-tickets-drawer-close]");
	await gone("[data-tickets-drawer]");
	await says('[data-tickets-column="backlog"]', "#1");
	await gone('[data-ticket-card][data-selected="true"]');
	await shot("first-ticket-closed-dark");

	// Saving settings first makes the project's own tracker just as well.
	await openTickets(shop.notes);
	await shows(`[data-tickets-page="${shop.notes}"]`);
	await says("[data-tickets-page]", "No tickets yet");
	await browser.click("[data-tickets-settings]");
	await browser.type("[data-tickets-prefix-input]", "NOTE");
	await browser.type("[data-tickets-new-label]", "Report");
	await assertButtonsReached(browser, "div:has(> [data-tickets-new-label])", ["[data-tickets-add-label]"]);
	await browser.click("[data-tickets-add-label]");
	await assertButtonsReached(browser, 'div:has(> button[aria-label="Remove label"])', ["button"]);
	await assertButtonsReached(browser, "div:has(> [data-tickets-settings-save])", [
		"[data-tickets-settings-save]",
		"button:last-child",
	]);
	await browser.click("[data-tickets-settings-save]");
	await gone("[data-tickets-settings-popover]");
	await browser.click("[data-tickets-new]");
	await browser.type("[data-tickets-create-title]", "Export tide notes");
	await browser.click("[data-tickets-create-submit]");
	await says('[data-tickets-column="backlog"]', "NOTE-1");

	// A later visit opens nothing by itself.
	await openTickets(shop.shop);
	await shows(`[data-tickets-page="${shop.shop}"]`);
	await says('[data-tickets-column="backlog"]', "#1");
	await gone("[data-tickets-drawer]");
	assertNoErrors();
});

it("links and assigns the project's existing sessions from the drawer", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop(PLUGINS, DESKTOP);
	const { browser } = shop.page;
	const gaps = shop.sessions[GAPS]!;
	const outages = shop.sessions[OUTAGES]!;
	await asOwner((tracker, ctx) =>
		tracker.create({ tickets: [{ title: "Show the last reading per station", status: "todo" }] }, ctx),
	);
	const { thing } = await shop.page.server.host.root((ctx) => nearest(shop.shop, ctx), context, {
		principal: shop.page.as,
	});
	const saved = () =>
		asOwner(async (tracker, ctx) => {
			const board = await until(tracker.board, () => true, ctx);
			const [{ status, assignee, linkedSessions }] = Object.values(board.tickets) as [Ticket];
			return { status, assignee, linkedSessions };
		});
	const openTicket = async () => {
		await shop.page.open(`/w/${shop.pi}/${shop.shop}/t/${thing}?app=pi.coding.app`);
		await shows("[data-ticket-card]");
		await browser.click("[data-ticket-card]");
		await shows("[data-tickets-drawer]");
	};
	const offered = () =>
		browser.evaluate<string[]>(
			"[...document.querySelectorAll('[data-tickets-link-session] option[value]:not([value=\"\"])')].map((each) => each.textContent).sort()",
		);
	const choose = (selector: string, value: string) =>
		browser.evaluate(`(() => {
			const select = document.querySelector(${js(selector)});
			select.value = ${js(value)};
			select.dispatchEvent(new Event("change", { bubbles: true }));
		})()`);
	const chip = (session: string) => `[data-tickets-drawer] [data-tickets-session="${session}"]`;
	const assigned = "document.querySelector('[data-tickets-detail-assignee]').selectedOptions[0].textContent";

	await openTicket();
	// Only this project's sessions are offered, by their names.
	await shows("[data-tickets-link-session]");
	assert.deepEqual(await offered(), [CERTIFICATES, GAPS, OUTAGES, STORAGE].sort());

	await choose("[data-tickets-link-session]", gaps);
	await says(chip(gaps), GAPS);
	assert.deepEqual(await saved(), { status: "todo", assignee: null, linkedSessions: [gaps] });
	assert.deepEqual(await offered(), [CERTIFICATES, OUTAGES, STORAGE].sort());

	// Assigning a session links it too, and starts nothing.
	await choose("[data-tickets-detail-assignee]", outages);
	await says(chip(outages), OUTAGES);
	await says("[data-ticket-card]", OUTAGES);
	const both = { status: "todo", assignee: { kind: "session", session: outages }, linkedSessions: [gaps, outages] };
	assert.deepEqual(await saved(), both);
	assert.equal(await browser.evaluate(assigned), OUTAGES);

	await openTicket();
	await says(chip(gaps), GAPS);
	await says(chip(outages), OUTAGES);
	await waits(`${assigned} === ${js(OUTAGES)}`);
	await assertButtonsReached(browser, chip(gaps), ['button[aria-label="Unlink session"]']);
	await shot("session-links-dark");
	await browser.colorScheme("light");
	await shot("session-links-light");

	await browser.click(`${chip(gaps)} button[aria-label="Unlink session"]`);
	await gone(chip(gaps));
	assert.deepEqual(await saved(), { ...both, linkedSessions: [outages] });
	assert.deepEqual(await offered(), [CERTIFICATES, GAPS, STORAGE].sort());

	// A long session name stays inside the drawer on a phone.
	await shop.start(shop.shop, EXPORT, "here", ["Done."]);
	await browser.size(PHONE);
	await waits(`(() => {
		const drawer = document.querySelector("[data-tickets-drawer] aside");
		const picker = drawer?.querySelector("[data-tickets-link-session]");
		return picker?.textContent.includes(${js(EXPORT)}) &&
			drawer.getBoundingClientRect().left >= 0 && picker.getBoundingClientRect().right <= innerWidth;
	})()`);
	await shot("session-links-phone");
	assertNoErrors();
});

it("reorders cards by dragging them", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop(PLUGINS, DESKTOP);
	await asOwner((tracker, ctx) =>
		tracker.create({ tickets: ["First", "Second"].map((title) => ({ title, status: "todo" as const })) }, ctx),
	);
	const { thing } = await shop.page.server.host.root((ctx) => nearest(shop.shop, ctx), context, {
		principal: shop.page.as,
	});
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/t/${thing}?app=pi.coding.app`);
	await says('[data-tickets-column="todo"]', "Second");
	const cards = `[...document.querySelectorAll('[data-tickets-column="todo"] [data-ticket-card]')]`;
	await shop.page.browser.evaluate(`(async () => {
		const [first, second] = ${cards};
		const dataTransfer = new DataTransfer();
		const fire = (on, type) => on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
		fire(second, "dragstart");
		await new Promise(requestAnimationFrame);
		fire(first, "drop");
	})()`);
	await waits(`${cards}[0].innerText.includes("Second")`);
	assertNoErrors();
});

const search = "[data-tickets-page] input[type=search]";
const closeTicket = "[data-tickets-drawer-close]";
const openBoard = async (ready = "SHOP-1") => {
	const { thing } = await shop.page.server.host.root((ctx) => nearest(shop.shop, ctx), context, {
		principal: shop.page.as,
	});
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/t/${thing}?app=pi.coding.app`);
	await says("[data-tickets-page]", ready);
};

it("returns from the first phone ticket to its own project queue", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop(PLUGINS, PHONE);
	await openBoard("No tickets yet");
	const { browser } = shop.page;
	await tap(browser, "[data-tickets-new]");
	await browser.type("[data-tickets-create-title]", "Retired weather station");
	await browser.evaluate(
		`(()=>{const status=document.querySelector('[data-tickets-create-status]');status.value='cancelled';status.dispatchEvent(new Event('change',{bubbles:true}));})()`,
	);
	await tap(browser, "[data-tickets-create-submit]");
	await says("[data-tickets-drawer]", "#1");
	await shot("phone-first-ticket");
	await browser.back();
	await gone("[data-tickets-drawer]");
	await says("[data-tickets-group=cancelled]", "Retired weather station");
	await waits(`document.activeElement.matches('[data-ticket-row]')`);
	await shot("phone-first-return");
	assertNoErrors();
});

it("keeps matching searches and reveals new tickets outside the filtered queue", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop(PLUGINS, DESKTOP);
	await seedBoard();
	await openBoard();
	const { browser } = shop.page;
	await browser.click("[data-tickets-view=list]");
	await browser.click("[data-tickets-group=backlog] > button");
	await browser.click("[data-tickets-filters]");
	await browser.click("[data-tickets-filter=priority-urgent]");
	await browser.click("[data-tickets-filter=label-bug]");
	await browser.escape();
	await gone("[data-tickets-filter-popover]");
	await browser.type(search, "tide");
	await says("[data-tickets-active-filters]", "1 ticket");
	await assertButtonsReached(browser, "[data-tickets-active-filters]", [
		'button[aria-label="Remove filter: Urgent"]',
		'button[aria-label="Remove filter: Bug"]',
	]);
	await browser.type(search, "zz");
	await shows("[data-tickets-no-match]");
	await shot("no-match");
	await browser.click("[data-tickets-clear-filters]");
	await waits(`document.activeElement.matches(${js(search)})`);
	await browser.type(search, "tide");
	const create = async (title: string, key: string) => {
		await browser.click("[data-tickets-new]");
		await browser.type("[data-tickets-create-title]", title);
		await browser.click("[data-tickets-create-submit]");
		await says("[data-tickets-drawer]", key);
		await browser.click(closeTicket);
		await gone("[data-tickets-drawer]");
		await waits(
			`document.activeElement.matches('[data-ticket-row]') && document.activeElement.innerText.includes(${js(key)})`,
		);
		await says("[data-tickets-group=backlog]", title);
		return browser.evaluate<string>(`document.querySelector(${js(search)}).value`);
	};
	assert.equal(await create("Check the tide table", "SHOP-6"), "tide");
	await browser.click("[data-tickets-group=backlog] > button");
	await browser.click("[data-tickets-filters]");
	await browser.click("[data-tickets-filter=priority-urgent]");
	await browser.escape();
	await gone("[data-tickets-filter-popover]");
	assert.equal(await create("Add weather radar overlay", "SHOP-7"), "");
	await shot("created-in-queue");
	assertNoErrors();
});

it(
	"renders the grouped list on phones without horizontal overflow and returns with the draft",
	{ skip: BROWSER_SKIP },
	async () => {
		shop = await openShop(PLUGINS, PHONE);
		await seedBoard();
		await openBoard();
		const { browser } = shop.page;
		await browser.evaluate(`document.documentElement.style.setProperty('--gd-interface',String(14/15),'important')`);
		await shot("phone-dark");
		await browser.type(search, "tide");
		const row = "[data-tickets-group=in_progress] [data-ticket-row]";
		await tap(browser, row);
		await says("[data-tickets-drawer]", "SHOP-1");
		await shot("phone-detail-dark");
		const fields = await browser.evaluate<number[]>(
			`[...document.querySelectorAll('[data-tickets-drawer] select')].map(e=>parseFloat(getComputedStyle(e).fontSize))`,
		);
		assert.ok(fields.length >= 4 && Math.min(...fields) >= 16, `Selector sizes: ${fields}`);
		const reply = "[data-tickets-comment-input]";
		await browser.type(reply, "Check the six-hour outage.");
		await browser.back();
		await gone("[data-tickets-drawer]");
		await waits(`document.activeElement.matches(${js(row)})`);
		assert.equal(await browser.evaluate(`document.querySelector(${js(search)}).value`), "tide");
		await tap(browser, row);
		await shows(reply);
		assert.equal(await browser.evaluate(`document.querySelector(${js(reply)}).value`), "Check the six-hour outage.");
		await browser.colorScheme("light");
		await shot("phone-detail-light");
		await tap(browser, closeTicket);
		await gone("[data-tickets-drawer]");
		await tap(browser, '[data-tickets-page] button[aria-label="Clear search"]');
		await browser.evaluate(`document.documentElement.style.setProperty('--gd-interface',String(20/15),'important')`);
		await tap(browser, "[data-tickets-group=in_review] [data-ticket-row]");
		await tap(browser, "[data-tickets-step=next]");
		await says("[data-tickets-detail-title]", "Cache tide readings locally during offline periods");
		await shot("phone-detail-large");
		await browser.back();
		await gone("[data-tickets-drawer]");
		await waits(`document.activeElement.matches(${js(row)})`);
		assertNoErrors();
	},
);

it(
	"returns to a new ticket in the phone session pane and links without reassignment",
	{ skip: BROWSER_SKIP },
	async () => {
		shop = await openShop(PLUGINS, PHONE);
		await seedBoard();
		const { browser } = shop.page;
		const session = shop.sessions[GAPS]!;
		await shop.page.open(`/w/${shop.pi}/${shop.shop}/${session}?app=pi.coding.app`);
		await tap(browser, "[data-gd-phone-head] [data-gd-views]");
		await says("[data-gd-views-sheet]", "Tickets");
		await still();
		await browser.evaluate(
			`[...document.querySelectorAll('[data-gd-views-sheet] button')].find(e=>e.innerText.trim().startsWith('Tickets')).click()`,
		);
		const pane = "[data-tickets-side-pane]";
		await says(pane, "SHOP-1");
		await still();
		await assertButtonsReached(browser, `${pane} > header`, ["[data-tickets-new]"]);
		await browser.type(`${pane} input[type=search]`, "tide");
		await tap(browser, `${pane} [data-tickets-new]`);
		await browser.type("[data-tickets-create-title]", "Measure wind speed");
		await tap(browser, "[data-tickets-create-submit]");
		await says("[data-tickets-drawer]", "SHOP-6");
		await browser.back();
		await gone("[data-tickets-drawer]");
		await says("[data-tickets-group=backlog]", "Measure wind speed");
		await shot("session-pane-created");
		await tap(browser, "[data-tickets-group=in_progress] [data-ticket-row]");
		const first = () =>
			asOwner(
				async (tracker, ctx) =>
					Object.values((await until(tracker.board, () => true, ctx)).tickets).find((t) => t.number === 1)!,
			);
		const { assignee } = await first();
		assert.ok(assignee?.kind === "person");
		await says("[data-tickets-ownership]", `Linking keeps ${assignee.name} assigned`);
		await shot("session-pane-link");
		await tap(browser, "[data-tickets-link-current]");
		await shows(`[data-tickets-session="${session}"]`);
		await tap(browser, closeTicket);
		await says("[data-tickets-linked-row]", "SHOP-1");
		const linked = await first();
		assert.deepEqual(linked.linkedSessions, [session]);
		assert.deepEqual(linked.assignee, assignee);
		await shot("session-pane-linked");
		assertNoErrors();
	},
);

it("opens unassigned backlog work beside Chief without starting a run", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop(PLUGINS, DESKTOP);
	const { browser } = shop.page;
	const [idea] = await asOwner((tracker, ctx) =>
		tracker.create({ tickets: [{ title: "Count missing readings", goal: "Flag gaps between tides" }] }, ctx),
	);
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/${shop.sessions[GAPS]}?app=pi.coding.app`);
	const link = `[data-gd-project="${shop.shop}"] [data-coding-row="${shop.shop}"]`;
	await shows(link);
	await browser.click(link);
	await shows("[data-chief-page] [data-chief-side]");
	const row = `[data-chief-side] [data-ticket-row="${idea!.id}"]`;
	await shows(row);
	await shot("chief-backlog");
	await browser.click(row);
	await shows(`[data-tickets-drawer="${idea!.id}"]`);
	await shot("chief-drawer");
	assert.equal(
		(await asOwner((tracker, ctx) => until(tracker.board, (b) => !!b.tickets[idea!.id], within("idea", ctx))))
			.tickets[idea!.id]!.status,
		"backlog",
	);
	assertNoErrors();
});
