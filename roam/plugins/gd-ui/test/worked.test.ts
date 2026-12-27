import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BROWSER_SKIP, callAnswer, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { openShop, type Shop } from "../../../test/shop.ts";

let shop: Shop;
afterEach(() => shop?.close());
const activity = '[data-transcript-activity][data-value="done"]';
it("shows completed step totals and failures on desktop and phone", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop([join(import.meta.dirname, "..")], DESKTOP);
	const { start, pi, shop: project, page } = shop;
	const success = await start(project, "Success", "here", [callAnswer("bash", { command: "echo one" }), "Done."]);
	const failure = await start(project, "Failure", "here", [
		callAnswer("bash", { command: "echo one" }),
		callAnswer("bash", { command: "exit 1" }),
		"Done.",
	]);
	for (const [name, session, expected, count] of [
		["success", success, ["1 step"], 1],
		["failure", failure, ["2 steps", "1 failed"], 2],
	] as const) {
		for (const [device, viewport] of [
			["desktop", DESKTOP],
			["phone", PHONE],
		] as const) {
			await page.browser.size(viewport);
			await page.open(`/w/${pi}/${project}/${session}?app=pi.coding.app`);
			await page.browser.wait(`document.querySelector(${JSON.stringify(activity)}) !== null`);
			await page.browser.evaluate(`document.querySelector(${JSON.stringify(activity)}).scrollIntoView()`);
			await page.browser.settled(activity);
			const summary = await page.browser.evaluate<{ extras: string[]; visible: boolean; time: string }>(`(() => {
				const line = document.querySelector(${JSON.stringify(activity)});
				const item = line.querySelector('[data-current]');
				const extras = [...item.children];
				return { extras: extras.map(e => e.textContent.replace(/^,\\s*/, '')),
					visible: extras.every(e => e.checkVisibility({opacityProperty: true}) && e.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(e).fontSize) > 0),
					time: line.lastElementChild.textContent };
			})()`);
			assert.deepEqual(summary.extras, expected);
			assert.equal(summary.visible, true);
			assert.match(summary.time, /\d/);
			await page.browser.screenshot(join(SHOTS, `gd-worked-after-${name}-${device}.png`));
			await page.browser.click(activity);
			await page.browser.wait(`document.querySelectorAll('[data-step]').length === ${count}`);
			const steps = await page.browser.evaluate<string[]>(
				`[...document.querySelectorAll('[data-step]')].map(e => e.textContent)`,
			);
			assert.ok(steps.some((step) => step.includes("echo one")));
			if (name === "failure") assert.ok(steps.some((step) => step.includes("exit 1")));
			await page.browser.settled(activity);
			await page.browser.screenshot(join(SHOTS, `gd-worked-expanded-${name}-${device}.png`));
			assert.equal(
				await page.browser.evaluate(`(() => {
				const line = document.querySelector(${JSON.stringify(activity)});
				const item = line.querySelector('[data-current]');
				const a = item.getBoundingClientRect(), b = line.getBoundingClientRect();
				return a.top >= b.top && a.bottom <= b.bottom && a.width > 0;
			})()`),
				true,
			);
			await page.browser.click(activity);
			await page.browser.wait(`document.querySelectorAll('[data-step]').length === 0`);
			assert.equal(
				await page.browser.evaluate(
					`document.querySelector(${JSON.stringify(activity)}).hasAttribute('data-gd-unfolded')`,
				),
				false,
			);
		}
	}
	assert.deepEqual(page.browser.errors, []);
});
