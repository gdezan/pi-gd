// The message box's button in a real page, with a real session worker and a model of its own for each role.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap, tapInGear } from "../../../test/pointer.ts";
import { type Mode, OrchestrationKind, SLOTS } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const beside = (name: string) => join(PLUGIN, "..", name);
const START = "[data-coding-start-composer] [role=textbox]";
const BUTTON = "[data-orchestrate]";
const PANEL = "[data-orchestrate-panel]";

const MAIN = [
	callAnswer("codemode", {
		// Two write at once only where each can have a worktree, which needs a commit.
		code: `
			await tools.bash({ command: "git init -q && git -c user.name=Ann -c user.email=ann@example.com commit -q --allow-empty -m Start" });
			await tools.pi__subagents__tools__spawn({ name: "worker-csv-writer", task: "Write toCsv(notes)." });
			await tools.pi__subagents__tools__spawn({ name: "designer-export-button", task: "Draw the button." });
			return "started";`,
	}),
	"Two subagents are at work.",
];
const SCRIPTS: Readonly<Record<string, readonly string[]>> = {
	Worker: [callAnswer("bash", { command: "sleep 12" }), "One row for each note, 6 tests pass"],
	Reviewer: ["VERDICT: APPROVE"],
	Other: ["Hello."],
};

let page: OpenedPage;
afterEach(() => page?.close(context));

async function opened(viewport: Viewport, colorScheme: "dark" | "light") {
	const place = viewport === PHONE ? "" : "[data-gd-beside-model] ";
	const plugins = [
		PLUGIN,
		...["gd-ui", "subagent-threads", "gd-git", "text-generator"].map(beside),
		TEST_MODEL_PROVIDER,
	];
	page = await openPage({ plugins, as: owner, viewport, colorScheme }, context);
	const { server, as } = page;
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = (name: string, script: readonly string[]) =>
		testModelProvider(server, { workspace: pi, by: as, name, script: [...script] }, context);
	const made = new Map<string, Awaited<ReturnType<typeof provider>>>();
	// The newest one is offered first, which is what a new session starts with.
	for (const [name, script] of [...Object.entries(SCRIPTS), ["Main", MAIN] as const])
		made.set(name, await provider(name, script));
	const choice = (name: string) => ({
		provider: made.get(name)!,
		model: ids.model("faux-1"),
		thinking: "off" as const,
	});
	await (await server.client(as, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: OrchestrationKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the thing", ctx))).rows;
		const thing = await ctx.get(OrchestrationKind.contract, { workspace: pi, thing: idOf(OrchestrationKind, row!)! });
		await withTicks(thing, "edit")!.setModels(
			{ lead: choice("Other"), worker: choice("Worker"), reviewer: choice("Reviewer") },
			ctx,
		);
	}, context);
	await page.open("/?app=pi.coding.app");
	// A phone opens on the list, and the start screen slides in beside it.
	if (viewport === PHONE) {
		await tapInGear(page.browser, "[data-gd-new]");
		await page.browser.wait(`document.querySelector("[data-coding-drawer-kept]")?.checkVisibility() === false`);
	}
	await page.browser.wait(
		`document.querySelector('${START}') !== null && document.querySelector('${place}${BUTTON}') !== null`,
	);
	// The button stands after the model's name, and moves as it loads.
	await page.browser.settled("[data-coding-start-composer]");
	return pi;
}
const mode = (is: Mode) =>
	page.browser.wait(`document.querySelector('[data-coding-session] ${BUTTON}')?.dataset.orchestrate === "${is}"`);
