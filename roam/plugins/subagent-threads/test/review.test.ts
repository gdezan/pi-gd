// A subagent's type apart from its name, and its review as badges, in a real page. The answers are as reviewers wrote
// them: in orchestrate's form, in a looser one, and in no form at all.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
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
import { newSession, say } from "./world.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [PLUGIN, join(PLUGIN, "..", "gd-ui"), TEST_MODEL_PROVIDER];

const REVIEW = `VERDICT: CHANGES — 1 blocker, 2 shoulds, 1 nit

S1 [blocker] \`export/csv.ts:2\` Place names with commas are not quoted. A name such as \`Porto, PT\` takes two columns. Fix: quote every value with \`quoted()\`.

S2 [should] export/csv.ts:3-4 The file has no byte order mark. Fix: write \`\\uFEFF\` first.

S3 [should] \`settings/export.tsx:18\` The button stays active while the file is written.

S4 [nit] README.md:12 "Export" is said twice. Fix: keep the first.

I did not run the phone tests.`;
const LOOSE = `**VERDICT: APPROVE**

- **S5 [nit]** \`export/csv.ts:9\`: The name \`rows2\` says little.
  Fix: \`quotedRows\`.`;
const PROSE = "The guide reads well. Two small remarks.\n\n- Name the Node version.";

const SUBAGENTS = {
	"worker-building-csv-export": ["One row for each note, 6 tests pass"],
	"reviewer-csv-export-1": [REVIEW],
	"reviewer-csv-export-2": [LOOSE],
	"reviewer-install-guide": [PROSE],
	"dead-code-search": ["Nothing is unused"],
};

let page: OpenedPage;
afterEach(() => page?.close(context));

async function opened(viewport: Viewport, colorScheme: "dark" | "light") {
	page = await openPage({ plugins: PLUGINS, as: owner, viewport, colorScheme }, context);
	const world = { server: page.server, owner: page.as };
	const { session, address, folder } = await newSession(world, SUBAGENTS, (models) => [
		...Object.keys(SUBAGENTS).map((name) =>
			callAnswer("codemode", {
				code: `await tools.pi__subagents__tools__spawn({ name: "${name}", task: "Work.", model: ${JSON.stringify(models(name))} });`,
			}),
		),
		...Array.from({ length: 6 }, () => "Noted."),
	]);
	await mkdir(join(folder, "export"));
	await writeFile(join(folder, "export", "csv.ts"), "const one = 1;\nconst names = place.name;\n");
	await page.open(address);
	await page.browser.wait(`document.querySelector('[data-composer] [data-message]') !== null`);
	await say(world, session, "Add CSV export for notes.");
	await page.browser.wait(
		`[...document.querySelectorAll('[data-subagent-end]')].filter((row) => row.innerText !== "").length === 5`,
	);
}
const end = (name: string) => `[data-subagent-end="${name}"]`;
const textOf = (selector: string) =>
	page.browser.evaluate<string>(
		`document.querySelector(${JSON.stringify(selector)}).innerText.replace(/\\s+/g, " ").trim()`,
	);
const toView = async (selector: string) => {
	await page.browser.evaluate(`document.querySelector('${selector}').scrollIntoView({ block: "center" })`);
	await page.browser.settled(selector);
};
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `subagent-review-${name}.png`));
/** Pi Roam says in the console that a plugin's card stands in for its own. */
const errors = () => page.browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host"));

it("shows what each one is, and a review's findings", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, "dark");
	const { browser } = page;
	const words = async (name: string) => (await textOf(end(name))).replace(/ \d+:\d\d$/, "");
	assert.deepEqual(await Promise.all(Object.keys(SUBAGENTS).map(words)), [
		"Worker Building csv export One row for each note, 6 tests pass",
		"Reviewer Csv export 1 asks for changes: 1 blocker, 2 shoulds, 1 nit",
		"Reviewer Csv export 2 approved: 1 nit",
		"Reviewer Install guide The guide reads well. Two small remarks.",
		"Dead code search Nothing is unused",
	]);
	const first = end("reviewer-csv-export-1");
	await browser.click(`${first} [data-subagent-more]`);
	await browser.wait(`document.querySelectorAll('${first} [data-subagent-finding]').length === 4`);
	assert.match(await textOf(first), /blocker Place names with commas are not quoted\. csv\.ts:2 should The file has/);
	assert.match(await textOf(first), /I did not run the phone tests\.$/);
	await browser.click(`${first} [data-subagent-finding="blocker"] [aria-expanded]`);
	await browser.wait(`document.querySelector('${first}').innerText.includes("quote every value")`);
	await toView(first);
	await shot("1-findings");

	await browser.click(`${end("reviewer-csv-export-2")} [data-subagent-more]`);
	await browser.wait(
		`document.querySelectorAll('${end("reviewer-csv-export-2")} [data-subagent-finding="nit"]').length === 1`,
	);
	await browser.click(`${end("reviewer-install-guide")} [data-subagent-more]`);
	await browser.wait(
		`document.querySelector('${end("reviewer-install-guide")}').innerText.includes("Name the Node version")`,
	);
	await shot("2-others");

	await browser.click(`${first} [data-subagent-finding="blocker"] [title="export/csv.ts:2"]`);
	await browser.wait(`document.body.innerText.includes("const names = place.name;")`);
	await shot("3-file");
	assert.deepEqual(errors(), []);
});

it("puts the type above the name on a phone", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE, "light");
	const { browser } = page;
	const first = end("reviewer-csv-export-1");
	await browser.click(`${first} [data-subagent-more]`);
	await browser.wait(`document.querySelectorAll('${first} [data-subagent-finding]').length === 4`);
	await toView(first);
	await shot("4-phone");
	assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
	assert.deepEqual(errors(), []);
});
