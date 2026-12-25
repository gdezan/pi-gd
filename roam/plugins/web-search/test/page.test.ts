// Web search in a real page: its Settings, its tool switches, and the two tools' transcript cards.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	type AnyKind,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	callsAnswer,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	SHOTS,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached } from "../../../test/pointer.ts";
import { openShop, type Shop } from "../../../test/shop.ts";
import { DEFAULT_SETTINGS, type WebSearchDetails, WebSearchSettingsKind, WebSearchToolsKind } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const GD_UI = join(PLUGIN, "..", "gd-ui");
/** Tall enough for a shot of the whole Settings part. */
const TALL = { width: 1280, height: 1500, phone: false };

let page: OpenedPage | undefined;
let shop: Shop | undefined;
afterEach(async () => {
	await page?.close(context);
	await shop?.close();
	page = shop = undefined;
});

const asOwner = async <T>(opened: OpenedPage, run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
	(await opened.server.client(opened.as, context)).root(run, context);

const piOf = (opened: OpenedPage) =>
	opened.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);

/** The row of Pi's seeded thing of `kind`. */
async function seeded<K extends AnyKind>(kind: K, pi: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) {
	const list = await ctx.get(ThingsList, { workspace: pi, kind: kind.name, from: "" });
	const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("the thing", ctx))).rows;
	return { workspace: pi, thing: idOf(kind, row!)! };
}

const settingsOf = async (pi: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) =>
	ctx.get(WebSearchSettingsKind.contract, await seeded(WebSearchSettingsKind, pi, ctx));

const switchesOf = async (pi: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) =>
	ctx.get(WebSearchToolsKind.contract, await seeded(WebSearchToolsKind, pi, ctx));

/** Opens Settings and presses the row `title` of its Things, in the Agent tools group when `grouped`. */
async function openSettings(opened: OpenedPage, pi: WorkspaceId, title: string, grouped: boolean) {
	const { browser } = opened;
	await opened.open(`/w/${pi}/settings`);
	const press = async (text: string) => {
		const found = `[...document.querySelectorAll("main li button, main li a")].find((each) => each.textContent.startsWith(${JSON.stringify(text)}) && each.textContent !== ${JSON.stringify(`${text} tools`)})`;
		await browser.wait(`${found} !== undefined`);
		await browser.evaluate(`${found}.click()`);
	};
	if (grouped) await press("Agent tools");
	await press(title);
}

const switchRow = (mark: string) => `li:has(${mark}) [data-iconless]`;

