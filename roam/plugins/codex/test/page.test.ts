import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import type { OpenedPage } from "@earendil-works/pi-roam/v1/testing";
import { BROWSER_SKIP, callsAnswer, PHONE, SHOTS, within } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap, tapInGear } from "../../../test/pointer.ts";
import { OUTAGES, openShop } from "../../../test/shop.ts";
import { OrchestrationKind } from "../../orchestrate/contract.ts";
import {
	type CodexImageDetails,
	CodexKind,
	type CodexSoundDetails,
	CodexToolsKind,
	type CodexVideoDetails,
	MEDIA_TOOLS,
} from "../contract.ts";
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
	const { model } = await login(server, "openai-codex");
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

const GD_UI = join(PLUGIN, "../gd-ui");
type Browser = OpenedPage["browser"];
const settledTheme = (b: Browser) =>
	b.wait(`document.getAnimations().every(a=>a.playState!=="running"||a.effect.getTiming().iterations===Infinity)`);
const row = (name: string) => `[data-codex-field="${name}"]`;
const option = (name: string, value: string) => `${row(name)} [data-codex-option="${value}"]`;
const selected = (b: Browser, name: string, value: string) =>
	b.wait(`document.querySelector('${option(name, value)}')?.ariaPressed==='true'`);
async function change(b: Browser, name: string, value: string) {
	await b.settled(row(name));
	await settledTheme(b);
	const buttons = await b.evaluate<string[]>(
		`Array.from(document.querySelectorAll('${row(name)} [data-codex-option]'),e=>e.dataset.codexOption)`,
	);
	await assertButtonsReached(
		b,
		row(name),
		buttons.map((v) => `[data-codex-option="${v}"]`),
	);
	await b.click(option(name, value));
	await selected(b, name, value);
}
it("saves Codex settings and tool switches", { skip: BROWSER_SKIP }, async (t) => {
	const world = await openShop([PLUGIN, GD_UI], { width: 1280, height: 1320, phone: false });
	t.after(world.close);
	const { pi, page } = world;
	const { browser: b, server } = page;
	await login(server);
	await login(server, "openai-codex");
	const open = async (tools = false) => {
		await page.open(`/w/${pi}/settings`);
		const group = `[data-gd-settings-category="${tools ? "tools" : "more"}"]`;
		await b.click(`${group} > button`);
		const entry = `[...document.querySelectorAll('${group} [data-gd-settings-item]')].find(e=>e.firstElementChild?.textContent==='${tools ? "Codex tools" : "Codex"}')`;
		await b.wait(`${entry}!==undefined`);
		await b.click(`[data-gd-settings-item="${await b.evaluate(`${entry}.dataset.gdSettingsItem`)}"]`);
	};
	await open();
	await b.wait(`document.querySelector('[data-codex-providers]')?.textContent.includes('Not connected')`);
	await b.wait(`document.querySelector('[data-codex-providers]').textContent.match(/Connected/g)?.length===3`);
	const fields = {
		defaultSpeed: "priority",
		defaultVerbosity: "low",
		imageAccess: "api",
		imageApiModel: "gpt-image-2.6-sunburst",
		imageApiQuality: "xhigh",
		imageApiComplexity: "high",
		videoBackend: "local",
	};
	assert.equal(await b.evaluate(`document.querySelector('${row("imageApiQuality")}')===null`), true);
	for (const [key, value] of Object.entries(fields)) await change(b, key, value);
	const folder = "output/media";
	await b.click("[data-codex-folder]");
	await b.evaluate("document.activeElement.select()");
	await b.call("Input.insertText", { text: folder });
	await b.enter();
	await (await server.client(page.as, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: CodexKind.name, from: "" });
		const [row] = (await until(things.list, (l) => !!l.rows.length, within("Codex", ctx))).rows;
		const ref = await ctx.get(CodexKind.contract, { workspace: pi, thing: idOf(CodexKind, row!)! });
		assert.deepEqual(
			await until(withTicks(ref, "read")!.settings, (s) => s.mediaDir === folder, within("media folder", ctx)),
			{
				...fields,
				mediaDir: folder,
			},
		);
	}, context);
	await b.screenshot(join(SHOTS, "codex-settings-dark.png"));
	await open(true);
	for (const name of MEDIA_TOOLS) {
		const mark = `[data-switch="${name}"]`;
		await b.settled(mark);
		await settledTheme(b);
		await assertButtonsReached(b, `li:has(${mark}) [data-iconless]`, [mark]);
		for (const on of [false, true]) {
			await b.click(mark);
			await b.wait(`document.querySelector('${mark}').ariaChecked==='${on}'`);
		}
	}
	await b.size(PHONE);
	await b.colorScheme("light");
	await open();
	for (const [key, value] of Object.entries(fields)) await selected(b, key, value);
	await b.wait(`document.querySelector('[data-codex-folder]')?.value==='${folder}'`);
	await b.settled(row("imageAccess"));
	await settledTheme(b);
	await b.screenshot(join(SHOTS, "codex-settings-light-phone.png"));
	await assertButtonsReached(b, row("imageApiQuality"), ["[data-codex-option=auto]", "[data-codex-option=max]"]);
	await b.evaluate(`document.querySelector('[data-codex-folder]').scrollIntoView({block:'start'})`);
	await b.screenshot(join(SHOTS, "codex-media-light-phone.png"));
	assert.deepEqual(b.errors, []);
});
it("persists conversation controls in the Codex header", { skip: BROWSER_SKIP }, async (t) => {
	const world = await openShop([PLUGIN, GD_UI]);
	t.after(world.close);
	const { pi, shop, sessions, page } = world;
	const { browser: b, server } = page;
	const { model } = await login(server, "openai-codex");
	const session = sessions[OUTAGES]!;
	const section = '[data-gd-card-body] [data-gd-section="gdezan.codex.controls"]';
	const open = async () => {
		await page.open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
		await b.click("[data-gd-card]");
		await b.settled("[data-gd-card-body]");
	};
	await open();
	assert.equal(await b.evaluate(`document.querySelector('${section}')`), null);
	await choose(server, session, model);
	const unfold = async () => {
		await b.settled(section);
		await assertButtonsReached(b, section, ["[data-gd-section-toggle]"]);
		await b.click(`${section} [data-gd-section-toggle]`);
		await b.settled("[data-codex-persistent]");
	};
	await unfold();
	await change(b, "speed", "priority");
	await change(b, "verbosity", "low");
	const persistent = "[data-codex-persistent]";
	await assertButtonsReached(b, `li:has(${persistent}) [data-iconless]`, [persistent]);
	await b.click(persistent);
	await b.wait(`document.querySelector('${TRIGGER}')?.textContent.includes('Persistent')`);
	await open();
	await b.wait(`document.querySelector('${section}')?.textContent.includes('Fast · Low verbosity · Persistent')`);
	await unfold();
	await selected(b, "speed", "priority");
	await selected(b, "verbosity", "low");
	await b.wait(`document.querySelector('${persistent}').ariaChecked==='true'`);
	await b.screenshot(join(SHOTS, "codex-card-section-dark.png"));
	assert.deepEqual(b.errors, []);
});

