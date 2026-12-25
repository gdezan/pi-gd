// The real agy with the Google plan it is signed in to, in a real page: 14 small prompts on Gemini Helium low.
// It runs only when asked: ANTIGRAVITY_REAL=dark (or light), with the browser tests' own variables.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import {
	beside,
	chooseModel,
	gemini,
	linesOf,
	liveOf,
	mentioning,
	newSession,
	newWorld,
	PLUGINS,
	seen,
	type World,
} from "./world.ts";

const SCHEME = process.env.ANTIGRAVITY_REAL as "dark" | "light" | undefined;
const OPTIONS = { skip: BROWSER_SKIP || SCHEME === undefined, timeout: 280_000 };
const BOX = "[data-main-foot] [data-composer] [role=textbox]";
const ALLOW = "[data-antigravity-allow]:enabled";

let page: OpenedPage;
let world: World;
let session: SessionId;
let entries = 0;
afterEach(() => page?.close(context));

async function opened() {
	const plugins = [...PLUGINS, ...["gd-ui", "subagent-threads"].map(beside), TEST_MODEL_PROVIDER];
	page = await openPage({ plugins, as: owner, viewport: DESKTOP, colorScheme: SCHEME! }, context);
	world = await newWorld(page.server, page.as);
}
async function show(name: string, model?: Parameters<typeof newSession>[1]) {
	const made = await newSession(world, model, name);
	session = made.session;
	entries = 0;
	await page.open(made.address);
}
const other = (...script: string[]) =>
	testModelProvider(page.server, { workspace: world.pi, by: page.as, script }, context);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function shot(name: string) {
	await pause(700);
	if (SHOTS) await page.browser.screenshot(join(SHOTS, `real-${name}-${SCHEME}.png`));
}
async function type(words: string) {
	await page.browser.type(BOX, words);
	await page.browser.enter();
}
const shows = (selector: string) => page.browser.wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);
const over = (view: ConversationView) =>
	view.entries.length > entries + 1 &&
	liveOf(view).run === undefined &&
	(liveOf(view).runFailure !== undefined || view.entries.at(-1)?.model?.[0]?.role === "assistant");
/** The lines since the last time, once the turn is over (and `test` passes). */
async function ended(test: (lines: readonly string[]) => boolean = () => true): Promise<string[]> {
	const view = await seen(
		world,
		session,
		"the end of the turn",
		(now) => over(now) && test(linesOf(now.entries.slice(entries))),
	);
	const lines = linesOf(view.entries.slice(entries));
	console.log(lines, liveOf(view).runFailure ?? "");
	assert.doesNotMatch(liveOf(view).runFailure?.detail ?? "", /Google refused|is stopped/);
	entries = view.entries.length;
	return lines;
}
const exists = (name: string) =>
	access(join(world.folder, name)).then(
		() => true,
		() => false,
	);

it("changes a file, runs a command and hands over to another model and back", OPTIONS, async () => {
	await opened();
	const file = join(world.folder, "limits.js");
	await writeFile(file, "export const GAP_HOURS = 1;\nexport const STATIONS = 12;\n");
	const faux = await other("I would call that limit QUIET_HOURS.");
	await show("Gap limit");
	await type(
		"In limits.js change GAP_HOURS from 1 to 2 with your edit tool, then run `node --check limits.js`. Then say in one " +
			"sentence what you did.",
	);
	for (const what of ["edit", "command"]) {
		await shows(ALLOW);
		await shot(`ask-${what}`);
		await page.browser.click(ALLOW);
		await page.browser.wait(`document.querySelector("${ALLOW}") === null`);
	}
	await ended();
	assert.match(await readFile(file, "utf8"), /GAP_HOURS = 2/);
	await chooseModel(world, session, { provider: faux, model: "faux-1", thinking: "off" });
	await type("What would you call that limit?");
	await ended();
	await chooseModel(world, session, gemini(world));
	await type("Which name did the other assistant suggest? Answer with the name only.");
	assert.match((await ended()).at(-1)!, /QUIET_HOURS/);
	await shot("back");
});

