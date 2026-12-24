// The sidebar's sessions by activity over a real server, two machines and two clones of one repository.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { machineHome, reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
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
import { DESK_OFF, Desk } from "../../test/desk/contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const QUESTIONS = join(PLUGIN, "..", "questions");
const DESK = join(PLUGIN, "..", "test", "desk");

let page: OpenedPage;
afterEach(async () => {
	delete process.env[DESK_OFF];
	await page?.close(context);
});

const git = (cwd: string, ...args: string[]) =>
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });

/** Two clones of one repository, the same file changed in both, the second one on a branch of its own. */
async function clones(): Promise<{ readonly here: string; readonly desk: string }> {
	const root = await mkdtemp(join(tmpdir(), "gd-ui-"));
	const origin = join(root, "origin");
	await mkdir(origin);
	git(origin, "init", "-q", "-b", "main");
	await writeFile(join(origin, "store.ts"), "one\n");
	git(origin, "add", ".");
	git(origin, "commit", "-qm", "First");
	const clone = async (parent: string) => {
		await mkdir(join(root, parent));
		git(join(root, parent), "clone", "-q", origin, "shop");
		await writeFile(join(root, parent, "shop", "store.ts"), `${parent}\n`);
		return join(root, parent, "shop");
	};
	const here = await clone("here");
	const desk = await clone("desk");
	git(desk, "switch", "-qc", "sqlite-storage");
	await writeFile(join(desk, "import.ts"), "new\n");
	git(desk, "add", "import.ts");
	git(desk, "commit", "-qm", "Import");
	return { here, desk };
}

type Made = { readonly pi: WorkspaceId; readonly shop: WorkspaceId; readonly sessions: Record<string, SessionId> };

/** A project with sessions on both machines, and one on this one alone. */
async function world(): Promise<Made> {
	page = await openPage(
		{ plugins: [PLUGIN, QUESTIONS, DESK, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP, colorScheme: "dark" },
		context,
	);
	const { server } = page;
	const folders = await clones();
	return server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: page.as.person } as const;
		const pi = await things.pi({}, ctx);
		const { thing: desk } = await makeThing(things, Desk, { workspace: pi, name: "artemis", input: {}, by }, ctx);
		const devices = await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" });
		const [device] = (await until(devices.list, ({ rows }) => rows.length > 0, within("this device", ctx)))!.rows;
		const project = async (name: string, folder: string) =>
			(
				await makeWorkspace(
					things,
					Project,
					{ workspace: pi, name, input: { folder: ids.folder(folder), private: true }, by },
					ctx,
				)
			).workspace;
		const shop = await project("shop", folders.here);
		const notes = await project("fieldnotes", folders.here);
		const sessions: Record<string, SessionId> = {};
		const session = async (
			workspace: WorkspaceId,
			name: string,
			at: { readonly machine: MachineId; readonly folder: string },
			script: readonly string[],
			says = true,
		) => {
			const provider = await testModelProvider(
				server,
				{ workspace, by: page.as, script: [...script], name },
				context,
			);
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const location = { kind: "folder", location: { machine: at.machine, folder: ids.folder(at.folder) } } as const;
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace, name, input: { model, location }, by },
				ctx,
			);
			sessions[name] = sessionOf(made.workspace);
			if (says) await say(sessions[name]!, "Go on.");
		};
		const onDevice = { machine: device!.thing as MachineId, folder: folders.here };
		const onDesk = { machine: desk as MachineId, folder: folders.desk };
		await session(shop, "Show gaps when a station sleeps", onDevice, ["Done."]);
		await session(shop, "Stop losing readings during outages", onDevice, ["Fixed."]);
		await session(shop, "Move sensor storage to SQLite", onDesk, [
			callAnswer("ask_user_question", {
				context: "The import is done.",
				questions: [
					{
						question: "Should I keep the old JSON files after the import?",
						options: [{ label: "Keep" }, { label: "Delete" }],
					},
				],
			}),
			"Done.",
		]);
		await session(notes, "Export notes as CSV", onDevice, ["Exported."]);
		return { pi, shop, sessions };
	}, context);
}

