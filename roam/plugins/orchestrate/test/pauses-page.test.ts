// What the menu says of a subagent that waits for its provider's usage limit, in a real page with real workers.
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
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tapInGear } from "../../../test/pointer.ts";
import { answerUsage } from "../../provider-usage/test/stand-ins.ts";
import { OrchestrationKind } from "../contract.ts";
import { hitLimit, limitedProvider } from "./limit.ts";

const PLUGINS = join(import.meta.dirname, "../..");
const START = "[data-coding-start-composer] [role=textbox]";
const BUTTON = "[data-orchestrate]";
const PANEL = "[data-orchestrate-panel]";
const HOUR = 3_600_000;

const MAIN = [
	callAnswer("codemode", {
		code: `
			await tools.bash({ command: "git init -q && git -c user.name=Ann -c user.email=ann@example.com commit -q --allow-empty -m Start" });
			await tools.pi__subagents__tools__spawn({ name: "worker-csv-writer", task: "Write toCsv(notes)." });
			await tools.pi__subagents__tools__spawn({ name: "designer-export-button", task: "Draw the button." });
			return "started";`,
	}),
	"The button is being drawn. The CSV writer waits for Claude's usage limit.",
];

let page: OpenedPage;
let answers: ReturnType<typeof answerUsage>;
afterEach(async () => {
	await page?.close(context);
	answers?.restore();
});

for (const [viewport, colorScheme, name] of [
	[DESKTOP, "dark", "11-paused"],
	[PHONE, "light", "12-paused-phone"],
] as const)
	it(`says which subagent waits for its provider, and until when (${name})`, { skip: BROWSER_SKIP }, async () => {
		answers = answerUsage();
		const beside = ["orchestrate", "gd-ui", "subagent-threads", "gd-git", "text-generator", "provider-usage"];
		const plugins = [
			...beside.map((each) => join(PLUGINS, each)),
			join(PLUGINS, "../test/limited"),
			TEST_MODEL_PROVIDER,
		];
		page = await openPage({ plugins, as: owner, viewport, colorScheme }, context);
		const { server, as, browser } = page;
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const limited = await limitedProvider(server, context);
		const scriptedModel = async (called: string, script: readonly string[]) => ({
			provider: await testModelProvider(
				server,
				{ workspace: pi, by: as, name: called, script: [...script] },
				context,
			),
			model: ids.model("faux-1"),
			thinking: "off" as const,
		});
		const other = await scriptedModel("Other", [callAnswer("bash", { command: "sleep 19" }), "Drew it."]);
		await scriptedModel("Main", MAIN);
		await (await server.client(as, context)).root(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: pi, kind: OrchestrationKind.name, from: "" });
			const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the thing", ctx))).rows;
			const at = { workspace: pi, thing: idOf(OrchestrationKind, row!)! };
			const worker = { provider: limited, model: ids.model("claude-sonnet-4-6"), thinking: "off" as const };
			await withTicks(await ctx.get(OrchestrationKind.contract, at), "edit")!.setModels(
				{ lead: other, worker, reviewer: other },
				ctx,
			);
		}, context);
		await hitLimit(server, limited, 2 * HOUR, context);

		await page.open("/?app=pi.coding.app");
		if (viewport === PHONE) {
			await tapInGear(browser, "[data-gd-new]");
			await browser.wait(`document.querySelector("[data-coding-drawer-kept]")?.checkVisibility() === false`);
		}
		await browser.wait(`document.querySelector('${START}') !== null && document.querySelector('${BUTTON}') !== null`);
		await browser.settled("[data-coding-start-composer]");
		await browser.click(BUTTON);
		await browser.settled(PANEL);
		await browser.click(`${PANEL} [data-orchestrate-mode="team"]`);
		await browser.wait(`document.querySelector('${BUTTON}').dataset.orchestrate === "team"`);
		await browser.escape();
		await browser.click(START);
		await browser.type(START, "Add CSV export for notes.");
		await browser.click("[data-composer-send]");
		await browser.wait(
			`document.querySelector('[data-subagent-line="waiting"]')?.innerText.includes("Waiting for reset")`,
		);
		const button = `[data-coding-session] ${BUTTON}`;
		await browser.wait(`document.querySelector('${button}')?.title.includes("1 subagent working, 1 waiting")`);
		await browser.click(button);
		const row = `${PANEL} [data-orchestrate-agent="worker-csv-writer"]`;
		await browser.wait(`/Waits for Claude until .*\\d:\\d\\d/.test(document.querySelector('${row}')?.innerText)`);
		assert.equal(
			await browser.evaluate(
				`document.querySelector('${PANEL} [data-orchestrate-agent="designer-export-button"]').innerText.trim()`,
			),
			"designer-export-button",
		);
		await browser.settled(PANEL);
		await browser.screenshot(join(SHOTS, `orchestrate-${name}.png`));
		await assertButtonsReached(browser, PANEL, ['[data-orchestrate-agent="worker-csv-writer"]']);
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	});
