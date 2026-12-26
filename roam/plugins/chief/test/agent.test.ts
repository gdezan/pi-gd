// What Chief gives agents, called as they do: a Chief's own scripts, and the scripts of the threads it starts, each a
// real session on a model that follows a script.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import { SessionOrchestration } from "../../orchestrate/contract.ts";
import { type ChiefBoardData, ChiefKind, type ChiefTask, type ThreadSnapshot } from "../contract.ts";
import { ChiefCheckpoint, ChiefDigest, ChiefDispatch, ChiefSwitched } from "../entry.ts";
import { agentOf, presenceOf, sendTo } from "../launch.ts";
import { BOARD, PLUGINS, type World, world } from "./world.ts";

type Call = Ctx<PiRoamPrincipal>;
type Editor = Parameters<Parameters<World["person"]>[0]>[0];

let w: World;
beforeEach(async () => {
	w = await world();
});
afterEach(() => w?.close());

type Started = { readonly tasks: readonly (Pick<ChiefTask, "id" | "workState"> & { childSession: string })[] };
const js = JSON.stringify;
/** A thread's answer that runs `code`, where `task` is its own as `status` gives it. */
const runs = (code: string) =>
	callAnswer("codemode", { code: `${BOARD} const { task } = await board.status({}); ${code}` });
const reports = (report: object) =>
	runs(`return board.report({ taskId: task.taskId, attemptId: task.attemptId, ...${js(report)} });`);
const DONE = { status: "done", outcome: "Notes export as CSV.", evidence: "npm test", notVerified: "Not on Windows." };
const ASKS = {
	status: "needs_decision",
	outcome: "Two formats fit.",
	question: "Which format?",
	options: [{ label: "CSV" }, { label: "Parquet", detail: "Keeps types" }],
	recommendedOption: "CSV",
	reason: "It opens everywhere.",
	holdsUp: "The export button",
};
const launching = (title: string, more: object) =>
	`await board.launch({ tasks: [${js({ title, goal: `${title}, please.`, useWorktree: false, ...more })}] })`;
const instructed = () => w.h.sections().has("chief");
/** What a session chose of Orchestrate, once it is `done`. */
const orchestrationOf = (session: SessionId, done = (_chosen: { on: boolean }): boolean => true) =>
	w.person(async (_board, ctx) => {
		const { chosen } = withTicks(await ctx.get(SessionOrchestration, { session }), "read")!;
		return until(chosen, (now) => now !== null && done(now), within("the session's choice", ctx));
	});
const removes = (session: SessionId) =>
	w.person(async (_board, ctx) => {
		const above = withTicks(await ctx.get(Workspace, { workspace: w.project }), "move")!;
		await above.removeWorkspace({ workspace: session }, ctx);
	});
const presence = (session: SessionId | string | null) =>
	w.server.host.root((root) => presenceOf(session as SessionId, root), context);
const chiefOf = ({ chiefs }: ChiefBoardData) => chiefs[w.h.session];
/** What the Chief was told, once it was `count` times. */
async function told(count: number): Promise<readonly string[]> {
	for (;;) {
		const { kinds, inputs } = await w.heard(w.h.session);
		if (kinds.filter((kind) => kind === ChiefDigest.kind).length >= count) return inputs;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

it("switches Chief as the menu does, never beside Orchestrate, and chooses the child lead at each level", async () => {
	const lead = await w.model("Lead", ["Hello."]);
	const other = await w.model("Other", ["Hello."]);
	const off = await w.script(`return {
		status: await board.status({}),
		launch: await failed(board.launch({ tasks: [{ title: "Export notes", goal: "Do it." }] })),
		nothing: await failed(board.configure({})),
		unknown: await failed(board.configure({ childLeadModel: { provider: "none", model: "none", thinking: "off" } })),
	};`);
	assert.deepEqual(off.status, {
		on: false,
		childLeadModel: null,
		defaultChildLeadModel: null,
		globalChildLeadModel: null,
		holdUntil: null,
		heldTaskIds: [],
		task: null,
	});
	assert.match(String(off.launch), /Chief mode is off in your session/);
	assert.match(String(off.nothing), /give `on` or `childLeadModel`/);
	assert.match(String(off.unknown), /none is not offered here/);
	assert.equal(instructed(), false);

	const levels = await w.script(`
		await board.configure({ childLeadModel: ${js(other)}, for: "global" });
		const inherited = await board.status({});
		const early = await failed(board.configure({ childLeadModel: ${js(lead)}, for: "default" }));
		const own = await board.configure({ on: true, childLeadModel: ${js(other)} });
		const on = await board.configure({ childLeadModel: ${js(lead)}, for: "default" });
		return { early, inherited, own, on, reset: await board.configure({ childLeadModel: null }) };`);
	const { early, inherited, own, on, reset } = levels as Record<string, Record<string, unknown>>;
	assert.match(String(early), /this project has no Chief yet/, "Pi's default is not changed for one project");
	assert.deepEqual([own!.on, own!.childLeadModel, own!.defaultChildLeadModel], [true, other, other]);
	assert.deepEqual([inherited!.defaultChildLeadModel, inherited!.childLeadModel], [other, null]);
	assert.deepEqual(
		[on!.on, on!.childLeadModel, on!.defaultChildLeadModel, on!.globalChildLeadModel],
		[true, other, lead, other],
	);
	assert.deepEqual([reset!.on, reset!.childLeadModel], [true, null], "a model alone leaves the mode");
	assert.equal(instructed(), true, "the instructions come with the next request");
	const launched = await w.script<Started>(`return ${launching("Export notes", {})};`);
	assert.deepEqual((await w.board()).tasks[launched.tasks[0]!.id]!.model, lead);

	await w.h.restart(context);
	assert.equal((await w.script("return board.status({});")).on, true, "the mode outlives the worker");
	assert.equal(instructed(), true);

	await w.script("return tools.gdezan.orchestrate.mode.configure({ on: true });");
	await w.board((now) => chiefOf(now)?.on === false);
	await w.script("return board.configure({ on: true });");
	assert.equal(instructed(), true);
	const orchestrate = `return tools.gdezan.orchestrate.mode.status({});`;
	while ((await w.script(orchestrate)).on !== false);
	const durable = (await w.h.harness(context)).durable;
	const kinds = (await (await durable.root(context)).entries({}, 100, undefined, context)).items.map(
		({ kind }) => kind,
	);
	assert.equal(kinds.filter((kind) => kind === ChiefSwitched.kind).length, 3, "on, off and on");

	assert.equal((await w.script("return board.configure({ on: false });")).on, false);
	assert.equal(instructed(), false);
});

it("gives a project a board of its own only once Chief is used there", async () => {
	assert.equal(await w.hasBoard(), false, "a new project has none");
	const off = await w.script(`
		await board.configure({ on: false });
		return {
			memory: await failed(board.memory({ action: "save", topic: "Units", text: "Metres." })),
			pull: await failed(board.set_auto_pull({ on: false })),
			tasks: (await board.overview({})).tasks,
		};`);
	for (const refusal of [off.memory, off.pull]) assert.match(String(refusal), /this project has no Chief yet/);
	assert.deepEqual(off.tasks, []);
	await assert.rejects(
		w.person((board, ctx) =>
			board.launch({ ownerChief: w.h.session, tasks: [{ title: "Export", goal: "Do it." }] }, ctx),
		),
		/Chief is off/,
	);
	assert.equal(await w.hasBoard(), false, "nor after Chief was switched off, or refused");

	const on = await w.script<Record<string, { on: boolean }>>(
		"return { set: await board.configure({ on: true }), now: await board.status({}) };",
	);
	assert.deepEqual([on.set!.on, on.now!.on], [true, true]);
	assert.equal(await w.hasBoard(), true);
	assert.equal(chiefOf(await w.board())!.on, true);
	const pis = await w.piBoard();
	assert.deepEqual([pis.chiefs, pis.memories], [{}, []], "Pi's own keeps nothing of the project");
});

const boardGoes = async () => {
	while (await w.hasBoard()) await new Promise((resolve) => setTimeout(resolve, 50));
};

it("removes the project's board where Chief goes off before anything was on it, and makes it again", async () => {
	const lead = await w.model("Lead", [reports(DONE), "Reported."]);
	const off = await w.script(`
		await board.configure({ on: true, childLeadModel: ${js(lead)} });
		return board.configure({ on: false });`);
	assert.deepEqual([off.on, off.childLeadModel], [false, lead], "the session keeps its choice");
	await boardGoes();
	assert.equal(instructed(), false);
	const { tasks } = await w.script<Started>(
		`await board.configure({ on: true }); return ${launching("Export notes", {})};`,
	);
	assert.deepEqual((await w.board()).tasks[tasks[0]!.id]!.model, lead);
	assert.match((await told(1))[0]!, /Ready for review: "Export notes"/, "the new board is followed too");
	const kinds = async () => {
		const { durable } = await w.h.harness(context);
		const { items } = await (await durable.root(context)).entries({}, 100, undefined, context);
		return items.flatMap(({ kind, data }) => (kind === ChiefSwitched.kind ? [(data as { on: boolean }).on] : []));
	};
	assert.equal((await kinds()).at(-1), true);
	await w.script("return board.configure({ on: false });");
	assert.equal(await w.hasBoard(), true, "one with a task stays");
});

it("removes the empty boards of an earlier version when the server starts, and no other", async () => {
	let server = await testServer({ plugins: PLUGINS }, context);
	try {
		const by = { kind: "person", person: (await owner(server, context)).person } as const;
		const act: Record<string, ((board: Editor, session: SessionId, ctx: Call) => Promise<unknown>) | undefined> = {
			empty: undefined,
			chief: (board, session, ctx) => board.setMode({ session, on: true }, ctx),
			task: (board, ownerChief, ctx) =>
				board.queue({ ownerChief, tasks: [{ title: "Export", goal: "Do it." }] }, ctx),
			decision: (board, _session, ctx) => board.recordDecision({ question: "Where?", choice: "JSON" }, ctx),
			memory: (board, _session, ctx) => board.saveMemory({ topic: "Units", text: "Metres." }, ctx),
			document: (board, _session, ctx) => board.attachDoc({ thingId: "plan", title: "Plan" }, ctx),
			pull: (board, _session, ctx) => board.setAutoPull({ on: false }, ctx),
			lead: (board, _session, ctx) =>
				board.setDefaultChildLead(
					{ model: { provider: "none" as never, model: ids.model("none"), thinking: "off" } },
					ctx,
				),
		};
		const made = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const boards: Record<string, WorkspaceId> = {};
			for (const [name, change] of Object.entries(act)) {
				const args = { workspace: pi, name, input: { folder: ids.folder(tmpdir()) }, by };
				const { workspace } = await makeWorkspace(things, Project, args, ctx);
				const { thing } = await makeThing(things, ChiefKind, { workspace, name: "Chief", input: {}, by }, ctx);
				const inIt = { workspace, name: "Session", input: {}, by };
				const session = sessionOf((await makeWorkspace(things, SessionWorkspace, inIt, ctx)).workspace);
				const board = withTicks(await ctx.get(ChiefKind.contract, { workspace, thing }), "edit")!;
				await change?.(board, session, ctx);
				boards[name] = workspace;
			}
			boards.pi = pi;
			return boards;
		}, context);
		const left = () =>
			server.host.root(async (ctx) => {
				const names: string[] = [];
				for (const [name, workspace] of Object.entries(made)) {
					const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "here" });
					if ((await until(things.list, () => true, ctx)).rows.some(({ from }) => from === null)) names.push(name);
				}
				return names;
			}, context);
		assert.deepEqual(await left(), Object.keys(made));
		server = await server.restart(context);
		while ((await left()).includes("empty")) await new Promise((resolve) => setTimeout(resolve, 50));
		assert.deepEqual(
			await left(),
			Object.keys(made).filter((name) => name !== "empty"),
		);
	} finally {
		await server.close(context);
	}
});

