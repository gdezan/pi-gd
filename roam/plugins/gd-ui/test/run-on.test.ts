// Choosing the machine a session runs on: in a session and on the start screen, and the machine a new session takes.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, SHOTS, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { press } from "../../../test/pointer.ts";
import { DESK, GAPS, OUTAGES, openShop, type Shop, STORAGE } from "../../../test/shop.ts";

let opens: Shop;
afterEach(() => opens?.close());
const world = async () => {
	opens = await openShop([join(import.meta.dirname, "..")]);
	return opens;
};
const shot = (name: string) => opens.page.browser.screenshot(join(SHOTS, `gd-ui-run-on-${name}.png`));

/** The card's button at the end of a session's header. */
const BUTTON = "[data-gd-card]";
const LOCAL = hostname().toLowerCase();
const START_ON = "[data-coding-start-composer] [data-gd-run-on]";
const START = "[data-coding-start-composer] [role=textbox]";
/** Nothing is on its way. A finished animation can stay in the list, filling. */
const STILL =
	"document.getAnimations().every((each) => each.playState !== 'running' || each.effect.getTiming().iterations === Infinity)";
const words = (selector: string) =>
	opens.page.browser.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`);
const reads = (selector: string, text: string) =>
	opens.page.browser.wait(
		`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`,
	);
/** The open menu's machines: name, folder or what a press does, and whether it is chosen or can't be. */
const machines = () =>
	opens.page.browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll("[data-gd-run-on-machine]")].map((item) => [...item.querySelectorAll("[data-gd-run-on-words] > *")].map((e) => e.textContent).join(" | ") + (item.querySelector("[data-gd-run-on-chosen]") ? " | chosen" : "") + (item.matches("[data-disabled], [aria-disabled=true]") ? " | disabled" : ""))`,
	);
/** Opens the machines: of a session in its card, else in the start screen's menu. */
async function menu(button = BUTTON): Promise<void> {
	const { browser } = opens.page;
	await browser.click(button);
	if (button === BUTTON) {
		await browser.wait("document.querySelector('[data-gd-card-body] [data-gd-section=machine]') !== null");
		// It stands unfolded where it is the only section.
		await browser.evaluate(
			`document.querySelector('[data-gd-section=machine] [data-gd-section-toggle][aria-expanded=false]')?.click()`,
		);
		// A row that can't be pressed is faint for good, so the card is what has to have settled.
		await browser.settled("[data-gd-card-body]");
		await browser.wait("document.querySelector('[data-gd-run-on-machine]') !== null");
		await browser.wait(STILL);
		return;
	}
	await browser.settled("[data-gd-run-on-machine]");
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

it("moves a session to another machine from its card", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, sessions, deskFolder } = await world();
	const { browser, open } = opens.page;
	await open(`/w/${pi}/${shop}/${sessions[OUTAGES]}?app=pi.coding.app`);
	await browser.wait(`document.querySelector('${BUTTON}')?.textContent.length > 0`);
	const host = await words(BUTTON);
	assert.notEqual(host, "This device");
	await shot("1-session");
	await menu();
	await browser.wait(`document.querySelectorAll("[data-gd-run-on-machine]").length === 1`);
	// A folder below the machine's home is written from "~", and the row's tooltip has all of it.
	const onDesk = `desk${sep}shop`;
	await reads("[data-gd-run-on-machine]:last-of-type", `${onDesk} · sqlite-storage`);
	// Where it works is the section's own line; the rows are where it can go on.
	assert.match(await words("[data-gd-section=machine] > :first-child"), new RegExp(`${host}.*here.shop`));
	const [second] = await machines();
	assert.ok(second!.startsWith(`Continue on ${DESK} | `) && second!.includes(`${onDesk} · sqlite-storage`), second);
	const tip = await browser.evaluate<string>(`document.querySelector("[data-gd-run-on-machine]:last-of-type").title`);
	assert.ok(tip.startsWith(deskFolder), tip);
	await shot("2-session-menu");
	await browser.colorScheme("light");
	await browser.wait("document.getAnimations().length === 0");
	await shot("2-session-menu-light");
	await browser.colorScheme("dark");
	await pick(DESK);
	await reads(BUTTON, DESK);
	await reads("[data-gd-section=machine]", DESK);
	await browser.wait(
		`document.querySelector('[data-gd-session="${sessions[OUTAGES]}"] [data-gd-machine]')?.ariaLabel === "On ${DESK}"`,
	);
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
		await menu(START_ON);
		// The project has no remote to clone from.
		await reads("[data-gd-run-on-machine]:last-of-type", "Choose a folder…");
		assert.match((await machines())[1]!, new RegExp(`^${DESK} \\| Choose a folder…$`));
		await shot("3-start-menu");
		await pick(DESK);
		await useDeskFolder("4-folder");
		await reads(START_ON, DESK);
		await shot("5-start-chosen");
		assert.equal(await words("[data-composer] [data-gd-run-on]"), "");
		await browser.click(START);
		await browser.type(START, "Water the plants");
		await browser.click("[data-composer-send]");
		await browser.wait("document.querySelector('[data-transcript]') !== null");
		await reads(BUTTON, DESK);
		assert.deepEqual(browser.errors, []);
	},
);

