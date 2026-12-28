// Bringing a project to a machine from the page, and following the clone wherever it shows. Real git clones over
// fake-ssh.mjs, which sends slowly until a test lets it go on.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { afterEach, it } from "node:test";
import { BROWSER_SKIP, Browser, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, longPress, tap } from "../../../../test/pointer.ts";
import { DESK, EXPORT, OUTAGES, openShop, type Shop } from "../../../../test/shop.ts";

const PLUGIN = join(import.meta.dirname, "..", "..");
const FAKE_SSH = join(import.meta.dirname, "fake-ssh.mjs");

const ENV = [
	"HOME",
	"USERPROFILE",
	"GIT_CONFIG_GLOBAL",
	"GIT_CONFIG_NOSYSTEM",
	"GIT_SSH_COMMAND",
	"GIT_SSH_VARIANT",
	"FAKE_SSH_ROOT",
] as const;

let opens: Shop | undefined;
let root = "";
let before: Partial<NodeJS.ProcessEnv> = {};

afterEach(async () => {
	await opens?.close();
	opens = undefined;
	for (const name of ENV) {
		if (before[name] === undefined) delete process.env[name];
		else process.env[name] = before[name];
	}
	await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });

type World = Shop & {
	/** The folder of both projects on this machine. */
	readonly here: string;
	/** Where a clone to the desk goes by default. */
	readonly target: string;
	/** Lets the fake ssh send the rest at once. */
	readonly hurry: () => Promise<void>;
};

/**
 * The shop's page, with this machine's folder cloned from a repository of `owner`, which says how the fake ssh serves
 * it; `copy`: the desk's home has a clone of it too. GitHub, so that nothing asks the real ssh about the host.
 */
async function world({ owner = "slow", copy = false, viewport = DESKTOP } = {}): Promise<World> {
	root = await realpath(await mkdtemp(join(tmpdir(), "gd-clone-")));
	const home = join(root, "home");
	const remotes = join(root, "remotes");
	const work = join(root, "work");
	for (const folder of [home, remotes, work]) await mkdir(folder);
	await writeFile(
		join(home, ".gitconfig"),
		[
			"[user]\nname = t\nemail = t@t",
			"[init]\ndefaultBranch = main",
			// HTTPS after a refused login reaches the fake ssh too: git may only use https and ssh.
			'[url "ssh://git@bitbucket.org/refuse/"]\ninsteadOf = https://github.com/refuse/',
		].join("\n"),
	);
	// The tests' Chromium starts in the person's own home, where it can.
	await (await Browser.start()).close();
	before = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
	Object.assign(process.env, {
		HOME: home,
		USERPROFILE: home,
		GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_SSH_COMMAND: `"${process.execPath.replaceAll("\\", "/")}" "${FAKE_SSH.replaceAll("\\", "/")}"`,
		GIT_SSH_VARIANT: "ssh",
		FAKE_SSH_ROOT: remotes,
	});
	opens = await openShop([PLUGIN], viewport);
	const here = join(opens.deskFolder, "..", "..", "here", "shop");
	git(work, "init", "-q");
	await writeFile(join(work, ".gitignore"), ".env*\n");
	await writeFile(join(work, "app.ts"), "one\n");
	// Large enough for the clone to be seen under way.
	await writeFile(join(work, "readings.bin"), randomBytes(3_000_000));
	git(work, "add", ".");
	git(work, "commit", "-qm", "First");
	git(root, "clone", "-q", "--bare", work, join(remotes, owner, "tide.git"));
	const url = `git@github.com:${owner}/tide.git`;
	git(here, "remote", "set-url", "origin", url);
	if (copy) {
		const there = join(home, "code", "tide-desk");
		git(root, "clone", "-q", join(remotes, owner, "tide.git"), there);
		git(there, "remote", "set-url", "origin", url);
	}
	await writeFile(join(here, ".gitignore"), ".env*\n");
	await writeFile(join(here, ".env"), "KEY=1\n");
	// Beside a tracked file: Git leaves out whole a folder that holds only ignored ones.
	await mkdir(join(here, "apps", "web"), { recursive: true });
	await writeFile(join(here, "apps", "web", "page.ts"), "export {};\n");
	git(here, "add", "apps/web/page.ts");
	await writeFile(join(here, "apps", "web", ".env.local"), "PORT=1\n");
	const hurry = () => writeFile(join(remotes, owner === "refuse" ? "let-in" : "fast"), "");
	return { ...opens, here, target: join(home, "tide"), hurry };
}

