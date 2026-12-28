// A project's Folders dialog and "Add to another machine", on the shop: the desk is this computer again with a home of
// its own, and fake-ssh.mjs serves the shop's remote.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { after, afterEach, before, it } from "node:test";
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
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	openPage,
	owner,
	SHOTS,
	TEST_MODEL_PROVIDER,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, press } from "../../../../test/pointer.ts";
import { DESK, EXPORT, OUTAGES, openShop, type Shop } from "../../../../test/shop.ts";

const FAKE_SSH = join(import.meta.dirname, "fake-ssh.mjs");
const URL = "git@github.com:gdezan/shop.git";
// The second rule keeps an HTTPS fallback of the slow repository away from the real host.
const GITCONFIG = `[user]
name = t
email = t@t
[init]
defaultBranch = main
[url "ssh://git@codeberg.org/slow/"]
insteadOf = https://github.com/slow/
`;

let root: string | undefined;
let home: string;
let remotes: string;
let opens: Shop;
let here: string;

const slashed = (path: string) => path.replaceAll("\\", "/");
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();

before(async () => {
	if (BROWSER_SKIP) return;
	root = await realpath(await mkdtemp(join(tmpdir(), "gd-dialogs-")));
	home = join(root!, "home");
	remotes = join(root!, "remotes");
	await mkdir(home);
	// Chromium starts once per process, and does not start with a home of its own.
	const options = { plugins: [TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP, colorScheme: "dark" } as const;
	await (await openPage(options, context)).close(context);
	// The desk's home is this one, so that a search there never walks the home of who runs the test.
	Object.assign(process.env, {
		HOME: home,
		USERPROFILE: home,
		GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_SSH_COMMAND: `"${slashed(process.execPath)}" "${slashed(FAKE_SSH)}"`,
		GIT_SSH_VARIANT: "ssh",
		FAKE_SSH_ROOT: remotes,
	});
});
// Nothing was made where the browser tests are off.
after(() =>
	root === undefined ? undefined : rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }),
);
afterEach(() => opens?.close());

/** A checkout of the shop's repository at `folder`. */
async function checkout(folder: string): Promise<string> {
	git(root!, "clone", "-q", join(remotes, "gdezan", "shop.git"), folder);
	git(folder, "remote", "set-url", "origin", URL);
	return realpath(folder);
}

async function world() {
	await rm(remotes, { recursive: true, force: true });
	await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
	await mkdir(join(remotes, "gdezan"), { recursive: true });
	await mkdir(home);
	await writeFile(join(home, ".gitconfig"), GITCONFIG);
	opens = await openShop([join(import.meta.dirname, "..", "..")]);
	here = await realpath(join(opens.deskFolder, "..", "..", "here", "shop"));
	git(root!, "clone", "-q", "--bare", here, join(remotes, "gdezan", "shop.git"));
	for (const folder of [here, opens.deskFolder]) git(folder, "remote", "set-url", "origin", URL);
	await writeFile(join(here, ".git", "info", "exclude"), ".env*\n*.log\n");
	await mkdir(join(here, "apps", "web"), { recursive: true });
	await writeFile(join(here, ".env"), "TOKEN=1\n");
	await writeFile(join(here, "apps", "web", ".env.local"), "LOCAL=1\n");
	await writeFile(join(here, "build.log"), "built\n".repeat(400));
	return opens;
}

const DIALOG = "[data-gd-folders-dialog]";
const ROW = `${DIALOG} [data-gd-folder]`;
const js = JSON.stringify;
const reads = (selector: string, text: string) =>
	opens.page.browser.wait(
		`[...document.querySelectorAll(${js(selector)})].some((e) => e.textContent.includes(${js(text)}))`,
	);
/** A dialog that is still growing moves its buttons from under the pointer. */
const still = () =>
	opens.page.browser.wait("document.getAnimations().every((each) => each.effect.getTiming().iterations !== 1)");