const modeButton = (is: Mode) => `${PANEL} [data-orchestrate-mode="${is}"]`;
async function startTeam(): Promise<void> {
	const { browser } = page;
	await browser.click(BUTTON);
	await browser.settled(PANEL);
	assert.equal(await browser.evaluate(`document.querySelector('${BUTTON}').dataset.orchestrate`), "solo");
	await browser.wait(`document.querySelectorAll('${PANEL} [data-orchestrate-slot]').length === ${SLOTS.length}`);
	await assertButtonsReached(browser, `${PANEL} [data-orchestrate-modes]`, [
		'[data-orchestrate-mode="solo"]',
		'[data-orchestrate-mode="team"]',
		'[data-orchestrate-mode="relay"]',
	]);
	await browser.click(modeButton("team"));
	await browser.wait(`document.querySelector('${BUTTON}').dataset.orchestrate === "team"`);
}
/** Names the models in the open menu, and finds the new preset pressed and its buttons in reach. */
async function savePreset(name: string): Promise<void> {
	const { browser } = page;
	await browser.click(`${PANEL} [data-orchestrate-preset-save]`);
	await browser.type(`${PANEL} [data-orchestrate-preset-name]`, name);
	await browser.enter();
	await browser.wait(`document.querySelector('${PRESET(name)}')?.getAttribute("aria-pressed") === "true"`);
	await browser.settled(PANEL);
	await assertButtonsReached(browser, `${PANEL} [data-orchestrate-presets]`, [
		'[data-orchestrate-preset="Tiered"]',
		`[data-orchestrate-preset="${name}"]`,
		`[data-orchestrate-preset-delete="${name}"]`,
	]);
}
/** Deletes the preset in use, and finds the focus on a control that works. */
async function deletePreset(name: string): Promise<void> {
	const { browser } = page;
	await browser.click(`${PANEL} [data-orchestrate-preset-delete="${name}"]`);
	await browser.settled("[data-orchestrate-preset-delete-confirm]");
	await browser.click("[data-orchestrate-preset-delete-confirm] button:last-of-type");
	await browser.wait(
		`document.querySelector('${PRESET(name)}') === null && document.querySelector("[data-orchestrate-preset-delete-confirm]") === null`,
	);
	await browser.wait(`document.activeElement?.matches('${PANEL} [data-orchestrate-preset-save]')`);
}
const PRESET = (name: string) => `${PANEL} [data-orchestrate-preset="${name}"]`;
/** Gives `slot` the first model of `provider` in the open menu. */
async function choose(slot: string, provider: string): Promise<void> {
	const { browser } = page;
	await browser.click(`${PANEL} [data-orchestrate-slot="${slot}"] [data-providers-model-trigger]`);
	await browser.wait(`document.querySelector('[data-providers-models]') !== null`);
	await browser.type("[data-providers-search]", provider);
	await browser.wait(`document.querySelectorAll('[data-providers-models] [data-providers-model]').length === 2`);
	await browser.click(`[data-providers-models] [data-providers-model="faux-1"]`);
	await browser.wait(`document.querySelector('[data-providers-models]') === null`);
}
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `orchestrate-${name}.png`));
/** Pi Roam says in the console that subagent-threads' cards stand in for its own. */
const errors = () => page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));

