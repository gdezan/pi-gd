import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BROWSER_SKIP, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, press, tap } from "../../../test/pointer.ts";
import { OUTAGES, openShop, type Shop } from "../../../test/shop.ts";

let opens: Shop;
afterEach(() => opens?.close());
const plugins = ["gd-ui", "chief", "orchestrate", "gd-git", "text-generator"].map((name) =>
	join(import.meta.dirname, "../..", name),
);
const head = (id: string) => `[data-gd-project="${id}"] [data-coding-item-of=place]`;
for (const viewport of [DESKTOP, PHONE]) {
	const phone = viewport === PHONE;
	const device = phone ? "phone" : "desktop";
	it(`chooses project icons independently on ${device}`, { skip: BROWSER_SKIP }, async () => {
		opens = await openShop(plugins, viewport);
		const { shop, notes, page, pi, sessions } = opens;
		const { browser } = page;
		const shot = (step: string) => browser.screenshot(join(SHOTS, `gd-ui-identity-${device}-${step}.png`));
		const has = (selector: string) => browser.wait(`document.querySelector('${selector}') !== null`);
		const load = async () => {
			await page.open(`/w/${pi}/${shop}/${sessions[OUTAGES]}?app=pi.coding.app`);
			await has("[data-gd-lead-button], [data-gd-lead-crumb]");
			if (phone) await tap(browser, "[data-coding-rail-open]");
			await has(`${head(notes)} [data-gd-lead-note]`);
			await has(`${head(shop)} [data-gd-shared]`);
			await browser.settled(phone ? "[data-coding-drawer]" : "[data-gd-sessions]");
		};
		await load();
		const dialog = "[data-gd-icon-dialog]";
		const click = (selector: string) => (phone ? tap(browser, selector) : browser.click(selector));
		const icon = (place: string, value: string) => has(`${head(place)} [data-gd-project-icon="${value}"]`);
		const open = async (place: string) => {
			if (phone) await click(`${head(place)} [data-coding-more]`);
			else await press(browser, head(place), "[data-coding-more]");
			await click('[data-coding-action$="project-icon"]');
			await has(`${dialog} [data-gd-icons]`);
			await browser.settled(dialog);
		};
		const save = async () => {
			await click(`${dialog} [data-gd-solid]`);
			await browser.wait(`document.querySelector('${dialog}')===null`);
		};
		const order = () =>
			browser.evaluate(`Array.from(document.querySelectorAll('[data-gd-project]'),p=>p.dataset.gdProject)`);
		const original = await order();
		await icon(notes, "folder");
		await icon(shop, "folder");
		await shot("default");

		await open(notes);
		await click("[data-gd-icon=globe]");
		await icon(notes, "folder");
		await assertButtonsReached(browser, "[data-gd-icons]", ["[data-gd-icon=globe]", "[data-gd-icon=key]"]);
		await assertButtonsReached(browser, "[data-gd-icon-files]", ["button", "[data-gd-icon-reset]"]);
		await assertButtonsReached(browser, `${dialog} footer`, ["button", "[data-gd-solid]"]);
		await shot("picker");
		await browser.colorScheme("light");
		await browser.settled(dialog);
		await shot("picker-light");
		await browser.colorScheme("dark");
		await save();
		await icon(notes, "globe");
		await icon(shop, "folder");
		await open(shop);
		await click("[data-gd-icon=bolt]");
		await save();
		await icon(shop, "bolt");
		assert.deepEqual(await order(), original);
		await icon(notes, "globe");
		await shot("both");

		await open(shop);
		await browser.evaluate(`(async () => {
			const input = document.querySelector('${dialog} input');
			const canvas = document.createElement('canvas');
			canvas.width = 180;
			canvas.height = 120;
			const ctx = canvas.getContext('2d');
			ctx.fillStyle = '#ffbb46';
			ctx.fillRect(0, 0, 180, 120);
			ctx.fillStyle = '#30231e';
			ctx.font = 'bold 94px sans-serif';
			ctx.textAlign = 'center';
			ctx.fillText('S', 90, 94);
			const blob = await new Promise(done => canvas.toBlob(done));
			const transfer = new DataTransfer();
			transfer.items.add(new File([blob], 'store.png', {type: 'image/png'}));
			input.files = transfer.files;
			input.dispatchEvent(new Event('change', {bubbles: true}));
		})()`);
		await has(`${dialog} img`);
		await save();
		await icon(shop, "image");
		await load();
		await icon(notes, "globe");
		const image = `document.querySelector('${head(shop)} img')`;
		await browser.wait(`${image}?.naturalWidth===64`);
		await shot("changed-reloaded");

		await open(notes);
		await click("[data-gd-icon-reset]");
		await save();
		await icon(notes, "folder");
		await load();
		await icon(notes, "folder");
		await browser.wait(`${image}?.naturalWidth===64`);
		assert.deepEqual(await order(), original);
		await shot("cleared-reloaded");
		await browser.colorScheme("light");
		await browser.settled("[data-gd-sessions]");
		await shot("light");

		for (const place of [shop, notes])
			await assertButtonsReached(browser, head(place), [
				"[data-coding-more]",
				"[data-gd-new-in]",
				"[data-gd-lead-fold]",
				...(place === shop ? ["[data-gd-shared]"] : []),
			]);
		const link = `${head(shop)} [data-coding-row="${shop}"]`;
		assert.match(await browser.evaluate<string>(`document.querySelector('${link}').ariaLabel`), /Chief in shop/);
		await click(link);
		await has("[data-chief-page]");
		assert.deepEqual(browser.errors, []);
	});
}