for (const colorScheme of ["dark", "light"] as const)
	it(`changes and saves the settings, in ${colorScheme}`, { skip: BROWSER_SKIP }, async () => {
		page = await openPage({ plugins: [PLUGIN, GD_UI], as: owner, viewport: TALL, colorScheme }, context);
		const { browser, server } = page;
		// An OpenAI login with one model that has no web search.
		await writeFile(
			join(server.dataDir, "models.json"),
			JSON.stringify({
				providers: { openai: { apiKey: "sk-test", models: [{ id: "legacy-chat", api: "openai-completions" }] } },
			}),
		);
		const pi = await piOf(page);
		await openSettings(page, pi, "Web search", false);
		await browser.wait(`document.querySelector("[data-web-search-mode]") !== null`);

		const pressed = (mark: string) => `document.querySelector(${JSON.stringify(mark)}).ariaPressed === "true"`;
		await browser.click('[data-web-search-mode="answer"]');
		await browser.wait(pressed('[data-web-search-mode="answer"]'));
		await browser.click('[data-web-search-depth="high"]');
		await browser.wait(pressed('[data-web-search-depth="high"]'));
		for (const mark of ["[data-web-search-prefer-current]", "[data-web-search-browser-fallback]"]) {
			await browser.click(mark);
			await browser.wait(`document.querySelector("${mark}").ariaChecked === "false"`);
		}

		for (const [control, values] of [
			["mode", ["search", "answer"]],
			["depth", ["low", "medium", "high"]],
		] as const)
			await assertButtonsReached(
				browser,
				`div:has(> [role=group] > [data-web-search-${control}])`,
				values.map((value) => `[data-web-search-${control}="${value}"]`),
			);
		for (const mark of ["[data-web-search-prefer-current]", "[data-web-search-browser-fallback]"])
			await assertButtonsReached(browser, switchRow(mark), [mark]);
		for (const mark of ["[data-web-search-pinned]", "[data-web-search-fallback]"])
			await assertButtonsReached(browser, `${mark} li > div`, ["[role=combobox]"]);

		const options = `[...document.querySelectorAll("[role=option]")].map((option) => option.textContent)`;
		const luna = `[...document.querySelectorAll("[role=option]")].find((option) => /luna/i.test(option.textContent))`;
		await browser.click("[data-web-search-pinned] [role=combobox]");
		await browser.wait(`${luna} !== undefined`);
		const offered = (await browser.evaluate(options)) as string[];
		assert.doesNotMatch(offered.join("\n"), /legacy/i);
		await browser.wait(`document.getAnimations().every((animation) => animation.playState !== "running")`);
		await browser.screenshot(join(SHOTS, `web-search-settings-models-${colorScheme}.png`));
		await browser.evaluate(`${luna}.click()`);
		await asOwner(page, async (ctx) => {
			const { settings } = withTicks(await settingsOf(pi, ctx), "read")!;
			await until(settings, (now) => now.pinnedModel?.model.endsWith("luna") === true, within("the model", ctx));
		});
		// The search takes no thinking level from the choice, so there is none to pick.
		assert.equal(await browser.evaluate(`document.querySelector("[data-providers-thinking]")`), null);

		const type = async (field: string, text: string) => {
			await browser.click(field);
			await browser.evaluate(`document.querySelector(${JSON.stringify(field)}).select()`);
			await browser.call("Input.insertText", { text });
		};
		await type("[data-web-search-max-results]", "999");
		await browser.wait(`document.querySelector("[data-web-search-max-results]").ariaInvalid === "true"`);
		await browser.screenshot(join(SHOTS, `web-search-settings-refused-${colorScheme}.png`));
		await type("[data-web-search-max-results]", "5");
		await browser.enter();
		await type("[data-web-search-allowed-hosts]", "127.0.0.1\nintranet.example");
		await browser.evaluate(`document.activeElement.blur()`);

		const expected = {
			...DEFAULT_SETTINGS,
			defaultMode: "answer",
			defaultDepth: "high",
			preferCurrentModel: false,
			browserFallback: false,
			maxResults: 5,
			allowedHosts: ["127.0.0.1", "intranet.example"],
		};
		const saved = await asOwner(page, async (ctx) => {
			const { settings } = withTicks(await settingsOf(pi, ctx), "read")!;
			return until(settings, ({ allowedHosts }) => allowedHosts.length === 2, within("the save", ctx));
		});
		assert.deepEqual({ ...saved, pinnedModel: null }, expected);
		await browser.wait(`document.querySelector("[data-web-search-max-results]").value === "5"`);
		await browser.screenshot(join(SHOTS, `web-search-settings-${colorScheme}.png`));
		assert.deepEqual([browser.errors, server.errors], [[], []]);
	});

it("switches each tool off and on", { skip: BROWSER_SKIP }, async () => {
	page = await openPage({ plugins: [PLUGIN, GD_UI], as: owner, viewport: DESKTOP, colorScheme: "dark" }, context);
	const { browser, server } = page;
	const pi = await piOf(page);
	await openSettings(page, pi, "Web search tools", true);
	const off = (names: readonly string[]) =>
		asOwner(page!, async (ctx) => {
			const { disabled } = withTicks(await switchesOf(pi, ctx), "read")!;
			await until(disabled, (now) => now.join() === names.join(), within("the switch", ctx));
		});
	for (const tool of ["web_search", "web_fetch"]) {
		const mark = `[data-switch="${tool}"]`;
		const checked = (on: boolean) => browser.wait(`document.querySelector('${mark}')?.ariaChecked === "${on}"`);
		await checked(true);
		await assertButtonsReached(browser, switchRow(mark), [mark]);
		await browser.click(mark);
		await off([tool]);
		await checked(false);
		await browser.click(mark);
		await off([]);
		await checked(true);
	}
	await browser.screenshot(join(SHOTS, "web-search-tools-dark.png"));
	assert.deepEqual([browser.errors, server.errors], [[], []]);
});

const LOG = `<html><head><title>Tide station log format</title></head><body><main><h1>Tide station log format</h1>
${Array.from({ length: 30 }, (_, index) => `<p>Record ${index}: depth in millimetres, then the time in UTC.</p>`).join("")}
</main></body></html>`;

/**
 * A `web_search` that answers the `details` its call gives, as no model here can search. A plugin may not lie inside
 * another, so it is written beside the test run.
 */
