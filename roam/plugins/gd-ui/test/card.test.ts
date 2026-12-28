// The button at the end of a session's header and the card it opens: where the session works and how its work stands.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type KindName,
	type SessionId,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, ids, PHONE, SHOTS, type Viewport, within } from "@earendil-works/pi-roam/v1/testing";
import { DESK_RUNS, Desk } from "../../../test/desk/contract.ts";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { DESK, GAPS, OUTAGES, openShop, type Shop, STORAGE } from "../../../test/shop.ts";
import { GdUiKind, type LookChange } from "../contract.ts";

const PLUGINS = join(import.meta.dirname, "..", "..");
const GD_UI = join(PLUGINS, "gd-ui");
const COMMITS = [join(PLUGINS, "gd-git"), join(PLUGINS, "text-generator")];
const CARD = "[data-gd-card]";
const MORE = "[data-gd-phone-head] [data-gd-views]";
const BODY = "[data-gd-card-body]";
const NEXT = "[data-gd-next]";
const BRANCH = "gdezan.git.branch";
const DIALOG = "[data-commits-dialog]";
const section = (id: string) => `${BODY} [data-gd-section="${id}"]`;
const toggle = (id: string) => `${section(id)} [data-gd-section-toggle]`;
const action = (id: string) => `${section(id)} [data-gd-section-action]`;

let opens: Shop;
const PATH = process.env.PATH;
/** The folder of the test's `gh` stand-in. */
let standIn: string | undefined;
afterEach(async () => {
	process.env.PATH = PATH;
	delete process.env[DESK_RUNS];
	await opens?.close();
	if (standIn !== undefined) rmSync(standIn, { recursive: true, force: true });
});
async function world(viewport: Viewport = DESKTOP): Promise<Shop> {
	opens = await openShop([GD_UI, ...COMMITS], viewport);
	return opens;
}

const q = JSON.stringify;
const browser = () => opens.page.browser;
const shot = (name: string) => browser().screenshot(join(SHOTS, `gd-ui-card-${name}.png`));
const has = (selector: string) => browser().wait(`document.querySelector(${q(selector)})?.checkVisibility() === true`);
const gone = (selector: string) =>
	browser().wait(`![...document.querySelectorAll(${q(selector)})].some((each) => each.checkVisibility())`);
const reads = (selector: string, words: string) =>
	browser().wait(`document.querySelector(${q(selector)})?.textContent.includes(${q(words)}) === true`);
const count = (selector: string) => browser().evaluate<number>(`document.querySelectorAll(${q(selector)}).length`);
const text = (selector: string) =>
	browser().evaluate<string>(`document.querySelector(${q(selector)})?.textContent ?? ""`);
const sections = () =>
	browser().evaluate<readonly string[]>(
		`[...document.querySelectorAll(${q(`${BODY} [data-gd-section]`)})].map((each) => each.dataset.gdSection)`,
	);
const errors = () => browser().errors.filter((each) => !each.startsWith("chord page: Object { kind: host"));
const settled = () =>
	browser().wait("document.getAnimations().every(({ effect }) => effect.getTiming().iterations === Infinity)");
const open = (session: string | undefined) =>
	opens.page.open(`/w/${opens.pi}/${opens.shop}/${session}?app=pi.coding.app`);
/** On a phone the card's line is in the list behind ⋯. */
async function openCard(): Promise<void> {
	if (await browser().evaluate<boolean>(`document.querySelector(${q(MORE)}) !== null`)) await browser().click(MORE);
	await browser().click(CARD);
	await has(BODY);
	await settled();
}
async function key(name: string, windowsVirtualKeyCode: number, modifiers = 0): Promise<void> {
	for (const type of ["rawKeyDown", "keyUp"])
		await browser().call("Input.dispatchKeyEvent", { type, key: name, windowsVirtualKeyCode, modifiers });
}
/** A clone with nothing to commit and nothing its origin lacks. */
async function cleanRepository(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "clean-"));
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });
	const origin = join(root, "origin");
	await mkdir(origin);
	git(origin, "init", "-q", "-b", "main");
	await writeFile(join(origin, "kept.ts"), "one\n");
	git(origin, "add", ".");
	git(origin, "commit", "-qm", "First");
	git(root, "clone", "-q", origin, "clone");
	return join(root, "clone");
}
/**
 * Changes on a branch that has a pull request, so that both lines of work have something to unfold. A `gh` of its own
 * answers for GitHub.
 */
