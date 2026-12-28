// What a person sees of Antigravity in a real page: its questions above the message box, and its work in the transcript.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { dropAgy, fakeAgy, prompts, script, sent } from "../../../test/fake-agy/agy.ts";
import { assertButtonsReached } from "../../../test/pointer.ts";
import { openShop, type Shop } from "../../../test/shop.ts";
import {
	beside,
	chooseModel,
	configure,
	decide,
	gemini,
	idle,
	newSession,
	newWorld,
	PLUGIN,
	PLUGINS,
	PROBE,
	say,
	stop,
	type World,
	waiting,
} from "./world.ts";

const BOX = "[data-main-foot] [data-composer] [role=textbox]";
const APPROVAL = "[data-main-foot] [data-antigravity-approval]";

let page: OpenedPage;
let shop: Shop | undefined;
let world: World;
afterEach(async () => {
	await (shop?.close() ?? page?.close(context));
	await dropAgy();
	shop = undefined;
});

/** In a Pi as untidy as a real one. */
async function openedShop(viewport?: Viewport) {
	await fakeAgy();
	shop = await openShop([PLUGIN, ...["gd-ui", "subagent-threads"].map(beside)], viewport);
	page = shop.page;
	world = await newWorld(page.server, page.as);
}

async function opened(colorScheme: "dark" | "light", viewport = DESKTOP, pace = 1, more: readonly string[] = []) {
	await fakeAgy(pace);
	const plugins = [
		...PLUGINS,
		...["gd-ui", "subagent-threads", "orchestrate", "gd-git", "text-generator"].map(beside),
		TEST_MODEL_PROVIDER,
		...more,
	];
	page = await openPage({ plugins, as: owner, viewport, colorScheme }, context);
	world = await newWorld(page.server, page.as);
	await mkdir(join(world.folder, "src"));
	await writeFile(
		join(world.folder, "src/gaps.ts"),
		[
			"export function gaps(readings: Reading[]) {",
			"\tconst found = [];",
			"\tfor (let i = 1; i < readings.length; i++)",
			"\t\tif (readings[i].at - readings[i - 1].at > HOUR) found.push(i);",
			"\treturn found;",
			"}",
			"",
		].join("\n"),
	);
}
/** Without those `subagent-threads` is known for: it draws two of Pi's cards itself (its README). */
const errors = () => page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));
const shot = async (name: string) => {
	if (SHOTS) await page.browser.screenshot(`${SHOTS}${name}.png`);
};

for (const scheme of ["dark", "light"] as const)
	it(`shows what Antigravity asks and does (${scheme})`, { skip: BROWSER_SKIP }, async () => {
		await opened(scheme);
		const { browser } = page;
		await script([
			{ say: "I'll look at how gaps are found, then run the tests." },
			{ read: "src/gaps.ts" },
			{ run: "printf 'gaps: 3 passed\\nsleeping station: 1 failed\\n'; exit 1" },
			{ say: "One test fails: a station that sleeps counts as a gap. I'll skip those." },
			{
				edit: [
					"src/gaps.ts",
					"\t\tif (readings[i].at - readings[i - 1].at > HOUR) found.push(i);",
					"\t\tif (!readings[i].slept && readings[i].at - readings[i - 1].at > HOUR) found.push(i);",
				],
			},
			{ say: "A sleeping station no longer counts as a gap. The change is one line in `src/gaps.ts`." },
		]);
		const { session, address } = await newSession(world);
		await page.open(address);
		await browser.type(BOX, "Stop counting sleeping stations as gaps.");
		await browser.enter();
		await browser.wait(`document.querySelector('${APPROVAL}')?.dataset.antigravityApproval === 'command'`);
		await new Promise((resolve) => setTimeout(resolve, 600));
		await shot(`approval-command-${scheme}`);
		await browser.click("[data-antigravity-allow]");
		await browser.wait(`document.querySelector('${APPROVAL}')?.dataset.antigravityApproval === 'edit'`);
		await new Promise((resolve) => setTimeout(resolve, 600));
		await shot(`approval-edit-${scheme}`);
		await browser.click("[data-antigravity-allow]");
		await idle(world, session);
		await browser.wait(`document.querySelector('${APPROVAL}') === null`);
		await new Promise((resolve) => setTimeout(resolve, 800));
		await shot(`done-${scheme}`);
		const lines = `[...document.querySelectorAll('[data-transcript-activity]')]`;
		await browser.evaluate(`${lines}[0].click()`);
		await browser.wait(`document.body.innerText.includes("Tried to run printf")`);
		await new Promise((resolve) => setTimeout(resolve, 500));
		await shot(`steps-${scheme}`);
		for (const words of ["Tried to run printf", "Edited gaps.ts"]) {
			if (words.startsWith("Edited")) {
				await browser.evaluate(`${lines}[0].click()`);
				await browser.evaluate(`${lines}[1].click()`);
				await browser.wait(`document.body.innerText.includes("Edited gaps.ts")`);
			}
			await browser.evaluate(
				`[...document.querySelectorAll('[data-transcript-steps] button')].find((each) => each.innerText.includes(${JSON.stringify(words)})).click()`,
			);
			await new Promise((resolve) => setTimeout(resolve, 700));
			await shot(`step-${words.startsWith("Edited") ? "edited" : "ran"}-${scheme}`);
		}
	});

