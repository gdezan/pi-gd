// Managed worktrees as a person meets them: in gd-ui's shop, and on a Pi with one machine.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner,
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, press } from "../../../test/pointer.ts";
import { DESK, openShop } from "../../../test/shop.ts";
import { WorktreesKind } from "../contract.ts";
import { COMMITS, GENERATOR, hook, newFolder } from "./world.ts";

const GD_UI = join(COMMITS, "..", "gd-ui");
const COMPOSER = "[data-coding-start-composer]";
const LINE = "[data-coding-start-places]";
const WHERE = "[data-git-start-where]";
const BASE = "[data-git-start-base]";
const ROW = "[data-git-worktree]";

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const q = JSON.stringify;

function on(browser: OpenedPage["browser"]) {
	const seen = (selector: string) => browser.wait(`document.querySelector(${q(selector)})?.checkVisibility()`);
	const gone = (selector: string) => browser.wait(`document.querySelector(${q(selector)}) === null`);
	const reads = (selector: string, words: string) =>
		browser.wait(`document.querySelector(${q(selector)})?.textContent.includes(${q(words)})`);
	const settled = () =>
		browser.wait(
			// A transcript's handover keeps its end state: finished, and still listed.
			"document.getAnimations().every((each) => each.playState === 'finished' || each.effect.getTiming().iterations === Infinity)",
		);
	/** Presses the first of `selector` that says `words`, once it is there. */
	const choose = async (selector: string, words: string) => {
		const found = `[...document.querySelectorAll(${q(selector)})].find((each) => each.textContent.includes(${q(words)}))`;
		await browser.wait(`${found} !== undefined`);
		await settled();
		await browser.evaluate(`${found}.click()`);
	};
	const click = async (selector: string) => {
		await seen(selector);
		await settled();
		await browser.click(selector);
	};
	const key = async (name: string, code: number) => {
		const event = { key: name, code: name, windowsVirtualKeyCode: code };
		await browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...event });
		await browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...event });
	};
	const send = async (message: string) => {
		await click(`${COMPOSER} [role=textbox]`);
		await browser.type(`${COMPOSER} [role=textbox]`, message);
		await browser.click(`${COMPOSER} [data-composer-send]`);
	};
	const shot = async (name: string) => {
		await settled();
		await browser.screenshot(join(SHOTS, `gd-git-worktrees-${name}.png`));
	};
	return { seen, gone, reads, settled, choose, click, key, send, shot };
}

/** `run` over the worktrees thing of `project`, as its owner holds it, beside what the page does. */
async function beside({ server, as }: OpenedPage, project: WorkspaceId, run: "restore" | "remove"): Promise<void> {
	await (await server.client(as, context)).root(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: project, kind: WorktreesKind.name, from: "here" });
		const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("worktrees", ctx))).rows;
		const at = { workspace: project, thing: idOf(WorktreesKind, row!)! };
		const thing = withTicks(await ctx.get(WorktreesKind.contract, at), "edit")!;
		const records = await until(thing.worktrees, (now) => now.length > 0, within("the records", ctx));
		const newest = [...records].sort((a, b) => b.createdAt - a.createdAt)[0]!;
		if (run === "restore") await thing.restore({ worktreeId: newest.id }, ctx);
		else await thing.remove({ worktreeId: newest.id, force: true }, ctx);
	}, context);
}

const worktreesOf = (folder: string) =>
	execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: folder, encoding: "utf8" })
		.split("\n")
		.filter((line) => line.startsWith("worktree ") && line.includes("/.pi/worktrees/"))
		.map((line) => line.slice("worktree ".length));

