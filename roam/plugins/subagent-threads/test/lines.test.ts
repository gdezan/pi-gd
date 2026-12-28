// The lines in a real page: a real session worker runs the subagents, on models that follow a script.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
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
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached } from "../../../test/pointer.ts";
import { type Models, newSession, say } from "./world.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [
	PLUGIN,
	join(PLUGIN, "..", "gd-ui"),
	join(PLUGIN, "..", "questions"),
	...["orchestrate", "gd-git", "text-generator"].map((name) => join(PLUGIN, "..", name)),
	TEST_MODEL_PROVIDER,
];

const REPORT = "One row for each note, 6 tests pass\n\n- `export/csv.ts` writes the file\n- Tags have a column each";
const SUBAGENTS = {
	writer: [callAnswer("bash", { command: "sleep 12" }), REPORT, "Place names are quoted"],
	button: [
		callAnswer("bash", { command: "sleep 15" }),
		callAnswer("ask_user_question", {
			context: "The list hides archived notes.",
			questions: [
				{ question: "Should archived notes be in the export?", options: [{ label: "Yes" }, { label: "No" }] },
			],
		}),
		"Settings has an Export CSV button",
	],
	quick: ["Did it"],
	slow: [callAnswer("bash", { command: "sleep 60" }), "Done"],
	asker: [
		callAnswer("ask_user_question", { context: "There are two.", questions: [{ question: "Which one?" }] }),
		"Did it",
	],
};
const script = (models: Models) => [
	callAnswer("codemode", {
		code: `
			const spawn = tools.pi__subagents__tools__spawn;
			await spawn({ name: "csv-writer", task: "Write toCsv(notes).", model: ${JSON.stringify(models("writer"))} });
			await spawn({ name: "export-button", task: "Add the button.", model: ${JSON.stringify(models("button"))} });
			await tools.pi__subagents__tools__send({ to: "export-button", message: "Run only the settings tests." });
			return "started";`,
	}),
	callAnswer("codemode", {
		// The second replaces the first.
		code: `
			const { check_in, activity } = tools.gdezan.subagent_threads.lines;
			await check_in({ name: "csv-writer", minutes: 0.02 });
			const { at } = await check_in({ name: "csv-writer", minutes: 0.06 });
			const { lines: [writer] } = await activity({});
			if (writer.checkAt !== at) throw new Error(JSON.stringify([writer, at]));
			return "set";`,
	}),
	"They are at work.",
	callAnswer("codemode", {
		// Woken by the checkpoint. The writer ends before the next one.
		code: `
			const { check_in, activity, all_well } = tools.gdezan.subagent_threads.lines;
			const { now, lines: [writer, button] } = await activity({});
			const right = writer.state === "working" && writer.checkAt === 0 && writer.model.model === "faux-1"
				&& writer.activity.args.command === "sleep 12" && button.notes[0].text === "Run only the settings tests.";
			if (!right) throw new Error(JSON.stringify([now, writer, button]));
			await check_in({ name: "csv-writer", minutes: 0.2 });
			await all_well({});`,
	}),
	callAnswer("codemode", {
		// Woken by the writer's answer.
		code: `
			const { now, lines: [writer] } = await tools.gdezan.subagent_threads.lines.activity({});
			const right = writer.said === "One row for each note, 6 tests pass" && writer.more && writer.endedAt <= now;
			if (!right) throw new Error(JSON.stringify([now, writer]));
			await tools.pi__subagents__tools__send({ to: "csv-writer", message: "Quote the place names, they can hold commas." });
			return "sent";`,
	}),
	"Notes export as CSV.",
];

let page: OpenedPage;
afterEach(() => page?.close(context));

