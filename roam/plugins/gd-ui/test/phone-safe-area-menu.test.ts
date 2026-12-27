import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BROWSER_SKIP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { EXPORT, openShop } from "../../../test/shop.ts";

const GD_UI = join(import.meta.dirname, "..");
const BAR = "header[data-standalone-phone-bar]";
const OPEN = "[data-coding-rail-open]";
const DRAWER = "[data-coding-drawer]";
const MENU = "[data-command-menu]";
const CLOSE = "[data-command-close]";

it("keeps the Coding bar and drawer inside the phone's safe area", { skip: BROWSER_SKIP }, async (t) => {
	const { page, pi, notes, sessions, close } = await openShop([GD_UI], PHONE);
	t.after(close);
	const { browser } = page;
	await page.open(`/w/${pi}/${notes}/${sessions[EXPORT]}?app=pi.coding.app`);
	await browser.wait(`document.querySelector('[data-gd-phone-head]')?.textContent.includes('Export notes')`);
	await browser.settled(BAR);
	const bar = await browser.box(BAR);
	assert.equal(bar.y, 0);
	assert.equal(bar.height, 52);
	await browser.call("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, bottom: 34 } });
	assert.equal((await browser.box(BAR)).y, 47);
	assert.ok((await browser.box(OPEN)).y >= 47);
	await browser.screenshot(join(SHOTS, "gd-ui-safe-header.png"));
	await assertButtonsReached(browser, BAR, [OPEN]);
	await tap(browser, OPEN);
	await browser.wait(`document.querySelector('${DRAWER}')?.getBoundingClientRect().left === 0`);
	const top = `${DRAWER} [data-gd-rail-top]`;
	await browser.settled(top);
	assert.ok((await browser.box(top)).y >= 47);
	await assertButtonsReached(browser, top, ["[data-command-menu-button]", "[data-gd-rail-more]"]);
	await browser.screenshot(join(SHOTS, "gd-ui-safe-drawer.png"));

	await browser.call("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, left: 24, right: 30, bottom: 34 } });
	for (const [host, y, left, right] of [
		[0, 47, 24, 30],
		[12, 12, 12, 12],
	] as const) {
		await browser.evaluate(`for (const side of ['top', 'left', 'right'])
			document.documentElement.style.setProperty('--safe-area-inset-' + side, '${host}px')`);
		assert.equal((await browser.box(BAR)).y, y);
		assert.equal((await browser.box(OPEN)).x, left);
		const insets = await browser.evaluate(`(() => {
			const bar = getComputedStyle(document.querySelector('${BAR}'));
			const drawer = getComputedStyle(document.querySelector('${DRAWER}'));
			const rail = getComputedStyle(document.querySelector('${DRAWER} [data-coding-rail]'));
			return [bar.paddingRight, drawer.paddingTop, drawer.paddingLeft, rail.paddingBottom].map(parseFloat);
		})()`);
		assert.deepEqual(insets, [right, y, left, 24 + 34]);
	}
});

it("keeps Search usable when a phone turns sideways and the keyboard opens", { skip: BROWSER_SKIP }, async (t) => {
	const { page, close } = await openShop([GD_UI], PHONE);
	t.after(close);
	const { browser } = page;
	await page.open("/?app=pi.coding.app");
	await tap(browser, `${DRAWER} [data-command-menu-button]`);
	await browser.wait(`document.querySelector('${MENU}[data-swipe-direction] [role=option]')`);
	await browser.settled(`${MENU} input`);
	await assertButtonsReached(browser, `${MENU} form`, [CLOSE]);
	for (const height of [390, 200]) {
		await browser.colorScheme(height === 200 ? "light" : "dark");
		await browser.size({ width: 844, height, phone: true });
		await browser.wait(`document.querySelector('${MENU}:not([data-swipe-direction]) [role=option]')`);
		await browser.settled(`${MENU} input`);
		const { font, rows } = await browser.evaluate<{ font: number; rows: number }>(`(() => {
			const menu = document.querySelector('${MENU}');
			const { bottom } = menu.getBoundingClientRect();
			const rows = [...menu.querySelectorAll('[role=option]')].filter(row => {
				const r = row.getBoundingClientRect();
				return r.bottom <= bottom && row.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 1));
			});
			return { font: parseFloat(getComputedStyle(menu.querySelector('input')).fontSize), rows: rows.length };
		})()`);
		assert.ok(font >= 16, `Search is ${font}px`);
		assert.ok(rows >= (height === 200 ? 2 : 6), `${rows} full results at ${height}px`);
		const button = await browser.box(CLOSE);
		assert.ok(button.width >= 36 && button.height >= 36);
		await assertButtonsReached(browser, `${MENU} form`, [CLOSE]);
		await browser.screenshot(join(SHOTS, `gd-ui-landscape-search-${height}.png`));
	}
	await tap(browser, CLOSE);
	await browser.wait(`!document.querySelector('${MENU}')`);
});
