// The Commit dialog in a real page over a real repository, in gd-ui's header.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	TEST_MODEL_PROVIDER,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { COMMITS, type Folder, GENERATOR, hook, newFolder, over } from "./world.ts";

const GD_UI = join(COMMITS, "..", "gd-ui");
const draft = (fields: object) =>
	JSON.stringify({
		split: [],
		why: "",
		pull: { title: "Plant care", body: "- Water\n- Food" },
		branch: "plant-care",
		...fields,
	});
const SPLIT = draft({
	one: { title: "Water and feed the plants", body: "Both were overdue." },
	split: [
		{ title: "Water the plants", body: "", changes: ["F1.1", "F2"] },
		{ title: "Feed the plants", body: "They were hungry.", changes: ["F1.2"] },
	],
});
const lines = (changed: Record<number, string>) =>
	`${Array.from({ length: 40 }, (_, at) => changed[at + 1] ?? `line ${at + 1}`).join("\n")}\n`;

let folder: Folder & { readonly remove: () => void };
let page: OpenedPage;
beforeEach(() => {
	folder = newFolder();
	folder.write("src/care.txt", lines({}));
	folder.git("add", ".");
	folder.git("commit", "--quiet", "-m", "Start");
	folder.git("push", "--quiet", "origin", "main");
	folder.git(
		"fetch",
		"--quiet",
		folder.git("config", "remote.origin.pushurl").trim(),
		"main:refs/remotes/origin/main",
	);
	folder.write("src/care.txt", lines({ 3: "water", 30: "food" }));
	folder.write("src/notes.md", "Water on Mondays\n");
});
afterEach(async () => {
	await page?.close(context);
	folder.remove();
});

async function opened(
	drafts: readonly string[],
	colorScheme: "light" | "dark",
	viewport: Viewport = DESKTOP,
): Promise<void> {
	page = await openPage(
		{ plugins: [COMMITS, GENERATOR, GD_UI, TEST_MODEL_PROVIDER], as: owner, viewport, colorScheme },
		context,
	);
	const w = await over(page.server, page.as, drafts);
	const session = await w.session(folder.path);
	await page.open(`/w/${w.pi}/${session}?app=pi.coding.app`);
}
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `commits-${name}.png`));
const seen = (selector: string) =>
	page.browser.wait(`document.querySelector(${JSON.stringify(selector)})?.checkVisibility()`);
