// The Settings screen in sections, as a person uses it on a Pi as untidy as a real one: finding an entry, what is set
// here and above, what changed from the default, a phone's one column, and Pi Roam's own screen back.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	type OpenedPage,
	PHONE,
	SHOTS,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { CERTIFICATES, openShop, type Shop } from "../../../test/shop.ts";

const PLUGINS = join(import.meta.dirname, "..", "..");
const ALL = ["gd-ui", "gd-git", "text-generator"].map((name) => join(PLUGINS, name));
const BROKEN = join(PLUGINS, "..", "test", "broken");
const NAV = "[data-gd-settings-nav]";
const ENTRY = "[data-gd-settings-entry]";
const TITLE = "[data-gd-settings-title]";
const SEARCH = `${NAV} input`;
const HIT = "[data-gd-settings-hit]";
const category = (name: string) => `[data-gd-settings-category="${name}"]`;
const item = (id: string) => `[data-gd-settings-item="${id}"]`;
const link = (id: string) => `[data-gd-settings-link="${id}"]`;
const reset = (part: string) => `[data-gd-settings-reset="${part}"]`;

let shop: Shop | undefined;
let page: OpenedPage;
let press: (selector: string) => Promise<void>;
afterEach(async () => {
	await shop?.close();
	shop = undefined;
});