const browser = () => opens!.page.browser;

/** The card's button in a session's header, and the machine's word on the start screen. */
const BUTTON = "[data-gd-card]";
/** A phone's way to it. */
const MORE = "[data-gd-phone-head] [data-gd-views]";
const START_ON = "[data-coding-start-composer] [data-gd-run-on]";
const SESSION = "[data-gd-clone-dock=session]";
const START = "[data-gd-clone-dock=start]";
const ROW = "[data-gd-clone-row]";
const CARD = "[data-gd-clone-card]";
const DIALOG = "[data-gd-folders-dialog]";

const q = (text: string) => JSON.stringify(text);
const reads = (selector: string, text: string) =>
	browser().wait(`document.querySelector(${q(selector)})?.textContent.includes(${q(text)})`);
const gone = (selector: string) => browser().wait(`document.querySelector(${q(selector)}) === null`);
const has = (selector: string) => browser().wait(`document.querySelector(${q(selector)}) !== null`);

/** Presses the button of that label below `scope`, once it is there. */
async function press(scope: string, label: string): Promise<void> {
	const found = `[...document.querySelectorAll(${q(`${scope} button`)})].find((each) => each.textContent.trim() === ${q(label)})`;
	await browser().wait(`${found} !== undefined`);
	// As a mouse does: the pressed button has the focus.
	await browser().evaluate(`{ const button = ${found}; button.focus(); button.click(); }`);
}

/** The notice's line or a popover's, and what else can be pressed in it. */
async function reached(scope: string, buttons: readonly string[]): Promise<void> {
	// A popover fades in: its buttons count once it has.
	await browser().settled(scope);
	await assertButtonsReached(browser(), `${scope} [data-gd-clone-phase]`, buttons);
}
const CLOSE = "button[aria-label=Close]";

/** Endless ones aside, a ring that turns among them, what moves has arrived. */
const still = () =>
	browser().wait(
		"document.getAnimations().every((a) => a.playState !== 'running' || a.effect.getTiming().iterations === Infinity)",
	);

/** The page in dark and in light. */
async function shot(name: string): Promise<void> {
	await still();
	await browser().screenshot(join(SHOTS, `gd-ui-clone-${name}.png`));
	await browser().colorScheme("light");
	await still();
	await browser().screenshot(join(SHOTS, `gd-ui-clone-${name}-light.png`));
	await browser().colorScheme("dark");
}

const item = (machine: string) =>
	`[...document.querySelectorAll("[data-gd-run-on-machine]")].find((each) => each.textContent.includes(${q(machine)}))`;
/** Opens the machines: of a session in its card, else in the start screen's menu. */
async function menu(press = (selector: string) => browser().click(selector)): Promise<void> {
	await has(`${BUTTON}, ${MORE}, ${START_ON}`);
	if (await browser().evaluate<boolean>(`document.querySelector(${q(START_ON)}) !== null`)) {
		await press(START_ON);
		await browser().settled("[data-gd-run-on-machine]");
		return;
	}
	if (await browser().evaluate<boolean>(`document.querySelector(${q(MORE)}) !== null`)) await press(MORE);
	await press(BUTTON);
	await has("[data-gd-card-body] [data-gd-section=machine]");
	// It stands unfolded where it is the only section.
	await browser().evaluate(
		`document.querySelector('[data-gd-section=machine] [data-gd-section-toggle][aria-expanded=false]')?.click()`,
	);
	await browser().settled("[data-gd-card-body]");
	await has("[data-gd-run-on-machine]");
	await still();
}
async function row(machine: string, says: string): Promise<void> {
	await browser().wait(`${item(machine)}?.textContent.includes(${q(says)})`);
}
const pick = (machine: string) => browser().evaluate(`${item(machine)}.click()`);
/** This machine's own folder: the first row. */
const pickFirst = () => browser().evaluate(`document.querySelector("[data-gd-run-on-machine]").click()`);