it(
	"takes a session through a worktree of its own, in the shop",
	{
		skip: BROWSER_SKIP,
		timeout: 90_000,
	},
	async () => {
		const shop = await openShop([COMMITS, GENERATOR, GD_UI]);
		cleanups.push(shop.close);
		const { browser, open } = shop.page;
		const { seen, gone, reads, choose, click, key, send, shot, settled } = on(browser);
		const git = (...args: string[]) =>
			execFileSync("git", args, { cwd: shop.folder, encoding: "utf8", stdio: "pipe" });
		git("branch", "release/1.4");
		const start = () => open(`/w/${shop.pi}/${shop.shop}?app=pi.coding.app`);
		const session = () => browser.evaluate<string>(`location.pathname.split("/").at(-1)`);
		const sessionRow = (id: string) => `[data-gd-session="${id}"]`;
		const dialog = async () => {
			const place = `[data-gd-project="${shop.shop}"] [data-coding-item-of=place]`;
			await seen(place);
			await press(browser, place, "[data-coding-more]");
			await choose("[role=menuitem]", "Worktrees…");
			await seen("[data-git-worktrees]");
		};

		await start();
		// The line is centered: its words move until Git's are there.
		await seen(WHERE);
		await click(`${LINE} [data-gd-run-on]`);
		await choose("[data-gd-run-on-machine]", hostname());
		await reads(`${LINE} [data-gd-run-on]`, hostname());
		await click(WHERE);
		await seen("[data-git-start-menu]");
		await settled();
		await assertButtonsReached(browser, "[data-git-start-menu]", ["[data-git-start-local]", "[data-git-start-new]"]);
		await click("[data-git-start-new]");
		await reads(BASE, "origin/main");
		await gone("[data-git-start-menu]");
		await settled();
		await assertButtonsReached(browser, LINE, ["[data-gd-run-on]", WHERE, BASE]);

		await click(BASE);
		await seen("[data-git-start-branches]");
		await browser.type("[data-git-start-branches] input", "rel");
		await browser.wait(
			`[...document.querySelectorAll("[data-git-start-branches] [role=option]")].map((each) => each.textContent).join().startsWith("release/1.4")`,
		);
		await click("[data-git-start-remote]");
		await browser.wait(`!document.querySelector(${q(LINE)}).textContent.includes("origin/")`);
		await click("[data-git-start-remote]");
		await reads(BASE, "origin/main");
		await key("Escape", 27);
		await gone("[data-git-start-branches]");

		await send("Water the plants");
		await seen("[data-transcript]");
		const watered = await session();
		// The shop's model asks a question; while it waits, the row says it in the branch's place.
		await choose("[data-question-option]", "Keep");
		await seen(`${sessionRow(watered)} [data-gd-worktree]`);
		await seen(`${sessionRow(watered)}:not([data-gd-standing="working"], [data-gd-standing="asks"])`);
		await settled();
		assert.equal(worktreesOf(shop.folder).length, 1);
		const [folder] = worktreesOf(shop.folder);
		await assertButtonsReached(browser, sessionRow(watered), [
			"[data-gd-snooze]",
			"[data-gd-archive]",
			"[data-coding-more]",
		]);

		await click("[data-gd-card]");
		const section = '[data-gd-card-body] [data-gd-section="gdezan.git.worktree"]';
		await click(`${section} [data-gd-section-toggle]`);
		await seen("[data-git-worktree-card]");
		await settled();
		await assertButtonsReached(browser, section, [
			"[data-gd-section-toggle]",
			"[data-git-worktree-session]",
			"[data-git-worktree-remove]",
		]);
		await key("Escape", 27);

		await dialog();
		await reads(ROW, "1 session");
		await assertButtonsReached(browser, ROW, ["[data-git-worktree-session]", "[data-git-worktree-remove]"]);
		await click("[data-git-worktree-remove]");
		await seen("[data-git-remove]");
		await shot("dialog");
		await choose("[data-git-remove] button", "Keep");
		await click("[data-git-worktrees-new]");
		await gone("[data-git-worktrees]");
		await browser.wait(`!location.pathname.endsWith(${q(watered)})`);
		assert.equal(worktreesOf(shop.folder).length, 2);
		const second = worktreesOf(shop.folder).find((each) => each !== folder)!;

		await dialog();
		await browser.wait(`document.querySelectorAll(${q(ROW)}).length === 2`);
		// The newest is first.
		await click(`${ROW} [data-git-worktree-remove]`);
		await click("[data-git-remove-go]");
		// Its session is attached: it stays, missing, with nothing left to remove.
		await reads(ROW, "missing");
		await gone(`${ROW}:first-child [data-git-worktree-remove]`);
		await shot("missing-row");
		assert.deepEqual(worktreesOf(shop.folder), [folder]);
		assert.match(git("branch", "--list", "pi/*"), new RegExp(`pi/${second!.split("/").at(-1)}`));
		await key("Escape", 27);
		await gone("[data-git-worktrees]");
		// The open session says so without being left, and stops saying so once another page or an agent fixed it.
		await seen("[data-git-missing]");
		await beside(shop.page, shop.shop, "restore");
		await gone("[data-git-missing]");
		await beside(shop.page, shop.shop, "remove");
		await seen("[data-git-missing]");
		await shot("missing-banner");
		assert.deepEqual(worktreesOf(shop.folder), [folder]);

		await dialog();
		await click("[data-git-worktrees-new]");
		await gone("[data-git-worktrees]");
		await browser.wait("location.pathname.split('/').length === 5");
		const third = await session();
		await seen(sessionRow(third));
		await press(browser, sessionRow(third), "[data-gd-archive]");
		await gone(sessionRow(third));
		await open(`/w/${shop.pi}/${shop.shop}/-/~settings?app=pi.coding.app`);
		await choose("[data-gd-settings-item]", "Worktrees");
		await click("[data-git-cleanup-mode]");
		await choose("[role^=menuitem], [role=option]", "Custom");
		await click('[data-git-rule="no-sessions"]');
		await browser.wait(`document.querySelector('[data-git-rule="no-sessions"]').ariaChecked === "true"`);
		await start();
		await dialog();
		await click("[data-git-worktrees-clean]");
		await reads("[data-git-cleanup-result]", "Removed 1");
		assert.deepEqual(worktreesOf(shop.folder), [folder]);
		await key("Escape", 27);
		await gone("[data-git-worktrees]");

		const firstTree = `[data-git-start-tree="pi/${folder!.split("/").at(-1)}"]`;
		await click(WHERE);
		await seen("[data-git-start-tree]");
		await settled();
		await assertButtonsReached(browser, "[data-git-start-menu]", [
			"[data-git-start-local]",
			"[data-git-start-new]",
			"[data-git-start-tree]",
		]);
		await click(firstTree);
		await reads(WHERE, `pi/${folder!.split("/").at(-1)}`);
		// A worktree picked on one machine is not taken to another, or back.
		await click(`${LINE} [data-gd-run-on]`);
		await choose("[data-gd-run-on-machine]", DESK);
		await reads(`${LINE} [data-gd-run-on]`, DESK);
		await reads(WHERE, "checkout");
		await click(`${LINE} [data-gd-run-on]`);
		await choose("[data-gd-run-on-machine]", hostname());
		await reads(`${LINE} [data-gd-run-on]`, hostname());
		await reads(WHERE, "checkout");

		rmSync(folder!, { recursive: true, force: true });
		await open(`/w/${shop.pi}/${shop.shop}/${watered}?app=pi.coding.app`);
		await seen("[data-git-missing]");
		await settled();
		await assertButtonsReached(browser, "[data-git-missing]", [
			"[data-git-missing-recreate]",
			"[data-git-missing-move]",
		]);
		await click("[data-git-missing-recreate]");
		await gone("[data-git-missing]");
		writeFileSync(join(folder!, "leaf.txt"), "new\n");

		await press(browser, sessionRow(watered), "[data-coding-more]");
		await choose("[role=menuitem]", "Delete session and worktree");
		await reads("[data-git-delete-session]", "1 uncommitted change is lost.");
		await choose("[data-git-delete-session] button", "Delete both");
		await gone(sessionRow(watered));
		assert.deepEqual(worktreesOf(shop.folder), []);

		await open(`/w/${shop.pi}/-/~settings?app=pi.coding.app`);
		await click("[data-git-default-mode]");
		await choose("[role^=menuitem], [role=option]", "New worktree");
		await reads("[data-git-default-mode]", "New worktree");
		await start();
		await seen('[data-git-start="new"]');
		assert.deepEqual(browser.errors, []);
	},
);