async function repositoryWithPull(): Promise<string> {
	const folder = await cleanRepository();
	const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "pipe" });
	git("remote", "set-url", "--push", "origin", join(folder, "..", "origin"));
	git("remote", "set-url", "origin", "https://github.com/acme/plants.git");
	git("switch", "-qc", "plant-care");
	await writeFile(join(folder, "kept.ts"), "two\n");
	const bin = await mkdtemp(join(tmpdir(), "gh-"));
	standIn = bin;
	const pull = { number: 42, url: "https://github.com/acme/plants/pull/42" };
	await writeFile(join(bin, "gh"), `#!/bin/sh\necho '${JSON.stringify([pull])}'\n`, { mode: 0o755 });
	process.env.PATH = `${bin}${delimiter}${PATH}`;
	return folder;
}
const turn = (change: LookChange) =>
	opens.page.server.host.root(async (ctx) => {
		const { list } = await ctx.get(ThingsList, { workspace: opens.pi, kind: GdUiKind.name, from: "" });
		const [row] = (await until(list, ({ rows }) => rows.length > 0, within("gd-ui's look", ctx)))!.rows;
		const look = await ctx.get(GdUiKind.contract, { workspace: opens.pi, thing: idOf(GdUiKind, row!)! });
		await withTicks(look, "edit")!.change(change, ctx);
	}, context);

it(
	"says how the work stands, and takes the next step from the header or the card",
	{ skip: BROWSER_SKIP },
	async () => {
		const { sessions } = await world();
		await open(sessions[OUTAGES]);
		await reads(CARD, hostname());
		await reads(CARD, "+1−1");
		await reads(NEXT, "Commit…");
		// The message box names no machine, and the header has no second button for the changes.
		await has("[data-composer] [data-gd-tray]");
		assert.equal(await count("[data-composer] [data-gd-run-on]"), 0);
		assert.equal(await count("[data-gd-changes]"), 0);
		await shot("1-closed");

		await browser().click(NEXT);
		await has(DIALOG);
		assert.equal(await count(BODY), 0);
		await browser().escape();
		await gone(DIALOG);

		await openCard();
		await reads(section("changes"), "1 file changed");
		await reads(section(BRANCH), "Not committed");
		await reads(section(BRANCH), "main");
		assert.deepEqual(await sections(), ["machine", "changes", BRANCH]);
		await shot("2-open");

		await browser().click(toggle("changes"));
		await reads(`${section("changes")} [data-gd-card-file]`, "store.ts");
		await settled();
		await shot("3-changes-open");
		await browser().click(toggle("machine"));
		await reads(section("machine"), `Continue on ${DESK}`);
		await has(`${toggle("changes")}[aria-expanded="false"]`);
		await settled();
		await shot("4-machine-open");
		await browser().colorScheme("light");
		await settled();
		await shot("5-light");
		await browser().colorScheme("dark");

		await browser().click(action(BRANCH));
		await gone(BODY);
		await has(DIALOG);
		await browser().escape();
		await gone(DIALOG);

		await openCard();
		await browser().escape();
		await gone(BODY);
		await browser().wait(`document.activeElement?.matches(${q(CARD)})`);

		await key("Enter", 13);
		await browser().enter();
		await has(BODY);
		await has(toggle("changes"));
		await key("Tab", 9);
		await browser().wait(`document.activeElement?.closest(${q(BODY)}) != null`);
		await browser().escape();
		await gone(BODY);

		await openCard();
		await reads(action("changes"), "Show");
		await browser().click(action("changes"));
		await gone(BODY);
		await has('[data-pane-tab="side:pi.vcs.changes"]');
		await openCard();
		await reads(action("changes"), "Hide");
		assert.deepEqual(errors(), []);
	},
);