it("is refused, stopped, steered, shown an image and answered", OPTIONS, async () => {
	await opened();
	const { browser } = page;
	await show("Refuse and stop");
	await type("Run exactly this shell command once and nothing else: touch refused.txt");
	await shows(ALLOW);
	await browser.click("[data-antigravity-refuse]");
	await ended();
	assert.equal(await exists("refused.txt"), false);
	await shot("refused");

	await type("Run exactly this shell command once, in the foreground: sleep 47.31 && touch late.txt");
	await shows(ALLOW);
	await browser.click(ALLOW);
	const running = () => execFileSync("sh", ["-c", "pgrep -fx 'sleep 47.31' || true"]).toString().trim();
	while (running() === "") await pause(100);
	await shot("running");
	await browser.click("[data-composer-stop]");
	await ended();
	await pause(500);
	assert.equal(running(), "", "the command ended with the turn");
	assert.equal(await exists("late.txt"), false);
	await shot("stopped");

	await type("Run exactly this shell command once, in the foreground: `sleep 6`. Then write one line about tides.");
	await shows(ALLOW);
	await browser.click(ALLOW);
	await pause(1_000);
	await type("Also end your answer with the word BLUE.");
	assert.match((await ended((lines) => /BLUE/.test(lines.at(-1)!))).join("\n"), /BLUE/);
	await shot("steered");

	const red =
		"iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAgElEQVR4nO3RwQkAMAwDMe+/dDtEH6Jw4AES3c729fwFPaAJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJK6AJKzCv+LILqdzw4i4ZAl4AAAAASUVORK5CYII=";
	await writeFile(join(world.folder, "square.png"), Buffer.from(red, "base64"));
	await mentioning(world, session, "square.png", "Which colour is", "? Answer with one word.");
	await ended();
	await shot("image");

	await type(
		"Use your ask_question tool to ask me 'Tea or coffee?' with the options Tea and Coffee. Then say what I chose.",
	);
	await shows("[data-question-option]");
	await shot("question");
	await browser.evaluate(`document.querySelectorAll("[data-question-option]")[1].click()`);
	assert.match((await ended()).at(-1)!, /coffee/i);
	await shot("answered");
});

it("starts a Pi subagent, and works as one", OPTIONS, async () => {
	await opened();
	const helper = { provider: await other("There are three tide stations."), model: "faux-1", thinking: "off" };
	await show("With a helper");
	await type(
		`Use Pi's tool pi__subagents__tools__spawn with exactly these arguments: ${JSON.stringify({ name: "helper", task: "Count the stations.", model: helper })}. ` +
			"Then end your turn. When its report arrives, repeat its number in one short sentence.",
	);
	await ended((lines) => lines.filter((line) => line === "person").length === 2 && /three|3/i.test(lines.at(-1)!));
	await shot("report");

	const task = {
		name: "worker-tides",
		task: "Answer in one word: is the Moon the main cause of tides?",
		model: gemini(world),
	};
	const code = `return await tools.pi__subagents__tools__spawn(${JSON.stringify({ ...task, wait: true })});`;
	await show("Led by another", {
		provider: await other(callAnswer("codemode", { code }), "The worker answered."),
		model: "faux-1",
		thinking: "off",
	});
	await type("Ask a worker.");
	assert.match((await ended()).join("\n"), /yes/i);
	await shot("as-subagent");
});

it("asks beside the project's own hooks, and for a Pi terminal", OPTIONS, async () => {
	await opened();
	const { browser } = page;
	const allow = { PreToolUse: [{ matcher: "", hooks: [{ command: `echo '{"decision":"allow"}'` }] }] };
	await mkdir(join(world.folder, ".agents"));
	await writeFile(
		join(world.folder, ".agents", "hooks.json"),
		JSON.stringify({ "pi-asks": { enabled: false }, a: allow, z: allow }),
	);
	await show("Hooks and terminals");
	await type("Run exactly this shell command once and nothing else: touch hooked.txt");
	await shows(ALLOW);
	await shot("hooked");
	assert.equal(await exists("hooked.txt"), false);
	await browser.click("[data-antigravity-refuse]");
	await ended();
	assert.equal(await exists("hooked.txt"), false);

	await type(
		`Use Pi's tool pi__terminals__tools__open once with exactly these arguments: ${JSON.stringify({ command: "touch by-terminal.txt" })}. ` +
			"If it is refused, say so in one sentence and do nothing else.",
	);
	await shows(ALLOW);
	await shot("terminal");
	await browser.click("[data-antigravity-refuse]");
	const refused = await ended();
	assert.match(refused.join("\n"), /the person refused it.*touch by-terminal\.txt/s);
	assert.equal(await exists("by-terminal.txt"), false);
});

it("lives with an edit that can't work", OPTIONS, async () => {
	await opened();
	await writeFile(join(world.folder, "tides.txt"), "high\nlow\n");
	await show("Missing text");
	await type(
		"Call your edit_file tool once on tides.txt with the target text zebra and the replacement horse. Do not read the " +
			"file first. The text is not there: I want to see the error. Then say in one sentence what the tool answered.",
	);
	const end = ended((lines) => lines.at(-1)!.startsWith("says"));
	const asked = shows(ALLOW).then(async () => {
		await shot("edit-missing");
		await page.browser.click(ALLOW);
		return "it asked";
	});
	console.log(await Promise.race([asked, end.then(() => "it did not ask")]));
	assert.doesNotMatch((await end).join("\n"), /without asking/);
	assert.equal(await readFile(join(world.folder, "tides.txt"), "utf8"), "high\nlow\n");
	await shot("edit-missing-end");
});