for (const [name, scheme, viewport] of [
	["dark", "dark", { ...DESKTOP, height: 2000 }],
	["light", "light", { ...DESKTOP, height: 2000 }],
	["phone", "dark", { ...PHONE, height: 1400 }],
] as const)
	it(`words its steps as Pi's own rows (${name})`, { skip: BROWSER_SKIP }, async () => {
		await opened(scheme, viewport, 100, [PROBE]);
		const { browser } = page;
		const main = await testModelProvider(
			page.server,
			{
				workspace: world.pi,
				by: page.as,
				script: [
					callAnswer("read", { path: "src/gaps.ts" }),
					callAnswer("bash", { command: "rg -n HOUR src" }),
					callAnswer("bash", { command: "ls src" }),
					"That is where gaps are found.",
				],
			},
			context,
		);
		const { session, address } = await newSession(world, { provider: main, model: "faux-1", thinking: "off" });
		await say(world, session, "Where are gaps found?");
		const first = await idle(world, session);
		await chooseModel(world, session, gemini(world));
		const hidden = (file: string, call: object) => ({ scraps: [file, call, call] });
		await script([
			{ pi: ["tool_search", { query: "pi__docs__tools" }] },
			{ pi: ["tool_search", {}] },
			{ pi: ["tool_call", { name: "pi__docs__tools__list", arguments: {} }] },
			{ pi: ["tool_call", { name: "probe__slow", arguments: { word: "late" } }] },
			{ result: null },
			{ read: "src/gaps.ts" },
			hidden("searched", { name: "grep_search", kind: "search", title: "Search", rawInput: { Query: "slept" } }),
			{ run: "ls -la src" },
			{ run: 'sh -c "\n  echo sleeping station\n"' },
			{ run: "grep -c HOUR src/gaps.ts" },
			{ run: "touch seen" },
			{ run: "printf 'gaps: 1 failed\\n'; exit 1" },
			{ edit: ["src/gaps.ts", "HOUR", "DAY"] },
			hidden("looked", { name: "mcp_tides_lookup", kind: "other", title: "Run mcp_tides_lookup", rawInput: {} }),
			{ subagent: ["Count the readings.\nOnly those in src.", "ls src"] },
			{ question: ["Tea or coffee?", "Tea", "Coffee"] },
			{ run: "rm -rf dist" },
		]);
		// Nothing asks until its question, so the steps before that stand on one line.
		await configure(world, { approvals: "all" });
		await say(world, session, "Now check it.");
		await waiting(world);
		await configure(world, { approvals: "ask" });
		await decide(world, { replies: [{ selected: ["Coffee"] }] });
		await decide(world, { allow: false });
		await idle(world, session, first.entries.length + 2);
		await page.open(address);
		const lines = `[...document.querySelectorAll('[data-transcript-activity]')]`;
		await browser.wait(`${lines}.length > 2`);
		const count = await browser.evaluate<number>(`${lines}.length`);
		const titles: string[] = [];
		const steps = `[...document.querySelectorAll('[data-transcript-step]')]`;
		for (let at = 0; at < count; at++) {
			await browser.evaluate(`${lines}[${at}].click()`);
			await browser.wait(`${steps}.length > 0`);
			await new Promise((resolve) => setTimeout(resolve, 700));
			titles.push(...(await browser.evaluate<string[]>(`${steps}.map((each) => each.innerText)`)));
			await shot(`labels-${name}-${at}`);
			if (name === "phone") await page.open(address);
			else await browser.evaluate(`${lines}[${at}].click()`);
			await browser.wait(`${steps}.length === 0 && ${lines}.length === ${count}`);
		}
		// A step's text is its title, then its second line where it has one.
		const rows = titles.map((title) => title.split("\n"));
		assert.deepEqual(
			rows.map(([row]) => row),
			[
				"Read gaps.ts",
				"Searched rg -n HOUR src",
				"Ran ls src",
				"Looked up Pi's tools for pi__docs__tools",
				"Looked up Pi's tools",
				"pi__docs__tools__list",
				"probe__slow",
				"Waited for a Pi tool",
				"Read gaps.ts",
				"Searched slept",
				"Ran ls -la src",
				'Ran sh -c " …',
				"Searched grep -c HOUR src/gaps.ts",
				"Ran touch seen",
				"Tried to run printf 'gaps: 1 failed\\n'; exit 1",
				"Edited gaps.ts",
				"Used mcp_tides_lookup",
				"Started a subagent: Count the readings. …",
				"Ran ls src",
				"Asked you",
				"Tried to run rm -rf dist",
			],
		);
		const second = (row: string) => rows.find(([first]) => first === row)![1];
		assert.equal(second('Ran sh -c " …'), "sleeping station", "what came of it, not the command again");
		assert.equal(second("Ran touch seen"), ",", "no second line without output");
		assert.equal(second("Tried to run rm -rf dist"), ",", "only `refused` says why");
	});