const there = (expression: string) => page.browser.wait(expression);
const has = (selector: string) => there(`document.querySelector(${JSON.stringify(selector)}) !== null`);
const gone = (selector: string) => there(`document.querySelector(${JSON.stringify(selector)}) === null`);
const says = (selector: string, words: string) =>
	there(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(words)})`);
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `gd-ui-screen-${name}.png`));

async function key(name: string, windowsVirtualKeyCode: number, text?: string, code = name): Promise<void> {
	const event = { key: name, code, windowsVirtualKeyCode };
	await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...event, text });
	await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

/** The selector of the navigation's item that reads `title`, once it is there. */
async function named(title: string): Promise<string> {
	const found = `[...document.querySelectorAll("${NAV} [data-gd-settings-item]")].find((each) => each.firstElementChild?.textContent === ${JSON.stringify(title)})`;
	await there(`${found} !== undefined`);
	return `${NAV} ${item(await page.browser.evaluate<string>(`${found}.dataset.gdSettingsItem`))}`;
}

async function unfold(name: string): Promise<void> {
	const head = `${category(name)} > button`;
	await has(head);
	if (
		await page.browser.evaluate<boolean>(
			`document.querySelector('${head}').getAttribute("aria-expanded") === "false"`,
		)
	)
		await press(head);
}

async function choose(name: string, title: string): Promise<void> {
	await unfold(name);
	await press(await named(title));
	await says(TITLE, title);
}

async function opened(viewport: typeof DESKTOP | typeof PHONE, plugins = ALL): Promise<Shop> {
	shop = await openShop(plugins, viewport);
	page = shop.page;
	press = viewport === PHONE ? (selector) => tap(page.browser, selector) : (selector) => page.browser.click(selector);
	return shop;
}

const settingsOf = (...path: readonly string[]) => page.open(`/w/${path.join("/")}/-/~settings?app=pi.coding.app`);

it("opens on Common beside the navigation, and each entry keeps the navigation", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP);
	await page.open("/?app=pi.coding.app");
	await press("[data-coding-pi-settings]");
	await has("[data-gd-settings-preferences]");
	await has(`${NAV} ${item("common")}[aria-current="page"]`);
	await has(link("profile"));
	await assertButtonsReached(
		page.browser,
		"[data-gd-settings-elsewhere]",
		["profile", "preferences", "keys", "sign-ins"].map(link),
	);
	await shot("common");

	await has("[data-gd-pinned]");
	await page.browser.evaluate(`(() => {
		window.blinks = 0;
		new MutationObserver((records) => {
			for (const { removedNodes } of records)
				for (const node of removedNodes) if (node.matches?.("[data-gd-pinned]")) window.blinks++;
		}).observe(document.querySelector("[data-coding-sidebar]"), { childList: true, subtree: true });
	})()`);
	await page.browser.evaluate(`document.querySelector("${NAV}").dataset.kept = "yes"`);
	await choose("appearance", "gd-ui");
	await has(`${NAV}[data-kept]`);
	await has(`${ENTRY} [data-gd-group]`);
	await choose("sessions", "Session defaults");
	await has(`${NAV}[data-kept]`);
	await has(`${NAV} [aria-current="page"]`);
	await shot("entry");
	await page.browser.back();
	await says(TITLE, "gd-ui");
	await press(`${NAV} ${item("common")}`);
	await has("[data-gd-settings-preferences]");
	await has(`${NAV}[data-kept]`);
	assert.equal(await page.browser.evaluate("window.blinks"), 0, "the pinned sessions stay as entries open");
	assert.deepEqual(page.browser.errors, []);
});

it("shows Common without the plugins that add rows to it", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, [join(PLUGINS, "gd-ui")]);
	await settingsOf(shop!.pi);
	await has("[data-gd-settings-preferences]");
	await has("[data-gd-settings-new-model]");
	await gone("[data-text-generator-common], [data-commits-common]");
	await gone("[data-gd-settings-changed-fold]");
	assert.deepEqual(page.browser.errors, []);
});

it("finds an entry and a switch by words, and opens it by the keys", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP);
	await settingsOf(shop!.pi);
	await has("[data-gd-settings-preferences]");
	await key("/", 191, "/", "Slash");
	await there(`document.activeElement === document.querySelector('${SEARCH}')`);
	await page.browser.type(SEARCH, "defaults");
	await says(HIT, "Session defaults");
	await gone(category("sessions"));
	await shot("search");
	await key("Enter", 13, "\r");
	await says(TITLE, "Session defaults");
	await gone(HIT);
	await has(category("sessions"));

	await page.browser.type(SEARCH, "nothing is called this");
	await says(`${NAV} [role="listbox"]`, "No settings found");
	await key("Escape", 27);
	await gone('[role="listbox"]');

	await page.browser.type(SEARCH, "one message box");
	await says(HIT, "One message box");
	await key("Enter", 13, "\r");
	await has('[data-gd-switch="box"]');
	await there(`(() => {
		const { top, bottom } = document.querySelector('[data-gd-switch="box"]').getBoundingClientRect();
		return top >= 0 && bottom <= innerHeight;
	})()`);

	await page.browser.type(SEARCH, "e");
	await has(`${HIT}:nth-child(2)`);
	await key("ArrowDown", 40);
	await has(`${HIT}:nth-child(2)[aria-selected="true"]`);
	await key("ArrowUp", 38);
	await has(`${HIT}:first-child[aria-selected="true"]`);
	assert.deepEqual(page.browser.errors, []);
});

it(
	"shows a project what it inherits, overrides it there, and turns it off and on",
	{
		skip: BROWSER_SKIP,
	},
	async () => {
		const { pi, shop: project } = await opened(DESKTOP);
		await settingsOf(pi, project);
		await has("[data-gd-settings-set]");
		await gone("[data-gd-settings-preferences]");

		await choose("prompt", "AGENTS.md files");
		await has(`${ENTRY}[data-gd-settings-from="above"]`);
		await says("[data-gd-settings-from-line]", "From Global");
		await has("[data-gd-settings-edit]");
		await assertButtonsReached(page.browser, "[data-gd-settings-from-line]", [
			"[data-gd-settings-override]",
			"[data-gd-settings-edit]",
		]);
		await shot("inherited");
		await press("[data-gd-settings-override]");
		await press("[data-things-make-go]");
		await has(`${ENTRY}[data-gd-settings-from="here"]`);
		await gone("[data-gd-settings-from-line]");
		await says("[data-gd-settings-set] [data-gd-settings-item][aria-current]", "AGENTS.md files");

		await choose("tools", "Skills");
		const off = "[data-gd-settings-hide] [role=switch], [data-gd-settings-hide][role=switch]";
		await press(off);
		await press(`${NAV} ${item("disabled")}`);
		const row = "[data-gd-settings-disabled] li";
		await says(row, "Skills");
		await assertButtonsReached(page.browser, row, ["[data-gd-settings-enable]"]);
		await shot("disabled");
		await press("[data-gd-settings-enable]");
		await gone(`${NAV} ${item("disabled")}`);
		assert.deepEqual(page.browser.errors, []);
	},
);

it("adds a thing to a project, renames it, and deletes it", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop: project } = await opened(DESKTOP);
	await settingsOf(pi, project);
	await press(`${NAV} ${item("new")}`);
	await press('[data-things-make*="instructions"]');
	await press("[data-things-make-go]");
	await has(`${ENTRY}[data-gd-settings-from="here"]`);
	await has("[data-gd-settings-set] [data-gd-settings-item][aria-current]");
	// New instructions open on their text.
	await has('[role="dialog"] textarea');
	await key("Escape", 27);
	await gone('[role="dialog"]');

	await press("[data-gd-settings-more]");
	await press("[data-gd-settings-rename-start]");
	await has("[data-gd-settings-rename]");
	await page.browser.type("[data-gd-settings-rename]", "Tide rules");
	await key("Enter", 13, "\r");
	await says(TITLE, "Tide rules");
	await says("[data-gd-settings-set]", "Tide rules");

	await press("[data-gd-settings-more]");
	await press("[data-gd-settings-delete]");
	await press("[data-gd-settings-confirm-delete] [data-things-confirm-go]");
	await has("[data-gd-settings-set]");
	await there(`!document.querySelector("[data-gd-settings-set]").textContent.includes("Tide rules")`);
	assert.deepEqual(page.browser.errors, []);
});

it("lists what differs from the default on Common, and resets it", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP);
	await settingsOf(shop!.pi);
	const naming = '[data-text-generator-common="names"]';
	const fold = "[data-gd-settings-changed-fold]";
	await has(naming);
	await gone(fold);
	await press(naming);
	await press("[data-gd-settings-bigger]");
	await has('[data-gd-settings-changed="2"]');
	await press(`${fold} > button`);
	await page.browser.settled(fold);
	const row = `${fold} li:has(${reset("gdezan.text-generator.names")})`;
	await assertButtonsReached(page.browser, row, [reset("gdezan.text-generator.names")]);
	await shot("changed");
	await press(reset("gdezan.text-generator.names"));
	await there(`document.querySelector('${naming}').getAttribute("aria-checked") === "true"`);
	await has('[data-gd-settings-changed="1"]');
	await press(`${fold} [data-gd-settings-reset]`);
	await gone(fold);
	assert.deepEqual(page.browser.errors, []);
});

it("counts the model for new sessions as changed, and resets only the model", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP);
	const { server, as } = page;
	const workspace = shop!.pi;
	const provider = await testModelProvider(server, { workspace, by: as, script: [], name: "Tide models" }, context);
	const client = await server.client(as, context);
	const defaults = async (ctx: Ctx<PiRoamPrincipal>) => {
		const list = await ctx.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from: "" });
		const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("the defaults", ctx)))!.rows;
		return ctx.get(SessionDefaultsKind.contract, { workspace, thing: idOf(SessionDefaultsKind, row!)! });
	};
	await client.root(async (ctx) => {
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		await withTicks(await defaults(ctx), "edit")!.setFields({ model, shared: false }, ctx);
	}, context);

	await settingsOf(workspace);
	const fold = "[data-gd-settings-changed-fold]";
	await has('[data-gd-settings-changed="1"]');
	await press(`${fold} > button`);
	await page.browser.settled(fold);
	await press(reset("new-model"));
	await gone(fold);
	const after = await client.root(async (ctx) => {
		const { defaults: value } = await defaults(ctx);
		return until(value!, (each) => each?.model === null, within("the model reset", ctx));
	}, context);
	assert.equal(after?.shared, false);
	assert.deepEqual(page.browser.errors, []);
});

it("counts both of two quick presses on the text size", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP);
	await settingsOf(shop!.pi);
	const row = "[data-gd-settings-size]";
	await has(row);
	await assertButtonsReached(page.browser, row, ["[data-gd-settings-smaller]", "[data-gd-settings-bigger]"]);
	const size = () => page.browser.evaluate<number>(`parseInt(document.querySelector("${row} output").textContent)`);
	const before = await size();
	await page.browser.evaluate(`(async () => {
		const button = document.querySelector("[data-gd-settings-bigger]");
		button.click();
		for (let turn = 0; turn < 3; turn++) await new Promise(queueMicrotask);
		button.click();
	})()`);
	await there(`document.querySelector("${row} output").textContent === "${before + 2} px"`);
	await page.open("/?app=pi.coding.app");
	await settingsOf(shop!.pi);
	await has(row);
	assert.equal(await size(), before + 2);
	assert.deepEqual(page.browser.errors, []);
});

it("keeps its entries inside a session's Settings tab, with Back", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop: project, sessions } = await opened(DESKTOP);
	const session = sessions[CERTIFICATES]!;
	await page.open(`/w/${pi}/${project}/${session}/-/~side/pi.coding.session-settings?app=pi.coding.app`);
	const tab = "[data-coding-session-settings]";
	await choose("sessions", "Session defaults");
	await has(`${tab} ${ENTRY}[data-gd-settings-from="above"]`);
	await gone(`${tab} ${NAV}`);
	await press("[data-coding-session-settings-back]");
	await has(`${tab} ${NAV}`);
	await gone(ENTRY);
	await has(`${category("sessions")} > button[aria-expanded="true"]`);
	assert.deepEqual(page.browser.errors, []);
});

it("offers Pi Roam's own screen when an entry fails to draw", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, [...ALL, BROKEN]);
	await settingsOf(shop!.pi);
	await unfold("more");
	await press(await named("Broken"));
	await says("[data-gd-settings-failed]", "broken on purpose");
	await press("[data-gd-settings-off]");
	await gone("[data-gd-settings-failed]");
	await settingsOf(shop!.pi);
	await has("[data-things-list]");
	await gone("[data-gd-settings]");
	assert.ok(page.browser.errors.join().includes("broken on purpose"));
});

it("shows an invite link's address again, to copy", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP);
	const workspace = shop!.pi;
	const client = await page.server.client(page.as, context);
	await client.root(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
		await share.invite({ note: "for Bo", role: "viewer", uses: 1 }, ctx);
	}, context);

	await settingsOf(workspace);
	await unfold("people");
	await press(`${NAV} ${item("links")}`);
	await press("[data-gd-settings-invite]");
	await press("[data-gd-settings-invite-show]");
	const address = "[data-gd-settings-invite-address]";
	await has(address);
	await has("[data-gd-settings-invite-local]");
	await page.browser.settled("[data-gd-settings-invite-sheet]");
	await assertButtonsReached(page.browser, address, ["[data-gd-settings-invite-copy]"]);
	await shot("invite");
	assert.deepEqual(page.browser.errors, []);
});

it("on a phone shows the navigation or one page, and Back returns", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE);
	await settingsOf(shop!.pi);
	await has(NAV);
	await gone("[data-gd-settings-preferences]");
	await press(`${NAV} ${item("common")}`);
	await has("[data-gd-settings-preferences]");
	await gone(NAV);
	await shot("phone-common");
	await press("[data-gd-settings-back]");
	await has(NAV);

	await choose("appearance", "gd-ui");
	await gone(NAV);
	await shot("phone-entry");
	await press("[data-gd-settings-back]");
	await has(NAV);
	await has(`${category("appearance")} > button[aria-expanded="true"]`);
	await choose("appearance", "gd-ui");
	await page.browser.back();
	await has(NAV);
	assert.deepEqual(page.browser.errors, []);
});

it("gives Pi Roam's own screen back while its piece is off", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP);
	await settingsOf(shop!.pi);
	await choose("appearance", "gd-ui");
	await press('[data-gd-group="look"]');
	await press('[data-gd-switch="settings"]');
	await has('[data-things-thing-settings] [data-gd-switch="settings"]');
	await gone("[data-gd-settings]");
	await settingsOf(shop!.pi);
	await has("[data-things-list]");
	await gone("[data-gd-settings]");
	assert.deepEqual(page.browser.errors, []);
});