async function fakeSearch(): Promise<string> {
	const folder = await mkdtemp(join(tmpdir(), "fake-search-"));
	await writeFile(
		join(folder, "plugin.json"),
		JSON.stringify({ name: "gdezan.fake-search", version: "0.1.0", title: "Fake search", description: "A test's." }),
	);
	await writeFile(
		join(folder, "worker.ts"),
		`import { arr, contribute, defineFacet, obj, plugin, str } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";

const name = plugin("gdezan.fake-search").id("tools");
const tool = defineTool({
	name: "web_search",
	direct: true,
	description: "Searches the web.",
	parameters: obj({ queries: arr(str()), details: str() }),
	execute: async ({ details }) => ({ output: [{ type: "text", text: "Found." }], details: JSON.parse(details) }),
});

export default defineFacet((host) => {
	contribute(host, name, (self) => self.contribute(HarnessPlugins, [defineExtension({ name, tools: [tool] })]));
});
`,
	);
	return folder;
}

const SEARCHED: WebSearchDetails = {
	phase: "done",
	mode: "answer",
	queries: ["tide station storage formats", "SQLite WAL on a Raspberry Pi"],
	completedQueries: 2,
	answer:
		"Stations usually append to SQLite in WAL mode, which survives a power cut and lets readers work meanwhile. " +
		"[1] A checkpoint every few minutes keeps the log small. [2]\n\nSources:\n[1] Write-Ahead Logging - " +
		"https://sqlite.org/wal.html\n[2] Tide gauge data handling - https://example.org/tide-gauges",
	results: [
		{ title: "Write-Ahead Logging", url: "https://sqlite.org/wal.html", domain: "sqlite.org" },
		{
			title: "Tide gauge data handling and quality control for remote stations with intermittent links",
			url: "https://example.org/tide-gauges",
			domain: "example.org",
			snippet: "How stations buffer readings while their link is down, and what they send when it returns.",
			date: "March 3, 2027",
		},
	],
	model: "gpt-6-luna",
	provider: "openai",
	durationMs: 4200,
	usage: { input: 5200, output: 310, cacheRead: 0, totalTokens: 5510 },
	failover: "web-search: claude-haiku-5-5 error: overloaded",
};

it("draws the calls of both tools in a session's transcript", { skip: BROWSER_SKIP }, async () => {
	const web = createServer((_request, response) => {
		response.writeHead(200, { "content-type": "text/html" });
		response.end(LOG);
	});
	await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
	const fake = await fakeSearch();
	try {
		shop = await openShop([PLUGIN, fake, GD_UI]);
		const { page: opened, pi, notes } = shop;
		const { browser, server } = opened;
		await asOwner(opened, async (ctx) => {
			const settings = withTicks(await settingsOf(pi, ctx), "edit")!;
			await settings.setFields({ allowedHosts: ["127.0.0.1"] }, ctx);
			// The real `web_search` makes way for the test's.
			const switches = withTicks(await switchesOf(pi, ctx), "edit")!;
			await switches.switchTool({ tool: "web_search", on: false }, ctx);
		});
		const url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/log`;
		const session = await shop.start(notes, "Pick a storage format", "here", [
			callsAnswer([
				{ tool: "web_search", args: { queries: SEARCHED.queries, details: JSON.stringify(SEARCHED) } },
				{ tool: "web_fetch", args: { url } },
				{ tool: "web_fetch", args: { url: "http://10.0.0.8/status" } },
			]),
			"SQLite in WAL mode fits the station.",
		]);
		await browser.size(TALL);
		await opened.open(`/w/${pi}/${notes}/${session}?app=pi.coding.app`);
		await browser.wait(`document.body.textContent.includes("fits the station")`);

		// The run's line unfolds to its steps, and each step to its card.
		await browser.click("[data-transcript-activity]");
		await browser.wait(`document.querySelectorAll("[data-transcript-step] h3 button").length === 3`);
		for (let step = 0; step < 3; step++)
			await browser.evaluate(`document.querySelectorAll("[data-transcript-step] h3 button")[${step}].click()`);
		await browser.wait(`document.querySelectorAll("[data-web-fetch-card]").length === 2`);
		await browser.wait(`document.querySelector("[data-web-search-card] [data-web-search-answer]") !== null`);
		await browser.wait(`document.querySelector("[data-web-fetch-preview]")?.textContent.includes("Record 0")`);
		for (const scheme of ["dark", "light"] as const) {
			await browser.colorScheme(scheme);
			await new Promise((resolve) => setTimeout(resolve, 500));
			await browser.screenshot(join(SHOTS, `web-search-cards-${scheme}.png`));
		}
		assert.deepEqual([browser.errors, server.errors], [[], []]);
	} finally {
		web.closeAllConnections();
		web.close();
		await rm(fake, { recursive: true, force: true });
	}
});