it(
	"never says a refused or failed command ran, also on the line of a turn that goes on",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened("dark");
		const { browser } = page;
		// The refused command is asked about beside the turn, so the turn goes on after the refusal.
		await script([{ run: "echo 'gaps: 1 failed'; exit 1" }, { background: "rm -rf dist" }, { wait: 30_000 }]);
		const { session, address } = await newSession(world);
		await page.open(address);
		await browser.type(BOX, "Check it.");
		await browser.enter();
		await decide(world, { allow: true });
		await browser.wait(`document.querySelector('${APPROVAL}')?.textContent.includes("rm -rf dist")`);
		await browser.click("[data-antigravity-refuse]");
		// Each question ends a line. A settled one shows its totals, and keeps its step's words out of sight.
		const lines = `[...document.querySelectorAll('[data-transcript-activity]')]`;
		const line = `${lines}.find((each) => each.textContent.includes("rm -rf dist"))`;
		await browser.wait(`${line}?.innerText.includes("1 failed")`);
		assert.equal(await browser.evaluate(`document.querySelector('[data-transcript-working]') !== null`), true);
		const [words, shown] = await browser.evaluate<string[]>(`[${line}.textContent, ${line}.innerText]`);
		assert.match(words!, /^Tried to run rm -rf dist(?!.*\bRan\b)/);
		assert.match(shown!, /1 step\n,\n1 failed/);
		assert.doesNotMatch(shown!, /\bRan\b/);
		await stop(world, session);
		await idle(world, session);
		await browser.wait(`${lines}.length === 2`);
		const steps = `[...document.querySelectorAll('[data-transcript-step]')]`;
		const rows: string[][] = [];
		for (const at of [0, 1]) {
			await browser.evaluate(`${lines}[${at}].click()`);
			await browser.wait(`${steps}.length === 1`);
			await new Promise((resolve) => setTimeout(resolve, 700));
			await shot(`tried-${at}`);
			rows.push(await browser.evaluate<string[]>(`${steps}[0].innerText.split("\\n")`));
			await browser.evaluate(`${lines}[${at}].click()`);
			await browser.wait(`${steps}.length === 0`);
		}
		const [failed, refused] = rows;
		assert.equal(failed![0], "Tried to run echo 'gaps: 1 failed'; exit 1");
		assert.ok(failed!.includes("gaps: 1 failed") && failed!.includes("exit 1"), `${failed}`);
		assert.equal(refused![0], "Tried to run rm -rf dist");
		assert.deepEqual(refused!.slice(1, 3), [",", "refused"], "no second line beside `refused`");
	},
);