it("previews saved media in transcript cards", { skip: BROWSER_SKIP }, async (t) => {
	const fixture = await mkdtemp(join(tmpdir(), "media-calls-"));
	t.after(() => rm(fixture, { recursive: true, force: true }));
	t.after(() => rm(`${fixture}.ready`, { force: true }));
	await writeFile(
		join(fixture, "plugin.json"),
		JSON.stringify({
			name: "gdezan.media-calls",
			title: "Media calls",
			version: "0.1.0",
			description: "Completed media calls.",
		}),
	);
	await writeFile(
		join(fixture, "worker.ts"),
		`import {existsSync} from 'node:fs';
import {contribute,defineFacet,obj,opt,plugin,str} from '@earendil-works/pi-roam/v1';
import {defineExtension} from '@earendil-works/pi-roam/v1/worker';
import {defineTool,HarnessPlugins} from '@earendil-works/pi-roam/v1/worker/harness';
const name=plugin('gdezan.media-calls').id('tools');
const tools=${JSON.stringify(MEDIA_TOOLS)}.map(name=>defineTool({name,direct:true,description:'Saved media',parameters:obj({details:str(),action:opt(str())}),execute:async({details})=>({output:[{type:'text',text:'Saved'}],details:JSON.parse(details)})}));
export default defineFacet(host=>{
if (existsSync(${JSON.stringify(`${fixture}.ready`)})) contribute(host,name,self=>self.contribute(HarnessPlugins,[defineExtension({name,tools})]));
});`,
	);
	const world = await openShop([PLUGIN, GD_UI, fixture]);
	t.after(world.close);
	const { pi, shop, folder, page } = world;
	const { browser: b, server } = page;
	await (await server.client(page.as, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: CodexToolsKind.name, from: "" });
		const [row] = (await until(things.list, (l) => !!l.rows.length, within("switches", ctx))).rows;
		const ref = await ctx.get(CodexToolsKind.contract, { workspace: pi, thing: idOf(CodexToolsKind, row!)! });
		for (const tool of MEDIA_TOOLS) await withTicks(ref, "edit")!.switchTool({ tool, on: false }, ctx);
	}, context);
	await writeFile(`${fixture}.ready`, "");
	const png = execFileSync("ffmpeg", [
		"-loglevel",
		"error",
		"-f",
		"lavfi",
		"-i",
		"gradients=s=160x96:seed=1:c0=0x183b75:c1=0x81d6af:x0=0:y0=0:x1=160:y1=96",
		"-frames:v",
		"1",
		"-threads",
		"1",
		"-f",
		"image2pipe",
		"-vcodec",
		"png",
		"-",
	]);
	await writeFile(join(folder, "tide.png"), png);
	execFileSync("ffmpeg", [
		"-loglevel",
		"error",
		"-f",
		"lavfi",
		"-i",
		"anullsrc=r=8000:cl=mono",
		"-t",
		"2",
		join(folder, "surf.wav"),
	]);
	await writeFile(join(folder, "surf.dat"), "state");
	const image: CodexImageDetails = {
		path: join(folder, "tide.png"),
		size: "160 × 96",
		model: "gpt-image-2",
		format: "png",
		access: "subscription",
		bytes: png.length,
		references: 0,
	};
	const sound: CodexSoundDetails = {
		path: join(folder, "surf.wav"),
		action: "generate",
		latents: "surf.dat",
		audio: [],
		duration: 2,
		taskId: "ag_0123456789abcdef0123456789abcdef",
	};
	const video: CodexVideoDetails = {
		path: "harbor.mp4",
		backend: "local",
		frames: 6,
		duration: 12.5,
		audio: [],
		analysis: { model: "gpt-6.3-astra", audioClips: 2 },
	};
	const session = await world.start(shop, "Preview the tide report", "here", [
		callsAnswer([
			{ tool: "codex_image", args: { details: JSON.stringify(image) } },
			{ tool: "codex_sound", args: { details: JSON.stringify(sound), action: "generate" } },
			{ tool: "codex_video", args: { details: JSON.stringify(video) } },
		]),
		"The tide report is ready.",
	]);
	await page.open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
	await b.wait(`document.body.textContent.includes('The tide report is ready.')`);

	await b.wait(`document.querySelector('[data-codex-media] img')?.naturalWidth>0`);
	await b.wait(
		`document.querySelector('[data-codex-media] audio[controls]')?.src.startsWith('blob:')&&document.querySelector('audio').readyState>=1`,
	);
	const cards = "[data-codex-media]";
	const text = await b.evaluate<string>(`Array.from(document.querySelectorAll('${cards}'),e=>e.innerText).join(' ')`);
	for (const word of [
		"Generated image",
		"160 × 96",
		"Codex subscription",
		"Generated sound",
		"Inspected video",
		"Local",
		"6 frames",
		"12.5 s",
		"Audio analyzed by Astra",
		"tide.png",
		"surf.wav",
		"surf.dat",
		"harbor.mp4",
	])
		assert.ok(text.includes(word), text);
	for (const scheme of ["dark", "light"] as const) {
		await b.colorScheme(scheme);
		await b.settled(cards);
		await settledTheme(b);
		await b.screenshot(join(SHOTS, `codex-cards-${scheme}.png`));
	}
	for (const [i, count] of [1, 2, 1].entries()) {
		const card = `[data-transcript-call="${MEDIA_TOOLS[i]}"]`;
		await assertButtonsReached(
			b,
			card,
			Array.from({ length: count }, (_, j) => `[data-mention-open]:nth-child(${j + 1})`),
		);
	}
	assert.deepEqual(b.errors, []);
});