const gone = (selector: string) => opens.page.browser.wait(`document.querySelector(${js(selector)}) === null`);
/** Presses what reads `text` among `selector`, as soon as it can be pressed. */
async function pressWords(selector: string, text: string): Promise<void> {
	const { browser } = opens.page;
	await browser.wait(
		`(() => { document.querySelector("[data-test-press]")?.removeAttribute("data-test-press");
		const e = [...document.querySelectorAll(${js(selector)})].find((e) => e.textContent.trim() === ${js(text)});
		if (!e || e.disabled || e.getAttribute("aria-disabled") === "true") return false;
		e.setAttribute("data-test-press", ""); return true })()`,
	);
	await still();
	await browser.click("[data-test-press]");
}
async function shot(name: string): Promise<void> {
	const { browser } = opens.page;
	await still();
	await browser.screenshot(join(SHOTS, `gd-ui-folders-${name}.png`));
	await browser.colorScheme("light");
	await still();
	await browser.screenshot(join(SHOTS, `gd-ui-folders-${name}-light.png`));
	await browser.colorScheme("dark");
}
/** Each folder of the open dialog as a person reads it, under its machine. */
const rows = () =>
	opens.page.browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll("${DIALOG} section")].flatMap((section) => [...section.querySelectorAll("[data-gd-folder]")].map((row) => section.querySelector("h3").textContent + ": " + [...row.children].map((e) => e.getAttribute("role") === "radio" ? (e.hasAttribute("data-checked") ? "(x)" : "( )") : e.textContent).filter(Boolean).join(" ")))`,
	);
const rowOf = (path: string) => `${ROW}:has([title$=${js(path)}])`;

/** Opens `place`'s Folders from its menu in the sidebar. */
async function openFolders(place: WorkspaceId): Promise<void> {
	const { browser } = opens.page;
	const head = `[data-gd-project="${place}"] [data-coding-item-of="place"]`;
	await browser.wait(`document.querySelector(${js(head)}) !== null`);
	await press(browser, head, "[data-coding-more]");
	await pressWords("[data-coding-menu] [role=menuitem]", "Folders…");
	await browser.settled(DIALOG);
}

/** The project's default folder, from its session defaults. */
async function defaultFolder(place: WorkspaceId): Promise<string | undefined> {
	const { server } = opens.page;
	return (await server.client(opens.page.as, context)).root(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: place, kind: SessionDefaultsKind.name, from: "here" });
		const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("the defaults", ctx)))!.rows;
		const ref = await ctx.get(SessionDefaultsKind.contract, {
			workspace: place,
			thing: idOf(SessionDefaultsKind, row!)!,
		});
		const read = withTicks(ref, "read")!;
		const value = await until(read.defaults, () => true, ctx);
		return value!.location?.kind === "folder" ? value!.location.location.folder : undefined;
	}, context);
}

/** Types in the page that asks for a folder, and takes the folder typed. */
async function useFolderTyped(path: string): Promise<void> {
	const { browser } = opens.page;
	await browser.wait("document.querySelectorAll('[data-command-menu] [role=option]').length > 0");
	await browser.type("[data-command-menu] input", path);
	await reads("[data-command-menu] [data-highlighted]:not([data-disabled])", "Use ");
	await browser.enter();
}

it(
	"adds a folder that is there, makes it the default, and removes and restores it",
	{
		skip: BROWSER_SKIP,
	},
	async () => {
		const { pi, shop, sessions } = await world();
		const { browser, open } = opens.page;
		const review = await checkout(join(home, "code", "shop-review"));
		const spare = await checkout(join(root!, "shop-spare"));
		await open(`/w/${pi}/${shop}/${sessions[OUTAGES]}?app=pi.coding.app`);
		await browser.wait("document.querySelector('[data-gd-need-you]') !== null");
		await openFolders(shop);
		// The default, the folder a session works in on the desk, and the copy the search found, not yet in the project.
		await reads(`${DIALOG} section`, "Not in this project");
		await reads(rowOf("shop"), "sqlite-storage");
		await reads(rowOf("shop"), "1 file changed");
		await shot("1-list");
		await assertButtonsReached(browser, rowOf(join("here", "shop")), ["[aria-haspopup]"]);
		await assertButtonsReached(browser, rowOf("shop-review"), ["button"]);

		await pressWords(`${DIALOG} footer button`, "Add a folder…");
		await pressWords("[role=menu] [role=menuitem]", DESK);
		await reads("[data-command-menu]", `Folder on ${DESK}`);
		await useFolderTyped(spare);
		await reads(rowOf("shop-spare"), "main");
		await browser.settled(DIALOG);

		await browser.click(`${rowOf("shop-spare")} [role=radio]`);
		await reads(rowOf("shop-spare"), "Default");
		assert.equal(await defaultFolder(shop), spare);
		await press(browser, rowOf("shop-spare"), "[aria-haspopup]");
		await reads(
			"[role=menu] [role=menuitem][data-disabled]",
			"New sessions start here. Choose another folder first.",
		);
		await shot("2-default-menu");
		await browser.escape();
		await gone("[role=menu]");

		// A found copy joins the list by Add.
		await pressWords(`${rowOf("shop-review")} button`, "Add");
		await browser.wait(`document.querySelector(${js(`${rowOf("shop-review")} [role=radio]`)}) !== null`);

		await browser.click(`${rowOf(join("here", "shop"))} [role=radio]`);
		await reads(rowOf(join("here", "shop")), "Default");
		await press(browser, rowOf("shop-spare"), "[aria-haspopup]");
		await pressWords("[role=menu] [role=menuitem]", "Remove from project");
		await reads(`${DIALOG} footer output`, "Its files stay.");
		await reads(rowOf("shop-spare"), "Not in this project");
		await browser.wait(`document.activeElement?.textContent === "Undo"`);
		await shot("3-removed");
		assert.ok(existsSync(join(spare, "store.ts")), "removing deletes no files");
		await pressWords(`${DIALOG} footer button`, "Undo");
		await browser.wait(`document.querySelector(${js(`${rowOf("shop-spare")} [role=radio]`)}) !== null`);
		await browser.wait(`document.activeElement?.matches(${js(`${rowOf("shop-spare")} [aria-haspopup]`)})`);
		const listed = await rows();
		for (const path of [join("here", "shop"), join("desk", "shop"), "shop-spare", "shop-review"])
			assert.ok(
				listed.some((row) => row.includes(path) && !row.includes("Not in this project")),
				`${path} in ${js(listed)}`,
			);
		assert.ok(review);
		await browser.escape();
		await gone(DIALOG);
		assert.deepEqual(browser.errors, []);
	},
);

it(
	"finds the project's repository in the typed folder of the dialog, and uses it as it is",
	{
		skip: BROWSER_SKIP,
	},
	async () => {
		const { pi, notes, sessions } = await world();
		const { browser, open } = opens.page;
		const elsewhere = await checkout(join(root!, "shop-elsewhere"));
		// More than the list shows, so that it has a search.
		for (let n = 0; n < 200; n++) await writeFile(join(here, `run-${n}.log`), "x");
		await writeFile(join(home, "taken.txt"), "a file\n");
		await mkdir(join(home, "taken"));
		await writeFile(join(home, "taken", "note"), "x\n");
		await open(`/w/${pi}/${notes}/${sessions[EXPORT]}?app=pi.coding.app`);
		await openFolders(notes);
		await pressWords(`${DIALOG} footer button`, "Add to another machine…");
		await reads(DIALOG, "Clone gdezan/shop and bring the local files Git does not track.");
		const field = `${DIALOG} input[data-first]`;
		await browser.wait(`document.querySelector(${js(field)})?.value === ${js(`~${sep}shop`)}`);
		await browser.wait(`document.querySelectorAll("${DIALOG} li [role=checkbox][data-checked]").length === 2`);
		await reads(DIALOG, "+ 2 files");
		await shot("4-add");

		const retype = async (value: string) => {
			await browser.click(field);
			await browser.evaluate(`document.querySelector(${js(field)}).select()`);
			await browser.call("Input.insertText", { text: value });
		};
		// The button does what it says: a press before the typed path is checked never does the other thing.
		const submit = `${DIALOG} footer button[type=submit]`;
		// At once, before the check can answer; a dialog still resizing would move the button from under the pointer.
		const press = async () => {
			await still();
			await browser.click(submit);
		};
		await retype(elsewhere);
		await press();
		await reads(submit, "Use this folder");
		await still();
		await retype(`~${sep}fresh`);
		await press();
		await reads(submit, `Clone to ${DESK}`);
		await browser.wait(`document.querySelector('${DIALOG} input[data-first]') !== null`);
		assert.ok(!existsSync(join(home, "fresh")), "a press on 'Use this folder' clones nothing");

		// The folder page over the dialog loses nothing of what was typed and chosen.
		const search = `${DIALOG} input[type=search]`;
		await pressWords(`${DIALOG} button`, "HTTPS");
		await browser.click(`${DIALOG} li [aria-label=".env"]`);
		await browser.type(search, "env");
		await pressWords(`${DIALOG} footer button`, "Choose an existing folder…");
		await reads("[data-command-menu]", `Folder on ${DESK}`);
		await browser.escape();
		await gone("[data-command-menu]");
		await browser.settled(DIALOG);
		assert.deepEqual(
			await browser.evaluate(
				`[document.querySelector('${field}').value, document.querySelector('${search}').value, document.querySelector('${DIALOG} li [aria-label=".env"]').hasAttribute("data-checked"), document.querySelector('${DIALOG} [data-pressed]').textContent]`,
			),
			[`~${sep}fresh`, "env", false, "HTTPS"],
		);

		await retype(`~${sep}taken`);
		await reads(DIALOG, "This folder is not empty. Choose a new folder.");
		await reads(`${DIALOG} button`, `Use ~${sep}taken-2`);
		await shot("5-not-empty");
		await retype(`~${sep}taken.txt`);
		await reads(DIALOG, "This is a file. Choose a folder.");
		await retype("");
		await pressWords(`${DIALOG} footer button`, `Clone to ${DESK}`);
		await reads(DIALOG, `Choose a folder on ${DESK}.`);

		await retype(elsewhere);
		await reads(DIALOG, "This folder already has Field notes from every tide station we run.");
		await reads(DIALOG, "already there");
		await shot("6-already-there");
		await pressWords(`${DIALOG} footer button`, "Use this folder");
		// Back in Folders, which it was opened from.
		await reads(rowOf("shop-elsewhere"), "main");
		assert.equal(await defaultFolder(notes), here);
		await gone(`${DIALOG} input[data-first]`);
		assert.deepEqual(browser.errors, []);
	},
);

it("clones to the second machine with .env, until the folder is in the list", { skip: BROWSER_SKIP }, async () => {
	const { pi, notes, sessions } = await world();
	const { browser, open } = opens.page;
	await open(`/w/${pi}/${notes}/${sessions[EXPORT]}?app=pi.coding.app`);
	await browser.wait("document.querySelector('[data-gd-card]') !== null");
	for (const type of ["keyDown", "keyUp"])
		await browser.call("Input.dispatchKeyEvent", {
			type,
			key: "k",
			code: "KeyK",
			windowsVirtualKeyCode: 75,
			modifiers: 2,
		});
	await browser.wait("document.querySelector('[data-command-menu] input') !== null");
	await browser.type("[data-command-menu] input", "Folders of");
	await reads("[data-command-menu] [data-highlighted]", "Folders of Field notes from every tide station we run…");
	await browser.enter();
	await browser.settled(DIALOG);
	await pressWords(`${DIALOG} footer button`, "Add to another machine…");
	await browser.wait(`document.querySelectorAll("${DIALOG} li [role=checkbox][data-checked]").length === 2`);
	await pressWords(`${DIALOG} footer button`, `Clone to ${DESK}`);

	// Folders opens again with the clone, which becomes a folder with a radio.
	const target = join(home, "shop");
	await browser.wait(
		`document.querySelector(${js(`${rowOf("shop")}:not([data-gd-clone]) [role=radio]`)}) !== null && [...document.querySelectorAll("${DIALOG} section h3")].some((e) => e.textContent === ${js(DESK)})`,
	);
	await reads(`${DIALOG} section:has(h3):last-of-type`, "main");
	await browser.settled(DIALOG);
	await shot("7-cloned");
	assert.equal(readFileSync(join(target, ".env"), "utf8"), "TOKEN=1\n");
	assert.equal(readFileSync(join(target, "apps", "web", ".env.local"), "utf8"), "LOCAL=1\n");
	assert.ok(!existsSync(join(target, "build.log")), "a file that was not chosen stays behind");
	const listed = await rows();
	assert.ok(
		listed.some((row) => row.startsWith(`${DESK}: ( )`) && row.includes(`~${sep}shop`)),
		js(listed),
	);
	assert.deepEqual(browser.errors, []);
});

it("keeps the folder that was the default, in a project no session works in", { skip: BROWSER_SKIP }, async () => {
	const { pi } = await world();
	const { browser, open, server } = opens.page;
	const first = await checkout(join(root!, "lone"));
	const second = await checkout(join(home, "lone-second"));
	const lone = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: opens.page.as.person } as const;
		const input = { folder: ids.folder(first), private: true };
		return (await makeWorkspace(things, Project, { workspace: pi, name: "lone", input, by }, ctx)).workspace;
	}, context);
	await open(`/w/${pi}/${lone}?app=pi.coding.app`);
	await openFolders(lone);
	const added = rowOf("lone-second");
	await pressWords(`${added} button`, "Add");
	await browser.wait(`document.querySelector(${js(`${added} [role=radio]`)}) !== null`);
	await browser.click(`${added} [role=radio]`);
	await reads(added, "Default");
	assert.equal(await defaultFolder(lone), second);
	// Saved, so it stays after a reload though nothing else names it.
	const kept = `${rowOf("lone")} [role=radio]`;
	await browser.wait(`document.querySelector(${js(kept)}) !== null`);
	await browser.reload();
	await openFolders(lone);
	await reads(`${DIALOG} section`, "lone-second");
	await browser.wait(`document.querySelector(${js(kept)}) !== null`);
	assert.deepEqual(browser.errors, []);
});

it("follows a clone in Folders: running, cancelled, failed and files not copied", { skip: BROWSER_SKIP }, async () => {
	const { pi, notes, sessions } = await world();
	const { browser, open } = opens.page;
	const bare = join(remotes, "slow", "shop.git");
	await writeFile(join(here, "assets"), randomBytes(2_000_000));
	git(here, "add", "assets");
	git(here, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "Assets");
	git(root!, "clone", "-q", "--bare", here, bare);
	git(here, "remote", "set-url", "origin", "git@github.com:slow/shop.git");
	await open(`/w/${pi}/${notes}/${sessions[EXPORT]}?app=pi.coding.app`);
	await openFolders(notes);
	await pressWords(`${DIALOG} footer button`, "Add to another machine…");
	await browser.wait(`document.querySelectorAll("${DIALOG} li [role=checkbox][data-checked]").length === 2`);
	await pressWords(`${DIALOG} footer button`, `Clone to ${DESK}`);

	const row = `${DIALOG} [data-gd-clone]`;
	await reads(`${row} [role=progressbar]`, "Receiving objects");
	await assertButtonsReached(browser, row, ["button"]);
	await pressWords(`${row} button`, "Cancel");
	await reads(row, "Clone cancelled");
	await browser.wait(`document.activeElement?.textContent === "Retry"`);
	await assertButtonsReached(browser, row, ["button:not([aria-haspopup])", "[aria-haspopup]"]);

	await rename(bare, `${bare}.away`);
	await pressWords(`${row} button`, "Retry");
	await reads(row, "Clone failed");
	await assertButtonsReached(browser, row, ["[aria-expanded]:not([aria-haspopup])", "[aria-haspopup]"]);
	await rename(`${bare}.away`, bare);
	await browser.click(`${row} [aria-expanded]:not([aria-haspopup])`);
	await shot("8-failed");
	await pressWords(`${DIALOG} button`, "Retry");
	await reads(`${row} [role=progressbar]`, "Receiving objects");
	// Gone before its turn to be copied.
	await rm(join(here, ".env"));
	await writeFile(join(remotes, "fast"), "");

	const copied = rowOf(`~${sep}shop`);
	await reads(copied, `Files not copied to ${DESK}`);
	await assertButtonsReached(browser, copied, ["[aria-expanded]:not([aria-haspopup])", "[aria-haspopup]"]);
	await browser.click(`${copied} [aria-expanded]:not([aria-haspopup])`);
	await reads(`${DIALOG} pre`, ".env:");
	await shot("9-files-not-copied");
	await writeFile(join(here, ".env"), "TOKEN=1\n");
	await pressWords(`${DIALOG} button`, "Try again");
	await browser.wait(`!document.querySelector("${DIALOG}").textContent.includes("Files not copied")`);
	while (!existsSync(join(home, "shop", ".env"))) await new Promise((resolve) => setTimeout(resolve, 100));
	assert.equal(readFileSync(join(home, "shop", ".env"), "utf8"), "TOKEN=1\n");
	assert.deepEqual(browser.errors, []);
});