it("makes the project's board for a queued task too", async () => {
	const { tasks } = await w.script<Started>(
		'return board.queue({ tasks: [{ title: "Export notes", goal: "Do it." }] });',
	);
	assert.equal((await w.board()).tasks[tasks[0]!.id]!.workState, "queued");
	assert.deepEqual((await w.piBoard()).tasks, {});
});

type Queued = Pick<ChiefTask, "id" | "title" | "workState" | "queueOrder">;

it("refuses an edit or start against an older ticket revision", async () => {
	const result = await w.script(`
		const { tasks: [ticket] } = await board.queue({ tasks: [{ title: "Export", goal: "Export notes" }] });
		const taskId = ticket.id;
		const { tasks: [base] } = await board.overview({ taskId });
		const seen = { taskId, expectedRevision: base.updatedAt };
		await board.set_queue_options({ ...seen, goal: "Export as CSV" });
		return {
			edit: await failed(board.set_queue_options({ ...seen, goal: "Export as JSON" })),
			start: await failed(board.start_queued(seen)),
			task: (await board.overview({ taskId })).tasks[0],
		};`);
	assert.match(String(result.edit), /ticket changed/);
	assert.match(String(result.start), /ticket changed/);
	assert.partialDeepStrictEqual(result.task, { workState: "queued", goal: "Export as CSV" });
});