const PLACES = "[data-coding-start-places]";

/** Opens a session of `workspace` and waits until the page says where it works. */
async function openSession(workspace: string, session: string, machine: string): Promise<void> {
	await opens.page.open(`/w/${opens.pi}/${workspace === opens.pi ? "" : `${workspace}/`}${session}?app=pi.coding.app`);
	await reads(BUTTON, machine);
}
const pressNewIn = (project: string) =>
	press(opens.page.browser, `[data-gd-project="${project}"] [data-coding-item-of=place]`, "[data-gd-new-in]");
/** The sidebar says late that two copies changed a file, which moves the + it stands beside. */
const sharedShows = () => opens.page.browser.wait("document.querySelector('[data-gd-shared]') !== null");
/** Keeps what `workspace`'s start screen says of where the session runs, at every frame painted from now on. */
const watchFrames = (workspace: string) =>
	opens.page.browser.evaluate(`{
		window.painted = [];
		const start = '[data-coding-start-composer="${workspace}"]';
		const look = () => {
			for (const each of document.querySelectorAll(start + " ${PLACES}, " + start + " [data-gd-run-on]"))
				if (each.checkVisibility({ visibilityProperty: true })) window.painted.push(each.textContent);
			requestAnimationFrame(look);
		};
		requestAnimationFrame(look);
	}`);
/** What was painted without naming `machine`; fails where nothing was painted. */
const paintedWithout = async (machine: string) => {
	const painted = await opens.page.browser.evaluate<readonly string[]>("window.painted");
	assert.ok(painted.length > 0, "no frame was painted");
	return painted.filter((each) => !each.includes(machine));
};
const startsOn = async (machine: string) => {
	await reads(START_ON, machine);
	await opens.page.browser.wait(`document.querySelector("${PLACES}").checkVisibility({ visibilityProperty: true })`);
};
async function send(message: string): Promise<void> {
	const { browser } = opens.page;
	await browser.click(START);
	await browser.type(START, message);
	await browser.click("[data-composer-send]");
	await browser.wait("document.querySelector('[data-transcript]') !== null");
}
const where = () => opens.page.browser.evaluate<string>(`document.querySelector("${BUTTON}").title`);

it("starts on the open session's machine from a project's +, without a menu", { skip: BROWSER_SKIP }, async () => {
	const { shop, notes, sessions, deskFolder } = await world();
	const { browser } = opens.page;
	await openSession(shop, sessions[STORAGE]!, DESK);
	await sharedShows();
	await watchFrames(shop);
	await pressNewIn(shop);
	await startsOn(DESK);
	assert.deepEqual(await machines(), []);
	await shot("10-new-in");
	assert.deepEqual(await paintedWithout(DESK), []);
	await send("Keep the readings");
	await reads(BUTTON, DESK);
	assert.equal((await where()).split(". ")[0], `${DESK}: ${deskFolder}`);
	await browser.wait(`document.querySelectorAll('[data-gd-project="${shop}"] [data-gd-session]').length === 4`);
	await shot("11-session-after-new-in");
	// A project without a folder there keeps its default.
	await pressNewIn(notes);
	await startsOn(LOCAL);
	assert.deepEqual(browser.errors, []);
});