it("separates uncommitted lines from outgoing and incoming commits", { skip: BROWSER_SKIP }, async () => {
	const { shop, start } = await world();
	const folder = await cleanRepository();
	const origin = join(folder, "..", "origin");
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: folder, stdio: "pipe" });
	git("-C", origin, "config", "receive.denyCurrentBranch", "updateInstead");
	const commit = ["commit", "-qam", "Read water levels"];
	await writeFile(join(folder, "kept.ts"), "low\nhigh\n");
	git(...commit);
	const session = await start(shop, "Track local and remote changes", "here", ["Done."], folder);
	await open(session);
	await reads(NEXT, "Push");
	await reads(`${CARD} [data-gd-ahead]`, "1");
	await shot("ahead");
	await browser().size({ width: 320, height: 568, phone: true });
	await has(MORE);
	await assertButtonsReached(browser(), "[data-gd-phone-head]", ["[data-gd-views]"]);
	await openCard();
	await reads(action(BRANCH), "Push");
	await assertButtonsReached(browser(), section(BRANCH), ["[data-gd-section-action]"]);
	assert.ok((await browser().box(action(BRANCH))).height >= 44);
	await shot("phone-push");
	await browser().escape();
	await gone(BODY);
	await browser().size(DESKTOP);
	await reads(`${CARD} [data-gd-ahead]`, "1");
	await openCard();
	await reads(section(BRANCH), "1 commit");
	assert.equal(await count(section("changes")), 0);
	assert.equal(await text(CARD), `${hostname()}1`);
	await browser().escape();
	await browser().click(NEXT);
	await gone(`${CARD} [data-gd-ahead]`);
	assert.equal(await text(CARD), hostname());

	git("-C", origin, ...commit, "--allow-empty");
	git("-C", origin, ...commit, "--allow-empty");
	git("fetch", "-q");
	await browser().reload();
	await reads(`${CARD} [data-gd-behind]`, "2");
	assert.equal(await text(CARD), `${hostname()}2`);
	await shot("behind");

	git(...commit, "--allow-empty");
	await writeFile(join(folder, "kept.ts"), "tide\n");
	git("add", "kept.ts");
	await writeFile(join(folder, "fresh.ts"), "west\neast\n");
	await browser().reload();
	await reads(CARD, "+3−2");
	await reads(`${CARD} [data-gd-ahead]`, "1");
	await reads(`${CARD} [data-gd-behind]`, "2");
	assert.match(
		await browser().evaluate<string>(`document.querySelector('${CARD}').ariaLabel`),
		/1 commit ahead. 2 commits behind/,
	);
	await reads(NEXT, "Commit…");
	await settled();
	await assertButtonsReached(browser(), "[data-gd-band]", [CARD, NEXT, "[data-coding-add]"]);
	await shot("mixed");
	await browser().colorScheme("light");
	await settled();
	await shot("mixed-light");
	await openCard();
	await reads(section("changes"), "2 files changed");
	await reads(section(BRANCH), "2 behind");
	await browser().escape();
	await turn({ changes: false });
	await gone(`${CARD} [data-gd-behind]`);
	assert.equal(await text(CARD), hostname());
	assert.deepEqual(errors(), []);
});

it("leaves out what has nothing to say, and says that a machine is offline", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions, start, deskOff } = await world();
	const clean = await start(shop, "Nothing left to do", "here", ["Done."], await cleanRepository());
	await open(clean);
	await reads(CARD, hostname());
	await openCard();
	// The one section stands unfolded, with no chevron.
	await reads(section("machine"), `Continue on ${DESK}`);
	assert.deepEqual(await sections(), ["machine"]);
	assert.equal(await count(toggle("machine")), 0);
	assert.equal(await text(CARD), hostname());
	assert.equal(await count(NEXT), 0);
	await shot("6-no-changes");
	await browser().escape();

	await deskOff();
	await open(sessions[STORAGE]);
	await reads(CARD, "Offline");
	await gone(NEXT);
	await openCard();
	await reads(section("machine"), `Continue on ${hostname()}`);
	assert.deepEqual(await sections(), ["machine"]);
	await shot("7-offline");
	// A press moves the session, and the card stays to show the new place.
	await browser().click(`${section("machine")} [data-gd-run-on-machine]`);
	await reads(CARD, hostname());
	await has(BODY);
	await gone("[data-gd-offline]");
	assert.deepEqual(errors(), []);
});

it(
	"keeps Commits working with the header its own, and drops the pieces turned off",
	{ skip: BROWSER_SKIP },
	async () => {
		const { sessions } = await world();
		await open(sessions[OUTAGES]);
		await reads(NEXT, "Commit…");
		await turn({ changes: false });
		await browser().wait(`!document.querySelector(${q(CARD)}).textContent.includes("+1")`);
		await openCard();
		await has(section(BRANCH));
		assert.deepEqual(await sections(), ["machine", BRANCH]);
		await browser().escape();
		await turn({ machine: false });
		await browser().wait(`!document.querySelector(${q(CARD)}).textContent.includes(${q(hostname())})`);
		await openCard();
		assert.deepEqual(await sections(), [BRANCH]);
		await browser().escape();

		await turn({ header: false });
		await gone(CARD);
		await has("[data-composer-field]");
		await browser().click("[data-composer-field] [role=textbox]");
		await key("k", 75, 2);
		await has("[data-command-menu] input");
		await browser().type("[data-command-menu] input", "commit changes");
		await reads("[data-command-menu] [data-highlighted]", "Commit changes");
		await browser().enter();
		await has(DIALOG);
		assert.deepEqual(errors(), []);
	},
);

