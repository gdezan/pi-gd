// Choosing the machine a session runs on: in a session, on the start screen and from a project's +.
import assert from "node:assert/strict";
import { join, sep } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, SHOTS, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { press } from "../../../test/pointer.ts";
import { DESK, GAPS, OUTAGES, openShop, type Shop } from "../../../test/shop.ts";

let opens: Shop;
afterEach(() => opens?.close());
const world = async () => {
	opens = await openShop([join(import.meta.dirname, "..")]);
	return opens;
};
const shot = (name: string) => opens.page.browser.screenshot(join(SHOTS, `gd-ui-run-on-${name}.png`));

const BUTTON = "[data-composer] [data-gd-run-on]";
const START = "[data-coding-start-composer] [role=textbox]";
const words = (selector: string) =>
	opens.page.browser.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`);
const reads = (selector: string, text: string) =>
	opens.page.browser.wait(
		`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`,
	);
/** The open menu's machines: name, folder or what a press does, and whether it is chosen or can't be. */
const machines = () =>
	opens.page.browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll("[data-gd-run-on-machine]")].map((item) => [...item.querySelectorAll("[data-gd-run-on-words] > *")].map((e) => e.textContent).join(" | ") + (item.querySelector("[data-gd-run-on-chosen]") ? " | chosen" : "") + (item.hasAttribute("data-disabled") ? " | disabled" : ""))`,
	);
async function menu(button = BUTTON): Promise<void> {
	await opens.page.browser.wait(`document.querySelector('${button}') !== null`);
	await opens.page.browser.click(button);
	await opens.page.browser.settled("[data-gd-run-on-machine]");
}
const pick = (machine: string) =>
	opens.page.browser.evaluate(
		`[...document.querySelectorAll("[data-gd-run-on-machine]")].find((item) => item.textContent.includes(${JSON.stringify(machine)})).click()`,
	);
/** Types the desk's folder in the page that asks for one, and takes it. */
async function useDeskFolder(name: string): Promise<void> {
	const { browser } = opens.page;
	const field = "[data-command-menu] input";
	await reads("[data-command-menu]", `Folder on ${DESK}`);
	await browser.wait("document.querySelectorAll('[data-command-menu] [role=option]').length > 0");
	await shot(name);
	await browser.type(field, opens.deskFolder);
	await reads("[data-command-menu] [data-highlighted]:not([data-disabled])", "Use ");
	await browser.enter();
}

it("moves a session to another machine from its message box", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, sessions, deskFolder } = await world();
	const { browser, open } = opens.page;
	await open(`/w/${pi}/${shop}/${sessions[OUTAGES]}?app=pi.coding.app`);
	await browser.wait(`document.querySelector('${BUTTON}')?.textContent.length > 0`);
	const host = await words(BUTTON);
	assert.notEqual(host, "This device");
	await shot("1-session");
	await menu();
	await browser.wait(`document.querySelectorAll("[data-gd-run-on-machine]").length === 2`);
	// A folder below the machine's home is written from "~", and the row's tooltip has all of it.
	const onDesk = `desk${sep}shop`;
	await reads("[data-gd-run-on-machine]:last-of-type", `${onDesk} · sqlite-storage`);
	const [first, second] = await machines();
	assert.match(first!, new RegExp(`^${host} \\| .*here.shop.* \\| chosen$`));
	assert.ok(second!.startsWith(`${DESK} | `) && second!.includes(`${onDesk} · sqlite-storage`), second);
	const tip = await browser.evaluate<string>(`document.querySelector("[data-gd-run-on-machine]:last-of-type").title`);
	assert.ok(tip.startsWith(deskFolder), tip);
	await shot("2-session-menu");
	await browser.colorScheme("light");
	await browser.wait("document.getAnimations().length === 0");
	await shot("2-session-menu-light");
	await browser.colorScheme("dark");
	await pick(DESK);
	await reads(BUTTON, DESK);
	await reads(`[data-gd-session="${sessions[OUTAGES]}"] [data-gd-machine]`, DESK);
	assert.deepEqual(browser.errors, []);
});