/** Adds the project to the desk from the open message box, with the files the dialog chose. */
async function cloneToDesk(shots?: string): Promise<void> {
	await menu();
	await row(DESK, "Add the project here…");
	if (shots !== undefined) await shot(`${shots}-menu`);
	await pick(DESK);
	await reads(DIALOG, "+ 2 files");
	await reads(`${DIALOG} button[type=submit]`, `Clone to ${DESK}`);
	await browser().wait(`document.querySelector('${DIALOG} button[type=submit]:not([aria-disabled=true])') !== null`);
	if (shots !== undefined) await shot(`${shots}-add`);
	// The dialog grows as the files arrive: a press on a button that moves lands elsewhere.
	await still();
	await browser().click(`${DIALOG} button[type=submit]`);
	await gone(DIALOG);
}

const notes = ({ pi, notes, sessions }: World) => `/w/${pi}/${notes}/${sessions[EXPORT]}?app=pi.coding.app`;
const notesStart = ({ pi, notes }: World) => `/w/${pi}/${notes}?app=pi.coding.app`;

it("uses a copy it found with one press, and keeps it", { skip: BROWSER_SKIP }, async () => {
	const at = await world({ copy: true });
	await at.page.open(notesStart(at));
	await menu();
	await row(DESK, "Found");
	await shot("found-menu");
	await pick(DESK);
	await reads(START_ON, DESK);
	// Listed now: with another folder chosen, and no session working there, it is still the project's.
	await menu();
	await pickFirst();
	await gone("[data-gd-run-on-machine]");
	await menu();
	await browser().wait(
		`${item(DESK)}?.textContent.includes("tide-desk") && !${item(DESK)}.textContent.includes("Found")`,
	);
	await has("[data-gd-run-on-manage]");
	await browser().escape();
	assert.deepEqual(browser().errors, []);
});

it("follows a clone a session asked for, over a reload, and goes on there", { skip: BROWSER_SKIP }, async () => {
	const at = await world();
	await at.page.open(notes(at));
	await cloneToDesk("session");
	const name = "Field notes from every tide station we run";
	await reads(SESSION, `Cloning ${name} to ${DESK}`);
	await reads(`${SESSION} [role=progressbar]`, "Receiving objects");
	await reads(ROW, `Cloning to ${DESK}`);
	// The button names where the copy goes, not where the session is.
	await browser().wait(`document.querySelector('${BUTTON}').ariaLabel.includes("Cloning to ${DESK}")`);
	await shot("running");

	await browser().click(ROW);
	await reads("[data-gd-clone-popup]", "Receiving objects");
	await shot("running-popover");
	await browser().escape();
	await gone("[data-gd-clone-popup]");

	// Its row among the machines is no choice yet: it opens the same popover.
	await menu();
	await row(DESK, "Receiving objects ·");
	await shot("running-menu");
	await pick(DESK);
	await reads("[data-gd-clone-popup]", `Cloning ${name} to ${DESK}`);
	await shot("running-menu-popover");
	await browser().escape();

	await browser().reload();
	await reads(SESSION, `Cloning ${name} to ${DESK}`);
	await at.hurry();
	await reads(SESSION, `Cloned ${name} to ${DESK}`);
	await reads(SESSION, "This session still runs on");
	await gone(ROW);
	assert.equal(readFileSync(join(at.target, "apps", "web", ".env.local"), "utf8"), "PORT=1\n");
	await shot("done");
	await press(SESSION, `Continue on ${DESK}`);
	await reads(BUTTON, DESK);
	await gone(`${SESSION} [data-gd-clone-phase]`);
	await browser().reload();
	await reads(BUTTON, DESK);
	assert.equal(await browser().evaluate(`document.querySelector("[data-gd-clone-phase]") === null`), true);
	assert.deepEqual(browser().errors, []);
});

it("chooses a clone on the start screen that asked for it", { skip: BROWSER_SKIP }, async () => {
	const at = await world();
	await at.page.open(notesStart(at));
	await cloneToDesk();
	await reads(START, "Chosen here when it is done");
	await reads(`${START} [role=progressbar]`, "Receiving objects");
	await shot("start-running");
	await browser().reload();
	await reads(START, "Chosen here when it is done");
	await at.hurry();
	await reads(START_ON, DESK);
	await gone(`${START} [data-gd-clone-phase]`);
	await shot("start-done");
	assert.equal(await browser().evaluate(`document.querySelector("${CARD}") === null`), true);
	assert.deepEqual(browser().errors, []);
});