it(
	"reads the repository again when the session moves, and offers nothing of the one it left",
	{ skip: BROWSER_SKIP },
	async () => {
		const { shop, sessions, start } = await world();
		const ahead = await cleanRepository();
		const git = (...args: string[]) =>
			execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: ahead, stdio: "pipe" });
		git("switch", "-qc", "tides");
		git("commit", "-qm", "Chart", "--allow-empty");
		await start(shop, "Chart the tides", "here", ["Done."], ahead);
		await open(sessions[OUTAGES]);
		await reads(NEXT, "Commit…");
		await openCard();
		await reads(section(BRANCH), "main");
		await browser().click(toggle("machine"));
		await reads(section("machine"), "clean-");
		await settled();
		// From the moment the card's first line names the new folder.
		await browser().evaluate(`{
			window.stale = [];
			const words = (selector) => document.querySelector(selector)?.textContent ?? "";
			new MutationObserver(() => {
				if (!words(${q(toggle("machine"))}).includes("clean-")) return;
				const old = [words(${q(NEXT)}), words(${q(section(BRANCH))})].filter((each) => /Commit…|main/.test(each));
				window.stale.push(...old);
			}).observe(document.body, { subtree: true, childList: true, characterData: true });
		}`);
		await browser().evaluate(
			`[...document.querySelectorAll("[data-gd-run-on-machine]")].find((each) => each.textContent.includes("clean-")).click()`,
		);
		await reads(toggle("machine"), "clean-");
		await reads(NEXT, "Push");
		await reads(section(BRANCH), "tides");
		await reads(action(BRANCH), "Push");
		assert.deepEqual(await browser().evaluate("window.stale"), []);
		assert.deepEqual(errors(), []);
	},
);

it("says why a move failed, under the machine's line", { skip: BROWSER_SKIP }, async () => {
	const { sessions, deskFolder } = await world();
	await open(sessions[OUTAGES]);
	// The next step moves the button when it arrives.
	await reads(NEXT, "Commit…");
	await openCard();
	await browser().click(toggle("machine"));
	await reads(section("machine"), `Continue on ${DESK}`);
	await settled();
	// The folder goes after the card listed it.
	rmSync(deskFolder, { recursive: true, force: true });
	await browser().click(`${section("machine")} [data-gd-run-on-machine]`);
	const reason = `${BODY} [data-gd-card-slot="machine"] [data-error-line]`;
	await has(reason);
	await reads(reason, "folder");
	await has(`${CARD}[data-warm]`);
	await shot("16-move-failed");
});

/** Moves `session` to the desk, as an agent or another page does. */
async function moveToDesk(session: SessionId, folder: string): Promise<void> {
	const { server, as } = opens.page;
	await (await server.client(as, context)).root(async (ctx) => {
		const first = async (workspace: string, kind: KindName) => {
			const list = await ctx.get(ThingsList, { workspace: workspace as typeof opens.pi, kind, from: "" });
			return (await until(list.list, ({ rows }) => rows.length > 0, within(kind, ctx))).rows[0]!;
		};
		const thing = idOf(AgentKind, await first(session, AgentKind.name))!;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing });
		const machine = idOf(Desk, await first(opens.pi, Desk.name))!;
		await withTicks(agent, "configure")!.moveLocation({ location: { machine, folder: ids.folder(folder) } }, ctx);
	}, context);
}