it("asks on a phone, and says which subagent asks and where", { skip: BROWSER_SKIP }, async () => {
	await openedShop(PHONE);
	const { browser } = page;
	const elsewhere = join(world.folder, "..", "tide-worktree");
	await mkdir(elsewhere, { recursive: true });
	await script([{ run: "npm test -- --test-name-pattern='sleeping station'" }, { say: "All pass." }]);
	const task = { name: "worker-gaps", task: "Test it.", model: gemini(world), location: { folder: elsewhere } };
	const code = `await tools.pi__subagents__tools__spawn(${JSON.stringify(task)}); return "started";`;
	const main = await testModelProvider(
		page.server,
		{ workspace: world.pi, by: page.as, script: [callAnswer("codemode", { code }), "One worker tests it."] },
		context,
	);
	const { session, address } = await newSession(world, { provider: main, model: "faux-1", thinking: "off" });
	await page.open(address);
	await say(world, session, "Have it tested.");
	await waiting(world);
	await browser.wait(`document.querySelector('[data-subagent-line="asks"]') !== null`);
	await browser.click(`[data-subagent-open="worker-gaps"]`);
	await browser.wait(`document.querySelector('[data-antigravity-approval]') !== null`);
	const words = await browser.evaluate<string>(`document.querySelector('[data-antigravity-approval]').innerText`);
	assert.match(words, /Antigravity in worker-gaps wants to run a command/);
	assert.match(words, /In .*tide-worktree/);
	await browser.settled("[data-antigravity-approval]");
	await assertButtonsReached(browser, "[data-antigravity-approval]", [
		"[data-antigravity-allow]",
		"[data-antigravity-refuse]",
	]);
	await new Promise((resolve) => setTimeout(resolve, 600));
	await shot("phone-subagent");
	await browser.click("[data-antigravity-allow]");
	await browser.wait(`document.querySelector('[data-antigravity-approval]') === null`);
});