async function opened(viewport: Viewport, colorScheme: "dark" | "light", main = script) {
	page = await openPage({ plugins: PLUGINS, as: owner, viewport, colorScheme }, context);
	const world = { server: page.server, owner: page.as };
	const { session, address } = await newSession(world, SUBAGENTS, main);
	await page.open(address);
	await page.browser.wait(`document.querySelector('[data-composer] [data-message]') !== null`);
	await say(world, session, "Add CSV export for notes.");
	return { address, ask: (text: string) => say(world, session, text) };
}
/** The lines as people read them, without their times. */
const lines = () =>
	page.browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll('[data-subagent-line]')].map((line) => line.dataset.subagentLine + " | " + line.children[1].innerText.replace(/\\s+/g, " ").trim())`,
	);
const shows = (words: string) =>
	page.browser.wait(
		`[...document.querySelectorAll('[data-subagent-line]')].some((line) => line.innerText.replace(/\\s+/g, " ").includes(${JSON.stringify(words)}))`,
	);
/** Pi Roam says in the console that a plugin's card stands in for its own. */
const errors = () => page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));
/** The rows of the transcript a person can see, by their words. */
const VISIBLE = `[...document.querySelectorAll('[data-row-key]')].filter((row) => row.offsetHeight > 0)`;
const ROWS = `${VISIBLE}.map((row) => row.innerText.replace(/\\s+/g, " ").trim())`;
const rows = () => page.browser.evaluate<readonly string[]>(ROWS);
/** The checkpoints that reached the conversation, shown or not. */
const checkpoints = (count: number) =>
	page.browser.wait(`document.querySelectorAll('[data-subagent-hidden="check"]').length === ${count}`);
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `subagent-threads-${name}.png`));

it("follows each subagent on one line, from its start to its answer", { skip: BROWSER_SKIP }, async () => {
	const { address } = await opened(DESKTOP, "dark");
	const { browser } = page;
	await shows("Running sleep 12");
	await shows("Pi: Run only the settings tests.");
	await browser.wait(`document.querySelector('[data-gd-subagents="2"]') !== null`);
	await shows("Running sleep 12");
	await browser.wait(`document.body.innerText.includes("They are at work.")`);
	await shot("1-working");
	const running = "document.querySelector('[data-transcript-working]') !== null";
	assert.equal(await browser.evaluate(running), false, "nothing of the agent runs while it waits");
	const asks = "asks: Should archived notes be in the export?";
	await shows(asks);
	await shows("Place names are quoted");
	assert.deepEqual(await lines(), [
		"begun | Csv writer started",
		`asks | Export button ${asks} Pi: Run only the settings tests.`,
		"done | Csv writer One row for each note, 6 tests pass",
		"begun | Csv writer started again",
		"done | Csv writer Place names are quoted",
	]);
	await browser.wait(`document.body.innerText.includes("Notes export as CSV.")`);
	assert.equal(await browser.evaluate(`document.body.innerText.includes("Checkpoint")`), false);
	const reports = () =>
		browser.evaluate<number>(
			`[...document.querySelectorAll('[data-transcript-user="subagent"]')].filter((row) => row.checkVisibility()).length`,
		);
	assert.equal(await reports(), 0, "a report shows on its line alone");
	const first = "[data-row-key]:has([data-subagent-more]) [data-subagent-line]";
	await assertButtonsReached(browser, first, ["[data-subagent-more]"]);
	await browser.evaluate(`{
		const line = document.querySelector('${first}');
		new MutationObserver((changes, observer) => {
			window.loadingReport = line.querySelector('output')?.innerText;
			observer.disconnect();
		}).observe(line, { childList: true, subtree: true });
	}`);
	await browser.click(`[data-subagent-more="csv-writer"]`);
	await browser.wait(
		`document.querySelector('[data-subagent-end] [data-subagent-line]').innerText.includes("Tags have a column each")`,
	);
	assert.equal(await browser.evaluate("window.loadingReport"), "Loading report…");
	await browser.settled("[data-subagent-end] [data-subagent-line]");
	await shot("2-asks");

	await page.open(address);
	await shows(asks);
	assert.equal((await lines()).length, 5, "the lines are there after a reload");
	await browser.click(`[data-subagent-open="export-button"]`);
	await browser.wait(`document.querySelector('[data-question-option]') !== null`);
	await shot("3-pane");
	// The checkpoint the writer beat is over by now, and woke nobody.
	const answers = () => browser.evaluate<number>(`document.body.innerText.split("Notes export as CSV.").length - 1`);
	const before = await answers();
	await new Promise((resolve) => setTimeout(resolve, 4_000));
	assert.equal(await answers(), before);
	assert.deepEqual(errors(), []);
});

it(
	"leaves out a checkpoint where all is well, and shows one where something is wrong",
	{ skip: BROWSER_SKIP },
	async () => {
		const well = (minutes: number) =>
			callAnswer("codemode", {
				code: `
				const { check_in, all_well } = tools.gdezan.subagent_threads.lines;
				await check_in({ name: "csv-writer", minutes: ${minutes} });
				await all_well({});`,
			});
		const { address, ask } = await opened(DESKTOP, "dark", (models) => [
			callAnswer("codemode", {
				code: `
				const spawn = tools.pi__subagents__tools__spawn;
				await spawn({ name: "csv-writer", task: "Write toCsv(notes).", model: ${JSON.stringify(models("slow"))} });
				await tools.gdezan.subagent_threads.lines.check_in({ name: "csv-writer", minutes: 0.1 });`,
			}),
			"It is at work.",
			callAnswer("bash", { command: "sleep 1" }),
			well(0.05),
			well(0.3),
			callAnswer("bash", { command: "echo stuck" }),
			"The writer is stuck on its tests.",
			// Asked for in a turn a person began, it ends nothing.
			well(4),
			"Yes, it still is.",
		]);
		const { browser } = page;
		await browser.wait(`document.body.innerText.includes("It is at work.")`);
		await browser.wait(`document.querySelector('[data-transcript-answer-foot]')?.checkVisibility() === true`);
		const before = await rows();
		await browser.evaluate(`void (window.seen = new Set(), (function look() {
		for (const row of ${ROWS}) window.seen.add(row);
		window.looking = requestAnimationFrame(look);
	})())`);
		await checkpoints(2);
		await browser.wait(`document.querySelectorAll('[data-transcript-shown$="__all_well"]').length === 2`);
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		// A subagent's time counts on.
		const words = (row: string) => row.replace(/ \d+:\d\d$/, "");
		const seen = await browser.evaluate<readonly string[]>("cancelAnimationFrame(window.looking), [...window.seen]");
		assert.deepEqual(
			[...new Set(seen.map(words))],
			before.map(words),
			"nothing of a quiet checkpoint shows, not even for a moment",
		);
		await shot("6-well");
		await page.open(address);
		await browser.wait(`document.body.innerText.includes("It is at work.")`);
		await checkpoints(2);
		assert.equal((await rows()).length, before.length, "nor after a reload");
		await browser.click("[data-coding-session] [data-orchestrate]");
		await browser.settled("[data-orchestrate-panel]");
		await browser.click('[data-orchestrate-panel] [data-orchestrate-mode="team"]');
		await browser.wait(`document.querySelector('[data-orchestrate-marker]') !== null`);
		assert.equal((await rows()).length, before.length + 1, "a marker after it shows alone");
		await page.open(address);
		await browser.wait(`document.querySelector('[data-orchestrate-marker]') !== null`);
		await checkpoints(2);
		assert.equal((await rows()).length, before.length + 1, "also after a reload");

		const problem = `document.body.innerText.includes("The writer is stuck on its tests.")`;
		await browser.wait(problem);
		const shown = await rows();
		assert.equal(shown.length, before.length + 3, "its work and its answer");
		await browser.wait(`document.querySelectorAll('[data-transcript-answer-foot]').length === 2`);
		await browser.settled("[data-row-key]:last-child");
		await shot("7-wrong");
		await page.open(address);
		await browser.wait(problem);
		assert.equal((await rows()).length, shown.length, "after a reload too");

		await ask("Is it still stuck?");
		await browser.wait(`document.body.innerText.includes("Yes, it still is.")`);
		assert.equal((await rows()).length, shown.length + 3, "a person's message, the work and the reply");
		assert.deepEqual(errors(), []);
	},
);

const spawned = (models: Models, ...checks: readonly (readonly [name: string, minutes: number])[]) =>
	callAnswer("codemode", {
		code: `
			const { check_in } = tools.gdezan.subagent_threads.lines;
			for (const [name, minutes] of ${JSON.stringify(checks)}) {
				await tools.pi__subagents__tools__spawn({ name, task: "Work.", model: ${JSON.stringify(models("slow"))} });
				await check_in({ name, minutes });
			}`,
	});

it("shows the whole of a turn that two checkpoints reached", { skip: BROWSER_SKIP }, async () => {
	const { address } = await opened(DESKTOP, "dark", (models) => [
		spawned(models, ["csv-writer", 0.1], ["export-button", 0.13]),
		"They are at work.",
		callAnswer("bash", { command: "sleep 5" }),
		callAnswer("bash", { command: "echo stuck" }),
		"Both are stuck.",
	]);
	const { browser } = page;
	await browser.wait(`document.querySelectorAll('[data-transcript-answer="final"]').length === 1`);
	const before = await rows();
	await browser.wait(`document.body.innerText.includes("Both are stuck.")`);
	await checkpoints(2);
	assert.equal((await rows()).length, before.length + 3, "the work at each checkpoint, and the answer");
	await shot("8-two");
	await page.open(address);
	await browser.wait(`document.body.innerText.includes("Both are stuck.")`);
	assert.equal((await rows()).length, before.length + 3, "also after a reload");
});

it("shows the work of a checkpoint's turn that a person stopped", { skip: BROWSER_SKIP }, async () => {
	const { address } = await opened(DESKTOP, "dark", (models) => [
		spawned(models, ["csv-writer", 0.1]),
		"It is at work.",
		callAnswer("bash", { command: "sleep 30" }),
	]);
	const { browser } = page;
	await browser.wait(`document.querySelectorAll('[data-transcript-answer="final"]').length === 1`);
	const before = await rows();
	await browser.wait(`document.querySelectorAll('[data-transcript-activity]').length === 2`);
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	assert.equal((await rows()).length, before.length, "hidden while it works");
	await browser.click("[data-composer-stop]");
	await browser.wait(`document.querySelector('[data-composer-stop]') === null`);
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	assert.equal((await rows()).length, before.length + 1, "shown once it is stopped");
	await shot("9-stopped");
	await page.open(address);
	await checkpoints(1);
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	assert.equal((await rows()).length, before.length + 1, "also after a reload");
});

it("hides nothing of a person's request that a checkpoint came into", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark", (models) => [
		spawned(models, ["csv-writer", 0.05]),
		callAnswer("bash", { command: "sleep 5" }),
		callAnswer("bash", { command: "sleep 4" }),
		"All done.",
	]);
	const { browser } = page;
	// The activity ticker replaces the command with a summary when it ends. Follow the row, not its transient label.
	await browser.wait(`${ROWS}.at(-1).includes("Running sleep 5")`);
	const first = await browser.evaluate<string>(`${VISIBLE}.at(-1).dataset.rowKey`);
	await checkpoints(1);
	await browser.wait(`${ROWS}.at(-1).includes("Running sleep 4")`);
	assert.equal(await browser.evaluate(`${VISIBLE}.at(-2).dataset.rowKey`), first, "nor what it did before");
	const during = await rows();
	await browser.wait(`document.body.innerText.includes("All done.")`);
	assert.equal((await rows()).length, during.length + 1);
	await shot("10-person");
});

it("reads on a phone in light", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE, "light");
	await shows("asks: Should archived notes be in the export?");
	await shot("4-phone");
	assert.deepEqual(errors(), []);
});

it("shows three of many, and always one that waits for a person", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark", (models) => [
		callAnswer("codemode", {
			code: `
				const spawn = tools.pi__subagents__tools__spawn;
				for (const name of ["one", "two", "three", "four", "five"])
					await spawn({ name, task: "Work.", model: ${JSON.stringify(models("quick"))} });
				await spawn({ name: "six", task: "Work.", model: ${JSON.stringify(models("asker"))} });
				return "started";`,
		}),
		"Six are at work.",
	]);
	const { browser } = page;
	await shows("asks: Which one?");
	await shows("Show 2 more");
	await browser.wait(`document.querySelectorAll('[data-subagent-line="done"]').length === 5`);
	const started = async () => (await lines()).filter((line) => !line.startsWith("done"));
	assert.deepEqual(await started(), [
		"begun | One started",
		"begun | Two started",
		"begun | Three started",
		"asks | Six asks: Which one?",
	]);
	await shot("5-many");
	await browser.click("[data-subagent-others]");
	await shows("Show less");
	assert.equal((await started()).length, 6);
	assert.deepEqual(errors(), []);
});