it(
	"shows no run of the machine the session left, also where the next one has the same folder",
	{ skip: BROWSER_SKIP },
	async () => {
		process.env[DESK_RUNS] = "1";
		const { shop, start } = await world();
		const folder = await cleanRepository();
		const commit = ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "Chart", "--allow-empty"];
		execFileSync("git", commit, { cwd: folder, stdio: "pipe" });
		// The push waits while `hold` is there, and is then refused.
		const hold = join(folder, "..", "hold");
		await writeFile(hold, "");
		const hook = `#!/bin/sh\nwhile [ -e '${hold}' ]; do sleep 0.1; done\nexit 1\n`;
		await writeFile(join(folder, ".git", "hooks", "pre-push"), hook, { mode: 0o755 });
		try {
			const session = await start(shop, "Chart the tides", "here", ["Done."], folder);
			await open(session);
			await reads(NEXT, "Push");
			await browser().click(NEXT);
			await has('[data-commits-button="running"]');

			await moveToDesk(session, folder);
			await reads(CARD, DESK);
			await has('[data-commits-button=""]');
			await reads(NEXT, "Push");
			await openCard();
			await reads(section(BRANCH), "1 commit");
			assert.equal(await count('[data-commits-button="running"]'), 0);

			rmSync(hold);
			// The notice still tells how it ended.
			await has('[data-commits-notice="failed"]');
			await settled();
			assert.ok(!(await text(section(BRANCH))).includes("failed"), await text(section(BRANCH)));
			assert.equal(await count(`${CARD}[data-warm]`), 0);
			assert.deepEqual(errors(), []);
		} finally {
			rmSync(hold, { force: true });
		}
	},
);

for (const [where, viewport] of [
	["on a computer", DESKTOP],
	["in a phone's sheet", { ...PHONE, width: 390 }],
] as const)
	it(`keeps every control of the card's lines in reach ${where}`, { skip: BROWSER_SKIP }, async () => {
		const { shop, start } = await world(viewport);
		const folder = await repositoryWithPull();
		await open(await start(shop, "Water the plants", "here", ["Done."], folder));
		await reads(NEXT, "Commit…");
		await openCard();
		await reads(section(BRANCH), "Not committed");
		const lines = [
			["machine", ["[data-gd-run-on-machine]", "[data-gd-run-on-other]", "[data-gd-run-on-manage]"]],
			["changes", ["[data-gd-section-action]", "[data-gd-card-file]"]],
			[BRANCH, ["[data-gd-section-action]", 'a[href$="/pull/42"]']],
		] as const;
		for (const [id, controls] of lines) {
			await browser().click(toggle(id));
			await has(`${toggle(id)}[aria-expanded="true"]`);
			await settled();
			await assertButtonsReached(browser(), section(id), ["[data-gd-section-toggle]", ...controls]);
		}
		assert.deepEqual(errors(), []);
	});

it("stays at the end of a narrow sheet with tabs", { skip: BROWSER_SKIP }, async () => {
	const { sessions } = await world({ ...DESKTOP, width: 900 });
	await open(sessions[GAPS]);
	await reads(CARD, "+1−1");
	await browser().click("[data-coding-add]");
	await browser().wait(
		`[...document.querySelectorAll("[role=menuitem]")].some((each) => each.textContent.includes("Files"))`,
	);
	await browser().evaluate(
		`[...document.querySelectorAll("[role=menuitem]")].find((each) => each.textContent.includes("Files")).click()`,
	);
	// It opens beside the chat: its tab is taken into the chat's strip.
	await has('[data-pane-tab^="side:"]');
	await settled();
	const band = await browser().box("[data-pane-solo=transcript]");
	await browser().drag('[data-pane-tab^="side:"]', band.x + 130, band.y + band.height / 2);
	await browser().wait(
		"document.querySelector('[data-pane-tab=transcript]')?.closest('[data-gd-band]').querySelectorAll('[data-pane-tab]').length === 2",
	);
	await settled();
	const order = await browser().evaluate<readonly number[]>(`(() => {
		const band = document.querySelector(${q(CARD)}).closest("[data-pane-solo], [data-gd-band]");
		return [...band.querySelectorAll(${q(`[data-pane-tab], ${CARD}, ${NEXT}, [data-coding-add], [data-pane-group-menu]`)})]
			.map((each) => each.getBoundingClientRect().x);
	})()`);
	assert.deepEqual(
		order,
		order.toSorted((a, b) => a - b),
	);
	// Too narrow for the counts and the words of the next step: the machine and the step's icon stay.
	const shown = await browser().evaluate<Record<"card" | "words", string> & Record<"next" | "bare" | "said", number>>(
		`(() => {
			const next = document.querySelector(${q(NEXT)});
			const { paddingLeft, paddingRight } = getComputedStyle(next);
			const words = next.querySelector("[data-gd-next-words]");
			return {
				card: document.querySelector(${q(CARD)}).innerText,
				words: words.textContent,
				said: words.getBoundingClientRect().width,
				next: next.getBoundingClientRect().width,
				bare: next.firstElementChild.getBoundingClientRect().width + parseFloat(paddingLeft) + parseFloat(paddingRight),
			};
		})()`,
	);
	assert.equal(shown.card.trim(), hostname());
	assert.equal(shown.words, "Commit…");
	assert.ok(shown.said <= 1, `the words of the next step are ${shown.said}px wide`);
	assert.equal(shown.next, shown.bare, "the next step has room for its icon alone");
	await assertButtonsReached(browser(), "[data-gd-band]", [CARD, NEXT, "[data-coding-add]"]);
	await shot("8-tabs");
	assert.deepEqual(errors(), []);
});