it("starts on the open session's machine from New session and the command menu", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions } = await world();
	const { browser } = opens.page;
	await openSession(shop, sessions[STORAGE]!, DESK);
	await watchFrames(shop);
	await browser.click("[data-gd-new]");
	await startsOn(DESK);
	assert.deepEqual(await paintedWithout(DESK), []);
	await shot("12-new-session");

	await browser.click(`a[href*="${sessions[GAPS]}"]`);
	await reads(BUTTON, LOCAL);
	await browser.click("[data-gd-new]");
	await startsOn(LOCAL);

	// The list is still moving as the start screen opens, and a press would land on the row beside this one.
	await browser.wait(STILL);
	await browser.click(`a[href*="${sessions[STORAGE]}"]`);
	await reads(BUTTON, DESK);
	for (const type of ["rawKeyDown", "keyUp"])
		await browser.call("Input.dispatchKeyEvent", { type, key: "k", windowsVirtualKeyCode: 75, modifiers: 2 });
	await browser.wait("document.querySelector('[data-gd-menu] [role=option]') !== null");
	await browser.type("[data-command-menu] input", "new session");
	await reads("[data-command-menu] [data-highlighted]", "New session");
	await browser.enter();
	await startsOn(DESK);
	assert.deepEqual(browser.errors, []);
});

it("takes the machine of the project's last session while no session is open", { skip: BROWSER_SKIP }, async () => {
	const { shop, notes, start } = await world();
	const { browser, open } = opens.page;
	await open("/?app=pi.coding.app");
	// The pinned one stands apart.
	await browser.wait(`document.querySelectorAll('[data-gd-project="${shop}"] [data-gd-session]').length === 3`);
	await sharedShows();
	await watchFrames(shop);
	await pressNewIn(shop);
	await startsOn(DESK);
	assert.deepEqual(await paintedWithout(DESK), []);
	await pressNewIn(notes);
	await startsOn(LOCAL);
	await start(shop, "Newer, here", "here", ["Done."]);
	await browser.wait(`document.querySelectorAll('[data-gd-project="${shop}"] [data-gd-session]').length === 4`);
	await pressNewIn(shop);
	await startsOn(LOCAL);
	assert.deepEqual(browser.errors, []);
});

it("leaves a machine picked on the start screen as it is", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions, start } = await world();
	const { browser } = opens.page;
	await openSession(shop, sessions[STORAGE]!, DESK);
	await sharedShows();
	await pressNewIn(shop);
	await startsOn(DESK);
	await menu(START_ON);
	await pick(LOCAL);
	await reads(START_ON, LOCAL);
	// The desk is now where the project was last worked on.
	await start(shop, "Meanwhile", "desk", ["Done."]);
	await browser.wait(`document.querySelectorAll('[data-gd-project="${shop}"] [data-gd-session]').length === 4`);
	await pressNewIn(shop);
	await startsOn(LOCAL);
	await send("Stay here");
	await reads(BUTTON, LOCAL);
	assert.deepEqual(browser.errors, []);
});

it("takes the project's default while the machine in use is offline", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions, deskOff } = await world();
	const { browser } = opens.page;
	await deskOff();
	await openSession(shop, sessions[STORAGE]!, DESK);
	await pressNewIn(shop);
	await startsOn(LOCAL);
	assert.ok(!(await words(PLACES)).includes(DESK));
	assert.deepEqual(browser.errors, []);
});

it("takes the very folder of the project the open session works in", { skip: BROWSER_SKIP }, async () => {
	const { shop, start } = await world();
	const { browser } = opens.page;
	const side = await mkdtemp(join(tmpdir(), "side-"));
	const aside = await start(shop, "On the side", "desk", ["Done."], side);
	await start(shop, "Latest", "desk", ["Done."]);
	await openSession(shop, aside, DESK);
	await sharedShows();
	await pressNewIn(shop);
	await startsOn(DESK);
	await send("Go on there");
	await reads(BUTTON, DESK);
	assert.ok((await where()).endsWith(side), await where());
	assert.deepEqual(browser.errors, []);
});