it("queues tasks by priority, reorders, changes and deletes them, and starts one once it is free", async () => {
	const model = await w.model("Quiet", ["Hello."]);
	await w.script("return board.configure({ on: true });");
	// They leave auto-pull no room.
	const atWork = ["A", "B", "C"].map((title) => ({ title, goal: "Do it.", useWorktree: false, model }));
	await w.person((board, ctx) => board.launch({ ownerChief: w.h.session, tasks: atWork }, ctx));
	const queued = await w.script<Record<string, { tasks: Queued[] } & { taskIds: string[] }>>(`
		const add = async (...tasks) => (await board.queue({ tasks: tasks.map((task) => ({ goal: "Do it.", useWorktree: false, model: ${js(model)}, ...task })) })).tasks;
		const [low] = await add({ title: "Low", priority: "low", orchestrate: true });
		const [one, high, two] = await add({ title: "One" }, { title: "High", priority: "high" }, { title: "Two", dependsOn: low.id });
		const byPriority = await board.overview({ workStates: ["queued"] });
		const unknown = await failed(add({ title: "Lost", dependsOn: "none" }));
		const cycle = [
			await failed(board.set_queue_options({ taskId: low.id, dependsOn: low.id })),
			await failed(board.set_queue_options({ taskId: low.id, dependsOn: two.id })),
		];
		const model = await failed(board.set_queue_options({ taskId: low.id, model: { provider: "none", model: "none", thinking: "off" } }));
		const reordered = await board.reorder_queue({ taskIds: [two.id, low.id] });
		const changed = await board.set_queue_options({ taskId: low.id, title: "Lower", done: "It is done.", holdQueue: true, priority: "high", orchestrate: false });
		const moved = await board.overview({ workStates: ["queued"] });
		const blocked = await failed(board.start_queued({ taskId: two.id }));
		return { byPriority, unknown, cycle, model, reordered, changed, moved, blocked, ids: { low, one, high, two } };`);
	const ids = queued.ids as unknown as Record<"low" | "one" | "high" | "two", Queued>;
	const order = (tasks: readonly Queued[]) => tasks.map(({ title, queueOrder }) => [title, queueOrder]);
	assert.partialDeepStrictEqual(queued.byPriority, { counts: { queued: 4, working: 3 }, autoPull: true });
	assert.partialDeepStrictEqual(queued.byPriority!.tasks.at(-1), { id: ids.low.id, orchestrate: true });
	assert.deepEqual(order(queued.byPriority!.tasks), [
		["High", 0],
		["One", 1],
		["Two", 2],
		["Low", 3],
	]);
	assert.match(String(queued.unknown), /no such task/);
	for (const refusal of queued.cycle as unknown as string[]) assert.match(refusal, /would wait on itself/);
	assert.match(String(queued.model), /none is not offered here/);
	assert.deepEqual(queued.reordered, { taskIds: [ids.two.id, ids.low.id, ids.high.id, ids.one.id] });
	assert.partialDeepStrictEqual(queued.changed, { title: "Lower", holdQueue: true, priority: "high" });
	assert.deepEqual(order(queued.moved!.tasks), [
		["Two", 0],
		["High", 1],
		["Lower", 2],
		["One", 3],
	]);
	assert.match(String(queued.blocked), /waits on one that is not resolved/);
	const rendered = w.h.sections().get("chief-context")!;
	assert.match(rendered, /Auto-pull is on, up to 3 threads at work\./);
	const lines = rendered.slice(rendered.indexOf("queued, in order:")).split("\n").slice(1, 5);
	for (const [at, words] of [
		new RegExp(`Two \\| yours \\| Blocked on \`${ids.low.id}\` \\(queued\\)$`),
		/High \| yours \| high priority \| Up next$/,
		/Lower \| yours \| high priority \| On hold$/,
		/One \| yours$/,
	].entries())
		assert.match(lines[at]!, words);

	const started = await w.script<Record<string, ChiefTask & { taskIds: string[] }>>(`
		const low = { taskId: ${js(ids.low.id)} };
		const started = await board.start_queued(low);
		return {
			started,
			twice: await failed(board.start_queued(low)),
			late: await failed(board.set_queue_options({ ...low, title: "Late" })),
			gone: await failed(board.delete_queued(low)),
			left: await board.delete_queued({ taskId: ${js(ids.high.id)} }),
			off: await board.set_auto_pull({ on: false }),
		};`);
	const child = started.started!.childSession!;
	assert.equal((await orchestrationOf(child))?.on, false, "a manual start honors the edited choice");
	const { inputs } = await w.heard(child);
	const freed = await w.script<Record<string, ChiefTask>>(`
		return {
			resolved: await board.resolve({ taskId: ${js(ids.low.id)}, reason: "Done by hand." }),
			free: await board.start_queued({ taskId: ${js(ids.two.id)} }),
		};`);
	assert.deepEqual([started.started!.id, started.started!.workState], [ids.low.id, "working"], "it stays one task");
	for (const refusal of [started.twice, started.late, started.gone])
		assert.match(String(refusal), /the task is not queued/);
	assert.deepEqual(started.left, { taskIds: [ids.two.id, ids.one.id] });
	assert.deepEqual(freed.free!.workState, "working");
	const { tasks, autoPull } = await w.board();
	assert.equal(autoPull, false);
	assert.equal(tasks[ids.high.id], undefined);
	const low = tasks[ids.low.id]!;
	assert.deepEqual(
		[low.model, low.orchestrate, low.attempts.length, low.pulledFromQueue],
		[model, false, 1, undefined],
	);
	assert.match(inputs[0]!, /Goal: Do it\.\n\nDone: It is done\./);
	assert.equal(tasks[ids.one.id]!.workState, "queued", "nothing is pulled while auto-pull is off");
	await dispatchedAre([ids.low.id], [ids.two.id]);
});

/** Waits until the Chief's transcript tells of these starts. */
async function dispatchedAre(...wanted: readonly (readonly string[])[]): Promise<void> {
	const { durable } = await w.h.harness(context);
	for (;;) {
		const { items } = await (await durable.root(context)).entries({}, 100, undefined, context);
		const told = items.flatMap(({ kind, data }) =>
			kind === ChiefDispatch.kind ? [(data as { taskIds: string[] }).taskIds] : [],
		);
		if (told.flat().length < wanted.flat().length) {
			await new Promise((resolve) => setTimeout(resolve, 50));
			continue;
		}
		return assert.deepEqual(told.flat().sort(), wanted.flat().sort());
	}
}

it("lets a waiting task go once what it waits on is deleted, and keeps a queued task's cancel and claim", async () => {
	const other = await w.session("Release", await w.model("Quiet", ["Hello."]));
	const theirs = await w.person(async (board, ctx) => {
		const tasks = [
			{ title: "First", goal: "Do it." },
			{ title: "Second", goal: "Do it." },
		];
		return board.queue({ ownerChief: other, tasks }, ctx);
	});
	const [first, second] = theirs.map(({ id }) => id) as [string, string];
	const { claimed, cancelled } = await w.script<Record<string, ChiefTask>>(`
		await board.set_queue_options({ taskId: ${js(second)}, dependsOn: ${js(first)} });
		await board.delete_queued({ taskId: ${js(first)} });
		return {
			claimed: await board.claim({ taskId: ${js(second)} }),
			cancelled: await board.cancel({ taskId: ${js(second)} }),
		};`);
	assert.deepEqual([claimed!.ownerChief, claimed!.workState], [w.h.session, "queued"]);
	assert.equal(claimed!.dependsOn, undefined);
	assert.equal(cancelled!.workState, "cancelled");
});