async function say(session: SessionId, text: string): Promise<void> {
	await (await page.server.client(page.as, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx)))!.rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const send = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "send")!;
		await send.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
	}, context);
}

/** Has the server try the desk anew. */
async function reconnect(): Promise<void> {
	await page.server.host.root(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const things = await ctx.get(ThingsList, { workspace: pi, kind: Desk.name, from: "" });
		const [desk] = (await until(things.list, ({ rows }) => rows.length > 0, within("the desk", ctx)))!.rows;
		await reconnectMachine(desk!.thing as MachineId, ctx);
		await machineHome(pi, desk!.thing as MachineId, ctx).catch(() => undefined);
	}, context);
}

async function hover(selector: string): Promise<void> {
	const at = await page.browser.evaluate<{ x: number; y: number }>(
		`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
	);
	await page.browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
}
/** Points at `row`, which shows its buttons, and presses `button`. */
async function press(row: string, button: string): Promise<void> {
	await hover(row);
	await page.browser.click(`${row} ${button}`);
}

/** Notes what the page's rows are moved by from now on, for `moved` to read. */
const watchMoves = () =>
	page.browser.evaluate(`(() => {
		const animate = Element.prototype.animate;
		window.moved = [];
		Element.prototype.animate = function (frames, options) {
			if (this.closest("[data-coding-browse]")) window.moved.push(Object.keys(frames[0])[0]);
			return animate.call(this, frames, options);
		};
	})()`);
const moved = () => page.browser.evaluate<readonly string[]>("window.moved.splice(0)");

/** The page's clock `ms` ahead, from its next load: a day, for sessions to go quiet. */
async function ahead(ms: number): Promise<void> {
	await page.browser.call("Page.addScriptToEvaluateOnNewDocument", {
		source: `{ const now = Date.now; Date.now = () => now() + ${ms}; }`,
	});
}
/** Presses the item of the open menu that starts with `words`. */
async function choose(words: string): Promise<void> {
	await page.browser.settled("[role=menuitem]");
	await page.browser.evaluate(
		`[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.startsWith(${JSON.stringify(words)})).click()`,
	);
}
const shot = (name: string) => page.browser.screenshot(join(SHOTS, `gd-ui-sessions-${name}.png`));
const LIST = "[data-gd-sessions]";
/** Every row of the list as people read it: how it stands, its name, where it works, what it asks. */
const rows = () =>
	page.browser.evaluate<readonly string[]>(
		`[...document.querySelectorAll('${LIST} [data-gd-session]')].map((row) => [row.dataset.gdStanding, row.querySelector("[data-coding-row-name]").textContent, ...[...row.querySelectorAll("[data-gd-machine], [data-gd-branch], [data-gd-call]")].map((e) => e.textContent)].join(" | "))`,
	);

const GAPS = "Show gaps when a station sleeps";
const OUTAGES = "Stop losing readings during outages";
const STORAGE = "Move sensor storage to SQLite";
const EXPORT = "Export notes as CSV";
const QUESTION = "Should I keep the old JSON files after the import?";

async function opened(sessions: Made["sessions"], at = "/?app=pi.coding.app"): Promise<(name: string) => string> {
	await page.open(at);
	await page.browser.wait(`document.querySelectorAll('${LIST} [data-gd-session] [data-gd-machine]').length > 0`);
	return (name) => `${LIST} [data-gd-session="${sessions[name]}"]`;
}

it("tells which machine a session is on, and what two copies both changed", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, sessions } = await world();
	const { browser } = page;
	const row = await opened(sessions);
	await browser.wait(`document.querySelectorAll('${LIST} [data-gd-machine]').length === 4`);
	await browser.wait(`document.querySelector('${row(STORAGE)} [data-gd-call]') !== null`);
	await browser.wait("document.querySelector('[data-gd-shared]') !== null");
	const host = (await rows())[0]!.split(" | ")[2]!;
	assert.deepEqual(await rows(), [
		`recent | ${EXPORT} | ${host}`,
		`asks | ${STORAGE} | artemis | ${QUESTION}`,
		`recent | ${OUTAGES} | ${host}`,
		`recent | ${GAPS} | ${host}`,
	]);
	assert.notEqual(host, "This device");
	await shot("1-list");
	await hover(`[data-gd-project="${shop}"] [data-coding-item-of=place]`);
	await shot("1-project");
	assert.equal(
		await browser.evaluate(
			`[...document.querySelectorAll('${LIST} [data-coding-access]')].filter((mark) => mark.checkVisibility()).length`,
		),
		0,
		"no lock stands under a project's buttons",
	);
	await browser.colorScheme("light");
	await shot("1-list-light");
	await browser.colorScheme("dark");

	await browser.click("[data-gd-shared]");
	await browser.wait("document.querySelector('[data-shared]')?.textContent === 'store.ts'");
	await browser.settled("[data-shared]");
	await shot("2-shared");
	await browser.escape();

	await hover(row(OUTAGES));
	await browser.click(`[data-gd-project="${shop}"] [data-gd-new-in]`);
	await browser.settled("[role=menuitem]");
	await shot("3-new-on");
	await choose("New on artemis");
	await browser.wait(`document.querySelectorAll('[data-gd-project="${shop}"] [data-gd-session]').length === 4`);
	await browser.wait(
		`document.querySelector('${LIST} [data-gd-session]:has([data-active]) [data-gd-machine]')?.textContent === "artemis"`,
	);

	await browser.click(`[data-gd-project="${shop}"] [data-coding-fold]`);
	await browser.wait(`document.querySelector('[data-gd-project="${shop}"] [data-gd-sign="asks"]') !== null`);
	await browser.click("[data-gd-need-you]");
	await browser.wait(`document.querySelector("[data-pane-title]")?.textContent.includes("${STORAGE}")`);
	assert.match(await browser.evaluate<string>("location.pathname"), new RegExp(pi));
	assert.deepEqual(browser.errors, []);
});

it("archives and snoozes from the row, and takes both back", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, sessions } = await world();
	const { browser } = page;
	const row = await opened(sessions, `/w/${pi}/${shop}/${sessions[OUTAGES]}?app=pi.coding.app`);
	const shows = (name: string) =>
		browser.wait(`document.querySelector("[data-pane-title]")?.textContent.includes(${JSON.stringify(name)})`);
	await shows(OUTAGES);
	await hover(`${row(OUTAGES)} [data-gd-machine]`);
	await browser.wait(
		`["[data-coding-more]", "[data-gd-snooze]", "[data-gd-archive]"].every((button) => document.querySelector('${row(OUTAGES)}').querySelector(button).checkVisibility({ opacityProperty: true }))`,
	);
	await shot("4-hover");
	await press(row(OUTAGES), "[data-gd-archive]");
	await browser.wait("document.querySelector('[data-gd-undo]') !== null");
	await shows(GAPS);
	await browser.settled("[data-gd-undo]");
	await shot("5-archived");
	await browser.click("[data-gd-undo] button");
	await browser.wait(`document.querySelector('${row(OUTAGES)}') !== null`);
	await shows(OUTAGES);

	await press(row(GAPS), "[data-gd-snooze]");
	await browser.settled("[role=menuitem]");
	await shot("6-snooze");
	await choose("Tomorrow");
	await browser.wait(`document.querySelector('[data-gd-shelf="${shop}"]')?.textContent.includes("1 snoozed")`);
	assert.equal(await browser.evaluate(`document.querySelector('${row(GAPS)}')`), null);
	await browser.click(`[data-gd-shelf="${shop}"] button`);
	await browser.wait(`document.querySelector('${row(GAPS)}')?.dataset.gdStanding === "snoozed"`);
	await shot("7-snoozed");
	await press(row(GAPS), "[data-gd-wake]");
	await browser.wait(`document.querySelector('${row(GAPS)}')?.dataset.gdStanding === "recent"`);
	assert.deepEqual(browser.errors, []);
});

it("folds quiet sessions, and brings a snoozed one back when its time has come", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions } = await world();
	const { browser } = page;
	const row = await opened(sessions);
	await press(row(GAPS), "[data-gd-snooze]");
	await choose("In an hour");
	await browser.wait(`document.querySelector('[data-gd-shelf="${shop}"]') !== null`);
	await ahead(30 * 3_600_000);
	await opened(sessions);
	await browser.wait(`document.querySelector('${row(GAPS)}')?.dataset.gdStanding === "woke"`);
	assert.match(
		await browser.evaluate<string>(`document.querySelector('[data-gd-shelf="${shop}"]').textContent`),
		/^1 quiet/,
	);
	assert.equal(await browser.evaluate("document.querySelector('[data-gd-need-you]').dataset.gdNeedYou"), "2");
	await shot("8-quiet");
	await browser.click(`${row(GAPS)} [data-coding-row]`);
	await browser.wait(`document.querySelector("[data-gd-need-you]").dataset.gdNeedYou === "1"`);
	assert.equal(
		await browser.evaluate(
			`document.querySelector('${LIST} [data-gd-project="${shop}"] [data-gd-session]').dataset.gdSession`,
		),
		sessions[GAPS],
		"the session just opened keeps its place",
	);
	await press(`[data-gd-shelf="${shop}"]`, "[data-gd-archive-quiet]");
	await browser.wait(`document.querySelector('[data-gd-shelf="${shop}"]') === null`);
	assert.deepEqual(browser.errors, []);
});

it("goes on elsewhere while a machine is offline", { skip: BROWSER_SKIP }, async () => {
	const { pi, shop, sessions } = await world();
	const { browser } = page;
	process.env[DESK_OFF] = "1";
	await reconnect();
	const row = await opened(sessions, `/w/${pi}/${shop}/${sessions[STORAGE]}?app=pi.coding.app`);
	await browser.wait(
		`document.querySelector('${row(STORAGE)} [data-gd-machine][data-off]')?.textContent === "artemis offline"`,
	);
	await browser.wait("document.querySelector('[data-gd-offline] button') !== null");
	await shot("9-offline");
	await browser.click("[data-gd-offline] button");
	await browser.wait(`document.querySelector('${row(STORAGE)} [data-gd-machine]:not([data-off])') !== null`);
	await browser.wait("document.querySelector('[data-gd-offline]') === null");
	assert.deepEqual(browser.errors, []);
});

it("moves rows to their place, but not for a key or with reduced motion", { skip: BROWSER_SKIP }, async () => {
	const { shop, sessions } = await world();
	const { browser } = page;
	const row = await opened(sessions);
	await browser.wait(`document.querySelectorAll('${LIST} [data-gd-machine]').length === 4`);
	await watchMoves();
	// Rows stay still until the page has had the time to fill.
	await new Promise((done) => setTimeout(done, 1600));
	const gone = (name: string) => browser.wait(`document.querySelector('${row(name)}') === null`);
	const back = (name: string) => browser.wait(`document.querySelector('${row(name)}') !== null`);
	const undo = async () => {
		await browser.click("[data-gd-undo] button");
		await back(OUTAGES);
	};

	await press(row(OUTAGES), "[data-gd-archive]");
	await gone(OUTAGES);
	const closing = await moved();
	assert.ok(closing.length > 0 && closing.every((by) => by === "transform"), `${closing}`);
	await undo();
	const opening = await moved();
	assert.ok(opening.includes("opacity") && opening.includes("transform"), `${opening}`);
	await browser.wait("document.querySelector('[data-gd-undo]') === null");

	await browser.evaluate(`document.querySelector('${row(OUTAGES)} [data-gd-archive]').focus()`);
	await browser.enter();
	await gone(OUTAGES);
	assert.deepEqual(await moved(), [], "a key moves nothing");
	await undo();

	await browser.call("Emulation.setEmulatedMedia", {
		features: [
			{ name: "prefers-reduced-motion", value: "reduce" },
			{ name: "prefers-color-scheme", value: "dark" },
		],
	});
	await moved();
	await press(row(OUTAGES), "[data-gd-archive]");
	await gone(OUTAGES);
	assert.ok(!(await moved()).includes("transform"));
	assert.equal(await browser.evaluate(`document.querySelectorAll('[data-gd-project="${shop}"]').length`), 1);
	assert.deepEqual(browser.errors, []);
});