it(
	"starts a session with a team, each role on its slot's model, and names the models as a preset",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened(DESKTOP, "dark");
		const { browser } = page;
		await startTeam();
		// A model chosen before the session is there goes with it.
		await choose("lead", "worker");
		await shot("1-start");
		await browser.escape();
		await browser.click(START);
		await browser.type(START, "Add CSV export for notes.");
		await browser.click("[data-composer-send]");
		await mode("team");
		await browser.wait(`document.querySelectorAll('[data-orchestrate-marker="team"]').length === 1`);
		await browser.wait(`document.querySelectorAll('[data-subagent-line="working"]').length === 2`);
		assert.equal(await browser.evaluate(`document.querySelector('[data-coding-session] ${BUTTON}').innerText`), "");
		await browser.wait(`document.querySelector('[data-coding-session] ${BUTTON}').title.includes("2 subagents")`);
		await browser.click(`[data-coding-session] ${BUTTON}`);
		await browser.wait(`document.querySelectorAll('${PANEL} [data-orchestrate-agent]').length === 2`);
		await browser.wait(`document.querySelectorAll('${PANEL} [data-orchestrate-slot]').length === ${SLOTS.length}`);
		const slots = await browser.evaluate<readonly string[]>(
			`[...document.querySelectorAll('${PANEL} [data-orchestrate-slot]')].map((row) => row.dataset.orchestrateSlot)`,
		);
		assert.deepEqual(slots, [...SLOTS]);
		await browser.settled(PANEL);
		await shot("2-panel");
		await browser.escape();
		// Each answer is its role's model's own.
		await browser.wait(`document.body.innerText.includes("One row for each note, 6 tests pass")`);
		await browser.wait(`document.querySelectorAll('[data-subagent-line="done"]').length === 2`);
		assert.equal(await browser.evaluate(`document.body.innerText.includes("Hello.")`), false);
		await shot("3-done");

		await browser.click(`[data-coding-session] ${BUTTON}`);
		await browser.wait(`document.querySelector('${PANEL}') !== null`);
		const save = `${PANEL} [data-orchestrate-save]`;
		await choose("worker", "other");
		await browser.wait(`document.querySelector('${save}')?.disabled === false`);
		await shot("4-chosen");
		await browser.click(save);
		await browser.wait(`document.querySelector('${save}').disabled`);
		await savePreset("My fleet");
		await shot("7-preset");
		await choose("worker", "worker");
		await browser.wait(`document.querySelector('${PRESET("My fleet")}').getAttribute("aria-pressed") === "false"`);
		await browser.click(`${PANEL} [data-orchestrate-preset-save]`);
		await browser.type(`${PANEL} [data-orchestrate-preset-name]`, "MY FLEET");
		await browser.enter();
		await browser.wait(
			`document.querySelector('${PANEL}').innerText.includes("There is a preset of that name already")`,
		);
		await browser.settled(PANEL);
		await shot("10-name-taken");
		await browser.escape();
		await browser.wait(`document.activeElement?.matches('${PANEL} [data-orchestrate-preset]:not(:disabled)')`);
		await browser.click(PRESET("My fleet"));
		await browser.wait(`document.querySelector('${PRESET("My fleet")}').getAttribute("aria-pressed") === "true"`);
		await deletePreset("My fleet");
		await browser.click(modeButton("relay"));
		await mode("relay");
		await browser.click(modeButton("solo"));
		await mode("solo");
		await browser.wait(`document.querySelectorAll('[data-orchestrate-marker="solo"]').length === 1`);
		await browser.escape();
		await browser.click(`[data-coding-session] ${BUTTON}`);
		await browser.wait(`document.querySelector('${modeButton("solo")}') !== null`);
		await mode("solo");
		assert.deepEqual(errors(), []);
	},
);

it("fits a phone", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE, "light");
	const { browser } = page;
	await startTeam();
	await shot("5-phone-start");
	await browser.escape();
	await browser.click(START);
	await browser.type(START, "Add CSV export for notes.");
	await browser.click("[data-composer-send]");
	await mode("team");
	await browser.click(`[data-coding-session] ${BUTTON}`);
	await browser.wait(`document.querySelector('${PANEL}') !== null`);
	await browser.settled(PANEL);
	await savePreset("My fleet");
	await shot("6-phone-panel");
	await deletePreset("My fleet");
	await tap(browser, modeButton("relay"));
	await mode("relay");
	assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	assert.deepEqual(errors(), []);
});

for (const [viewport, scheme, name] of [
	[DESKTOP, "light", "8-settings"],
	[PHONE, "dark", "9-settings-phone"],
] as const)
	it(`has the models and presets in Settings (${name})`, { skip: BROWSER_SKIP }, async () => {
		const pi = await opened(viewport, scheme);
		const { browser } = page;
		await page.open(`/w/${pi}/settings`);
		const category = '[data-gd-settings-category="sessions"]';
		await browser.click(`${category} > button`);
		const entry = `[...document.querySelectorAll('${category} [data-gd-settings-item]')].find((each) => each.textContent.includes("Orchestrate"))`;
		await browser.wait(`${entry} !== undefined`);
		await browser.click(
			`[data-gd-settings-item="${await browser.evaluate<string>(`${entry}.dataset.gdSettingsItem`)}"]`,
		);
		await browser.wait(`document.querySelectorAll('[data-orchestrate-slot]').length === ${SLOTS.length}`);
		await browser.settled("[data-orchestrate-presets]");
		await assertButtonsReached(browser, "[data-orchestrate-presets]", [
			'[data-orchestrate-preset="Tiered"]',
			"[data-orchestrate-preset-save]",
		]);
		await shot(name);
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		assert.deepEqual(errors(), []);
	});
