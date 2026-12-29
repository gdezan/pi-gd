import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { Desk } from "../../../test/desk/contract.ts";
import { assertButtonsReached, longPress, press, tap } from "../../../test/pointer.ts";
import { OUTAGES, openShop, type Shop } from "../../../test/shop.ts";

let opens: Shop;
afterEach(() => opens?.close());
const plugins = ["gd-ui", "chief", "tickets", "orchestrate", "gd-git", "text-generator"].map((name) =>
	join(import.meta.dirname, "../..", name),
);
const head = (id: string) => `[data-gd-project="${id}"] [data-coding-item-of=place]`;
for (const viewport of [DESKTOP, PHONE]) {
	const phone = viewport === PHONE;
	const device = phone ? "phone" : "desktop";
	const fold = phone ? "[data-gd-fold]" : "[data-gd-lead-fold]";
	const setup = async () => {
		opens = await openShop(plugins, viewport);
		const { shop, notes, page, pi, sessions } = opens;
		const { browser } = page;
		const shot = (step: string) => browser.screenshot(join(SHOTS, `gd-ui-identity-${device}-${step}.png`));
		const has = (selector: string) => browser.wait(`document.querySelector('${selector}') !== null`);
		const load = async (offline = false) => {
			await page.open(`/w/${pi}/${shop}/${sessions[OUTAGES]}?app=pi.coding.app`);
			await has("[data-gd-phone-head], [data-gd-lead-crumb]");
			if (phone) await tap(browser, "[data-coding-rail-open]");
			await has(`${head(notes)} ${fold}`);
			if (!offline) await has(`${head(shop)} [data-gd-shared]`);
			await browser.settled(phone ? "[data-coding-drawer]" : "[data-gd-sessions]");
		};
		await load();
		const dialog = "[data-gd-icon-dialog]";
		const click = (selector: string) => (phone ? tap(browser, selector) : browser.click(selector));
		const icon = (place: string, value: string) => has(`${head(place)} [data-gd-project-icon="${value}"]`);
		const open = async (place: string) => {
			if (phone) await longPress(browser, `${head(place)} [data-coding-row]`);
			else await press(browser, head(place), "[data-coding-more]");
			await click('[data-coding-action$="project-icon"]');
			await has(`${dialog} [data-gd-icons]`);
			await browser.settled(dialog);
		};
		const save = async () => {
			await click(`${dialog} [data-gd-solid]`);
			await browser.wait(`document.querySelector('${dialog}')===null`);
		};
		return { shop, notes, browser, page, pi, dialog, load, shot, has, click, icon, open, save };
	};
	it(`chooses project icons independently on ${device}`, { skip: BROWSER_SKIP }, async () => {
		const { shop, notes, browser, dialog, load, shot, has, click, icon, open, save } = await setup();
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
		await assertButtonsReached(browser, "[data-gd-icon-files]", ["[data-gd-icon-project]", "[data-gd-icon-upload]"]);
		await assertButtonsReached(browser, `${dialog} footer`, [
			"[data-gd-icon-reset]",
			"[data-gd-icon-cancel]",
			"[data-gd-solid]",
		]);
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
				...(phone ? [] : ["[data-coding-more]", "[data-gd-quick-link]"]),
				"[data-gd-new-in]",
				fold,
				...(place === shop ? ["[data-gd-shared]"] : []),
			]);
		if (phone) return assert.deepEqual(browser.errors, []);
		const link = `${head(shop)} [data-coding-row="${shop}"]`;
		assert.match(await browser.evaluate<string>(`document.querySelector('${link}').ariaLabel`), /Chief in shop/);
		await click(link);
		await has("[data-chief-page]");
		assert.deepEqual(browser.errors, []);
	});
	it(`chooses an image from the project's own machine on ${device}`, { skip: BROWSER_SKIP }, async () => {
		const { notes, browser, page, pi, dialog, load, shot, has, click, icon, open, save } = await setup();
		await browser.colorScheme("light");
		const browse = async () => {
			await click("[data-gd-icon-project]");
			await has("[data-gd-images]");
			await has("[data-gd-image-search]:focus");
		};
		await open(notes);
		await browse();
		const reads = (text: string) =>
			browser.wait(`document.querySelector('[data-gd-images]')?.textContent.includes(${JSON.stringify(text)})`);
		await reads("No image files");
		await assertButtonsReached(browser, `${dialog} footer`, ["[data-gd-image-back]"]);
		await click("[data-gd-image-back]");
		await (await page.server.client(page.as, context)).root(async (ctx) => {
			const devices = await ctx.get(ThingsList, { workspace: pi, kind: Desk.name, from: "here" });
			const [desk] = (await until(devices.list, ({ rows }) => rows.length > 0, ctx))!.rows;
			const defaults = await ctx.get(ThingsList, { workspace: notes, kind: SessionDefaultsKind.name, from: "here" });
			const [row] = (await until(defaults.list, ({ rows }) => rows.length > 0, ctx))!.rows;
			const ref = await ctx.get(SessionDefaultsKind.contract, {
				workspace: notes,
				thing: idOf(SessionDefaultsKind, row!)!,
			});
			await withTicks(ref, "edit")!.setFields(
				{ location: { kind: "folder", location: { machine: desk!.thing as MachineId, folder: opens.deskFolder } } },
				ctx,
			);
		}, context);
		const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40"><rect width="40" height="40" rx="9" fill="#067ba0"/><path d="M5 25 Q12 13 20 21 T35 18" stroke="white" stroke-width="5" fill="none"/></svg>`;
		const assets = join(opens.deskFolder, "assets");
		await mkdir(assets);
		const source = join(assets, "logo.svg");
		await writeFile(source, logo);
		await writeFile(
			join(assets, "heading-with-a-very-long-filename-for-the-website.svg"),
			logo.replace("067ba0", "ec8261"),
		);
		await writeFile(
			join(assets, "station.png"),
			Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAEAAAABAAQMAAACQp+OdAAAAA1BMVEX//wCKxvRFAAAAD0lEQVQoz2NgGAWjgHwAAAJAAAGMxat3AAAAAElFTkSuQmCC",
				"base64",
			),
		);
		await writeFile(join(assets, "broken.png"), "Not a PNG");
		await browse();
		const choice = '[data-gd-image="assets/logo.svg"]:enabled';
		await has(choice);
		await has('[data-gd-image="assets/station.png"]:enabled');
		await has('[data-gd-image^="assets/heading"]:enabled');
		await has('[data-gd-image="assets/broken.png"]:disabled');
		const arrow = async (key: string, windowsVirtualKeyCode: number) => {
			for (const type of ["keyDown", "keyUp"])
				await browser.call("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
		};
		await arrow("ArrowDown", 40);
		await has('[data-gd-image^="assets/heading"][data-active]');
		await arrow("ArrowUp", 38);
		await has(`${choice}[data-active]`);
		await assertButtonsReached(browser, "[data-gd-images]", [choice]);
		await shot("project-light");
		await browser.colorScheme("dark");
		await browser.settled(dialog);
		await shot("project-dark");
		const search = "[data-gd-image-search]";
		await browser.type(search, "none-match");
		await reads("No matching");
		await assertButtonsReached(browser, `${dialog} div:has(> [data-gd-images])`, ["button"]);
		await click(`${dialog} button[aria-label="Clear search"]`);
		await browser.type(search, "assets/logo");
		await has(choice);
		if (phone) await click(choice);
		else await browser.enter();
		await has(`${dialog} [title="assets/logo.svg"]`);
		await icon(notes, "folder");
		await shot("selected");
		await writeFile(source, logo.replace("067ba0", "888888"));
		await click(`${dialog} [data-gd-solid]`);
		await browser.wait(`document.querySelector('${dialog}').textContent.includes('changed')`);
		await icon(notes, "folder");
		await writeFile(source, logo);
		await browse();
		await has(choice);
		await click(choice);
		await save();
		await opens.deskOff();
		await load(true);
		await browser.wait(`document.querySelector('${head(notes)} img')?.naturalWidth===40`);
		await shot("project-reloaded");
		await open(notes);
		await browse();
		await has("[data-gd-images-error]");
		await assertButtonsReached(browser, "[data-gd-images-error]", ["button"]);
		await shot("offline");
		await click("[data-gd-image-back]");
		await click("[data-gd-icon-cancel]");
		await browser.wait(`document.querySelector('${dialog}')===null`);

		assert.deepEqual(browser.errors, []);
	});
}
