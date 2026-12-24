// The usage button in gd-ui's sidebar, in a real page over a real server.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { answerUsage, signIn, TEST_LOGINS } from "./stand-ins.ts";

const PLUGIN = join(import.meta.dirname, "..");
const GD_UI = join(PLUGIN, "..", "gd-ui");
const BUTTON = "[data-coding-rail-foot] [data-provider-usage]";
const CARD = "[data-provider-usage-card]";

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

for (const scheme of ["dark", "light"] as const)
	it(`shows every limit on hover, ${scheme}`, { skip: BROWSER_SKIP }, async () => {
		await opened(DESKTOP, scheme);
		const { browser } = page;
		await browser.wait(`document.querySelector('${BUTTON}')?.ariaLabel?.includes("Fable, 88% used")`);
		const order = `[...document.querySelectorAll('[data-coding-rail-foot] button')].map((each) => ["usage", "inbox"].find((name) => each.matches(name === "usage" ? "[data-provider-usage]" : "[data-coding-inbox-entry]"))).filter(Boolean).join()`;
		assert.equal(await browser.evaluate(order), "usage,inbox");
		await shot(`1-rest-${scheme}`);

		await hover(BUTTON);
		await browser.wait(shown(CARD));
		await browser.wait(`document.querySelectorAll('${CARD} [data-provider-usage-limit]').length === 6`);
		assert.equal(
			await browser.evaluate(`document.querySelectorAll('${CARD} [data-provider-usage-limit] u').length`),
			6,
		);
		await new Promise((resolve) => setTimeout(resolve, 400));
		await shot(`2-card-${scheme}`);

		await hover(`${CARD} [data-provider-usage-refresh]`);
		assert.equal(await browser.evaluate(shown(CARD)), true, "the pointer may cross into the card");
		await hover("main");
		await browser.wait(`document.querySelector('${CARD}') === null`);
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
