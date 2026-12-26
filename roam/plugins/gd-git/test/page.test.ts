// The Commit dialog in a real page over a real repository, in gd-ui's header.
import assert from "node:assert/strict";
import { readFileSync, renameSync } from "node:fs";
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
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { COMMITS, type Folder, GENERATOR, hook, newFolder, over } from "./world.ts";

const GD_UI = join(COMMITS, "..", "gd-ui");
/** The scripted model gives every request the same answer, so this one holds a draft and a split. */
const answer = (split: readonly object[], why = "") =>
	JSON.stringify({
		one: { title: "feat(plants): water and feed the plants", body: "Both were overdue." },
		pull: { title: "feat(plants): plant care", body: "- Water\n- Food" },
		branch: "plant-care",
		split,
		why,
	});
const SPLIT = answer([
	{
		title: "feat(plants): water the plants",
		body: "",
		changes: ["F1.1", "F2"],
		name: "watering",
		line: "The plants get water",
	},
	{
		title: "fix: feed the plants",
		body: "They were hungry.",
		changes: ["F1.2"],
		name: "food",
		line: "The plants get food",
	},
]);
const WHOLE = answer([], "Both files are about the plants.");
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
	look: readonly string[] = [GD_UI],
): Promise<void> {
	page = await openPage(
		{ plugins: [COMMITS, GENERATOR, ...look, TEST_MODEL_PROVIDER], as: owner, viewport, colorScheme },
		context,
	);
	const w = await over(page.server, page.as, drafts);
	const session = await w.session(folder.path);
	await page.open(`/w/${w.pi}/${session}?app=pi.coding.app`);
}
/** Until what enters, unfolds or leaves is where it stays: nobody presses a file before it shows. */
const settled = () =>
	page.browser.wait("document.getAnimations().every(({ effect }) => effect.getTiming().iterations === Infinity)");
const shot = async (name: string) => {
	await settled();
	await page.browser.screenshot(join(SHOTS, `commits-${name}.png`));
};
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
	await browser.wait(
		`document.querySelector('[data-commits-field="title"]')?.value === "feat(plants): water and feed the plants"`,
	);
	assert.match(await text("[data-commits-dialog] header"), /send your diff to the text generator’s model/);
	await shot("2-one");
	await browser.click("[data-commits-ask-split]");
	await seen('[data-commits-commit="2"]');
	await shot("3-split");
	assert.deepEqual(await values(), [
		"feat(plants): water the plants",
		"fix: feed the plants",
		"feat(plants): plant care",
	]);
	assert.equal(await browser.evaluate("document.querySelector('[data-commits-dialog] [data-commits-move]')"), null);
	await browser.click('[data-commits-commit="1"] [data-commits-fold]');
	await seen('[data-commits-commit="1"] [data-commits-move]');
	assert.match(await text('[data-commits-commit="1"]'), /care\.txtline 3.*notes\.mdnew/);

	await settled();
	await browser.click('[data-commits-commit="1"] [aria-label="Move src/notes.md"]');
	await seen("[role=menuitem]");
	await shot("4-move");
	await clickText("[role=menuitem]", "feed the plants");
	await browser.wait(`document.querySelector('[data-commits-commit="2"]').textContent.includes("2 files")`);
	await settled();
	await browser.click("[data-commits-run]");
	await seen('[data-commits-button="running"]');
	await shot("5-running");
	await browser.wait(CLOSED);
	await seen('[data-commits-notice="done"]');
	await browser.wait(`document.querySelector('[data-gd-card] [data-gd-lines]') === null`);
	await shot("6-done");
	assert.match(await text("[data-commits-notice]"), /Pull request #42 is open2 commits onplant-care/);
	assert.equal(
		folder.git("log", "--reverse", "--format=%s", "main..plant-care"),
		"feat(plants): water the plants\nfix: feed the plants\n",
	);
	assert.equal(folder.git("show", "--name-only", "--format=", "plant-care"), "src/care.txt\nsrc/notes.md\n");
	assert.deepEqual(browser.errors, []);
});