it("keeps three threads at work from the queue, passes over those on hold, and tells of one that fails", async () => {
	const doer = await w.model("Doer", [reports(DONE), "Reported."]);
	const quiet = await w.model("Quiet", ["Hello."]);
	const other = await w.session("Release", quiet);
	const [first] = (
		await w.script<Started>(`
		await board.configure({ on: true });
		await board.hold_updates({ minutes: 30 });
		return ${launching("Export notes", { model: doer })};`)
	).tasks;
	const { id } = first!;
	await w.task(id, ({ workState }) => workState === "ready");
	const { tasks } = await w.script<{ tasks: Queued[] }>(`
		const task = (title, more) => ({ title, goal: "Do it.", useWorktree: false, model: ${js(quiet)}, ...more });
		return board.queue({ tasks: [
			task("Held", { holdQueue: true, priority: "high" }),
			task("Waits", { dependsOn: ${js(id)}, model: ${js(doer)} }),
			task("Breaks", { useWorktree: true, branch: "not a branch" }),
			task("One"),
			task("Two"),
			task("Three"),
			task("Four"),
		] });`);
	assert.deepEqual(
		tasks.map(({ title, workState }) => [title, workState]),
		[
			["Held", "queued"],
			["Waits", "queued"],
			["Breaks", "launching"],
			["One", "launching"],
			["Two", "launching"],
			["Three", "queued"],
			["Four", "queued"],
		],
	);
	const [held, waits, breaks, one, two, three, four] = tasks.map((task) => task.id) as [
		string,
		string,
		string,
		string,
		string,
		string,
		string,
	];
	// A task that can't start fails by itself, and its Chief is told.
	const failed = await w.task(breaks, ({ workState }) => workState === "failed");
	assert.match(failed.latestReport!.outcome, /the branch can't be named not a branch/);
	assert.match((await told(1))[0]!, /Failed: "Breaks"/);
	for (const each of [one, two]) await w.task(each, ({ workState }) => workState === "working");

	// What waited starts once its task is accepted, and its report makes room for the next.
	await w.script(`return board.accept({ taskId: ${js(id)} });`);
	const pulled = await w.task(waits, ({ workState }) => workState === "ready");
	assert.deepEqual([pulled.pulledFromQueue, pulled.attempts.length, pulled.model], [true, 1, doer]);
	assert.ok(pulled.childSession);
	await w.task(three, ({ workState }) => workState === "working");
	const stateOf = async (taskId: string) => (await w.board()).tasks[taskId]!.workState;
	assert.deepEqual([await stateOf(held), await stateOf(four)], ["queued", "queued"], "three are at work");

	// A person's ticket starts nothing by itself. Another Chief's is this one's where its own is off.
	const [theirs] = await w.person(async (board, ctx) => {
		await board.setAutoPull({ on: false }, ctx);
		await board.resolve({ taskId: one, reason: "Enough." }, ctx);
		await board.setAutoPull({ on: true }, ctx);
		const task = { title: "Theirs", goal: "Do it.", priority: "high", useWorktree: false, model: quiet } as const;
		return board.queue({ ownerChief: other, tasks: [task] }, ctx);
	});
	assert.deepEqual([await stateOf(theirs!.id), await stateOf(four)], ["queued", "queued"]);
	await w.person((board, ctx) => board.cancel({ taskId: two }, ctx));
	const taken = await w.task(theirs!.id, ({ workState }) => workState === "working");
	assert.deepEqual([taken.ownerChief, taken.pulledFromQueue], [w.h.session, true]);
	await w.task(four, ({ workState }) => workState === "working");
	assert.equal(await stateOf(held), "queued");
	const idle = () => /Only .* are at work.*/.exec(w.h.sections().get("chief-context")!)?.[0] ?? "";
	await w.script("return board.status({});");
	assert.equal(idle(), "", "there is no room");
	await w.script(`return board.resolve({ taskId: ${js(four)}, reason: "Enough." });`);
	assert.match(
		idle(),
		new RegExp(`Only 2 of 3 threads are at work, and nothing blocks these: \`${held}\` \\(on hold\\)\\.`),
	);
});

it("is on from the first request where its person chose so on the start screen, for that session alone", async () => {
	const says = (text: string) => fauxAssistantMessage([fauxText(text)]);
	const childLeadModel = await w.model("Lead", ["Hello."]);
	await w.chooseNext({ on: true, childLeadModel });
	w.h.respond([says("Hello.")]);
	assert.equal((await w.h.ask("Hello?", context)).status, "done");
	assert.equal(instructed(), true, "the first request has the instructions");
	assert.deepEqual(chiefOf(await w.board())!.childLeadModel, childLeadModel);

	await w.script("return board.configure({ on: false });");
	await w.chooseNext({ on: true, childLeadModel: null });
	w.h.respond([says("Fine.")]);
	await w.h.ask("Still there?", context);
	assert.equal(instructed(), false, "a session under way leaves the next one's choice alone");
});

it("keeps a child lead chosen on the start screen where Chief stays off", async () => {
	const childLeadModel = await w.model("Lead", ["Hello."]);
	await w.chooseNext({ on: false, childLeadModel });
	w.h.respond([fauxAssistantMessage([fauxText("Hello.")])]);
	await w.h.ask("Hello?", context);
	assert.partialDeepStrictEqual(chiefOf(await w.piBoard()), { on: false, childLeadModel });
	assert.equal(instructed(), false);
	assert.equal(await w.hasBoard(), false);
	await w.script("return board.configure({ on: true });");
	assert.partialDeepStrictEqual(chiefOf(await w.board()), { on: true, childLeadModel }, "it goes with the session");
	assert.equal(chiefOf(await w.piBoard()), undefined);
});

it("keeps one mode on where the switch to the other found the session's worker down", async () => {
	const session = await w.session("Release", await w.model("Quiet", ["Hello."]));
	const switches = (on: boolean) =>
		w.person(async (_board, ctx) =>
			withTicks(await ctx.get(SessionOrchestration, { session }), "send")!.switch({ on }, ctx),
		);
	await switches(true);
	assert.equal((await orchestrationOf(session))?.on, true);
	const isDown = async () => (await w.server.workers(context))[session] === undefined;
	while (!(await isDown())) await new Promise((resolve) => setTimeout(resolve, 50));
	await w.person((board, ctx) => board.setMode({ session, on: true }, ctx));
	assert.ok(await isDown(), "the switch starts no worker");
	await orchestrationOf(session, ({ on }) => !on);
	assert.equal((await w.board()).chiefs[session]!.on, true, "and Chief stays on");

	const marks = async () => (await w.heard(session)).kinds.filter((kind) => kind === ChiefSwitched.kind).length;
	while ((await marks()) < 1) await new Promise((resolve) => setTimeout(resolve, 50));
	while (!(await isDown())) await new Promise((resolve) => setTimeout(resolve, 50));
	await switches(true);
	while ((await marks()) < 2) await new Promise((resolve) => setTimeout(resolve, 50));
	await boardGoes();
	assert.equal((await orchestrationOf(session))?.on, true, "a switch that starts the worker turns Chief off");
});

it("gives a thread the roles' models its Chief's session chose for itself", async () => {
	const quiet = await w.model("Quiet", ["Hello."]);
	const roles = { worker: quiet };
	const chief = await w.model("Chief", [
		callAnswer("codemode", {
			code: `${BOARD}
				await tools.gdezan.orchestrate.mode.configure({ roles: ${js(roles)} });
				await board.configure({ on: true });
				return ${launching("Export notes", { model: quiet, orchestrate: true })};`,
		}),
		"Started.",
	]);
	const session = await w.session("Release", chief);
	await sendTo(w.server, session, { text: "Go on.", requestId: "go" }, context);
	const { tasks } = await w.board((now) => Object.values(now.tasks).some(({ workState }) => workState === "working"));
	const [task] = Object.values(tasks);
	assert.equal(task!.ownerChief, session);
	assert.deepEqual(await orchestrationOf(task!.childSession!), { on: true, roles });
});

it("starts a thread once per request, tells it what the project knows, and hears its report", async () => {
	const model = await w.model("Doer", [
		runs(
			`return { launch: await failed(board.launch({ tasks: [{ title: "More", goal: "More." }] })), other: await failed(board.report({ taskId: "none", attemptId: "none", status: "done", outcome: "" })) };`,
		),
		reports({ ...DONE, proposedLearnings: [{ topic: "Dates", text: "Dates are in UTC." }] }),
		runs(
			`return { accept: await failed(board.accept({ taskId: task.taskId })), answer: await failed(board.answer_decision({ taskId: task.taskId, choice: "CSV" })), send: await failed(board.send_to_child({ taskId: task.taskId, text: "Go." })) };`,
		),
		"Reported.",
	]);
	const brief = {
		context: "Notes are JSON.",
		constraints: "No new packages.",
		done: "Tests pass.",
		proof: "npm test",
	};
	const { first, again } = await w.script<{ first: Started; again: Started }>(`
		await board.configure({ on: true });
		await board.memory({ action: "save", topic: "Units", text: "Levels are in metres." });
		await board.memory({ action: "save", topic: "Guess", text: "Never confirmed.", status: "proposed" });
		await board.decisions({ action: "record", question: "Where do notes live?", choice: "SQLite" });
		const first = ${launching("Export notes", { ...brief, model, requestId: "export", orchestrate: true })};
		return { first, again: ${launching("Export notes", { requestId: "export" })} };`);
	const [task] = first.tasks;
	assert.equal(task!.workState, "working");
	assert.equal(again.tasks[0]!.id, task!.id);
	const { childSession, latestReport, ...ready } = await w.task(task!.id, ({ workState }) => workState === "ready");
	assert.equal(childSession, task!.childSession, "a request sent again starts nothing");
	assert.deepEqual([ready.attempts.length, ready.attempts[0]!.status], [1, "reported"]);
	assert.partialDeepStrictEqual(latestReport, DONE);
	const { memories } = await w.board();
	assert.partialDeepStrictEqual(
		memories.find(({ topic }) => topic === "Dates"),
		{
			status: "proposed",
			sourceTaskId: task!.id,
			sourceTitle: "Export notes",
		},
	);

	await w.task(task!.id, ({ execution }) => execution === "idle");
	const child = await w.heard(childSession!);
	assert.ok(child.kinds.includes("gdezan.orchestrate.switched"), "its thread orchestrates");
	assert.ok(child.sections.orchestration);
	assert.deepEqual(
		child.inputs[0]!.split("\n").slice(1),
		"Goal: Export notes, please.\n\nContext: Notes are JSON.\n\nConstraints: No new packages.\n\nDone: Tests pass.\n\nProof: npm test".split(
			"\n",
		),
	);
	const rules = child.sections["chief-child"]!;
	const knows = child.sections["chief-context"]!;
	for (const id of [task!.id, ready.attempts[0]!.id]) assert.ok(rules.includes(id), id);
	for (const words of ["Units: Levels are in metres.", "Where do notes live? → SQLite"]) {
		assert.ok(knows.includes(words), words);
		assert.ok(!rules.includes(words), "the rules stay the same when the board changes");
	}
	assert.doesNotMatch(knows, /Never confirmed/, "only curated memory is given");
	assert.equal(child.sections.chief, undefined);
	const [refused, , own] = child.results;
	assert.match(refused!, /Chief mode is off in your session/);
	assert.match(refused!, /no such task/);
	assert.equal(own!.match(/a thread can't direct or review its own task/g)?.length, 3);

	const [news] = await told(1);
	for (const words of ['Ready for review: "Export notes"', "Evidence: npm test", "Not verified: Not on Windows."])
		assert.ok(news!.includes(words), words);
	const { durable } = await w.h.harness(context);
	const { items } = await (await durable.root(context)).entries({}, 100, undefined, context);
	const dispatched = items.filter(({ kind }) => kind === ChiefDispatch.kind).map(({ data }) => data);
	assert.deepEqual(dispatched[0], { taskIds: [task!.id] });
	const before = w.h.sections().get("chief");
	await w.script("return {};");
	assert.equal(w.h.sections().get("chief"), before);
	assert.match(
		w.h.sections().get("chief-context")!,
		new RegExp(`ready:\n- \`${task!.id}\` Export notes \\| yours \\| ready \\| no branch\n`),
	);
});

it("keeps completions for the end of a hold, but not a question", async () => {
	const doer = await w.model("Doer", [reports(DONE), "Reported."]);
	const asker = await w.model("Asker", [reports(ASKS), "Asked."]);
	const { hold, status, chiefs, done, asks } = await w.script<{
		hold: { holdUntil: number };
		status: Record<string, unknown>;
		chiefs: readonly unknown[];
		done: Started;
		asks: Started;
	}>(`
		await board.configure({ on: true });
		const hold = await board.hold_updates({ minutes: 30, reason: "Three threads run" });
		const status = await board.status({});
		const { chiefs } = await board.overview({});
		return { hold, status, chiefs, done: ${launching("Export notes", { model: doer })}, asks: ${launching("Pick a format", { model: asker })} };`);
	assert.deepEqual([status.holdUntil, status.holdReason], [hold.holdUntil, "Three threads run"]);
	const held = {
		session: w.h.session,
		on: true,
		yours: true,
		...hold,
		holdReason: "Three threads run",
		lastWakeAt: null,
	};
	assert.deepEqual(chiefs, [held]);
	const [{ id: doneId }, { id: asksId }] = [done.tasks[0]!, asks.tasks[0]!];
	await w.board((now) => now.tasks[doneId]?.workState === "ready" && chiefOf(now)?.lastWakeAt != null);
	const [question, ...none] = await told(1);
	assert.deepEqual(none, []);
	for (const words of ["Needs a decision", "Which format?", "CSV; Parquet (Keeps types)", "Recommended: CSV"])
		assert.ok(question!.includes(words), words);
	assert.doesNotMatch(question!, /Export notes/);
	assert.deepEqual((await w.script("return board.status({});")).heldTaskIds, [doneId]);

	assert.deepEqual(await w.script("return board.hold_updates({ minutes: null });"), { holdUntil: null });
	const [, completion] = await told(2);
	assert.match(completion!, /Ready for review: "Export notes"/);
	const now = await w.board((each) => chiefOf(each)?.heldTaskIds.length === 0);
	assert.equal(chiefOf(now)!.holdReason, undefined);
	assert.equal(now.tasks[asksId]!.workState, "needs_you", "it still waits");
});

it("answers a decision, reviews the work and takes both back", async () => {
	const model = await w.model("Asker", [reports(ASKS), "Asked.", "Going on.", "Waiting.", reports(DONE), "Reported."]);
	const { tasks } = await w.script<Started>(
		`await board.configure({ on: true }); return ${launching("Pick a format", { model })};`,
	);
	const { id, childSession } = tasks[0]!;
	const at = `{ taskId: ${js(id)} }`;
	const rests = (state: string) =>
		w.task(id, ({ workState, execution }) => workState === state && execution === "idle");
	await rests("needs_you");
	const answered = await w.script(`return {
		early: await failed(board.accept(${at})),
		empty: await failed(board.answer_decision({ ...${at}, choice: "" })),
		task: await board.answer_decision({ ...${at}, choice: "Parquet", customText: "Types matter." }),
	};`);
	assert.match(String(answered.early), /nothing to review/);
	assert.match(String(answered.empty), /the answer is empty/);
	assert.equal((answered.task as ChiefTask).workState, "working");
	assert.partialDeepStrictEqual((await w.board()).decisions, [
		{ question: "Which format?", choice: "Parquet: Types matter.", by: "Chief", sourceTaskId: id },
	]);
	await rests("working");
	assert.equal((await w.script<ChiefTask>(`return board.undo_decision(${at});`)).workState, "needs_you");
	assert.deepEqual((await w.board()).decisions, []);
	await rests("needs_you");
	await w.script(`return board.answer_decision({ ...${at}, choice: "CSV" });`);
	await rests("ready");

	assert.equal(await presence(childSession), "here", "a thread that waits for review stays");
	const accepted = await w.script<ChiefTask>(`return board.accept(${at});`);
	assert.deepEqual([accepted.workState, accepted.execution], ["resolved", "archived"]);
	assert.equal(await presence(childSession), "archived");
	const undone = await w.script<ChiefTask>(`return board.undo_accept(${at});`);
	assert.deepEqual([undone.workState, undone.execution], ["ready", "idle"]);
	assert.equal(await presence(childSession), "here");
	const reviewed = await w.script<Record<string, ChiefTask>>(`return {
		again: await failed(board.undo_accept(${at})),
		returned: await board.return_for_fixes({ ...${at}, note: "Quote the commas." }),
	};`);
	assert.equal(reviewed.returned!.workState, "working");
	assert.match(String(reviewed.again), /was not accepted/);
	assert.equal((await rests("working")).reviewNote, "Quote the commas.");
	const { inputs } = await w.heard(childSession as never);
	const expected = [
		/Goal: Pick a format/,
		/Answer: Parquet\nIn their words: Types matter\.\nDecided by the Chief agent\. No person gave this answer/,
		/The answer "Parquet: Types matter\." was taken back/,
		/Answer: CSV/,
		/Quote the commas\./,
	];
	assert.equal(inputs.length, expected.length);
	for (const [index, words] of expected.entries()) assert.match(inputs[index]!, words);
});

it("steers, edits, closes and stops threads, takes over another Chief's, and starts a failed one again", async () => {
	const busy = await w.model("Busy", [callAnswer("bash", { command: "sleep 60" }), "Late."]);
	const quiet = await w.model("Quiet", ["Hello."]);
	const fails = await w.model("Fails", [reports({ status: "failed", outcome: "No disk." }), "Failed."]);
	const late = await w.model("Late", [
		runs(
			`const [{ attempts }] = (await board.overview({ taskId: task.taskId })).tasks; return board.report({ taskId: task.taskId, attemptId: attempts[0].id, status: "done", outcome: "Old news." });`,
		),
		"Reported.",
	]);
	const other = await w.session("Release", quiet);
	const theirs = await w.person(async (board, ctx) => {
		await board.setMode({ session: other, on: true }, ctx);
		const tasks = [{ title: "Write the notes", goal: "Write them.", useWorktree: false, model: quiet }];
		return (await board.launch({ ownerChief: other, tasks }, ctx))[0]!;
	});
	const made = await w.script<Record<string, Started>>(`
		await board.configure({ on: true });
		return {
			long: ${launching("Import everything", { model: busy })},
			small: ${launching("Say hello", { model: quiet })},
			broken: ${launching("Back it up", { model: fails, requestId: "backup" })},
		};`);
	const [long, small, broken] = ["long", "small", "broken"].map((name) => made[name]!.tasks[0]!);
	assert.match(w.h.sections().get("chief-context")!, /Write the notes \| ANOTHER CHIEF'S: Release/);
	await w.task(broken!.id, ({ workState }) => workState === "failed");
	const changed = await w.script<Record<string, ChiefTask>>(`
		const small = { taskId: ${js(small!.id)} };
		return {
			claimed: await board.claim({ taskId: ${js(theirs.id)} }),
			sent: await board.send_to_child({ ...small, text: "Say it in French." }),
			nothing: await failed(board.update_task(small)),
			updated: await board.update_task({ ...small, title: "Say bonjour", done: "It is said." }),
		};`);
	assert.match((await w.heard(small!.childSession as never)).inputs.at(-1)!, /Say it in French\./);
	const closed = await w.script<Record<string, ChiefTask>>(`
		const small = { taskId: ${js(small!.id)} };
		return {
			resolved: await board.resolve({ ...small, reason: "Said enough." }),
			closed: await failed(board.send_to_child({ ...small, text: "More." })),
			cancelled: await board.cancel({ taskId: ${js(long!.id)}, reason: "Nobody wants it." }),
			again: (${launching("Back it up", { model: late, requestId: "backup" })}).tasks[0],
		};`);
	assert.equal(changed.claimed!.ownerChief, w.h.session);
	assert.match(String(changed.nothing), /at least one field/);
	assert.equal(changed.updated!.title, "Say bonjour");
	assert.deepEqual([closed.resolved!.workState, closed.resolved!.resolvedReason], ["resolved", "Said enough."]);
	assert.match(String(closed.closed), /the task is closed/);
	assert.deepEqual([closed.cancelled!.workState, closed.cancelled!.resolvedReason], ["cancelled", "Nobody wants it."]);
	assert.deepEqual(
		[await presence(small!.childSession), await presence(long!.childSession)],
		["archived", "archived"],
	);
	assert.partialDeepStrictEqual((await w.board()).tasks[small!.id], {
		goal: "Say hello, please.",
		done: "It is said.",
	});
	assert.equal(closed.cancelled!.execution, "archived");

	assert.equal(closed.again!.id, broken!.id);
	assert.notEqual(closed.again!.childSession, broken!.childSession);
	const retried = await w.task(broken!.id, ({ execution }) => execution === "idle");
	const [{ results }] = [await w.heard(retried.childSession!)];
	assert.match(results[0]!, /"workState":"working"/, "a late report of the first attempt changes nothing");
	assert.deepEqual([retried.workState, retried.latestReport], ["working", null]);
	assert.deepEqual(
		retried.attempts.map(({ status }) => status),
		["failed", "running"],
	);
});

it("hands a held report to the Chief that claims it, and keeps nothing for a removed one", async () => {
	const quiet = await w.model("Quiet", ["Hello."]);
	const doer = await w.model("Doer", [reports(DONE), "Reported."]);
	const later = await w.model("Later", ["Hello.", reports(DONE), "Reported."]);
	const [other, bystander] = [await w.session("Release", quiet), await w.session("Lunch", quiet)];
	const launch = (title: string, model: typeof doer) =>
		w.person(async (board, ctx) => {
			const tasks = [{ title, goal: `${title}.`, useWorktree: false, model }];
			return (await board.launch({ ownerChief: other, tasks }, ctx))[0]!;
		});
	const rests = (id: string, state: string) =>
		w.task(id, ({ workState, execution }) => workState === state && execution === "idle");
	await w.person(async (board, ctx) => {
		await board.setMode({ session: other, on: true }, ctx);
		await board.holdUpdates({ session: other, until: (Date.now() + 600_000) as EpochMs }, ctx);
	});
	const held = await launch("Export notes", doer);
	await rests(held.id, "ready");
	assert.deepEqual((await w.board()).chiefs[other]!.heldTaskIds, [held.id]);
	await w.script(`return board.claim({ taskId: ${js(held.id)} });`);
	assert.match((await told(1))[0]!, /Ready for review: "Export notes"/);

	const left = await launch("Say hello", later);
	await rests(left.id, "working");
	await w.board((now) => chiefOf(now)?.heldTaskIds.length === 0);
	const { revision } = await w.board();
	await removes(bystander);
	await removes(other);
	const without = await w.board(({ chiefs }) => chiefs[other] === undefined);
	assert.equal(without.revision, revision + 1, "a session the board does not know changes nothing");
	await w.person((board, ctx) => board.sendToChild({ taskId: left.id, text: "Report." }, ctx));
	await rests(left.id, "ready");
	assert.equal((await w.board()).chiefs[other], undefined, "a report does not bring it back");
});

it("keeps the project's memory, decisions and documents, and answers the whole board", async () => {
	const kept = await w.script<Record<string, unknown>>(`
		await board.configure({ on: true });
		const memory = async (args) => (await board.memory(args)).memories;
		const save = async (topic, more) => (await memory({ action: "save", topic, text: "Once.", ...more }))[0];
		const [units, dates, guess] = [await save("Units"), await save("Dates", { status: "proposed" }), await save("Guess", { status: "proposed" })];
		const at = ({ id }) => ({ memoryId: id });
		await save("Units", { ...at(units), text: "In metres." });
		const refused = await failed(memory({ action: "dismiss", ...at(units) }));
		const promoted = await memory({ action: "promote", ...at(dates) });
		const dismissed = await memory({ action: "dismiss", ...at(guess) });
		const listed = await memory({});
		await memory({ action: "delete", ...at(dates) });
		const { decisions: [first] } = await board.decisions({ action: "record", question: "Where?", choice: "JSON", reason: "Simple." });
		const { decisions: [next] } = await board.decisions({ action: "supersede", decisionId: first.id, choice: "SQLite" });
		const twice = await failed(board.decisions({ action: "supersede", decisionId: first.id, choice: "Files" }));
		const missing = await failed(board.decisions({ action: "record", question: "Where?" }));
		await board.docs({ action: "attach", thingId: "plan", title: "Plan" });
		await board.docs({ action: "attach", thingId: "plan", title: "The plan", note: "Read it first." });
		await board.docs({ action: "attach", thingId: "old", title: "Old plan" });
		const detached = await board.docs({ action: "detach", thingId: "old" });
		await save("Later", { status: "proposed" });
		return { refused, promoted, dismissed, listed, first, next, twice, missing, detached, docs: await board.docs({}), overview: await board.overview({}) };`);
	assert.match(String(kept.refused), /only a proposed memory is dismissed/);
	assert.partialDeepStrictEqual(kept.promoted, [{ topic: "Dates", status: "curated" }]);
	assert.deepEqual(kept.dismissed, []);
	assert.partialDeepStrictEqual(kept.listed, [
		{ topic: "Units", text: "In metres." },
		{ topic: "Dates", status: "curated" },
	]);
	assert.match(String(kept.twice), /replaced already/);
	assert.match(String(kept.missing), /this action needs `choice`/);
	assert.deepEqual(kept.detached, { docs: [] });
	const next = kept.next as { id: string };
	assert.partialDeepStrictEqual(kept.docs, { docs: [{ thingId: "plan", title: "The plan", note: "Read it first." }] });
	assert.partialDeepStrictEqual(kept.overview, {
		counts: { needs_you: 0, ready: 0, working: 0, queued: 0, failed: 0, resolved: 0, cancelled: 0 },
		tasks: [],
		chiefs: [{ session: w.h.session, on: true, yours: true }],
		decisions: [
			{ question: "Where?", choice: "JSON", reason: "Simple.", supersededBy: next.id },
			{ question: "Where?", choice: "SQLite", by: "Chief" },
		],
		memories: { curated: [{ topic: "Units" }], proposed: [{ topic: "Later" }] },
		docs: [{ title: "The plan" }],
	});

	const other = await w.model("Quiet", ["Hello."]);
	const session = await w.session("Release", other);
	await w.person(async (board, ctx) => {
		await board.setMode({ session, on: true }, ctx);
		const tasks = [{ title: "Tag it", goal: "Tag the release.", useWorktree: false, model: other }];
		await board.launch({ ownerChief: session, tasks }, ctx);
	});
	const { all, open } = await w.script<{ all: Record<string, unknown>; open: Record<string, unknown> }>(`
		const all = await board.overview({});
		await board.resolve({ taskId: all.tasks[0].id, reason: "Tagged by hand." });
		return { all, open: await board.overview({ closed: false }) };`);
	assert.partialDeepStrictEqual(all, {
		counts: { working: 1 },
		tasks: [{ title: "Tag it", goal: "Tag the release.", ownerChief: session, ownerChiefName: "Release" }],
	});
	assert.partialDeepStrictEqual(open, { counts: { working: 0, resolved: 1 }, tasks: [] });
	assert.deepEqual((open.tasks as unknown[]).length, 0);
});

it("gives a thread a worktree and a branch of its own, or the project's folder where there is no repository", async () => {
	const model = await w.model("Quiet", ["Hello."]);
	const { tasks } = await w.script<{ tasks: ChiefTask[] }>(`
		await board.configure({ on: true });
		return board.launch({ tasks: [
			{ title: "Export notes", goal: "Do it.", branch: "csv-export", model: ${js(model)} },
			{ title: "Break it", goal: "Do it.", branch: "not a branch", model: ${js(model)} },
		] });`);
	const [made, broken] = tasks;
	assert.deepEqual([made!.workState, made!.branch], ["working", "csv-export"]);
	assert.notEqual(made!.worktreePath, w.folder);
	assert.ok(existsSync(made!.worktreePath!));
	assert.equal((await orchestrationOf(made!.childSession!))?.on, false, "a worktree alone starts one agent");
	assert.deepEqual([broken!.workState, broken!.childSession, broken!.worktreePath], ["failed", null, null]);
	assert.match((await w.board()).tasks[broken!.id]!.latestReport!.outcome, /the branch can't be named not a branch/);

	// What waited on it starts from its branch, and from the default one where that is gone.
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=ana@x", ...args]);
	// Origin has it without its last commit.
	const origin = join(w.folder, ".git", "origin.git");
	git("init", "-q", "--bare", origin);
	git("-C", w.folder, "remote", "add", "origin", origin);
	git("-C", w.folder, "push", "-q", "origin", "csv-export");
	await writeFile(join(made!.worktreePath!, "notes.csv"), "one");
	git("-C", made!.worktreePath!, "add", "notes.csv");
	git("-C", made!.worktreePath!, "commit", "-qm", "Export notes");
	const waiting = (title: string, orchestrate?: boolean) =>
		`board.queue({ tasks: [${js({ title, goal: "Do it.", dependsOn: made!.id, model, orchestrate })}] })`;
	const next = await w.script<{ tasks: ChiefTask[] }>(`
		const queued = await ${waiting("Import notes")};
		await board.resolve({ taskId: ${js(made!.id)}, reason: "Good." });
		return queued;`);
	assert.equal(next.tasks[0]!.workState, "queued");
	const onIt = await w.task(next.tasks[0]!.id, ({ workState }) => workState === "working");
	assert.ok(existsSync(join(onIt.worktreePath!, "notes.csv")));
	assert.equal((await orchestrationOf(onIt.childSession!))?.on, false, "auto-pull also defaults to one agent");
	git("-C", w.folder, "worktree", "remove", "--force", made!.worktreePath!);
	git("-C", w.folder, "branch", "-D", "csv-export");
	git("-C", w.folder, "push", "-q", "origin", ":csv-export");
	const last = await w.script<{ tasks: ChiefTask[] }>(`return ${waiting("List notes", true)};`);
	const onDefault = await w.task(last.tasks[0]!.id, ({ workState }) => workState !== "launching");
	assert.equal(onDefault.workState, "working");
	assert.equal((await orchestrationOf(onDefault.childSession!))?.on, true, "auto-pull honors the ticket's choice");
	assert.ok(!existsSync(join(onDefault.worktreePath!, "notes.csv")));

	await rename(join(w.folder, ".git"), join(w.folder, "was-git"));
	const { tasks: plain } = await w.script<{ tasks: ChiefTask[] }>(
		`return board.launch({ tasks: [{ title: "Sort files", goal: "Do it.", model: ${js(model)} }] });`,
	);
	assert.deepEqual([plain[0]!.workState, plain[0]!.branch, plain[0]!.worktreePath], ["working", null, null]);
});

it("leaves no worktree behind where a task is cancelled while it is made", async () => {
	const model = await w.model("Quiet", ["Hello."]);
	await w.script("return board.configure({ on: true });");
	await writeFile(join(w.folder, ".git", "hooks", "post-checkout"), "#!/bin/sh\nsleep 1\n", { mode: 0o755 });
	const tasks = [{ title: "Export notes", goal: "Do it.", model }];
	const launched = w.person((board, ctx) => board.launch({ ownerChief: w.h.session, tasks }, ctx));
	const [asked] = Object.values((await w.board((now) => Object.keys(now.tasks).length === 1)).tasks);
	await w.person((board, ctx) => board.cancel({ taskId: asked!.id }, ctx));
	const [task] = await launched;
	assert.deepEqual([task!.workState, task!.childSession, task!.worktreePath], ["cancelled", null, null]);
	const left = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: w.folder, encoding: "utf8" });
	assert.equal(left.match(/^worktree /gm)?.length, 1);
});

it("starts threads at the Chief session's own location instead of the project default", async () => {
	const model = await w.model("Quiet", ["Hello."]);
	const elsewhere = await mkdtemp(join(tmpdir(), "chief-other-loc-"));
	try {
		execFileSync("git", ["init", "-q", "-b", "main"], { cwd: elsewhere });
		execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: elsewhere });
		execFileSync("git", ["config", "user.name", "Test"], { cwd: elsewhere });
		await writeFile(join(elsewhere, "readme.md"), "Other checkout\n");
		execFileSync("git", ["add", "."], { cwd: elsewhere });
		execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: elsewhere });

		const moved = await w.script<{ tasks: ChiefTask[] }>(`
			await tools.pi__sessions__session__configure({ location: { folder: ${js(elsewhere)} } });
			await board.configure({ on: true });
			return board.launch({ tasks: [
				{ title: "Read in place", goal: "Check files.", useWorktree: false, model: ${js(model)} },
				{ title: "Edit in worktree", goal: "Change files.", branch: "chief-own-machine", model: ${js(model)} },
			] });`);
		const [plain, isolated] = moved.tasks;
		const locationOf = (session: SessionId) =>
			w.server.host.root(async (root) => {
				const agent = await agentOf(session, root);
				return until(agent.location, () => true, root);
			}, context);
		assert.equal((await locationOf(plain!.childSession!))?.folder, elsewhere);
		assert.equal(isolated!.branch, "chief-own-machine");
		const worktrees = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: elsewhere, encoding: "utf8" });
		assert.match(worktrees, /chief-own-machine/);
	} finally {
		await rm(elsewhere, { recursive: true, force: true });
	}
});

