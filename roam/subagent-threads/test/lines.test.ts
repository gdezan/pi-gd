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
import { assertButtonsReached } from "../../test/pointer.ts";
import { type Models, newSession, say } from "./world.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [PLUGIN, join(PLUGIN, "..", "gd-ui"), join(PLUGIN, "..", "questions"), TEST_MODEL_PROVIDER];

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
		// Sent once the wait found that the writer is done.
		code: `
			const { now, lines: [writer, button] } = await tools.gdezan__subagent_threads__lines__activity({ minutes: 1 });
			const right = writer.said === "One row for each note, 6 tests pass" && writer.more && writer.endedAt <= now
				&& button.state === "working" && button.activity.args.command === "sleep 15" && button.model.model === "faux-1"
				&& button.notes[0].text === "Run only the settings tests.";
			if (!right) throw new Error(JSON.stringify([now, writer, button]));
			await tools.pi__subagents__tools__send({ to: "csv-writer", message: "Quote the place names, they can hold commas." }); return "sent";`,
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
	return address;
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
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `subagent-threads-${name}.png`));

it("follows each subagent on one line, from its start to its answer", { skip: BROWSER_SKIP }, async () => {
	const address = await opened(DESKTOP, "dark");
	const { browser } = page;
	await shows("Running sleep 12");
	await shows("Pi: Run only the settings tests.");
	await browser.wait(`document.querySelector('[data-gd-subagents="2"]') !== null`);
	await shot("1-working");
	const asks = "asks: Should archived notes be in the export?";
	await shows(asks);
	await shows("Place names are quoted");
	assert.deepEqual(await lines(), [
		"done | Csv writer One row for each note, 6 tests pass",
		`asks | Export button ${asks} Pi: Run only the settings tests.`,
		"done | Csv writer Place names are quoted",
	]);
	await browser.wait(`document.body.innerText.includes("Notes export as CSV.")`);
	const reports = () =>
		browser.evaluate<number>(
			`[...document.querySelectorAll('[data-transcript-user="subagent"]')].filter((row) => row.checkVisibility()).length`,
		);
	assert.equal(await reports(), 0, "a report shows on its line alone");
	const first = "[data-row-key]:has([data-subagent-more]) [data-subagent-line]";
	await assertButtonsReached(browser, first, ["[data-subagent-more]"]);
	await browser.click(`[data-subagent-more="csv-writer"]`);
	await browser.wait(`document.querySelector('[data-subagent-line]').innerText.includes("Tags have a column each")`);
	await browser.settled("[data-subagent-line]");
	await shot("2-asks");

	await page.open(address);
	await shows(asks);
	assert.equal((await lines()).length, 3, "the lines are there after a reload");
	await browser.click(`[data-subagent-open="export-button"]`);
	await browser.wait(`document.querySelector('[data-question-option]') !== null`);
	await shot("3-pane");
	assert.deepEqual(errors(), []);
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
	await browser.wait(`document.querySelectorAll('[data-subagent-line="done"]').length === 3`);
	assert.deepEqual(
		(await lines()).map((line) => line.replace(/ Show .*/, "")),
		["done | One Did it", "done | Two Did it", "done | Three Did it", "asks | Six asks: Which one?"],
	);
	await shot("5-many");
	await browser.click("[data-subagent-others]");
	await shows("Show less");
	assert.equal((await lines()).length, 6);
	assert.deepEqual(errors(), []);
});
