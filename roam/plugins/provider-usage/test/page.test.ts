// The usage button in gd-ui's sidebar, or in the title bar with the sidebar off, in a real page over a real server.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { GdUiKind, type LookChange } from "../../gd-ui/contract.ts";
import { answerUsage, signIn, TEST_LOGINS } from "./stand-ins.ts";

const PLUGIN = join(import.meta.dirname, "..");
// Its button stands in the foot of gd-ui's sidebar.
const GD_UI = join(PLUGIN, "../gd-ui");
const BUTTON = "[data-coding-rail-foot] [data-provider-usage]";
const CARD = "[data-provider-usage-card]";
/** Whether the page shows one usage button, and that one in `place`. */
const onlyButtonIn = (place: string) => `(() => {
	const seen = [...document.querySelectorAll("[data-provider-usage]")].filter((each) => each.checkVisibility());
	return seen.length === 1 && seen[0].closest("${place}") !== null;
})()`;

let answers: ReturnType<typeof answerUsage>;
let page: OpenedPage;
beforeEach(() => {
	answers = answerUsage();
});
afterEach(async () => {
	await page?.close(context);
	answers.restore();
});

async function opened(viewport: Viewport, colorScheme: "light" | "dark"): Promise<void> {
	page = await openPage({ plugins: [PLUGIN, GD_UI, TEST_LOGINS], as: owner, viewport, colorScheme }, context);
	await signIn(page.server, page.as, context);
	await page.open("/?app=pi.coding.app");
}
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `provider-usage-${name}.png`));
async function hover(selector: string): Promise<void> {
	const { x, y, width, height } = await page.browser.box(selector);
	const to = { type: "mouseMoved", x: x + width / 2, y: y + height / 2 };
	await page.browser.call("Input.dispatchMouseEvent", to);
}
const shown = (selector: string) => `document.querySelector('${selector}')?.checkVisibility() === true`;
/** Turns gd-ui's pieces, as its Settings do. */
const turn = (change: LookChange) =>
	page.server.host.root(async (ctx) => {
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		const { list } = await ctx.get(ThingsList, { workspace, kind: GdUiKind.name, from: "" });
		const [row] = (await until(list, ({ rows }) => rows.length > 0, within("gd-ui's look", ctx)))!.rows;
		const look = await ctx.get(GdUiKind.contract, { workspace, thing: idOf(GdUiKind, row!)! });
		await withTicks(look, "edit")!.change(change, ctx);
	}, context);

for (const scheme of ["dark", "light"] as const)
	it(`shows every limit on hover, ${scheme}`, { skip: BROWSER_SKIP }, async () => {
		await opened(DESKTOP, scheme);
		const { browser } = page;
		await browser.wait(`document.querySelector('${BUTTON}')?.ariaLabel?.includes("Fable, 88% used")`);
		const order = `[...document.querySelectorAll('[data-coding-rail-foot] button')].map((each) => ["usage", "inbox"].find((name) => each.matches(name === "usage" ? "[data-provider-usage]" : "[data-coding-inbox-entry]"))).filter(Boolean).join()`;
		assert.equal(await browser.evaluate(order), "usage,inbox");
		await browser.wait(onlyButtonIn("[data-coding-rail-foot]"));
		await shot(`1-rest-${scheme}`);

		await hover(BUTTON);
		await browser.wait(shown(CARD));
		await browser.wait(`document.querySelectorAll('${CARD} [data-provider-usage-limit]').length === 10`);
		assert.equal(
			await browser.evaluate(`document.querySelectorAll('${CARD} [data-provider-usage-limit] u').length`),
			9,
		);
		await new Promise((resolve) => setTimeout(resolve, 400));
		await shot(`2-card-${scheme}`);

		await hover(`${CARD} [data-provider-usage-refresh]`);
		assert.equal(await browser.evaluate(shown(CARD)), true, "the pointer may cross into the card");
		await hover("main");
		await browser.wait(`document.querySelector('${CARD}') === null`);
		assert.deepEqual(browser.errors, []);
	});

it("shows the age of stale limits after a failed check", { skip: BROWSER_SKIP }, async (test) => {
	await opened(DESKTOP, "dark");
	const { browser } = page;
	await browser.wait(`document.querySelector('${BUTTON}')?.ariaLabel?.includes("Fable, 88% used")`);
	const { now } = Date;
	const elapsed = 7 * 60_000;
	test.mock.method(Date, "now", () => now() + elapsed);
	await browser.evaluate(`{ const now = Date.now; Date.now = () => now() + ${elapsed}; }`);
	await hover(BUTTON);
	await browser.wait(shown(CARD));
	answers.claude.status = 429;
	await browser.click(`${CARD} [data-provider-usage-refresh]`);
	const text = (name: string) => `document.querySelector('${CARD} section[aria-label="${name}"]').textContent`;
	await browser.wait(`${text("Anthropic")}.includes("limited for now")`);
	assert.match(await browser.evaluate<string>(text("Anthropic")), /Stale · sampled 7m ago/);
	assert.doesNotMatch(await browser.evaluate<string>(text("OpenCode Go")), /Stale/);
	await shot("stale-dark");
	await browser.call("Emulation.setEmulatedMedia", {
		features: [{ name: "prefers-color-scheme", value: "light" }],
	});
	await browser.settled(CARD);
	await shot("stale-light");
	assert.deepEqual(browser.errors, []);
});

it("moves to the title bar while gd-ui's sidebar is off", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark");
	const { browser } = page;
	await browser.wait(onlyButtonIn("[data-coding-rail-foot]"));
	await turn({ sidebar: false });
	await browser.wait(onlyButtonIn("[data-title-bar]"));
	await shot("4-sidebar-off");
	await turn({ sidebar: true });
	await browser.wait(onlyButtonIn("[data-coding-rail-foot]"));
	assert.deepEqual(browser.errors, []);
});

it("opens on a tap in a phone's drawer", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE, "dark");
	const { browser } = page;
	await browser.wait(`document.querySelector('[data-coding-rail-open]') !== null`);
	await browser.click("[data-coding-rail-open]");
	await browser.wait(shown(BUTTON));
	await browser.settled("[data-coding-drawer]");
	const { x, y, width, height } = await browser.box(BUTTON);
	const touchPoints = [{ x: x + width / 2, y: y + height / 2 }];
	await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
	await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await browser.wait(shown(CARD));
	await new Promise((resolve) => setTimeout(resolve, 400));
	await shot("3-phone");
	assert.deepEqual(browser.errors, []);
});