it("leaves an unchecked commit alone, and out of the pull request", { skip: BROWSER_SKIP }, async () => {
	await opened([SPLIT], "dark");
	const { browser } = page;
	await seen('[data-commits-button=""]');
	await browser.click('[data-commits-button=""]');
	await seen("[data-commits-ask-split]");
	await browser.click("[data-commits-ask-split]");
	await seen('[data-commits-commit="2"]');
	assert.match(await text("[data-commits-run]"), /Commit 2 & open PR/);
	await browser.click('[data-commits-commit="2"] [role=checkbox]');
	await seen('[data-commits-commit="2"][data-off]');
	assert.match(await text("[data-commits-run]"), /Commit & open PR/);
	assert.deepEqual(await values(), [
		"feat(plants): water the plants",
		"fix: feed the plants",
		"feat(plants): water the plants",
	]);
	await shot("10-left-out");
	await settled();
	await browser.click("[data-commits-run]");
	await seen('[data-commits-notice="done"]');
	assert.equal(folder.git("log", "--format=%s", "main..watering"), "feat(plants): water the plants\n");
	assert.equal(folder.git("show", "HEAD:src/care.txt"), lines({ 3: "water" }));
	assert.equal(folder.git("status", "--porcelain"), " M src/care.txt\n");
	assert.equal(folder.read("src/care.txt"), lines({ 3: "water", 30: "food" }));
	assert.equal(folder.pulls()[0]!["body"], "- The plants get water");
	assert.deepEqual(browser.errors, []);
});

it("says why when one commit fits, leaves a file out, and commits only", { skip: BROWSER_SKIP }, async () => {
	await opened([WHOLE], "light");
	const { browser } = page;
	await seen('[data-commits-button=""]');
	await browser.click('[data-commits-button=""]');
	await seen('[data-commits-field="title"]');
	await browser.click("[data-commits-ask-split]");
	await browser.wait(
		`document.querySelector("[data-commits-dialog] footer").textContent.includes("Both files are about the plants")`,
	);
	await shot("7-one-fits");
	assert.equal(
		await browser.evaluate("document.querySelector('[data-commits-split], [data-commits-ask-split]')"),
		null,
	);
	assert.deepEqual(await values(), ["feat(plants): water and feed the plants", "feat(plants): plant care"]);
	await browser.click("[data-commits-fold]");
	await seen('[aria-label="Commit src/notes.md"]');
	await settled();
	await browser.click('[aria-label="Commit src/notes.md"]');
	await browser.wait(`document.querySelector("[data-commits-fold]").textContent.includes("1 of 2 files")`);
	await browser.click("[data-commits-more]");
	await seen('[data-commits-up-to="commit"]');
	await browser.click('[data-commits-up-to="commit"]');
	await browser.wait("document.querySelector('[data-commits-pull-text]') === null");
	await settled();
	await browser.click("[data-commits-run]");
	await seen('[data-commits-notice="done"]');
	assert.match(await text("[data-commits-notice]"), /Made 1 commit on main/);
	assert.equal(folder.git("status", "--porcelain"), "?? src/notes.md\n");
	await browser.wait(`document.querySelector('[data-gd-card] [data-gd-ahead]')?.textContent === "1"`);
	await browser.wait(`document.querySelector('[data-gd-card] [data-gd-lines]')?.textContent === "+1"`);
	assert.deepEqual(browser.errors, []);
});

it("blocks a stale review until Retry reads the changes and restores the draft", { skip: BROWSER_SKIP }, async () => {
	await opened([WHOLE], "light");
	const { browser } = page;
	await seen('[data-commits-button=""]');
	await browser.click('[data-commits-button=""]');
	await seen('[data-commits-field="title"]');
	await browser.type('[data-commits-field="title"]', "Mine: ");
	const [mine] = await values();
	assert.match(mine!, /Mine/);
	await browser.escape();
	await browser.wait(CLOSED);

	const git = join(folder.path, ".git");
	const index = readFileSync(join(git, "index"));
	folder.write(".git/index", "broken");
	await browser.click('[data-commits-button=""]');
	await seen("[data-commits-dialog] footer button");
	assert.equal(await browser.evaluate("document.querySelector('[data-commits-run]') === null"), true);
	assert.match(await text("[data-commits-dialog]"), /index.*Retry/s);
	await shot("retry");
	await assertButtonsReached(browser, "[data-commits-dialog] footer", ["button"]);

	folder.write(".git/index", index);
	renameSync(git, `${git}-away`);
	await browser.click("[data-commits-dialog] footer button");
	await browser.wait(`document.querySelector('[data-commits-dialog]')?.textContent.includes("no git repository")`);
	assert.equal(await browser.evaluate("document.querySelector('[data-commits-run]') === null"), true);
	renameSync(`${git}-away`, git);
	await browser.click("[data-commits-dialog] footer button");
	await seen('[data-commits-field="title"]');
	assert.equal((await values())[0], mine);
	await seen("[data-commits-run]:not([data-disabled])");
	assert.deepEqual(browser.errors, []);
});