it(
	"keeps the line's × at its end on one machine, and starts here when no worktree can be made",
	{
		skip: BROWSER_SKIP,
	},
	async () => {
		const folder = newFolder();
		cleanups.push(folder.remove);
		folder.write("care.txt", "water\n");
		folder.git("add", "care.txt");
		folder.git("commit", "--quiet", "-m", "Start");
		const page = await openPage(
			{
				plugins: [COMMITS, GENERATOR, GD_UI, TEST_MODEL_PROVIDER],
				as: owner,
				viewport: DESKTOP,
				colorScheme: "light",
			},
			context,
		);
		cleanups.push(() => page.close(context));
		const { browser, open, server, as } = page;
		const { seen, reads, choose, click, send, shot, settled } = on(browser);
		const { pi, project } = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const by = { kind: "person", person: as.person } as const;
			const input = { folder: ids.folder(folder.path), private: true };
			const made = await makeWorkspace(things, Project, { workspace: pi, name: "plants", input, by }, ctx);
			await testModelProvider(server, { workspace: pi, by: as, script: ["Done."] }, context);
			return { pi, project: made.workspace };
		}, context);

		await open(`/w/${pi}/${project}?app=pi.coding.app`);
		await click(WHERE);
		await click("[data-git-start-new]");
		await reads(BASE, "main");
		await settled();
		const after = await browser.evaluate<boolean>(`(() => {
		const end = document.querySelector("[data-coding-start-reset]").getBoundingClientRect();
		const base = document.querySelector(${q(BASE)}).getBoundingClientRect();
		return (end.left + end.right) / 2 > base.right && end.top < base.bottom && base.top < end.bottom;
	})()`);
		assert.ok(after, "the × stands after the base branch, on its line");
		await assertButtonsReached(browser, LINE, [WHERE, BASE, "[data-coding-start-reset]"]);
		await shot("start");

		hook(folder, "post-checkout", "echo 'fatal: no space left on device' >&2; exit 1");
		await send("Feed the plants");
		await seen('[data-git-start="error"]');
		await reads(`${COMPOSER} [role=textbox]`, "Feed the plants");
		await settled();
		await assertButtonsReached(browser, '[data-git-start="error"]', [
			"[data-git-start-retry]",
			"[data-git-start-locally]",
			"[data-git-start-dismiss]",
		]);
		await choose('[data-git-start="error"] button', "Work locally");
		await seen("[data-transcript]");
		assert.deepEqual(worktreesOf(folder.path), []);
		assert.deepEqual(browser.errors, []);
	},
);