it("is a line behind a phone's ⋯, and a sheet under a finger", { skip: BROWSER_SKIP }, async () => {
	const { sessions } = await world({ ...PHONE, width: 390 });
	await open(sessions[OUTAGES]);
	await has(MORE);
	await tap(browser(), MORE);
	await reads(CARD, hostname());
	const bar = await browser().evaluate<{
		readonly name: number;
		readonly card: string;
		readonly height: number;
	}>(`(() => ({
		name: document.querySelector("[data-gd-phone-title] [data-pane-title]").getBoundingClientRect().width,
		card: document.querySelector(${q(CARD)}).ariaLabel,
		height: document.querySelector(${q(CARD)}).getBoundingClientRect().height,
	}))()`);
	assert.ok(bar.name >= 100, `the session's name has ${bar.name}px`);
	assert.ok(bar.card.includes(hostname()), bar.card);
	assert.ok(bar.height >= 44, `the button is ${bar.height}px high`);
	await shot("9-phone-closed");

	await tap(browser(), CARD);
	await reads(section(BRANCH), "Not committed");
	await settled();
	await shot("10-phone-open");
	await tap(browser(), toggle("changes"));
	await has(`${section("changes")} [data-gd-card-file]`);
	await tap(browser(), action("changes"));
	await gone(BODY);
	await has('[data-coding-strip-body="side:pi.vcs.changes"]');
	await tap(browser(), MORE);
	await tap(browser(), CARD);
	await has(action(BRANCH));
	await settled();
	assert.ok((await browser().box(action(BRANCH))).height >= 44);
	await tap(browser(), action(BRANCH));
	await gone(BODY);
	await has(DIALOG);
	assert.deepEqual(errors(), []);
});

it("leaves the machine to a word in the start screen's line", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop } = await world();
	await opens.page.open(`/w/${pi}/${shop}?app=pi.coding.app`);
	const line = "[data-coding-start-places]";
	const word = `${line} [data-gd-run-on]`;
	await reads(word, DESK);
	assert.equal(await count("[data-composer] [data-gd-run-on]"), 0);
	await shot("11-start");
	await browser().click(word);
	await reads("[data-gd-run-on-menu]", "Start on");
	await settled();
	await shot("12-start-menu");
	await browser().evaluate(
		`[...document.querySelectorAll("[data-gd-run-on-machine]")].find((each) => each.textContent.includes(${q(hostname())})).click()`,
	);
	await reads(word, hostname());
	await browser().click(word);
	await has("[data-gd-run-on-menu]");
	await browser().evaluate(
		`[...document.querySelectorAll("[data-gd-run-on-machine]")].find((each) => each.textContent.includes(${q(DESK)})).click()`,
	);
	await reads(word, DESK);
	await settled();
	// One line, "Work on shop on atlas in checkout": Pi Roam's own words for the folder give way to the machine's,
	// and Git says whether the session gets a worktree of its own.
	assert.equal(
		(await browser().evaluate<string>(`document.querySelector(${q(line)}).innerText`)).replace(/\s+/g, " ").trim(),
		`Work on shop on ${DESK} in checkout`,
	);
	await shot("13-start-picked");
	const { notes } = opens;
	await opens.page.open(`/w/${pi}/${notes}?app=pi.coding.app`);
	await reads(word, hostname());
	await reads(line, "Field notes");
	await settled();
	await shot("14-start-default");
	await opens.page.open(`/w/${pi}?app=pi.coding.app`);
	await reads(word, hostname());
	await reads(line, "without a project");
	await settled();
	await shot("15-start-no-project");
	await opens.page.open(`/w/${pi}/${shop}?app=pi.coding.app`);
	await reads(word, DESK);
	await browser().type("[data-coding-start-composer] [role=textbox]", "Water the plants");
	await browser().click("[data-composer-send]");
	await reads(CARD, DESK);
	assert.deepEqual(errors(), []);
});