it("starts outside a project in a scratch folder of the machine in use", { skip: BROWSER_SKIP }, async () => {
	const { pi, start, deskFolder } = await world();
	const { browser } = opens.page;
	const outside = await start(pi, "Outside", "desk", ["Done."]);
	await openSession(pi, outside, DESK);
	await watchFrames(pi);
	await browser.click("[data-gd-new]");
	await startsOn(DESK);
	await reads(PLACES, `without a project at ${DESK}`);
	assert.deepEqual(await paintedWithout(DESK), []);
	await send("Think aloud");
	await reads(BUTTON, DESK);
	assert.ok(!(await where()).includes(deskFolder), await where());
	assert.deepEqual(browser.errors, []);
});

/**
 * Presses `control`, then Send as soon as the start screen's message box has it, as someone quick with a draft kept from
 * before.
 */
const pressThenSend = (control: string) =>
	opens.page.browser.evaluate(`{
		new MutationObserver((changes, observer) => {
			const send = document.querySelector(
				'[data-coding-start-composer] [data-composer-send]:not([disabled], [aria-disabled="true"], [data-disabled])',
			);
			if (send === null) return;
			observer.disconnect();
			send.click();
		}).observe(document.body, { subtree: true, childList: true, attributes: true });
		document.querySelector('${control}').click();
	}`);
/** Waits for the session that `message` started, and says where it works. */
async function startedOn(message: string, machine: string): Promise<void> {
	const { browser } = opens.page;
	await browser.wait(`document.querySelector('[data-transcript]')?.textContent.includes(${JSON.stringify(message)})`);
	await browser.wait(`document.querySelector('${BUTTON}') !== null`);
	assert.ok((await words(BUTTON)).includes(machine), `${message} started on ${await words(BUTTON)}`);
}

it("starts a message sent at once on the machine in use", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions } = await world();
	const { browser, open } = opens.page;
	const newInShop = `[data-gd-project="${shop}"] [data-gd-new-in]`;
	/** Leaves a message unsent on the shop's start screen. */
	const keep = async (message: string) => {
		await pressNewIn(shop);
		await startsOn(DESK);
		await browser.click(START);
		await browser.type(START, message);
	};
	await openSession(shop, sessions[STORAGE]!, DESK);
	await sharedShows();
	await keep("From the open session");
	await browser.click(`a[href*="${sessions[STORAGE]}"]`);
	await reads(BUTTON, DESK);
	await pressThenSend(newInShop);
	await startedOn("From the open session", DESK);

	await keep("From the last session");
	await open("/?app=pi.coding.app");
	await browser.wait(`document.querySelector('${newInShop}') !== null`);
	await pressThenSend(newInShop);
	await startedOn("From the last session", DESK);
	assert.deepEqual(browser.errors, []);
});

it("applies the same rule to a project picked on the start screen", { skip: BROWSER_SKIP }, async () => {
	const { shop, notes, sessions } = await world();
	const { browser } = opens.page;
	const work = async (project: string) => {
		await browser.click("[data-coding-start-composer] [data-coding-where]");
		await browser.wait("document.querySelector('[data-command-menu] [role=option]') !== null");
		await browser.type("[data-command-menu] input", project);
		await reads("[data-command-menu] [data-highlighted]", project);
		await browser.enter();
		await reads("[data-coding-start-places]", project);
	};
	await openSession(shop, sessions[STORAGE]!, DESK);
	// The notes have no folder on the desk.
	await pressNewIn(notes);
	await startsOn(LOCAL);
	await work("shop");
	await startsOn(DESK);
	await work("Field notes");
	await startsOn(LOCAL);
	await work("shop");
	await startsOn(DESK);
	await send("Picked here");
	await startedOn("Picked here", DESK);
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
	await reads("[data-gd-run-on-machine]", "Choose a folder…");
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
	await reads("[data-gd-run-on-machine][aria-disabled=true]", DESK);
	assert.match((await machines()).find((each) => each.startsWith(DESK))!, /\| Offline \| disabled$/);
	await shot("8-offline");
	await browser.click("[data-gd-run-on-other]");
	await reads("[data-command-menu]", "Other machines");
	assert.deepEqual(browser.errors, []);
});
