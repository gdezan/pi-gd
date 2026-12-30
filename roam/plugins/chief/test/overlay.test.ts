// Chief's run of a ticket inside the standalone Tickets drawer, in an untidy project on a real server.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, ids, SHOTS, testModelProvider, within } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached } from "../../../test/pointer.ts";
import { openShop, type Shop } from "../../../test/shop.ts";
import { TrackerKind } from "../../tickets/contract.ts";
import { type Board, ChiefKind, type Ticket } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [
	PLUGIN,
	...["tickets", "orchestrate", "gd-ui", "subagent-threads", "gd-git", "text-generator"].map((name) =>
		join(PLUGIN, "..", name),
	),
];
const js = JSON.stringify;
const TITLE = "Keep readings while offline";
const ELSEWHERE = "Explore station map clustering";

type Call = Ctx<PiRoamPrincipal>;

let shop: Shop;
afterEach(() => shop?.close());

const waits = (expression: string) => shop.page.browser.wait(expression);
const shows = (selector: string) => waits(`document.querySelector(${js(selector)}) !== null`);
const gone = (selector: string) => waits(`document.querySelector(${js(selector)}) === null`);
const says = (selector: string, words: string) =>
	waits(`document.querySelector(${js(selector)})?.innerText.includes(${js(words)})`);
const still = () =>
	waits(
		"document.getAnimations().every((each) => each.playState !== 'running' || each.effect.getTiming().iterations === Infinity)",
	);
async function click(selector: string): Promise<void> {
	await shows(selector);
	await still();
	await shop.page.browser.evaluate(`document.querySelector(${js(selector)}).scrollIntoView({ block: "center" })`);
	await shop.page.browser.click(selector);
}
async function shot(name: string): Promise<void> {
	await still();
	await shop.page.browser.screenshot(join(SHOTS, `chief-overlay-${name}.png`));
}

async function nearest(workspace: WorkspaceId, ctx: Call) {
	const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "" });
	const { rows } = await until(things.list, (now) => now.rows.length > 0, within("Chief", ctx));
	return withTicks(await ctx.get(ChiefKind.contract, { workspace, thing: idOf(ChiefKind, rows.at(-1)!)! }), "edit")!;
}
type Held = Awaited<ReturnType<typeof nearest>>;
const asOwner = <T>(run: (chief: Held, ctx: Call) => Promise<T>, at: WorkspaceId = shop.shop) =>
	shop.page.server.host.root(async (ctx) => run(await nearest(at, ctx), ctx), context, { principal: shop.page.as });
const asSession = <T>(session: SessionId, run: (chief: Held, ctx: Call) => Promise<T>) =>
	shop.page.server.host.root(async (ctx) => run(await nearest(session, ctx), ctx), context, {
		principal: { kind: "worker", session },
	});
const report = (ticket: Ticket, said: Omit<Parameters<Held["report"]>[0], "taskId" | "attemptId">) =>
	asSession(ticket.childSession!, (chief, ctx) =>
		chief.report({ taskId: ticket.id, attemptId: ticket.attempts.at(-1)!.id, ...said }, ctx),
	);
const boardWhen = (test: (board: Board) => boolean) =>
	asOwner(async (chief, ctx) => (await until(chief.project, test, within("the board", ctx)))!);

async function tracker(ctx: Call) {
	const things = await ctx.get(ThingsList, { workspace: shop.shop, kind: TrackerKind.name, from: "" });
	const { rows } = await until(things.list, ({ rows }) => rows.at(-1)?.from === null, within("tracker", ctx));
	const thing = idOf(TrackerKind, rows.at(-1)!)!;
	const held = await ctx.get(TrackerKind.contract, { workspace: shop.shop, thing });
	return { thing, held: withTicks(held, "edit")! };
}
const asTracker = <T>(run: (held: Awaited<ReturnType<typeof tracker>>, ctx: Call) => Promise<T>) =>
	shop.page.server.host.root(async (ctx) => run(await tracker(ctx), ctx), context, { principal: shop.page.as });

const git = (cwd: string, ...args: readonly string[]) =>
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

/** Commits as the ticket's thread, reports that, and passes it as Chief. */
async function finish({ id }: Ticket): Promise<void> {
	const working = (await boardWhen((now) => now.tasks[id]!.workState === "working")).tasks[id]!;
	const folder = working.worktreePath!;
	writeFileSync(join(folder, "offline.ts"), "kept\n");
	git(folder, "add", ".");
	git(folder, "commit", "-qm", "Keep readings");
	const commit = git(folder, "rev-parse", "HEAD");
	await report(working, {
		status: "done",
		outcome: "Readings stay available offline for seven days.",
		notVerified: "Not tried on a slow connection.",
		commit,
		checks: [{ command: "npm test", result: "passed" }],
	});
	const { tasks, chief } = await boardWhen((now) => now.tasks[id]!.mergeCheck !== undefined);
	const revision = tasks[id]!.latestReport!.revision ?? null;
	await asSession(chief.session!, (held, ctx) => held.review({ taskId: id, revision, commit, pass: true }, ctx));
}

