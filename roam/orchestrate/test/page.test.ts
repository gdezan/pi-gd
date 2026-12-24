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
import { OrchestrationKind, ROLES } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const beside = (name: string) => join(PLUGIN, "..", name);
const START = "[data-coding-start-composer] [role=textbox]";
const BUTTON = "[data-orchestrate]";
const PANEL = "[data-orchestrate-panel]";

const MAIN = [
	callAnswer("codemode", {
		code: `
			await tools.pi__subagents__tools__spawn({ name: "worker-csv-writer", task: "Write toCsv(notes)." });
			await tools.pi__subagents__tools__spawn({ name: "reviewer-round-1", task: "Review it." });
			return "started";`,
	}),
	"Two subagents are at work.",
];
const SCRIPTS: Readonly<Record<string, readonly string[]>> = {
	Worker: [callAnswer("bash", { command: "sleep 12" }), "One row for each note, 6 tests pass"],
	Reviewer: [callAnswer("bash", { command: "sleep 14" }), "VERDICT: APPROVE"],
	Other: ["Hello."],
};

let page: OpenedPage;
afterEach(() => page?.close(context));

async function opened(viewport: Viewport, colorScheme: "dark" | "light") {
	const place = viewport === PHONE ? "" : "[data-gd-beside-model] ";
	const plugins = [PLUGIN, ...["gd-ui", "subagent-threads", "favorite-models"].map(beside), TEST_MODEL_PROVIDER];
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
		await withTicks(thing, "edit")!.setRoles(
			{
				specialist: choice("Other"),
				designer: choice("Other"),
				worker: choice("Worker"),
				reviewer: choice("Reviewer"),
			},
			ctx,
		);
	}, context);
	await page.open("/?app=pi.coding.app");
	await page.browser.wait(
		`document.querySelector('${START}') !== null && document.querySelector('${place}${BUTTON}') !== null`,
	);
	// The button stands after the model's name, and moves as it loads.
	await page.browser.settled("[data-coding-start-composer]");
}
const mode = (on: "on" | "off") =>
	page.browser.wait(`document.querySelector('[data-coding-session] ${BUTTON}')?.dataset.orchestrate === "${on}"`);
async function turnOn(): Promise<void> {
	const { browser } = page;
	await browser.click(BUTTON);
	await browser.settled(PANEL);
	assert.equal(await browser.evaluate(`document.querySelector('${BUTTON}').dataset.orchestrate`), "off");
	await browser.click(`${PANEL} [data-orchestrate-switch]`);
	await browser.wait(`document.querySelector('${BUTTON}').dataset.orchestrate === "on"`);
}
/** Gives `role` the first model of `provider` in the open menu. */
async function choose(role: string, provider: string): Promise<void> {
	const { browser } = page;
	await browser.click(`${PANEL} [data-orchestrate-role="${role}"] [data-providers-model-trigger]`);
	await browser.wait(`document.querySelector('[data-providers-models]') !== null`);
	await browser.type("[data-providers-search]", provider);
	await browser.wait(`document.querySelectorAll('[data-providers-models] [data-providers-model]').length === 2`);
	await browser.click(`[data-providers-models] [data-providers-model="faux-1"]`);
	await browser.wait(`document.querySelector('[data-providers-models]') === null`);
}
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `orchestrate-${name}.png`));
/** Pi Roam says in the console that subagent-threads' cards stand in for its own. */
const errors = () => page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));

it("starts a session that orchestrates, each role on its model", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark");
	const { browser } = page;
	await turnOn();
	// A model chosen before the session is there goes with it.
	await choose("reviewer", "worker");
	await shot("1-start");
	await browser.escape();
	await browser.click(START);
	await browser.type(START, "Add CSV export for notes.");
	await browser.click("[data-composer-send]");
	await mode("on");
	await browser.wait(`document.querySelectorAll('[data-orchestrate-marker="on"]').length === 1`);
	await browser.wait(`document.querySelectorAll('[data-subagent-line="working"]').length === 2`);
	assert.equal(await browser.evaluate(`document.querySelector('[data-coding-session] ${BUTTON}').innerText`), "");
	await browser.wait(`document.querySelector('[data-coding-session] ${BUTTON}').title.includes("2 subagents")`);
	await browser.click(`[data-coding-session] ${BUTTON}`);
	await browser.wait(`document.querySelectorAll('${PANEL} [data-orchestrate-agent]').length === 2`);
	await browser.wait(`document.querySelectorAll('${PANEL} [data-orchestrate-role]').length === ${ROLES.length}`);
	const roles = await browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll('${PANEL} [data-orchestrate-role]')].map((row) => row.dataset.orchestrateRole)`,
	);
	assert.deepEqual(roles, [...ROLES]);
	await browser.settled(PANEL);
	await shot("2-panel");
	await browser.escape();
	// Each answer is its role's model's own.
	await browser.wait(`document.body.innerText.includes("One row for each note, 6 tests pass")`);
	await browser.wait(`document.querySelectorAll('[data-subagent-line="done"]').length === 2`);
	assert.equal(await browser.evaluate(`document.body.innerText.includes("VERDICT: APPROVE")`), false);
	await shot("3-done");

	await browser.click(`[data-coding-session] ${BUTTON}`);
	await browser.wait(`document.querySelector('${PANEL}') !== null`);
	const save = `${PANEL} [data-orchestrate-save]`;
	await choose("worker", "other");
	await browser.wait(`document.querySelector('${save}')?.disabled === false`);
	await shot("4-chosen");
	await browser.click(save);
	await browser.wait(`document.querySelector('${save}').disabled`);
	await browser.click(`${PANEL} [data-orchestrate-switch]`);
	await mode("off");
	await browser.wait(`document.querySelectorAll('[data-orchestrate-marker="off"]').length === 1`);
	await browser.escape();
	await browser.click(`[data-coding-session] ${BUTTON}`);
	await browser.wait(`document.querySelector('${PANEL} [data-orchestrate-switch]') !== null`);
	await mode("off");
	assert.deepEqual(errors(), []);
});

it("fits a phone", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE, "light");
	const { browser } = page;
	await turnOn();
	await shot("5-phone-start");
	await browser.escape();
	await browser.click(START);
	await browser.type(START, "Add CSV export for notes.");
	await browser.click("[data-composer-send]");
	await mode("on");
	await browser.click(`[data-coding-session] ${BUTTON}`);
	await browser.wait(`document.querySelector('${PANEL}') !== null`);
	await browser.settled(PANEL);
	await shot("6-phone-panel");
	assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	assert.deepEqual(errors(), []);
});
