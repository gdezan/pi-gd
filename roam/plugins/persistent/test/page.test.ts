import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BROWSER_SKIP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { OUTAGES, openShop } from "../../../test/shop.ts";
import { choose, login } from "./login.ts";

const PLUGIN = join(import.meta.dirname, "..");
const TRIGGER = "[data-providers-thinking]";
const OPTION = '[data-providers-level="persistent"]';
const LEVELS = "[data-providers-levels]";
it(
	"offers Persistent last on Astra and changes it on the start screen and in the session",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const world = await openShop([PLUGIN, join(PLUGIN, "../gd-ui")]);
		t.after(world.close);
		const { pi, shop, sessions, page } = world;
		const { browser, server } = page;
		const { model } = await login(server);
		const session = sessions[OUTAGES]!;
		const url = `/w/${pi}/${shop}/${session}?app=pi.coding.app`;
		await choose(server, session, model);
		const selected = (label: string) =>
			browser.wait(`document.querySelector('${TRIGGER}')?.textContent.includes('${label}')`);
		const menu = async (phone = false) => {
			await browser.wait(`document.querySelector('${TRIGGER}')?.getAttribute('aria-expanded')==='false'`);
			if (phone) await tap(browser, TRIGGER);
			else await browser.click(TRIGGER);
			await browser.settled(OPTION);
			await browser.settled(LEVELS);
			assert.equal(
				await browser.evaluate(
					`Array.from(document.querySelectorAll('[data-providers-level]')).at(-1).dataset.providersLevel`,
				),
				"persistent",
			);
		};
		const ordinaryMenu = async () => {
			await browser.click(TRIGGER);
			await browser.settled(LEVELS);
			assert.equal(await browser.evaluate(`document.querySelector('${OPTION}')===null`), true);
			await browser.escape();
		};
		const pick = async (label: string, id: string) => {
			await browser.click("[data-providers-model-trigger]");
			await browser.type("[data-providers-search]", label);
			await browser.click(`[data-providers-model="${id}"]`);
			await browser.wait(
				`document.querySelector('[data-providers-model-trigger]')?.textContent.includes('${label}')`,
			);
		};
		const astra = () => pick("GPT-6.3 Astra", "gpt-6.3-astra");
		const shot = async (name: string) => browser.screenshot(join(SHOTS, `persistent-${name}.png`));
		await page.open(url);
		await selected("high");
		await menu();
		await browser.click(OPTION);
		await selected("Persistent");
		await page.open(url);
		await selected("Persistent");
		await browser.settled(TRIGGER);
		await assertButtonsReached(browser, "[data-composer]:has([data-providers-thinking])", [
			TRIGGER,
			"[data-providers-model-trigger]",
		]);
		await menu();
		await assertButtonsReached(browser, LEVELS, [OPTION, '[data-providers-level="max"]']);
		await browser.settled(`${OPTION} [data-providers-check]`);
		await shot("session-dark");
		await browser.click('[data-providers-level="high"]');
		await selected("high");
		await menu();
		await browser.click(OPTION);
		await selected("Persistent");
		await pick("GPT-6.2 Astra", "gpt-6.2-astra");
		await ordinaryMenu();
		await astra();
		await menu();
		await browser.settled('[data-providers-level="high"] [data-providers-check]');
		await browser.escape();
		await browser.size(PHONE);
		await browser.colorScheme("light");
		await page.open("/?app=pi.coding.app");
		await astra();
		await browser.settled(TRIGGER);
		await menu(true);
		await tap(browser, OPTION);
		await selected("Persistent");
		await menu(true);
		await browser.settled(`${OPTION} [data-providers-check]`);
		await assertButtonsReached(browser, LEVELS, [OPTION, '[data-providers-level="max"]']);
		await shot("start-light");
		await browser.click('[data-providers-level="max"]');
		await selected("max");
		await page.open(`/w/${pi}/settings`);
		const section = '[data-gd-settings-category="sessions"]';
		await browser.click(`${section} > button`);
		await browser.click(`${section} [data-gd-settings-item]`);
		await astra();
		await ordinaryMenu();
		assert.deepEqual(browser.errors, []);
	},
);