it("starts, tells, answers, accepts and takes back from the Tickets drawer", { skip: BROWSER_SKIP }, async () => {
	shop = await openShop(PLUGINS, DESKTOP);
	const { browser } = shop.page;
	// What is merged is pushed to the branch the shop's origin has checked out.
	git(git(shop.folder, "remote", "get-url", "origin"), "config", "receive.denyCurrentBranch", "ignore");
	const model = {
		provider: await testModelProvider(
			shop.page.server,
			{ workspace: shop.pi, by: shop.page.as, name: "Quiet", script: Array(20).fill("Fine.") },
			context,
		),
		model: ids.model("faux-1"),
		thinking: "off" as const,
	};
	await asOwner(
		(shared, ctx) =>
			shared.setRules({ chiefModel: model, models: { lead: model, worker: model, reviewer: model } }, ctx),
		shop.pi,
	);
	const { thing: chiefThing } = await asOwner((chief, ctx) => chief.open({}, ctx));
	await asOwner(async (chief, ctx) => {
		await chief.setRules({ start: "hand" }, ctx);
		await chief.add(
			{ tickets: [{ title: TITLE, goal: `${TITLE}, for every station.`, useWorktree: true, slot: "worker" }] },
			ctx,
		);
	});
	const { id } = Object.values((await boardWhen((now) => Object.keys(now.tasks).length === 1)).tasks)[0]!;
	const thing = await asTracker(async ({ thing, held }, ctx) => {
		await until(held.board, (now) => now.tickets[id] !== undefined, within("the ticket", ctx));
		await held.create({ tickets: [{ title: ELSEWHERE, goal: ELSEWHERE, status: "backlog" }] }, ctx);
		return thing;
	});
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/t/${chiefThing}?app=pi.coding.app`);
	const backlog = '[data-chief-side] [data-tickets-group="backlog"]';
	await says(backlog, ELSEWHERE);
	await assertButtonsReached(browser, backlog, ["button[aria-expanded]", "[data-ticket-row]"]);
	await click(`${backlog} [data-ticket-row]`);
	await says("[data-tickets-detail-title]", ELSEWHERE);
	await shot("embedded-ticket");
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/t/${thing}?app=pi.coding.app`);

	const card = `[data-ticket-card="${id}"]`;
	const drawer = `[data-chief-overlay-detail="${id}"]`;
	await click(card);
	await click(`${drawer} [data-chief-start="${id}"]`);
	const started = (await boardWhen((now) => now.tasks[id]!.childSession !== null)).tasks[id]!;

	await shows(`${drawer} [data-chief-message]`);
	await assertButtonsReached(browser, drawer, ["[data-chief-send]", "[data-chief-open]", "[data-chief-cancel]"]);
	await browser.type(`${drawer} [data-chief-message]`, "Keep seven days of them.");
	await click(`${drawer} [data-chief-send]`);
	await boardWhen((now) =>
		(now.tasks[id]!.history ?? []).some(({ kind, said }) => kind === "told" && said === "Keep seven days of them."),
	);
	await shot("1-working-dark");

	await report(started, {
		status: "needs_decision",
		outcome: "Two stores fit.",
		question: "Which store should keep the readings?",
		options: [{ label: "SQLite", detail: "One file" }, { label: "Plain files" }],
		recommendedOption: "SQLite",
	});
	const asked = await boardWhen((now) => now.tasks[id]!.workState === "needs_you");
	await asOwner((chief, ctx) =>
		chief.askPerson({ taskId: id, questionId: asked.tasks[id]!.questions[0]!.id, technical: false }, ctx),
	);
	await says(drawer, "Which store should keep the readings?");
	await says(card, "Needs you");
	await click("[data-tickets-drawer-close]");
	await gone("[data-tickets-drawer]");
	await shot("2-board-dark");
	await click(card);
	await shows(`${drawer} [data-chief-option="1"]`);
	await assertButtonsReached(browser, drawer, [
		'[data-chief-option="1"]',
		'[data-chief-option="2"]',
		"[data-chief-in-words]",
		"[data-chief-open]",
		"[data-chief-overlay-open]",
	]);
	await shot("2-question-dark");
	await click(`${drawer} [data-chief-option="1"]`);
	assert.equal(
		(await boardWhen((now) => now.tasks[id]!.questions[0]!.answer !== undefined)).tasks[id]!.questions[0]!.answer!
			.choice,
		"SQLite",
	);
	await shows(`${drawer} [data-chief-undo="${id}"]`);

	await finish(started);
	await shows(`${drawer} [data-chief-accept]`);
	await gone(`${drawer} [data-chief-undo="${id}"]`);
	await assertButtonsReached(browser, drawer, ["[data-chief-accept]", "[data-chief-return]", "[data-chief-open]"]);
	await shot("3-review-dark");
	await browser.colorScheme("light");
	await shot("3-review-light");
	await browser.colorScheme("dark");
	await click(`${drawer} [data-chief-accept]`);

	const receipt = `${drawer} [data-chief-shipped="${id}"]`;
	await says(receipt, "Merged");
	await says(card, "Shipped");
	await click(`${receipt} button`);
	await says('[data-chief-popup="receipt"]', "Accepted by");
	await shot("4-receipt-dark");
	await click("[data-chief-take-back]");
	await click("[data-chief-take-back-confirm] button:last-of-type");
	await boardWhen((now) => {
		const { shipped } = now.tasks[id]!;
		return shipped?.how === "merge" && shipped.takenBack !== undefined;
	});
	await says(receipt, "Taken back");

	// A ticket that Chief does not run has no section of Chief's.
	await shop.page.open(`/w/${shop.pi}/${shop.shop}/t/${thing}?app=pi.coding.app`);
	await click('[data-tickets-column="backlog"] [data-ticket-card]');
	await says("[data-tickets-detail-title]", ELSEWHERE);
	await gone("[data-chief-overlay-detail]");

	await browser.leave();
	assert.deepEqual(
		browser.errors.filter((text) => !text.startsWith("chord page: Object { kind: host")),
		[],
	);
});
