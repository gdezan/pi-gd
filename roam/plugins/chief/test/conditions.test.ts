// Why agents go on or don't, on a real server and page: what a person reads and what an agent's tools answer, at each
// cause and after it is gone.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	sleep,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	SHOTS,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { DESK_OFF, DESK_RUNS, Desk } from "../../../test/desk/contract.ts";
import { LimitedProvider, scripted } from "../../../test/limited/contract.ts";
import { hover } from "../../../test/pointer.ts";
import { DESK, openShop, type Shop } from "../../../test/shop.ts";
import type { Condition, SessionNow } from "../../orchestrate/condition.ts";
import { hitLimit, limitedProvider } from "../../orchestrate/test/limit.ts";
import { answerUsage } from "../../provider-usage/test/stand-ins.ts";
import { ChiefKind, type Ticket } from "../contract.ts";
import { changeCopy } from "./copied.ts";

const PLUGINS = join(import.meta.dirname, "..", "..");
const NEEDED = [
	"chief",
	"tickets",
	"questions",
	"orchestrate",
	"gd-ui",
	"subagent-threads",
	"gd-git",
	"text-generator",
	"resources",
	"provider-usage",
];
/** A thread that rests this long is reminded, and called stalled after as long again. */
const STALL_MS = 2_000;
const js = JSON.stringify;

type Call = Ctx<PiRoamPrincipal>;
/** What the copies let a test take away, since no plugin's failure can be had on demand. */
type Taken = {
	silent?: boolean;
	reservations?: (now: null | []) => void;
	/** Each thread's own end of its connection. */
	lost?: Map<SessionId, () => void>;
	found?: Map<SessionId, () => void>;
};
const taken: Taken = {};
Object.assign(globalThis, { conditionsTaken: taken });
const TAKEN = "(globalThis as any).conditionsTaken";
let usage: ReturnType<typeof answerUsage> | undefined;
let base: string;
let shop: Shop;
let model: ModelChoice;
/** Chief's session: of the sessions beside the tickets' threads, only its agent has the board's tools. */
let reader: SessionId;

beforeEach(async () => {
	if (BROWSER_SKIP) return;
	process.env[DESK_RUNS] = "1";
	base = realpathSync.native(mkdtempSync(join(tmpdir(), "conditions-")));
	const plugins = join(base, "plugins");
	cpSync(PLUGINS, plugins, { recursive: true, filter: (path) => basename(path) !== "test" });
	const copies = NEEDED.map((name) => join(plugins, name));
	changeCopy(copies[0]!, "reconcile.ts", "STALL_MS = 2 * MINUTE", `STALL_MS = ${STALL_MS}`);
	changeCopy(copies[NEEDED.indexOf("orchestrate")]!, "machines.server.ts", "RETRY_MS = 30_000", "RETRY_MS = 5_000");
	const orchestrate = copies[NEEDED.indexOf("orchestrate")]!;
	const server = "conditions.server.ts";
	changeCopy(orchestrate, server, "LOOK_MS = 10_000", "LOOK_MS = 1_000");
	changeCopy(orchestrate, server, "if (!looked) return;", `if (!looked || ${TAKEN}.silent) return;`);
	const reservations = "const reservations = self.writable<Reservation[] | null>(null);";
	changeCopy(
		orchestrate,
		server,
		reservations,
		`${reservations}\n${TAKEN}.reservations = (now: any) => reservations.set(now);`,
	);
	changeCopy(
		copies[0]!,
		"reconcile.ts",
		"followThread(side, session, (thread) =>",
		`(${TAKEN}.lost ??= new Map()).set(session, lost);
		(${TAKEN}.found ??= new Map()).set(session, () => saw(session, threads.get(session)!));
		followThread(side, session, (thread) =>`,
	);
	taken.silent = false;
	usage = answerUsage();
	shop = await openShop([...copies, join(PLUGINS, "../test/limited")], DESKTOP);
	const by = { kind: "person", person: shop.page.as.person } as const;
	const provider = await asServer(async (ctx) => {
		const input = { type: "anthropic", token: "claude-token" };
		const args = { workspace: shop.pi, name: "Claude", input, by };
		return (await makeThing(await ctx.get(Things, {}), LimitedProvider, args, ctx)).thing as ProviderId;
	});
	model = { provider, model: ids.model("claude-sonnet-4-6"), thinking: "off" };
	await asOwner(
		(chief, ctx) =>
			chief.setRules(
				{ chiefModel: model, threads: 6, models: { lead: model, worker: model, reviewer: model } },
				ctx,
			),
		shop.pi,
	);
	// Marked, as a conversation on this model with no mark answers that its allowance is spent.
	reader = (await asOwner((chief, ctx) => chief.tell({ text: RESTS }, ctx))).session;
});
afterEach(async () => {
	delete process.env[DESK_RUNS];
	await shop?.close();
	usage?.restore();
	if (base !== undefined) rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const asServer = <T>(run: (ctx: Call) => Promise<T>) => shop.page.server.host.root(run, context);
const asOwner = <T>(run: (chief: Held, ctx: Call) => Promise<T>, at: WorkspaceId = shop.shop) =>
	shop.page.server.host.root(async (ctx) => run((await nearest(at, ctx)).held, ctx), context, {
		principal: shop.page.as,
	});
async function nearest(workspace: WorkspaceId, ctx: Call) {
	const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "" });
	const { rows } = await until(things.list, (now) => now.rows.length > 0, within("Chief", ctx));
	const thing = idOf(ChiefKind, rows.at(-1)!)!;
	return { thing, held: withTicks(await ctx.get(ChiefKind.contract, { workspace, thing }), "edit")! };
}
type Held = Awaited<ReturnType<typeof nearest>>["held"];