it(
	"asks for the folder on a machine without the project, before a session starts",
	{ skip: BROWSER_SKIP },
	async () => {
		const { pi, notes } = await world();
		const { browser, open } = opens.page;
		await open(`/w/${pi}/${notes}?app=pi.coding.app`);
		await browser.wait(`document.querySelector('${START}') !== null`);
		await menu();
		// The project has no remote to clone from.
		await reads("[data-gd-run-on-machine]:last-of-type", "Choose a folder…");
		assert.match((await machines())[1]!, new RegExp(`^${DESK} \\| Choose a folder…$`));
		await shot("3-start-menu");
		await pick(DESK);
		await useDeskFolder("4-folder");
		await reads(BUTTON, DESK);
		await reads("[data-coding-start-places]", `at ${DESK}`);
		await shot("5-start-chosen");
		// The model, what another plugin stands beside it, then the machine, whichever mounted first.
		const [model, beside, machine] = await browser.evaluate<readonly number[]>(`(() => {
			const footer = document.querySelector("[data-coding-start-composer] [data-composer-footer]");
			const stands = footer.querySelector("[data-gd-beside-model]");
			stands.textContent = "beside";
			const places = ["[data-providers-picker]", "[data-gd-beside-model]", "[data-gd-run-on]"]
				.map((each) => footer.querySelector(each).getBoundingClientRect().x);
			stands.textContent = "";
			return places;
		})()`);
		assert.ok(model! < beside! && beside! < machine!, `${model} ${beside} ${machine}`);
		await browser.click(START);
		await browser.type(START, "Water the plants");
		await browser.click("[data-composer-send]");
		await browser.wait("document.querySelector('[data-transcript]') !== null");
		await reads(BUTTON, DESK);
		assert.deepEqual(browser.errors, []);
	},
);

it("offers every machine from a project's +", { skip: BROWSER_SKIP }, async () => {
	const { notes } = await world();
	const { browser, open } = opens.page;
	await open("/?app=pi.coding.app");
	const project = `[data-gd-project="${notes}"]`;
	await browser.wait(`document.querySelectorAll('${project} [data-gd-machine]').length === 1`);
	await press(browser, `${project} [data-coding-item-of=place]`, "[data-gd-new-in]");
	await browser.settled("[data-gd-run-on-machine]");
	await reads("[data-gd-run-on-machine]:last-of-type", "Choose a folder…");
	assert.match((await machines())[1]!, new RegExp(`${DESK} \\| Choose a folder…$`));
	await shot("6-new");
	await pick(DESK);
	await useDeskFolder("7-new-folder");
	await browser.wait(`document.querySelectorAll('${project} [data-gd-session]').length === 2`);
	await reads(`${project} [data-gd-session]:has([data-active]) [data-gd-machine]`, DESK);
	assert.deepEqual(browser.errors, []);
});

it("moves a session outside a project to a folder of another machine", { skip: BROWSER_SKIP }, async () => {
	const { pi } = await world();
	const { browser, open, server, as } = opens.page;
	await testModelProvider(server, { workspace: pi, by: as, script: ["Hello."], name: "outside" }, context);
	await open(`/w/${pi}?app=pi.coding.app`);
	await browser.wait(`document.querySelector('${START}') !== null`);
	await browser.type(START, "Say hello");
	await browser.click("[data-composer-send]");
	await browser.wait("document.querySelector('[data-transcript]') !== null");
	await menu();
	await reads("[data-gd-run-on-machine]:last-of-type", "Choose a folder…");
	await pick(DESK);
	await useDeskFolder("9-outside-folder");
	await reads(BUTTON, DESK);
	assert.deepEqual(browser.errors, []);
});

it("can't pick a machine that is offline, and still opens Pi Roam's folder page", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, sessions, deskOff } = await world();
	const { browser, open } = opens.page;
	await deskOff();
	await open(`/w/${pi}/${shop}/${sessions[GAPS]}?app=pi.coding.app`);
	await menu();
	await reads("[data-gd-run-on-machine][data-disabled]", DESK);
	assert.match((await machines())[1]!, /\| Offline \| disabled$/);
	await shot("8-offline");
	await browser.click("[data-gd-run-on-other]");
	await reads("[data-command-menu]", "Other machines");
	assert.deepEqual(browser.errors, []);
});