it(
	"leaves the start screen's folder once the person picked one, and says it with a card",
	{ skip: BROWSER_SKIP },
	async () => {
		const at = await world();
		await at.page.open(notesStart(at));
		await cloneToDesk();
		await has(`${START} [data-gd-clone-phase]`);
		const host = await browser().text(START_ON);
		// Pi Roam's own page, not one of the rows.
		await menu();
		await browser().click("[data-gd-run-on-other]");
		const home = `[...document.querySelectorAll("[data-command-menu] [role=option]")].find((each) => each.textContent.startsWith("Home"))`;
		await browser().wait(`${home} !== undefined`);
		await browser().evaluate(`${home}.click()`);
		await gone(`${START} [data-gd-clone-phase]`);
		await at.hurry();
		await reads(CARD, "Cloned");
		assert.equal(await browser().text(START_ON), host);
		await shot("card-done");
		await assertButtonsReached(browser(), CARD, ["button[data-outlined]", CLOSE]);
		await press(CARD, "New session");
		await reads(BUTTON, DESK);
		await has("[data-transcript]");
		assert.deepEqual(browser().errors, []);
	},
);

it("cancels, retries, and ends with a card while another project is shown", { skip: BROWSER_SKIP }, async () => {
	const at = await world();
	await at.page.open(notes(at));
	await cloneToDesk();
	await has(`${SESSION} [role=progressbar]`);
	await reached(SESSION, ["button"]);
	// A real press: the button takes the focus, which goes on to Retry.
	await browser().click(`${SESSION} [data-gd-clone-phase] button`);
	await reads(SESSION, "Cancelled cloning");
	await reads(ROW, `Clone to ${DESK} cancelled`);
	await browser().wait(`document.activeElement?.textContent === "Retry"`);
	assert.equal(existsSync(at.target), false);
	await shot("cancelled");
	await reached(SESSION, ["button", "button[data-main]", CLOSE]);
	await press(SESSION, "Retry");
	await reads(`${SESSION} [role=progressbar]`, "Receiving objects");

	// Another project's session: nothing there shows this clone, so a card does.
	await browser().click(`[data-gd-session="${at.sessions[OUTAGES]}"] a`);
	await gone(SESSION);
	await at.hurry();
	await reads(CARD, `Cloned Field notes`);
	await reads(CARD, "tide");
	await shot("card-elsewhere");
	await assertButtonsReached(browser(), CARD, ["button[data-outlined]", CLOSE]);
	assert.deepEqual(browser().errors, []);
});

it("says which files were not copied and copies them again", { skip: BROWSER_SKIP }, async () => {
	const at = await world();
	await at.page.open(notes(at));
	await cloneToDesk();
	const missing = join(at.here, "apps", "web", ".env.local");
	await rm(missing);
	await at.hurry();
	await reads(SESSION, "Could not copy 1 file");
	await reads(SESSION, "apps/web/.env.local");
	await reads(ROW, `Files not copied to ${DESK}`);
	await shot("files-failed");
	await reached(SESSION, ["button:not([data-main])", "button[data-main]", CLOSE]);
	await browser().click(ROW);
	await reads("[data-gd-clone-popup]", "Dismiss");
	await reached("[data-gd-clone-popup]", ["button", "button[data-main]"]);
	await shot("files-failed-popover");
	await browser().escape();
	await mkdir(dirname(missing), { recursive: true });
	await writeFile(missing, "PORT=2\n");
	await press(SESSION, "Try again");
	await reads(SESSION, "This session still runs on");
	await gone(ROW);
	assert.equal(readFileSync(join(at.target, "apps", "web", ".env.local"), "utf8"), "PORT=2\n");
	assert.deepEqual(browser().errors, []);
});

it("shows git's words of a failed clone and retries it", { skip: BROWSER_SKIP }, async () => {
	const at = await world({ owner: "refuse" });
	await at.page.open(notes(at));
	await cloneToDesk();
	await reads(SESSION, "Failed to clone");
	await reads(`${SESSION} pre`, "Permission denied (publickey)");
	await reads(SESSION, `Run gh auth setup-git on ${DESK}`);
	await reads(ROW, `Clone to ${DESK} failed`);
	await shot("failed");
	await reached(SESSION, ["button", "button[data-main]", CLOSE]);
	const said = await browser().box(`${SESSION} pre`);
	await browser().drag(`${SESSION} pre`, said.x + said.width - 4, said.y + said.height - 4);
	assert.match(await browser().evaluate<string>("getSelection().toString()"), /\S/);
	await menu();
	await row(DESK, "Clone failed");
	await shot("failed-menu");
	await browser().escape();
	await at.hurry();
	await press(SESSION, "Retry");
	await reads(SESSION, "This session still runs on");
	await gone(ROW);
	assert.deepEqual(browser().errors, []);
});