const text = (selector: string) =>
	page.browser.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`);
const values = () =>
	page.browser.evaluate<string[]>(
		`[...document.querySelectorAll('[data-commits-dialog] [data-commits-field="title"]')].map((field) => field.value)`,
	);
const clickText = (selector: string, words: string) =>
	page.browser.evaluate(
		`[...document.querySelectorAll(${JSON.stringify(selector)})].find((each) => each.textContent.includes(${JSON.stringify(words)})).click()`,
	);
const CLOSED = "document.querySelector('[data-commits-dialog]') === null";

it("splits the changes, moves a file, and opens a pull request", { skip: BROWSER_SKIP }, async () => {
	await opened([SPLIT], "dark");
	const { browser } = page;
	await seen('[data-commits-button=""]');
	await shot("1-header");
	await browser.click('[data-commits-button=""]');
	await browser.wait(`document.querySelector('[data-commits-field="title"]')?.value === "Water and feed the plants"`);
	await shot("2-one");
	await browser.click("[data-commits-split]");
	await seen('[data-commits-commit="2"]');
	await shot("3-split");
	assert.deepEqual(await values(), ["Water the plants", "Feed the plants", "Plant care"]);
	assert.match(await text('[data-commits-commit="1"]'), /care\.txtline 3.*notes\.mdnew/);

	await browser.click('[data-commits-commit="1"] [aria-label="Move src/notes.md"]');
	await seen("[role=menuitem]");
	await shot("4-move");
	await clickText("[role=menuitem]", "Feed the plants");
	await browser.wait(`document.querySelector('[data-commits-commit="2"]').textContent.includes("notes.md")`);
	await browser.click("[data-commits-run]");
	await browser.wait(CLOSED);
	await seen('[data-commits-button="running"]');
	await shot("5-running");
	await seen('[data-commits-notice="done"]');
	await shot("6-done");
	assert.match(await text("[data-commits-notice]"), /Pull request #42 is open2 commits on plant-care/);
	assert.equal(
		folder.git("log", "--reverse", "--format=%s", "main..plant-care"),
		"Water the plants\nFeed the plants\n",
	);
	assert.equal(folder.git("show", "--name-only", "--format=", "plant-care"), "src/care.txt\nsrc/notes.md\n");
	assert.deepEqual(browser.errors, []);
});

it("offers no split when one commit fits, leaves a file out, and commits only", { skip: BROWSER_SKIP }, async () => {
	await opened(
		[draft({ one: { title: "Care for the plants", body: "" }, why: "Both files are about the plants." })],
		"light",
	);
	const { browser } = page;
	await seen('[data-commits-button=""]');
	await browser.click('[data-commits-button=""]');
	await seen('[data-commits-field="title"]');
	await shot("7-one-fits");
	assert.equal(await browser.evaluate("document.querySelector('[data-commits-split]')"), null);
	assert.match(await text("[data-commits-dialog] footer"), /Both files are about the plants/);
	await browser.click('[aria-label="Commit src/notes.md"]');
	await seen("[data-commits-left]");
	await browser.click("[data-commits-more]");
	await seen('[data-commits-up-to="commit"]');
	await browser.click('[data-commits-up-to="commit"]');
	await browser.wait("document.querySelector('[data-commits-pull-text]') === null");
	await browser.click("[data-commits-run]");
	await seen('[data-commits-notice="done"]');
	assert.match(await text("[data-commits-notice]"), /Made 1 commit on main/);
	assert.equal(folder.git("status", "--porcelain"), "?? src/notes.md\n");
	assert.deepEqual(browser.errors, []);
});

it("shows what a hook refused, and keeps the words for the next try", { skip: BROWSER_SKIP }, async () => {
	hook(folder, "pre-commit", 'echo "src/care.txt:3 water is spelled w4ter" >&2; exit 1');
	await opened([SPLIT, "nonsense"], "dark");
	const { browser } = page;
	await seen('[data-commits-button=""]');
	await browser.click('[data-commits-button=""]');
	await seen('[data-commits-field="title"]');
	await browser.type('[data-commits-field="title"]', "Mine: ");
	const [mine] = await values();
	assert.match(mine!, /Mine/);
	await browser.click("[data-commits-run]");
	await seen('[data-commits-notice="failed"]');
	await shot("8-failed");
	assert.match(await text("[data-commits-notice]"), /spelled w4ter/);
	await seen('[data-commits-button=""]');
	await browser.click('[data-commits-button=""]');
	await seen('[data-commits-field="title"]');
	assert.equal((await values())[0], mine);
	assert.deepEqual(browser.errors, []);
});

it(
	"opens from the command menu on a phone, and lets a person write what the model didn't",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened(["I'd rather not."], "light", PHONE);
		const { browser } = page;
		await browser.wait("document.querySelector('[data-composer-field]') !== null");
		await browser.click("[data-composer-field] [role=textbox]");
		for (const type of ["rawKeyDown", "keyUp"])
			await browser.call("Input.dispatchKeyEvent", { type, key: "k", windowsVirtualKeyCode: 75, modifiers: 2 });
		await seen("[data-command-menu] input");
		await browser.type("[data-command-menu] input", "commit changes");
		await browser.wait(
			`document.querySelector('[data-command-menu] [data-highlighted]')?.textContent.includes("Commit changes")`,
		);
		await browser.enter();
		await browser.wait(`document.querySelector('[data-commits-dialog]')?.textContent.includes("gave no answer")`);
		await shot("9-phone");
		assert.equal(
			await browser.evaluate("document.querySelector('[data-commits-run]').hasAttribute('data-disabled')"),
			true,
		);
		assert.deepEqual(browser.errors, []);
	},
);