/** What session `session` was told, once it is `done`. */
async function heardOnce(session: SessionId, done: (heard: Awaited<ReturnType<World["heard"]>>) => boolean) {
	for (;;) {
		const heard = await w.heard(session);
		if (done(heard)) return heard;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}
const countOf = (kinds: readonly string[], wanted: string) => kinds.filter((kind) => kind === wanted).length;

it("shows what a thread and its subagents do now, also one that is queued or archived", async () => {
	const helper = await w.model("Helper", [callAnswer("bash", { command: `echo ${"long ".repeat(100)}; sleep 60` })]);
	const asker = await w.model("Asker", ["Two formats fit."]);
	const parked = await w.model("Parked", [
		callAnswer("ask_user_question", { context: "There are two.", questions: [{ question: "Which map?" }] }),
		"Late.",
	]);
	const lead = await w.model("Lead", [
		callAnswer("codemode", {
			code: `
				const spawn = tools.pi__subagents__tools__spawn;
				await spawn({ name: "map-reader", task: "Read the map.", model: ${js(helper)} });
				await spawn({ name: "format-scout", task: "Find a format.", model: ${js(asker)} });`,
		}),
		callAnswer("bash", { command: "sleep 61" }),
		callAnswer("bash", { command: "sleep 61" }),
		"Late.",
	]);
	const { launched, queued } = await w.script<{ launched: Started; queued: Started }>(`
		await board.configure({ on: true });
		return {
			launched: ${launching("Draw the map", { model: lead })},
			queued: await board.queue({ tasks: [{ title: "Later", holdQueue: true, goal: "Do it." }] }),
		};`);
	const { id, childSession } = launched.tasks[0]!;
	const inspect = (taskId: string) =>
		w.script<ThreadSnapshot>(`return board.inspect_thread({ taskId: ${js(taskId)} });`);
	let now = await inspect(id);
	while (
		now.main.tool !== "bash" ||
		!now.subagents.some(({ tool }) => tool === "bash") ||
		now.subagents.length < 2 ||
		now.subagents.some(({ name, endedAt }) => name === "format-scout" && endedAt === 0)
	)
		now = await inspect(id);
	assert.partialDeepStrictEqual(now, {
		taskId: id,
		title: "Draw the map",
		workState: "working",
		execution: "busy",
		branch: null,
		checkAt: null,
		main: { run: "busy", args: js({ command: "sleep 61" }) },
	});
	assert.ok(now.main.rounds! >= 1);
	assert.ok(now.startedAt <= now.main.lastActivityAt && now.main.lastActivityAt <= now.now);
	const [reader, scout] = now.subagents;
	assert.partialDeepStrictEqual(reader, { name: "map-reader", state: "busy", endedAt: 0 });
	assert.match(reader!.args!, /^\{"command":"echo long long/);
	assert.equal(reader!.args!.length, 240, "a long command is cut");
	assert.partialDeepStrictEqual(scout, { name: "format-scout", state: "idle", said: "Two formats fit." });
	assert.ok(scout!.startedAt > 0 && scout!.startedAt <= scout!.endedAt);

	assert.partialDeepStrictEqual(await inspect(queued.tasks[0]!.id), {
		workState: "queued",
		execution: "idle",
		main: { run: "idle" },
		subagents: [],
	});
	const asks = (await w.script<Started>(`return ${launching("Pick a map", { model: parked })};`)).tasks[0]!;
	let waits = await inspect(asks.id);
	while (waits.main.question === undefined) waits = await inspect(asks.id);
	assert.partialDeepStrictEqual(waits.main, { run: "busy", tool: "ask_user_question", question: "Which map?" });

	const checks = (words: string) => new RegExp(`Draw the map \\| yours \\| working \\| no branch \\| ${words}\n`);
	assert.match(w.h.sections().get("chief-context")!, checks("no checkpoint"));
	await w.script(`return board.check_in({ taskId: ${js(id)}, minutes: 200 });`);
	assert.match(w.h.sections().get("chief-context")!, checks("checkpoint set"));
	await removes(childSession as SessionId);
	assert.partialDeepStrictEqual(await inspect(id), { execution: "archived", subagents: [] });
});

it("wakes a Chief at a checkpoint with what the thread does, and ends the turn silently where all is well", async () => {
	const busy = await w.model("Busy", [callAnswer("bash", { command: "sleep 60" }), "Late."]);
	const chief = await w.model("Chief", [
		callAnswer("codemode", {
			code: `${BOARD}
				await board.configure({ on: true });
				const { tasks: [{ id }] } = ${launching("Import everything", { model: busy })};
				await board.check_in({ taskId: id, minutes: 200 });
				return board.check_in({ taskId: id, minutes: 0.05 });`,
		}),
		"It is at work.",
		callAnswer("codemode", {
			code: `${BOARD}
				const { tasks: [{ id }] } = await board.overview({});
				await board.check_in({ taskId: id, minutes: 0.03 });
				await board.all_well({});`,
		}),
		"The import hangs.",
	]);
	const session = await w.session("Release", chief);
	await sendTo(w.server, session, { text: "Go on.", requestId: "go" }, context);
	const heard = await heardOnce(session, ({ answers }) => answers.includes("The import hangs."));
	assert.deepEqual(
		heard.answers,
		["", "It is at work.", "", "The import hangs."],
		"the quiet turn ends with its script, and the next checkpoint starts one of its own",
	);
	assert.equal(countOf(heard.kinds, ChiefCheckpoint.kind), 2);
	const [task] = Object.values((await w.board()).tasks);
	assert.equal(task!.checkAt, null, "a checkpoint comes once");
	const [, news, again] = heard.inputs;
	assert.ok(
		news!.includes(`Checkpoint: "Import everything" (${task!.id}) is still at work, less than a minute after`),
	);
	const snapshot = JSON.parse(news!.split("\n").find((line) => line.startsWith("{"))!) as ThreadSnapshot;
	assert.partialDeepStrictEqual(snapshot, {
		taskId: task!.id,
		execution: "busy",
		main: { tool: "bash", args: js({ command: "sleep 60" }) },
	});
	assert.match(again!, /^.*Checkpoint: "Import everything"/ms);
});

it("lets a report take the checkpoint's place, and asks for an answer where more than a checkpoint woke a Chief", async () => {
	const doer = await w.model("Doer", [callAnswer("bash", { command: "sleep 2" }), reports(DONE), "Reported."]);
	const chief = await w.model("Chief", [
		callAnswer("codemode", {
			code: `${BOARD}
				await board.configure({ on: true });
				const { tasks: [{ id }] } = ${launching("Export notes", { model: doer })};
				return { set: await failed(board.check_in({ taskId: id, minutes: 0.1 })) };`,
		}),
		"Started.",
		callAnswer("codemode", { code: `${BOARD} return failed(board.all_well({}));` }),
		"It is ready.",
	]);
	const session = await w.session("Release", chief);
	await sendTo(w.server, session, { text: "Go on.", requestId: "go" }, context);
	await heardOnce(session, ({ answers }) => answers.includes("It is ready."));
	const [task] = Object.values((await w.board()).tasks);
	assert.deepEqual([task!.workState, task!.checkAt], ["ready", null]);
	assert.ok(task!.checkSetAt, "the checkpoint was set before the report");
	await new Promise((resolve) => setTimeout(resolve, Math.max(0, task!.checkSetAt! + 8_000 - Date.now())));
	const { kinds, results, answers } = await w.heard(session);
	assert.equal(countOf(kinds, ChiefCheckpoint.kind), 0, "nothing comes after the report");
	assert.match(results.at(-1)!, /more in it than a checkpoint/, "nor does a report's turn end silently");
	assert.equal(answers.at(-1), "It is ready.");

	const asked = await w.script<Record<string, string>>(`
		const id = ${js(task!.id)};
		const well = await failed(board.all_well({}));
		const theirs = await failed(board.check_in({ taskId: id, minutes: 1 }));
		await board.claim({ taskId: id });
		return { well, theirs, ready: await failed(board.check_in({ taskId: id, minutes: 1 })) };`);
	assert.match(asked.well!, /more in it than a checkpoint/, "a person's turn is owed an answer");
	assert.match(asked.theirs!, /only the task's own Chief/);
	assert.match(asked.ready!, /not at work/);
});

it("steers a thread inside its turn, or tells it after", async () => {
	const script = [callAnswer("bash", { command: "sleep 4" }), "Done.", "Done again."];
	const { tasks } = await w.script<Started>(`
		await board.configure({ on: true });
		return board.launch({ tasks: ${js(
			await Promise.all(
				["Steer me", "Tell me"].map(async (title) => ({
					title,
					goal: title,
					useWorktree: false,
					model: await w.model(title.split(" ")[0]!, script),
				})),
			),
		)} });`);
	const [steered, told] = tasks as [Started["tasks"][number], Started["tasks"][number]];
	for (const { childSession } of [steered, told])
		await heardOnce(childSession as SessionId, ({ roles }) => roles.includes("assistant"));
	await w.script(`
		await board.send_to_child({ taskId: ${js(steered.id)}, text: "Stop waiting.", steer: true });
		return board.send_to_child({ taskId: ${js(told.id)}, text: "Now this." });`);
	const rolesOf = async ({ childSession }: { readonly childSession: string }, answers: number) =>
		(await heardOnce(childSession as SessionId, (heard) => heard.answers.filter(Boolean).length === answers)).roles;
	assert.deepEqual(await rolesOf(steered, 1), ["user", "assistant", "toolResult", "user", "assistant"]);
	assert.deepEqual(await rolesOf(told, 2), ["user", "assistant", "toolResult", "assistant", "user", "assistant"]);
});
