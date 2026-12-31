import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, PHONE, SHOTS, within } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap, tapInGear } from "../../../test/pointer.ts";
import { OUTAGES, openShop } from "../../../test/shop.ts";
import { OrchestrationKind } from "../../orchestrate/contract.ts";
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
		// A phone opens on the list, and the start screen slides in beside it.
		await tapInGear(browser, "[data-gd-new]");
		await browser.wait(`document.querySelector("[data-coding-drawer-kept]")?.checkVisibility() === false`);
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

it("leaves a session's Persistent alone in the pickers of its roles", { skip: BROWSER_SKIP }, async (t) => {
	const world = await openShop([
		PLUGIN,
		...["gd-ui", "orchestrate", "gd-git", "text-generator"].map((name) => join(PLUGIN, "..", name)),
	]);
	t.after(world.close);
	const { pi, shop, sessions, page } = world;
	const { browser, server } = page;
	const { model } = await login(server);
	const session = sessions[OUTAGES]!;
	await choose(server, session, model);
	// The very choice that is Persistent in the session.
	await (await server.client(page.as, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: OrchestrationKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the thing", ctx))).rows;
		const thing = await ctx.get(OrchestrationKind.contract, { workspace: pi, thing: idOf(OrchestrationKind, row!)! });
		await withTicks(thing, "edit")!.setOverrides({ reader: model }, ctx);
	}, context);
	const OWN = `[data-gd-tray] ${TRIGGER}`;
	const ROLE = `[data-orchestrate-slot="reader"] ${TRIGGER}`;
	const says = (selector: string, level: string) =>
		browser.wait(`document.querySelector('${selector}')?.textContent.includes('${level}')`);
	await page.open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
	await says(OWN, "high");
	await browser.settled(OWN);
	await browser.click(OWN);
	await browser.settled(OPTION);
	await browser.click(OPTION);
	await says(OWN, "Persistent");

	await browser.settled("[data-orchestrate]");
	await browser.click("[data-orchestrate]");
	await browser.settled("[data-orchestrate-panel]");
	await browser.wait(`document.querySelector('${ROLE}') !== null`);
	const shown = await browser.text(ROLE);
	await browser.screenshot(join(SHOTS, "persistent-roles.png"));
	await browser.click(ROLE);
	// The session's own list stays in the page, closed.
	const LIST = `${LEVELS}[data-open]`;
	await browser.settled(LIST);
	const offered = await browser.evaluate(`document.querySelector('${LIST} ${OPTION}') !== null`);
	await browser.click(`${LIST} [data-providers-level="max"]`);
	await says(ROLE, "max");
	// The session would lose Persistent with a call of its own, after the role's.
	await new Promise((done) => setTimeout(done, 1000));
	assert.deepEqual(
		{ role: shown, offered, session: await browser.text(OWN) },
		{ role: "high", offered: false, session: "Persistent" },
	);
	assert.deepEqual(browser.errors, []);
});

it("says nothing in the console for Astra without a sign-in", { skip: BROWSER_SKIP }, async (t) => {
	const world = await openShop([PLUGIN, join(PLUGIN, "../gd-ui")]);
	t.after(world.close);
	const { pi, shop, sessions, page } = world;
	const { model } = await login(page.server);
	const session = sessions[OUTAGES]!;
	await choose(page.server, session, model);
	await page.server.host.root(
		async (ctx) => (await ctx.get(Things, {})).remove({ thing: model.provider }, ctx),
		context,
	);
	await page.open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
	await page.browser.wait(`document.querySelector('[data-gd-tray] [data-providers-model-trigger]') !== null`);
	await page.open(`/w/${pi}/${shop}?app=pi.coding.app`);
	await page.browser.wait(`document.querySelector('[data-coding-start-composer]') !== null`);
	assert.deepEqual(page.browser.errors, []);
});