const session = (name: string): Promise<SessionId> =>
	asServer(async (ctx) => {
		const by = { kind: "person", person: shop.page.as.person } as const;
		const made = { workspace: shop.shop, name, input: { model }, by };
		return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, made, ctx)).workspace);
	});
const agentOf = async (of: SessionId, ctx: Call) => {
	const things = await ctx.get(ThingsList, { workspace: of, kind: AgentKind.name, from: "" });
	const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the agent", ctx));
	return ctx.get(AgentKind.contract, { workspace: of, thing: idOf(AgentKind, rows[0]!)! });
};
/** What `code` returned as the agent of session `of`. */
async function run<T>(of: SessionId, code: string): Promise<T> {
	const mark = `run-${uuidv7()}`;
	const whole = `const value = await (async () => { ${code} })(); return { mark: "${mark}", value };`;
	const client = await shop.page.server.client(shop.page.as, context);
	const line = await client.root(async (ctx) => {
		const main = (await until((await agentOf(of, ctx)).main, (key) => key !== null, within("the main one", ctx)))!;
		const held = withTicks(await ctx.get(AgentConversation, { session: of, conversation: main }), "read", "send")!;
		await held.submit({ parts: [scripted({ code: whole })], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const answer = (view: unknown) =>
			((view as ConversationView | null)?.entries ?? [])
				.flatMap(({ model: said }) => said ?? [])
				.filter(({ role }) => role === "toolResult")
				.map((message) => (message as { content: { text?: string }[] }).content.map(({ text }) => text).join(""))
				.find((text) => text.includes(mark));
		return answer(
			await until(held.view, (view) => answer(view) !== undefined, within(`the answer of ${code}`, ctx)),
		)!;
	}, context);
	return (JSON.parse(line.slice(line.indexOf("{"))) as { value: T }).value;
}
/** A plain `sleep` is refused as a poll. */
const slow = (seconds: number) =>
	scripted({ code: `return tools.bash({ command: "timeout ${seconds} tail -f /dev/null" });` });

/** It looks once and says so, without a report. */
const RESTS = scripted({ code: "return 1;" });

const add = (title: string, goal: string, more: { dependsOn?: string } = {}) =>
	asOwner(
		async (chief, ctx) =>
			(
				await chief.add(
					{
						tickets: [
							{ title, goal: `${title}, and say what came of it.\n${goal}`, model, useWorktree: false, ...more },
						],
					},
					ctx,
				)
			)[0]!,
	);
const ticketWhen = (id: string, what: string, done: (ticket: Ticket) => boolean) =>
	asOwner(async (chief, ctx) => {
		const board = await until(
			chief.project,
			({ tasks }) => tasks[id] !== undefined && done(tasks[id]),
			within(what, ctx),
		);
		return board.tasks[id]!;
	});

async function openPage(): Promise<void> {
	const { thing } = await shop.page.server.host.root((ctx) => nearest(shop.shop, ctx), context, {
		principal: shop.page.as,
	});
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/t/${thing}?app=pi.coding.app`);
}

/** Once ticket `id` is `kind`: the words of its row and of its open part, and what `overview` gives an agent then. */
async function seen(id: string, kind: Condition["kind"], words: string): Promise<Condition> {
	const { browser } = shop.page;
	const row = `[data-chief-page] [data-chief-ticket="${id}"]`;
	await browser.wait(`document.querySelector(${js(row)}) !== null`);
	if (await browser.evaluate(`document.querySelector(${js(row)}).dataset.open === undefined`))
		await browser.click(`${row} [data-chief-unfold]`);
	const line = `${row} [data-chief-condition="${kind}"]`;
	await browser.wait(`document.querySelector(${js(line)})?.innerText.includes(${js(words)})`);
	const code = `const { tickets: [ticket] } = await tools.gdezan.chief.board.overview({ taskId: ${js(id)} }); return ticket.condition;`;
	const told = await run<Condition>(reader, code);
	assert.equal(told.kind, kind, "the tool gives what the page shows");
	return told;
}
const shot = (name: string) => shop.page.browser.screenshot(join(SHOTS, `chief-condition-${name}.png`));

it("tells a stall from a long command, and a ticket that waits on another", { skip: BROWSER_SKIP }, async () => {
	const works = await add("Run the long import", slow(50));
	const stalls = await add("Export the notes", RESTS);
	const waits = await add("Publish the export", slow(50), { dependsOn: stalls.id });
	await openPage();
	assert.deepEqual(await seen(waits.id, "waiting", "Waits on: Export the notes"), {
		kind: "waiting",
		on: "tickets",
		tickets: [{ id: stalls.id, title: "Export the notes" }],
		cancelled: false,
	});
	await shot("dependency");
	assert.deepEqual(await seen(stalls.id, "stalled", "stopped without a report"), { kind: "stalled", why: "silent" });
	await shot("stalled");

	// Once both change the same thing, it rests because it has to.
	const claims = (id: string, names: string[] | null) =>
		asOwner((chief, ctx) => chief.setTicket({ taskId: id, claims: names }, ctx));
	await claims(works.id, ["Notes: stored format"]);
	await claims(stalls.id, ["Notes: stored format"]);
	assert.deepEqual(await seen(stalls.id, "waiting", "Waits on: Run the long import"), {
		kind: "waiting",
		on: "tickets",
		tickets: [{ id: works.id, title: "Run the long import" }],
		cancelled: false,
	});
	await shot("claim");
	await claims(works.id, null);
	await ticketWhen(stalls.id, "its turn", ({ condition }) => condition?.kind !== "waiting");
	const { stalledNudges, createdAt } = await ticketWhen(works.id, "the long command", () => true);
	assert.deepEqual(await seen(works.id, "active", "At work"), { kind: "active" });
	assert.ok(Date.now() - createdAt > 2 * STALL_MS, "it ran for longer than a stall takes");
	assert.equal(stalledNudges, 0);

	await asOwner((chief, ctx) => chief.sendToChild({ taskId: stalls.id, text: slow(20) }, ctx));
	assert.deepEqual(await seen(stalls.id, "active", "At work"), { kind: "active" });
	await asOwner((chief, ctx) => chief.resolve({ taskId: stalls.id, reason: "Not needed." }, ctx));
	assert.deepEqual(await seen(waits.id, "active", "At work"), { kind: "active" });
});

it(
	"names the resource and machine a thread and a subagent queue for, until their turn",
	{ skip: BROWSER_SKIP },
	async () => {
		const reserve =
			'return tools.gdezan.resources.machines.reserve({ resources: ["gpu"], minutes: 5, why: "Model" });';
		const holder = await session("Holder");
		assert.equal((await run<{ state: string }>(holder, reserve)).state, "held");
		const queued = await add("Train the model", scripted({ code: reserve }));
		await openPage();
		const told = await seen(queued.id, "queued", "Queued for gpu on");
		assert.ok(told.kind === "queued" && told.for === "resource");
		assert.deepEqual(told.resources, ["gpu"]);
		assert.ok(told.machine.name.length > 0);
		await sleep(3 * STALL_MS, context);
		const { stalledNudges } = await ticketWhen(queued.id, "the queue", () => true);
		assert.equal(stalledNudges, 0, "one in a queue is not reminded");
		await shot("queued");

		const lead = await session("Lead");
		const task = scripted({ code: reserve });
		await run(lead, `return tools.pi__subagents__tools__spawn({ name: "worker-train", task: ${js(task)} });`);
		const status = "return (await tools.gdezan.orchestrate.mode.status({})).conditions;";
		const workersOf = (now: SessionNow | null) => now?.workers.map(({ name, condition }) => [name, condition.kind]);
		const statusWhen = async (done: (now: SessionNow | null) => boolean) => {
			for (;;) {
				const now = await run<SessionNow | null>(lead, status);
				if (done(now)) return now;
				await sleep(200, within("the subagent's condition", context));
			}
		};
		const held = await statusWhen((now) => now?.workers[0]?.condition.kind === "queued");
		assert.deepEqual(workersOf(held), [["worker-train", "queued"]]);
		const { browser } = shop.page;
		await shop.page.open(`/w/${shop.pi}/${shop.shop}/${lead}?app=pi.coding.app`);
		await browser.wait(`document.querySelector("[data-subagents-pill]")?.innerText.includes("1 waiting")`);
		await browser.click("[data-subagents-pill]");
		const isQueued = `document.querySelector("[data-subagents-list]")?.innerText.includes("Queued for gpu on") === true`;
		await browser.wait(isQueued);
		await browser.settled("[data-subagents-list]");
		await shot("subagent-queued");

		await asOwner((chief, ctx) => chief.cancel({ taskId: queued.id }, ctx));
		await run(holder, "return tools.gdezan.resources.machines.release({});");
		await statusWhen((now) => now !== null && !now.workers.some(({ condition }) => condition.kind === "queued"));
		await browser.wait(`!(${isQueued})`);
	},
);

it("keeps the place of a thread that queues for a machine beside a repair", { skip: BROWSER_SKIP }, async () => {
	const reserve = 'return tools.gdezan.resources.machines.reserve({ resources: ["gpu"], minutes: 5, why: "Model" });';
	const holder = await session("Holder");
	await run(holder, reserve);
	const claim = `const { ticket } = await tools.gdezan.chief.board.status({});
		return tools.gdezan.chief.board.claim_failure({ taskId: ticket.taskId, command: "npm test", test: "tides", error: "none", base: "${"a".repeat(40)}" });`;
	const repairs = await add("Repair the tides", scripted({ code: claim }));
	await ticketWhen(repairs.id, "its rest", ({ condition }) => condition?.kind === "unknown");
	const trains = await add("Train the model", scripted({ code: `await (async () => { ${reserve} })(); ${claim}` }));
	await ticketWhen(trains.id, "the queue", ({ condition }) => condition?.kind === "queued");
	await sleep(2_000, context);
	const queued = await ticketWhen(trains.id, "the queue", ({ condition }) => condition?.kind === "queued");
	assert.deepEqual([queued.execution, queued.restsForRepair], ["idle", undefined]);
	await run(holder, "return tools.gdezan.resources.machines.release({});");
	await ticketWhen(trains.id, "the repair alone", ({ restsForRepair }) => restsForRepair === true);
});

it("names a machine that can't be reached, until it answers again", { skip: BROWSER_SKIP }, async () => {
	const ticket = await add("Read the tide stations", RESTS);
	const { childSession } = await ticketWhen(ticket.id, "its rest", (now) => now.condition?.kind === "unknown");
	await asServer(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: shop.pi, kind: Desk.name, from: "" });
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the desk", ctx));
		const agent = withTicks(await agentOf(childSession!, ctx), "configure")!;
		const location = { machine: rows[0]!.thing as MachineId, folder: ids.folder(shop.deskFolder) };
		await agent.moveLocation({ location }, ctx);
	});
	await asOwner((chief, ctx) => chief.sendToChild({ taskId: ticket.id, text: slow(50) }, ctx));
	await openPage();
	assert.deepEqual(await seen(ticket.id, "active", "At work"), { kind: "active" });
	await shop.deskOff();
	const told = await seen(ticket.id, "offline", `Waits for ${DESK}, which can't be reached`);
	assert.ok(told.kind === "offline" && told.machine.name === DESK);
	await shot("offline");
	delete process.env[DESK_OFF];
	assert.deepEqual(await seen(ticket.id, "active", "At work"), { kind: "active" });
});

const deskOf = (ctx: Call) =>
	ctx.get(ThingsList, { workspace: shop.pi, kind: Desk.name, from: "" }).then(async (things) => {
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the desk", ctx));
		return rows[0]!.thing as MachineId;
	});
const nudgesOf = async (id: string) => (await ticketWhen(id, "the ticket", () => true)).stalledNudges;
const isOf =
	(of: string) =>
	({ condition }: Ticket) =>
		condition?.kind === "unknown" && condition.of === of;
/** Longer than a stall takes, twice over. */
const pastStall = () => sleep(5 * STALL_MS, context);
const STALLED: Condition = { kind: "stalled", why: "silent" };

it("reminds nobody before anything was read, however long that takes", { skip: BROWSER_SKIP }, async () => {
	taken.silent = true;
	const ticket = await add("Export the notes", RESTS);
	await ticketWhen(
		ticket.id,
		"its rest",
		({ execution, childSession }) => childSession !== null && execution === "idle",
	);
	await sleep(32_000, context);
	assert.equal(await nudgesOf(ticket.id), 0);
	const { condition } = await ticketWhen(ticket.id, "the ticket", () => true);
	assert.deepEqual(condition, { kind: "unknown", of: "worker" });
	taken.silent = false;
	assert.deepEqual(
		(await ticketWhen(ticket.id, "the stall", (now) => now.condition?.kind === "stalled")).condition,
		STALLED,
	);
});

it("takes no lost evidence for a stall, and finds a real one once it is back", { skip: BROWSER_SKIP }, async () => {
	taken.reservations!(null);
	const ticket = await add("Export the notes", RESTS);
	await openPage();
	const unread = "the machine reservations can't be read";
	assert.deepEqual(await seen(ticket.id, "unknown", unread), { kind: "unknown", of: "queue" });
	await pastStall();
	assert.equal(await nudgesOf(ticket.id), 0);

	const { childSession } = await ticketWhen(ticket.id, "the ticket", () => true);
	taken.lost!.get(childSession!)!();
	taken.reservations!([]);
	assert.deepEqual(await seen(ticket.id, "unknown", "its session can't be read"), { kind: "unknown", of: "worker" });
	await pastStall();
	assert.equal(await nudgesOf(ticket.id), 0);

	const back = Date.now();
	taken.found!.get(childSession!)!();
	await ticketWhen(ticket.id, "the reminder", ({ stalledNudges }) => stalledNudges === 1);
	assert.ok(Date.now() - back >= STALL_MS, "it has the usual time once everything can be read");
	assert.deepEqual(await seen(ticket.id, "stalled", "stopped without a report"), STALLED);
});

it("starts the time of a rest anew once its thread was out of sight", { skip: BROWSER_SKIP }, async () => {
	taken.reservations!(null);
	const ticket = await add("Export the notes", RESTS);
	const { childSession } = await ticketWhen(ticket.id, "its rest", isOf("queue"));
	taken.reservations!([]);
	await ticketWhen(ticket.id, "a rest that nothing explains", isOf("report"));
	await sleep(STALL_MS / 4, context);
	taken.lost!.get(childSession!)!();
	await ticketWhen(ticket.id, "the loss", isOf("worker"));
	assert.equal(await nudgesOf(ticket.id), 0, "it was lost before its first reminder");
	await pastStall();
	assert.equal(await nudgesOf(ticket.id), 0);

	const back = Date.now();
	taken.found!.get(childSession!)!();
	await ticketWhen(ticket.id, "the reminder", ({ stalledNudges }) => stalledNudges === 1);
	assert.ok(Date.now() - back >= STALL_MS, "what passed before and during the loss does not count");
	assert.deepEqual(
		(await ticketWhen(ticket.id, "the stall", (now) => now.condition?.kind === "stalled")).condition,
		STALLED,
	);
});

it(
	"names the machine a thread queues for once that is out, though its own is there",
	{ skip: BROWSER_SKIP },
	async () => {
		const desk = await asServer(deskOf);
		const reserve = `return tools.gdezan.resources.machines.reserve({ resources: ["gpu"], minutes: 5, why: "Model", machine: ${js(desk)} });`;
		const holder = await session("Holder");
		assert.equal((await run<{ state: string }>(holder, reserve)).state, "held");
		const ticket = await add("Train the model", scripted({ code: reserve }));
		await openPage();
		await seen(ticket.id, "queued", `Queued for gpu on ${DESK}`);
		await shop.deskOff();
		const told = await seen(ticket.id, "offline", `Waits for ${DESK}, which can't be reached`);
		assert.ok(told.kind === "offline" && told.machine.id === desk);
		await pastStall();
		assert.equal(await nudgesOf(ticket.id), 0);
		delete process.env[DESK_OFF];
		await seen(ticket.id, "queued", `Queued for gpu on ${DESK}`);
		assert.equal(await nudgesOf(ticket.id), 0);
		await run(holder, "return tools.gdezan.resources.machines.release({});");
		assert.deepEqual(await seen(ticket.id, "stalled", "stopped without a report"), STALLED);
	},
);

it("says that a thread whose turn came waits for its provider, not for a place", { skip: BROWSER_SKIP }, async () => {
	const first = await add("Run the long import", slow(50));
	const next = await add("Export the notes", RESTS);
	await openPage();
	const { childSession } = await ticketWhen(
		next.id,
		"its rest",
		({ execution, childSession }) => childSession !== null && execution === "idle",
	);
	const claims = { claims: ["Notes: stored format"] };
	await asOwner((chief, ctx) => chief.setTicket({ taskId: first.id, ...claims }, ctx));
	await asOwner((chief, ctx) => chief.setTicket({ taskId: next.id, ...claims }, ctx));
	await seen(next.id, "waiting", "Waits on: Run the long import");
	await hitLimit(shop.page.server, model.provider, 20_000, context);
	await asOwner((chief, ctx) => chief.resolve({ taskId: first.id, reason: "Not needed." }, ctx));
	const told = await seen(next.id, "waiting", "Waits for Claude until");
	assert.ok(told.kind === "waiting" && told.on === "provider" && told.name === "Claude" && told.until > Date.now());
	assert.equal(await nudgesOf(next.id), 0);
	await shot("cooling");
	const { browser } = shop.page;
	const thread = `[data-coding-sidebar] [data-gd-session="${childSession}"][data-gd-thread]`;
	const tip = `document.querySelector("[data-coding-tip]")?.innerText ?? ""`;
	await hover(browser, thread);
	await browser.wait(`(${tip}).startsWith("Waits for Claude until")`);
	await browser.settled("[data-coding-tip]");
	await shot("cooling-sidebar");
	const { tickets } = await run<{ tickets: Ticket[] }>(
		reader,
		`return tools.gdezan.chief.board.overview({ taskId: ${js(next.id)} });`,
	);
	// Its tool is Chief's own, over the same method.
	const inspected = await asOwner((chief, ctx) => chief.inspectThread({ taskId: next.id }, ctx));
	for (const { activityLine, condition } of [...tickets, inspected]) {
		assert.equal(activityLine, undefined);
		assert.ok(condition?.kind === "waiting" && condition.on === "provider");
	}
	const after = await ticketWhen(next.id, "its turn", ({ resumes }) => resumes === undefined);
	assert.ok(Date.now() >= told.until);
	assert.notEqual(after.condition?.kind, "waiting");
	await browser.wait(`(${tip}) !== "" && !(${tip}).includes("Waits for")`);
	await shot("cooling-sidebar-after");
});

it("shows a thread's waiting helper before the many that are done", { skip: BROWSER_SKIP }, async () => {
	const reserve = 'return tools.gdezan.resources.machines.reserve({ resources: ["gpu"], minutes: 5, why: "Model" });';
	const holder = await session("Holder");
	await run(holder, reserve);
	const code = `
		for (let at = 0; at < 13; at++)
			await tools.pi__subagents__tools__spawn({ name: "look-" + at, task: ${js(RESTS)} });
		return tools.pi__subagents__tools__spawn({ name: "train", task: ${js(scripted({ code: reserve }))} });`;
	const ticket = await add("Train the model", scripted({ code }));
	const looks = async (done: (subagents: Awaited<ReturnType<Held["inspectThread"]>>["subagents"]) => boolean) => {
		for (;;) {
			const { subagents } = await asOwner((chief, ctx) => chief.inspectThread({ taskId: ticket.id }, ctx));
			if (done(subagents)) return subagents;
			await sleep(300, within("the helpers", context));
		}
	};
	const isQueued = ({ condition }: { readonly condition?: Condition }) => condition?.kind === "queued";
	const shown = await looks((all) => all.some(isQueued) && all.every(({ state }) => state === "idle"));
	assert.equal(shown.length, 12);
	assert.equal(shown[0]!.name, "train");
	await run(holder, "return tools.gdezan.resources.machines.release({});");
	assert.equal((await looks((all) => all.length === 12 && !all.some(isQueued))).length, 12);
});

it("gives a helper's nearest reason on the page and to its agent alike", { skip: BROWSER_SKIP }, async () => {
	const limited = await limitedProvider(shop.page.server, context);
	await hitLimit(shop.page.server, limited, 3_600_000, context);
	const lead = await session("Lead");
	await asServer(async (ctx) => {
		const location = { machine: await deskOf(ctx), folder: ids.folder(shop.deskFolder) };
		await withTicks(await agentOf(lead, ctx), "configure")!.moveLocation({ location }, ctx);
	});
	const cooled = { ...model, provider: limited };
	// A question is no script's call, so this one's model makes it itself.
	const asks = callAnswer("ask_user_question", {
		context: "There are two.",
		questions: [{ question: "Which tide?" }],
	});
	const made = { workspace: shop.pi, by: shop.page.as, name: "Asker", script: [asks, "Noted."] };
	const asker = {
		provider: await testModelProvider(shop.page.server, made, context),
		model: ids.model("faux-1"),
		thinking: "off",
	};
	await run(
		lead,
		`await tools.pi__subagents__tools__spawn({ name: "tide-question", task: "Ask.", model: ${js(asker)} });
		await tools.gdezan.orchestrate.mode.configure({ mode: "team", models: { reviewer: ${js(cooled)} } });
		return tools.pi__subagents__tools__spawn({ name: "reviewer-tides", task: "Read them." });`,
	);
	const code = "return (await tools.gdezan.orchestrate.mode.status({})).conditions;";
	const toldWhen = async (name: string, is: (condition: Condition | undefined) => boolean) => {
		for (;;) {
			const now = await run<SessionNow | null>(lead, code);
			if (now !== null && is(now.workers.find((each) => each.name === name)?.condition)) return;
			await sleep(200, within(`the reason of ${name}`, context));
		}
	};
	const { browser } = shop.page;
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/${lead}?app=pi.coding.app`);
	const list = (words: string) =>
		browser.wait(`document.querySelector("[data-subagents-list]")?.innerText.includes(${js(words)})`);
	const button = "[data-coding-session] [data-orchestrate]";
	await toldWhen("tide-question", (now) => now?.kind === "waiting" && now.on === "person");
	await toldWhen("reviewer-tides", (now) => now?.kind === "waiting" && now.on === "provider");
	await browser.wait(`document.querySelector('${button}')?.title.includes("0 subagents working, 2 waiting")`);
	await browser.click(button);
	const agent = (name: string) =>
		`document.querySelector('[data-orchestrate-panel] [data-orchestrate-agent="${name}"]')`;
	await browser.wait(`${agent("tide-question")}?.innerText.includes("Waits for you")`);
	await browser.wait(`${agent("reviewer-tides")}?.innerText.includes("Waits for Claude until")`);
	await browser.settled("[data-orchestrate-panel]");
	await shot("helpers");

	await shop.deskOff();
	const offline = `Waits for ${DESK}, which can't be reached`;
	await toldWhen("reviewer-tides", (now) => now?.kind === "offline");
	await browser.wait(`${agent("reviewer-tides")}?.innerText.includes(${js(offline)})`);
	await shot("helpers-offline");
	await browser.escape();
	await browser.click("[data-subagents-pill]");
	await list(offline);
	delete process.env[DESK_OFF];
	await toldWhen("reviewer-tides", (now) => now?.kind === "waiting" && now.on === "provider");
	await list("Waiting for reset");
	await run(lead, 'return tools.pi__subagents__tools__stop({ name: "tide-question" });');
	await toldWhen("tide-question", (now) => now === undefined);
});