it("shows what a hook refused, and keeps the words for the next try", { skip: BROWSER_SKIP }, async () => {
	hook(folder, "pre-commit", 'echo "src/care.txt:3 water is spelled w4ter" >&2; exit 1');
	await opened([SPLIT], "dark");
	const { browser } = page;
	await seen('[data-commits-button=""]');
	await browser.click('[data-commits-button=""]');
	await seen('[data-commits-field="title"]');
	await browser.type('[data-commits-field="title"]', "Mine: ");
	const [mine] = await values();
	assert.match(mine!, /Mine/);
	await settled();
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
	"opens from the command menu on a phone without gd-ui, and lets a person write what the model didn't",
	{ skip: BROWSER_SKIP },
	async () => {
		await opened(["I'd rather not."], "light", PHONE, []);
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
		// Without gd-ui, what Commits adds to its card is reported and ignored.
		assert.deepEqual(
			browser.errors.filter((each) => !each.startsWith("chord page: Object { kind: host")),
			[],
		);
	},
);

it("says Push in a phone's bar, where Commit is an icon", { skip: BROWSER_SKIP }, async () => {
	await opened(["I'd rather not."], "dark", { ...PHONE, width: 320 });
	const { browser } = page;
	const button = '[data-gd-phone-head] [data-commits-button=""]';
	const looks = () =>
		browser.evaluate<{ width: number; words: boolean; icon: string | null }>(`(() => {
			const button = document.querySelector('${button}');
			const icon = [...button.querySelectorAll("svg")].find((svg) => svg.getClientRects().length > 0);
			const hidden = button.querySelector("[data-gd-next-words]");
			return {
				width: button.getBoundingClientRect().width,
				words: hidden === null || hidden.getBoundingClientRect().width > 1,
				icon: icon?.innerHTML ?? null,
			};
		})()`);
	await seen(button);
	await tap(browser, "[data-gd-views]");
	await tap(browser, '[data-coding-add-item="pi.files.pane"]');
	await seen("[data-gd-view-shown]");
	const commit = await looks();
	assert.equal(await text(button), "Commit…");
	folder.git("add", ".");
	folder.git("commit", "--quiet", "-m", "Care");
	await browser.reload();
	await browser.wait(`document.querySelector('${button}')?.textContent.startsWith("Open")`);
	const pull = await looks();
	await shot("10-open-pull");
	await tap(browser, button);
	await tap(browser, "[data-commits-more]");
	await tap(browser, '[data-commits-up-to="push"]');
	await browser.escape();
	await browser.wait(`${CLOSED} && document.querySelector('${button}')?.textContent === "Push"`);
	const push = await looks();
	assert.deepEqual([commit.words, pull.words, push.words], [false, false, true]);
	assert.ok(commit.width <= 42 && push.width >= 40, `Commit is ${commit.width}px wide, Push ${push.width}px`);
	assert.ok(commit.icon !== null && pull.icon !== null && commit.icon !== pull.icon);
	assert.equal(push.icon, null);
	await assertButtonsReached(browser, "[data-gd-phone-head]", [
		"[data-commits-button]",
		"[data-gd-card]",
		"[data-gd-views]",
	]);
	await shot("11-push");
	await tap(browser, button);
	await seen('[data-commits-notice="done"]');
	await browser.wait(`document.querySelector('[data-gd-phone-head] [data-commits-button]') === null`);
	assert.equal(
		folder.git("ls-remote", folder.git("config", "remote.origin.pushurl").trim(), "main").split("\t")[0],
		folder.git("rev-parse", "main").trim(),
	);
	assert.deepEqual(browser.errors, []);
});