it("is added by accepting its notice, and set up in Settings", { skip: BROWSER_SKIP }, async () => {
	await fakeAgy();
	const plugins = [...PLUGINS, beside("gd-ui"), TEST_MODEL_PROVIDER];
	page = await openPage({ plugins, as: owner, viewport: DESKTOP, colorScheme: "dark" }, context);
	const { browser, server } = page;
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await page.open("/?app=pi.coding.app");
	const start = "[data-coding-start-composer]";
	await browser.click(`${start} [data-providers-model-trigger]`);
	await browser.click("[data-providers-add-provider]");
	const kind = "gdezan.antigravity.models";
	await browser.click(`[data-things-make="${kind}"]`);
	await browser.wait(`document.querySelector("[data-antigravity-notice]") !== null`);
	const disabled = () => browser.evaluate<boolean>(`document.querySelector("[data-things-make-go]").disabled`);
	assert.equal(await disabled(), true, "nothing is added before the notice is accepted");
	await new Promise((resolve) => setTimeout(resolve, 600));
	await shot("notice");
	await browser.click("[data-antigravity-accept]");
	await browser.click("[data-things-make-go]");
	await browser.wait(`document.querySelector("[data-things-make-go]") === null`);
	await page.open(`/w/${pi}/settings`);
	const models = '[data-gd-settings-category="models"]';
	await browser.click(`${models} > button`);
	const entry = `[...document.querySelectorAll('${models} [data-gd-settings-item]')].find((each) => each.textContent.includes("Antigravity"))`;
	await browser.wait(`${entry} !== undefined`);
	await browser.click(
		`[data-gd-settings-item="${await browser.evaluate<string>(`${entry}.dataset.gdSettingsItem`)}"]`,
	);
	await browser.wait(`document.body.innerText.includes("Commands and edits")`);
	await browser.wait(`document.body.innerText.includes("Ready")`);
	await shot("settings");
	assert.deepEqual([browser.errors, server.errors], [[], []]);
});

it("starts a fresh session from the command menu", { skip: BROWSER_SKIP }, async () => {
	await openedShop();
	const { browser } = page;
	await script([{ say: "One." }], [{ say: "Two." }]);
	const { session, address } = await newSession(world);
	await page.open(address);
	await browser.type(BOX, "First.");
	await browser.enter();
	const first = await idle(world, session);
	const menu = "[data-command-menu]";
	const command = `${menu} [data-command-row="Start a fresh Antigravity session"]`;
	await browser.click("[data-command-menu-button]");
	await browser.type(`${menu} input`, "fresh");
	await browser.wait(`document.querySelector('${command}') !== null`);
	await shot("fresh-command");
	await browser.click(command);
	await browser.wait(`document.querySelector("[data-antigravity-fresh]") !== null`);
	await shot("fresh");
	await browser.type(BOX, "Second.");
	await browser.enter();
	await idle(world, session, first.entries.length + 2);
	assert.equal((await sent("session/new")).length, 2);
	assert.equal((await prompts()).length, 2);
	assert.deepEqual(errors(), []);
});

it("shows every file of a change whole, and offers no Allow where it can't", { skip: BROWSER_SKIP }, async () => {
	await opened("dark");
	const { browser } = page;
	const long = Array.from({ length: 4_000 }, (_, line) => `reading ${line}`).join("\n");
	await script([{ edits: [21, `${long}\nthe very end`] }], [{ edits: [2, "x".repeat(450_000)] }]);
	const { session, address } = await newSession(world);
	await page.open(address);
	await browser.type(BOX, "Change them.");
	await browser.enter();
	await browser.wait(`document.querySelectorAll('${APPROVAL} [data-antigravity-patch]').length === 21`);
	const shown = await browser.evaluate<string>(`document.querySelector('${APPROVAL}').textContent`);
	assert.match(shown, /file-1\.txt and 20 more files/);
	assert.match(shown, /reading 3999.*the very end/s);
	await browser.evaluate(
		`document.querySelector('${APPROVAL} [data-antigravity-patch]:last-child').parentElement.scrollTop = 1e7`,
	);
	await shot("many-files");
	await assertButtonsReached(browser, APPROVAL, ["[data-antigravity-refuse]", "[data-antigravity-allow]"]);
	await browser.click(`${APPROVAL} [data-antigravity-refuse]`);
	const first = await idle(world, session);

	await browser.type(BOX, "Change them more.");
	await browser.enter();
	await browser.wait(`document.querySelector('${APPROVAL} [data-antigravity-allow]')?.disabled === true`);
	assert.match(await browser.evaluate(`document.querySelector('${APPROVAL}').textContent`), /can only be refused/);
	await shot("too-much");
	await browser.click(`${APPROVAL} [data-antigravity-refuse]`);
	await idle(world, session, first.entries.length);
	assert.deepEqual(errors(), []);
});