it(
	"keeps a clone under way off the folder page, and finds it by its full path once done",
	{ skip: BROWSER_SKIP },
	async () => {
		const at = await world();
		await at.page.open(notes(at));
		await cloneToDesk();
		const options = `[...document.querySelectorAll("[data-command-menu] [role=option]")].map((each) => each.textContent)`;
		const offers = (text: string) => browser().wait(`${options}.some((each) => each.includes(${q(text)}))`);
		/** gd-ui's folder page on the desk, from Folders, with `path` typed. */
		const type = async (path: string) => {
			await menu();
			await browser().click("[data-gd-run-on-manage]");
			await press(DIALOG, "Add a folder…");
			const desk = `[...document.querySelectorAll("[role=menuitem]")].find((each) => each.textContent.includes(${q(DESK)}))`;
			await browser().wait(`${desk} !== undefined`);
			await browser().evaluate(`${desk}.click()`);
			await has("[data-command-menu] input");
			await browser().type("[data-command-menu] input", path);
		};
		await type(`${at.target}${sep}`);
		await offers("Being cloned");
		const offered = await browser().evaluate<readonly string[]>(options);
		assert.deepEqual(
			offered.filter((each) => !each.includes("Being cloned")),
			[],
		);
		await browser().escape();
		await gone("[data-command-menu]");
		await browser().evaluate(`document.querySelector("${DIALOG} [aria-label=Close]")?.click()`);
		await gone(DIALOG);
		await at.hurry();
		await reads(SESSION, "This session still runs on");
		await type(at.target);
		await offers("Same repository");
		assert.deepEqual(browser().errors, []);
	},
);

it(
	"adds the project from a phone, and follows the clone in the box and the drawer",
	{ skip: BROWSER_SKIP },
	async () => {
		const at = await world({ viewport: PHONE });
		await at.page.open(notes(at));
		const fits = async () =>
			assert.equal(await browser().evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		await menu((selector) => tap(browser(), selector));
		await row(DESK, "Add the project here…");
		await pick(DESK);
		await reads(DIALOG, "+ 2 files");
		await browser().settled(DIALOG);
		await still();
		await fits();
		await browser().screenshot(join(SHOTS, "gd-ui-phone-add.png"));
		await tap(browser(), `${DIALOG} button[type=submit]`);
		await gone(DIALOG);
		await reads(`${SESSION} [role=progressbar]`, "Receiving objects");
		await reached(SESSION, ["button"]);
		await fits();
		await browser().screenshot(join(SHOTS, "gd-ui-phone-notice.png"));

		await tap(browser(), "[data-coding-rail-open]");
		const drawn = `[data-coding-drawer] ${ROW}`;
		await reads(drawn, `Cloning to ${DESK}`);
		await browser().settled("[data-coding-drawer]");
		const head = `[data-coding-drawer] [data-gd-project="${at.notes}"] > div`;
		await assertButtonsReached(browser(), head, ["[data-gd-new-in]", "[data-gd-fold]"]);
		await browser().screenshot(join(SHOTS, "gd-ui-phone-drawer.png"));
		// A finger's heading draws no ⋯: a long press opens the menu that it opens.
		await longPress(browser(), `${head} [data-coding-row]`);
		await reads("[data-things-row-sheet]", "Folders…");
		await browser().settled("[data-things-row-sheet]");
		await browser().back();
		await gone("[data-things-row-sheet]");
		await tap(browser(), drawn);
		await reads("[data-gd-clone-popup]", "Cancel");
		await reached("[data-gd-clone-popup]", ["button"]);
		await fits();
		await browser().escape();
		await gone("[data-gd-clone-popup]");
		// Over the list's head: on a session's row the swipe is the row's own.
		await browser().swipe(330, 32, 60, 34);
		await gone("[data-coding-drawer]");

		await at.hurry();
		await reads(SESSION, "This session still runs on");
		await reached(SESSION, ["button[data-main]", CLOSE]);
		await fits();
		await tap(browser(), `${SESSION} button[data-main]`);
		await gone(SESSION);
		await tap(browser(), MORE);
		await reads(BUTTON, DESK);
		assert.deepEqual(
			browser().errors.filter((text) => !text.startsWith("chord page: Object { kind: host")),
			[],
		);
	},
);
