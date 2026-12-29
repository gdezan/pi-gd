// Chief and Tickets kept in step: what Chief takes from Tickets, what each change there does to its run, what it
// writes back, and how an older board gets there.
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type SessionId,
	schemaFingerprint,
	sleep,
	ThingsList,
	until,
	type WithTicks,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { callAnswer, within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import {
	byColumnOrder,
	type TicketStatus,
	type TicketUpdateInput,
	type TrackerBoard,
	TrackerKind,
} from "../../tickets/contract.ts";
import type { Ticket } from "../contract.ts";
import { EMPTY_OLD_BOARD, fromOld } from "../migrate.ts";
import { changeCopy } from "./copied.ts";
import { PROJECT_20 } from "./legacy.ts";
import { atVersion20 } from "./version-20.ts";
import { BOARD, type World, world } from "./world.ts";

let w: World;

beforeEach(async () => {
	w = await world();
});

afterEach(() => w?.close());

async function trackerEdit() {
	return w.server.client(await (await import("@earendil-works/pi-roam/v1/testing")).owner(w.server, context), context);
}

async function asTracker<T>(
	run: (
		tracker: WithTicks<typeof TrackerKind.contract, ["edit"]>,
		ctx: Parameters<Parameters<typeof w.server.host.root>[0]>[0],
	) => Promise<T>,
) {
	const client = await trackerEdit();
	return client.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: w.project, kind: TrackerKind.name, from: "" });
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("tracker", ctx));
		const held = await ctx.get(TrackerKind.contract, {
			workspace: w.project,
			thing: idOf(TrackerKind, rows.at(-1)!)!,
		});
		return run(withTicks(held, "edit")!, ctx);
	}, context);
}

async function trackerBoard(done: (board: TrackerBoard) => boolean = () => true): Promise<TrackerBoard> {
	return asTracker((tracker, ctx) => until(tracker.board, done, within("tracker board", ctx)));
}

/** Creates tickets in Tickets, in `todo` where they don't say, and answers their ids. */
const createThere = async (
	...tickets: readonly {
		title: string;
		status?: "backlog" | "todo" | "done";
		priority?: "high" | "low";
		dependsOn?: string[];
	}[]
): Promise<string[]> =>
	asTracker(async (tracker, ctx) => {
		const asked = tickets.map((ticket) => ({ goal: "Do it.", status: "todo" as const, ...ticket }));
		return (await tracker.create({ tickets: asked }, ctx)).map(({ id }) => id);
	});
const changeThere = (ticket: string, changes: Omit<TicketUpdateInput, "ticket">) =>
	asTracker((tracker, ctx) => tracker.update({ ticket, ...changes }, ctx));
const isWorking = (id: string) => w.ticket(id, ({ workState }) => workState === "working");
/** A pass of Chief that read Tickets as it is now and then started what it could: a new ticket is at work. */
const passed = async () => {
	const [id] = await createThere({ title: "Next in line" });
	await isWorking(id!);
};
const rules = (start: "self" | "hand") => w.person((board, ctx) => board.setRules({ start, threads: 6 }, ctx));
/** Adds a ticket on Chief's page and answers it once Tickets has it. */
const addHere = async (title: string, more: { holdQueue?: boolean } = {}): Promise<string> => {
	const ticket = { title, goal: "Do it.", useWorktree: false, ...more };
	const [{ id } = { id: "" }] = await w.person((board, ctx) => board.add({ tickets: [ticket] }, ctx));
	await trackerBoard((now) => now.tickets[id] !== undefined);
	return id;
};

it("keeps normal sessions free of Chief tools while providing Linear-style Tickets tools", async () => {
	// `w.h` is a normal (non-Chief) session in the project.
	w.h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code: `
						let chiefError = "";
						try { void tools.gdezan.chief; } catch (e) { chiefError = String(e); }
						const listed = await tools.gdezan.tickets.tracker.list({});
						return { chiefError, hasTickets: Array.isArray(listed.tickets) };
					`,
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Checked.")]),
	]);
	assert.equal((await w.h.ask("Inspect tools.", context)).status, "done");
	const text = w.h.results()[0]!.text;
	const parsed = JSON.parse(text.slice(text.indexOf("{"))) as { chiefError: string; hasTickets: boolean };
	assert.match(parsed.chiefError, /does not exist/, "normal session must not receive Chief tools");
	assert.equal(parsed.hasTickets, true, "normal session must receive Tickets tools");
});

it("picks up todo tickets by priority first, ignores backlog and person-assigned ones, and stops one moved to backlog", async () => {
	await w.lead();
	// Limit Chief to 1 concurrent thread so pickup order is deterministic.
	await w.person((board, ctx) => board.setRules({ threads: 1, start: "self" }, ctx));

	// Create tickets directly in `gdezan.tickets`:
	// - one in backlog (must be ignored)
	// - one in todo assigned to a person (must be ignored)
	// - one low-priority in todo created first
	// - one urgent-priority in todo created second (must be picked up FIRST!)
	const created = await asTracker((tracker, ctx) =>
		tracker.create(
			{
				tickets: [
					{ title: "Backlog idea", goal: "Later", status: "backlog", priority: "urgent" },
					{
						title: "Personal task",
						goal: "Mine",
						status: "todo",
						priority: "urgent",
						assignee: { kind: "person", person: "me", name: "Me" },
					},
					{ title: "Low priority cleanup", goal: "Cleanup", status: "todo", priority: "low" },
					{ title: "Urgent outage fix", goal: "Fix now", status: "todo", priority: "urgent" },
				],
			},
			ctx,
		),
	);
	const [backlogT, personT, lowT, urgentT] = created;

	// Urgent ticket is picked up first and synced to `in_progress` + `assignee: chief` in Tickets.
	const started = await w.ticket(
		urgentT!.id,
		(task) => task.workState === "working" || task.workState === "launching",
	);
	assert.equal(started.id, urgentT!.id);

	const afterPickup = await trackerBoard(
		(b) => b.tickets[urgentT!.id]?.status === "in_progress" && b.tickets[urgentT!.id]?.assignee?.kind === "chief",
	);
	assert.equal(afterPickup.tickets[backlogT!.id]!.status, "backlog");
	assert.equal(afterPickup.tickets[personT!.id]!.status, "todo");
	assert.equal(afterPickup.tickets[lowT!.id]!.status, "todo");

	// Moving the active Chief ticket back to `backlog` stops its thread and holds it out of the queue.
	await asTracker((tracker, ctx) => tracker.update({ ticket: urgentT!.id, status: "backlog" }, ctx));
	const stopped = await w.ticket(urgentT!.id, (task) => task.workState === "queued" && task.holdQueue === true);
	assert.equal(stopped.workState, "queued");
	assert.equal(stopped.holdQueue, true);

	// Now that the slot is free, Chief picks up the low-priority todo ticket next.
	await w.ticket(lowT!.id, (task) => task.workState === "working" || task.workState === "launching");
});

it("brings the tickets that Chief adds into Tickets under their ids, held ones in backlog", async () => {
	await w.lead();
	await w.person((board, ctx) => board.setRules({ start: "hand" }, ctx));
	const [queued, held] = await w.person((board, ctx) =>
		board.add(
			{
				tickets: [
					{ title: "Queued Chief task", goal: "Sync to todo", useWorktree: false },
					{ title: "Held Chief task", goal: "Sync to backlog", holdQueue: true, useWorktree: false },
				],
			},
			ctx,
		),
	);

	const synced = await trackerBoard((b) => b.tickets[queued!.id] !== undefined && b.tickets[held!.id] !== undefined);
	assert.equal(synced.tickets[queued!.id]!.status, "todo");
	assert.equal(synced.tickets[held!.id]!.status, "backlog");
	assert.equal(synced.tickets[queued!.id]!.title, "Queued Chief task");
	assert.equal(synced.tickets[held!.id]!.title, "Held Chief task");
});

it("leaves a ticket that a session or a person takes to them", async () => {
	await w.lead();
	await rules("hand");
	const [taken] = await createThere({ title: "Taken by a session" });
	await w.ticket(taken!, ({ workState }) => workState === "queued");
	const { session } = await asTracker((tracker, ctx) => tracker.startSession({ ticket: taken! }, ctx));
	await rules("self");
	await w.board(({ tasks }) => tasks[taken!] === undefined);

	const [running] = await createThere({ title: "Taken while it runs" });
	await isWorking(running!);
	const ana = { kind: "person", person: "ana", name: "Ana" } as const;
	await changeThere(running!, { assignee: ana });
	await w.ticket(running!, (task) => task.externallyOwned === true && task.workState === "queued");
	await changeThere(running!, { priority: "high" });
	await passed();

	const { tickets } = await trackerBoard();
	assert.deepEqual(tickets[taken!]!.assignee, { kind: "session", session: session as SessionId });
	assert.deepEqual([tickets[running!]!.assignee, tickets[running!]!.status], [ana, "in_progress"]);
	const { tasks } = await w.board();
	assert.equal(tasks[taken!], undefined, "Chief never had it");
	assert.partialDeepStrictEqual(tasks[running!], { workState: "queued", externallyOwned: true });
	assert.equal(tasks[running!]!.attempts.length, 1);
});

it("starts no stopped run that a person or a session has in Tickets, and starts it once it is free", async () => {
	await w.lead();
	await rules("self");
	const [id] = await createThere({ title: "Stopped, then taken" });
	await isWorking(id!);
	await rules("hand");
	await changeThere(id!, { status: "backlog" });
	await w.ticket(id!, (task) => task.holdQueue === true && task.halt === undefined);
	const { session } = await asTracker((tracker, ctx) => tracker.startSession({ ticket: id! }, ctx));
	const start = () => w.person((board, ctx) => board.startQueued({ taskId: id! }, ctx));
	// Refused also before a pass read who has it, and after.
	await assert.rejects(start(), /has the ticket in Tickets/);
	await w.ticket(id!, (task) => task.externallyOwned === true);
	await assert.rejects(start(), /has the ticket in Tickets/);
	await changeThere(id!, { assignee: { kind: "person", person: "ana", name: "Ana" } });
	await assert.rejects(start(), /has the ticket in Tickets/);
	assert.equal((await w.ticket(id!, () => true)).attempts.length, 1);
	assert.notEqual(session, (await w.ticket(id!, () => true)).childSession);

	await changeThere(id!, { assignee: null, status: "backlog" });
	await w.ticket(id!, (task) => task.holdQueue === true && task.externallyOwned === undefined);
	await start();
	await w.ticket(id!, (task) => task.attempts.length === 2 && task.workState === "working");
	await trackerBoard((now) => now.tickets[id!]!.status === "in_progress");
	await changeThere(id!, { status: "todo" });
	await w.ticket(id!, (task) => task.stoppedInTodo === true && task.halt === undefined);
	await start();
	await w.ticket(id!, (task) => task.attempts.length === 3 && task.workState === "working");
});

it("leaves a stopped run that a person takes between its start and its thread", async () => {
	await w.close();
	let gate = "";
	w = await world({
		chief: (copy) => {
			gate = join(copy, "..", "..", "gate");
			const shut = `existsSync(${JSON.stringify(gate)})`;
			for (const file of ["reconcile.ts", "launch.ts"])
				changeCopy(copy, file, "import ", 'import { existsSync } from "node:fs";\nimport ');
			// While the gate is there, no pass reads Tickets and no thread gets past the start of its launch.
			changeCopy(
				copy,
				"reconcile.ts",
				"syncWithTracker(side, root), context)",
				`${shut} || syncWithTracker(side, root), context)`,
			);
			changeCopy(
				copy,
				"launch.ts",
				"async (own) => {",
				`async (own) => {\nwhile (${shut}) await new Promise((go) => setTimeout(go, 20));`,
			);
		},
	});
	await w.lead();
	await rules("self");
	const [id] = await createThere({ title: "Taken while it starts" });
	const { childSession } = await isWorking(id!);
	await rules("hand");
	await changeThere(id!, { status: "backlog" });
	await w.ticket(id!, (task) => task.holdQueue === true && task.halt === undefined);
	const briefs = async () => (await w.heard(childSession!)).inputs.filter((text) => text.includes("Goal:")).length;
	assert.equal(await briefs(), 1);

	writeFileSync(gate, "");
	await w.person((board, ctx) => board.startQueued({ taskId: id! }, ctx));
	await changeThere(id!, { assignee: { kind: "person", person: "ana", name: "Ana" } });
	rmSync(gate);
	const left = await w.ticket(id!, (task) => task.workState !== "launching");
	assert.partialDeepStrictEqual(left, { workState: "queued", externallyOwned: true });
	assert.equal(left.history!.at(-1)!.said, "taken in Tickets before Chief started it");
	assert.equal(await briefs(), 1);
});

it("starts a ticket whose prerequisite was done in Tickets and never was Chief's", async () => {
	await w.lead();
	await rules("self");
	const [before] = await createThere({ title: "Done by hand", status: "done" });
	const [after] = await createThere({ title: "Builds on it", dependsOn: [before!] });
	await isWorking(after!);
	const board = await w.board();
	assert.equal(board.tasks[before!], undefined);
	assert.deepEqual(board.externalDone, [before]);
});

it("keeps a running ticket that went back to todo there, until Chief is assigned", async () => {
	await w.lead();
	await rules("self");
	const [id] = await createThere({ title: "Stopped by hand" });
	await isWorking(id!);
	await changeThere(id!, { status: "todo" });
	await w.ticket(id!, (task) => task.workState === "queued" && task.stoppedInTodo === true);
	await trackerBoard((now) => now.tickets[id!]!.assignee === null);
	await passed();
	await asTracker((tracker, ctx) => tracker.comment({ ticket: id!, text: "Not yet." }, ctx));
	await passed();
	await asTracker((tracker, ctx) => tracker.reorder({ status: "todo", ticketIds: [id!] }, ctx));
	await passed();

	assert.equal((await trackerBoard()).tickets[id!]!.status, "todo");
	const stopped = await w.ticket(id!, () => true);
	assert.deepEqual([stopped.workState, stopped.stoppedInTodo, stopped.attempts.length], ["queued", true, 1]);

	await changeThere(id!, { assignee: { kind: "chief" } });
	const again = await w.ticket(id!, (task) => task.attempts.length === 2 && task.workState === "working");
	assert.equal(again.stoppedInTodo, undefined);
	await trackerBoard((now) => now.tickets[id!]!.status === "in_progress");
});

it("makes no ticket again that was deleted, in Chief or in Tickets", async () => {
	await w.lead();
	await rules("hand");
	const here = await addHere("Deleted in Chief");
	const closed = await addHere("Closed, then deleted in Tickets");
	const queued = await addHere("Deleted in Tickets");
	await w.person((board, ctx) => board.deleteQueued({ taskId: here }, ctx));
	await trackerBoard((now) => now.tickets[here] === undefined);
	await w.person((board, ctx) => board.cancel({ taskId: closed }, ctx));
	await trackerBoard((now) => now.tickets[closed]!.status === "cancelled");
	for (const ticket of [closed, queued]) await asTracker((tracker, ctx) => tracker.delete({ ticket }, ctx));
	await w.board(({ tasks }) => tasks[queued] === undefined);
	// A later change that Chief writes to Tickets, after which a pass has been through all of its tickets.
	await addHere("Added afterwards");

	const { tickets } = await trackerBoard();
	assert.deepEqual([tickets[here], tickets[closed], tickets[queued]], [undefined, undefined, undefined]);
	const { tasks } = await w.board();
	assert.deepEqual([tasks[here], tasks[queued], tasks[closed]!.workState], [undefined, undefined, "cancelled"]);
});

for (const where of ["Chief", "Tickets"] as const)
	it(`cancels a stopped run that is deleted in ${where}, and puts its thread away`, async () => {
		await w.lead();
		await rules("self");
		const [id] = await createThere({ title: "Stopped, then deleted" });
		await isWorking(id!);
		await changeThere(id!, { status: "backlog" });
		await w.ticket(id!, (task) => task.holdQueue === true);
		if (where === "Chief") await w.person((board, ctx) => board.deleteQueued({ taskId: id! }, ctx));
		else await asTracker((tracker, ctx) => tracker.delete({ ticket: id! }, ctx));
		const { tasks } = await w.board(({ tasks }) => tasks[id!]?.workState !== "queued");
		assert.equal(tasks[id!]?.workState, "cancelled");
		await w.ticket(id!, (task) => task.execution === "archived");
		// A pass afterwards writes it to Tickets no more.
		await passed();
		assert.equal((await trackerBoard()).tickets[id!], undefined);
		assert.partialDeepStrictEqual((await w.board()).tasks[id!], { workState: "cancelled", execution: "archived" });
	});

it("queues a failed, resolved or cancelled ticket again that goes back to todo", async () => {
	await w.lead();
	await rules("hand");
	const failing = await w.model("Failing", [
		callAnswer("codemode", {
			code: `${BOARD} const { ticket } = await board.status({});
				return board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, status: "failed", outcome: "No disk." });`,
		}),
		"Reported.",
	]);
	const [{ id: failed } = { id: "" }] = await w.person((board, ctx) =>
		board.add({ tickets: [{ title: "Fails", goal: "Do it.", useWorktree: false, model: failing }] }, ctx),
	);
	await w.person((board, ctx) => board.startQueued({ taskId: failed }, ctx));
	await w.ticket(failed, ({ workState }) => workState === "failed");
	const resolved = await addHere("Resolved");
	const cancelled = await addHere("Cancelled");
	await w.person((board, ctx) => board.resolve({ taskId: resolved, reason: "Not needed." }, ctx));
	await w.person((board, ctx) => board.cancel({ taskId: cancelled }, ctx));
	await trackerBoard(
		({ tickets }) =>
			tickets[failed]?.status === "in_progress" &&
			tickets[resolved]!.status === "done" &&
			tickets[cancelled]!.status === "cancelled",
	);

	for (const id of [failed, resolved, cancelled]) {
		await changeThere(id, { status: "todo" });
		const again = await w.ticket(id, ({ workState }) => workState === "queued");
		assert.deepEqual(
			[again.resolvedReason, again.holdQueue, again.history!.at(-1)!.kind],
			[undefined, undefined, "returned"],
		);
	}
	const { tickets } = await trackerBoard();
	for (const id of [failed, resolved, cancelled]) assert.equal(tickets[id]!.status, "todo");
});

it("gives Tickets the priority and order that Chief's queue was put in", async () => {
	await w.lead();
	await rules("hand");
	const [high, low, last] = await createThere(
		{ title: "High", priority: "high" },
		{ title: "Low", priority: "low" },
		{ title: "Last", priority: "low" },
	);
	await w.board(({ tasks }) => tasks[last!] !== undefined);
	await w.person((board, ctx) => board.expedite({ taskId: low! }, ctx));
	const { tickets } = await trackerBoard(
		(now) => now.tickets[low!]!.priority === "high" && now.tickets[low!]!.order === 0,
	);
	assert.equal(tickets[high!]!.order, 1);
	await w.person((board, ctx) => board.reorderQueue({ taskIds: [last!, high!, low!] }, ctx));
	await trackerBoard((now) => now.tickets[high!]!.order < now.tickets[low!]!.order);
	const queue = await w.board(({ tasks }) => tasks[high!]!.queueOrder! < tasks[low!]!.queueOrder!);
	assert.equal(queue.tasks[low!]!.priority, "high");
});

it("puts a ticket added on Chief's page behind those in Todo, also after a change in Tickets", async () => {
	await w.lead();
	await rules("hand");
	const [first, second, waiting] = await createThere({ title: "A" }, { title: "B" }, { title: "Waits" });
	const [idea] = await createThere({ title: "Idea", status: "backlog" });
	await w.board(({ tasks }) => tasks[waiting!] !== undefined);
	for (const taskId of [first!, second!]) await w.person((board, ctx) => board.startQueued({ taskId }, ctx));
	await trackerBoard((now) => [first!, second!].every((id) => now.tickets[id]!.status === "in_progress"));
	const later = await addHere("Later");
	const parked = await addHere("Parked", { holdQueue: true });
	const there = (await trackerBoard()).tickets;
	assert.ok(there[later]!.order > there[waiting!]!.order, "behind it in Todo");
	assert.ok(there[parked]!.order > there[idea!]!.order, "behind it in Backlog");

	const queueHere = async (...ids: string[]) => {
		for (const ticket of ids) {
			const commented = await asTracker((tracker, ctx) => tracker.comment({ ticket, text: "Seen." }, ctx));
			await w.ticket(ticket, ({ syncedTicketAt }) => syncedTicketAt! >= commented.updatedAt);
		}
		const { tasks } = await w.board();
		return Object.values(tasks)
			.filter(({ workState }) => workState === "queued")
			.sort((a, b) => a.queueOrder! - b.queueOrder! || a.createdAt - b.createdAt)
			.map(({ id }) => id);
	};
	assert.deepEqual(await queueHere(waiting!, parked), [waiting, later, parked]);
	await w.person((board, ctx) => board.setTicket({ taskId: parked, holdQueue: false }, ctx));
	await trackerBoard((now) => now.tickets[parked]!.status === "todo");
	assert.deepEqual(await queueHere(waiting!), [waiting, later, parked]);

	await asTracker((tracker, ctx) => tracker.reorder({ status: "todo", ticketIds: [parked, later] }, ctx));
	await w.board(({ tasks }) => {
		const [one, two, three] = [parked, later, waiting!].map((id) => tasks[id]!.queueOrder!);
		return one! < two! && two! < three!;
	});
});

it("keeps the place that the queue was put in, also for a ticket that Tickets does not have yet", async () => {
	await w.close();
	// So that the queue is put in order before a pass has brought the ticket over.
	w = await world({
		chief: (copy) =>
			changeCopy(
				join(copy, "..", "tickets"),
				"server.ts",
				"const items = args.tickets;",
				"await new Promise((done) => setTimeout(done, 1_000));\n\t\t\tconst items = args.tickets;",
			),
	});
	await w.lead();
	await rules("hand");
	const parked = [await addHere("Parked", { holdQueue: true }), await addHere("Also", { holdQueue: true })];
	const first = await addHere("First");
	const ticket = { title: "Urgent", goal: "Do it.", useWorktree: false };
	const [{ id: urgent } = { id: "" }] = await w.person((board, ctx) => board.add({ tickets: [ticket] }, ctx));
	await w.person((board, ctx) => board.expedite({ taskId: urgent }, ctx));
	await trackerBoard((now) => now.tickets[urgent]?.order === 0 && now.tickets[first]!.order === 1);
	await w.person((board, ctx) => board.reorderQueue({ taskIds: [...parked, first, urgent] }, ctx));
	await trackerBoard((now) => now.tickets[first]!.order < now.tickets[urgent]!.order);
	const last = await addHere("Last");
	const { tasks } = await w.board();
	const places = [...parked, first, urgent, last].map((id) => tasks[id]!.queueOrder!);
	assert.deepEqual(
		places,
		[...places].sort((a, b) => a - b),
	);

	await w.person((board, ctx) => board.setTicket({ taskId: parked[0]!, holdQueue: false }, ctx));
	await trackerBoard(({ tickets }) => tickets[parked[0]!]!.status === "todo" && tickets[parked[0]!]!.order === 0);
	await w.board(({ tasks }) =>
		[first, urgent, last].every((id) => tasks[parked[0]!]!.queueOrder! < tasks[id]!.queueOrder!),
	);
});

const columnOf = ({ tickets }: TrackerBoard, status: TicketStatus) =>
	Object.values(tickets)
		.filter((ticket) => ticket.status === status)
		.sort(byColumnOrder)
		.map(({ id }) => id);
/** A world where no pass reads or writes Tickets while the file at `shut` is there, as it is from the start. */
async function shutWorld(): Promise<string> {
	await w.close();
	let shut = "";
	w = await world({
		chief: (copy) => {
			shut = join(copy, "..", "..", "shut");
			writeFileSync(shut, "");
			changeCopy(copy, "reconcile.ts", "import ", 'import { existsSync } from "node:fs";\nimport ');
			changeCopy(
				copy,
				"reconcile.ts",
				"syncWithTracker(side, root), context)",
				`existsSync(${JSON.stringify(shut)}) || syncWithTracker(side, root), context)`,
			);
		},
	});
	await w.lead();
	await rules("hand");
	return shut;
}
const addShut = async (title: string): Promise<string> => {
	const ticket = { title, goal: "Do it.", useWorktree: false, holdQueue: true };
	const [{ id } = { id: "" }] = await w.person((board, ctx) => board.add({ tickets: [ticket] }, ctx));
	return id;
};

it("keeps the order of the queue, for tickets that come into Tickets together and into Todo together", async () => {
	const shut = await shutWorld();
	const ids = [await addShut("Created first"), await addShut("Created second")];
	const queued = ids.toReversed();
	// An empty tracker takes both at once, in the order that the queue was put in.
	await w.person((board, ctx) => board.reorderQueue({ taskIds: queued }, ctx));
	assert.deepEqual(columnOf(await trackerBoard(), "backlog"), queued);
	for (const taskId of ids) await w.person((board, ctx) => board.setTicket({ taskId, holdQueue: false }, ctx));
	rmSync(shut);
	await createThere({ title: "Wakes Chief", status: "backlog" });
	const released = await trackerBoard((now) => ids.every((id) => now.tickets[id]!.status === "todo"));
	assert.deepEqual(columnOf(released, "todo"), queued);
});

it("puts Chief's tickets behind those that Tickets has before the first pass", async () => {
	const shut = await shutWorld();
	const there = await createThere({ title: "There", status: "backlog" }, { title: "Also", status: "backlog" });
	const first = await addShut("Before the first pass");
	const second = await addShut("Also before the first pass");
	await w.person((board, ctx) => board.reorderQueue({ taskIds: [second, first] }, ctx));
	rmSync(shut);
	assert.deepEqual(columnOf(await trackerBoard(), "backlog"), [...there, second, first]);
});

it("keeps what changed on each side at the same time", async () => {
	await w.lead();
	await rules("hand");
	const ids = [await addHere("One"), await addHere("Two"), await addHere("Three")];
	await Promise.all(
		ids.flatMap((id) => [
			w.person((board, ctx) => board.resolve({ taskId: id, reason: "Not needed." }, ctx)),
			changeThere(id, { priority: "high" }),
		]),
	);
	await trackerBoard(({ tickets }) => ids.every((id) => tickets[id]!.status === "done"));
	await w.board(({ tasks }) => ids.every((id) => tasks[id]!.priority === "high"));
	const { tickets } = await trackerBoard();
	const { tasks } = await w.board();
	for (const id of ids) assert.deepEqual([tickets[id]!.priority, tasks[id]!.workState], ["high", "resolved"]);
});

/** One pixel. */
const PICTURE = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);

it("brings a version 20 board with its proof and activity into Tickets", async () => {
	assert.equal(schemaFingerprint(PROJECT_20, "project"), "ba500c1cc209417d", "as it shipped");
	await w.close();
	let update = () => {};
	w = await world({
		chief: (copy) => {
			update = atVersion20(copy);
		},
	});
	const empty = fromOld(EMPTY_OLD_BOARD);
	const at = 1_798_300_000_000;
	await w.lead({
		...empty,
		chief: { ...empty.chief, session: w.h.session },
		decisions: [{ id: "d", question: "Format?", choice: "CSV", by: "Ann", at }],
		docs: [{ thingId: "plan", title: "Plan", addedAt: at }],
	});
	writeFileSync(join(w.folder, "shot.png"), PICTURE);
	const doer = await w.model("Doer", [
		callAnswer("codemode", {
			code: `${BOARD} const { ticket } = await board.status({});
				return board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, status: "done", outcome: "Done.",
					briefing: "You can export.", visuals: [{ caption: "The button", path: "shot.png" }] });`,
		}),
		"Reported.",
	]);
	const add = async (title: string, more: object = {}) => {
		const ticket = { title, goal: "Do it.", useWorktree: false, ...more };
		return (await w.person((board, ctx) => board.add({ tickets: [ticket] }, ctx)))[0]!.id;
	};
	await rules("hand");
	const ready = await add("Reported", { model: doer });
	const held = await add("Held", { holdQueue: true });
	const cancelled = await add("Cancelled");
	await w.person((board, ctx) => board.setTicket({ taskId: held, dependsOn: [cancelled] }, ctx));
	await w.person((board, ctx) => board.startQueued({ taskId: ready }, ctx));
	await w.person((board, ctx) => board.cancel({ taskId: cancelled }, ctx));
	const before: Ticket = await w.ticket(
		ready,
		({ workState, execution }) => workState === "ready" && execution === "idle",
	);
	assert.equal((await trackerBoard()).tickets[ready], undefined, "version 20 kept its tickets to itself");

	update();
	await w.server.apply(context);
	await w.board((board) => board.migratedToTickets === true);
	const { tickets } = await trackerBoard();
	assert.deepEqual(
		[ready, held, cancelled].map((id) => tickets[id]?.status),
		["in_review", "backlog", "cancelled"],
	);
	assert.deepEqual(tickets[held]!.dependsOn, [cancelled], "also on a ticket that is imported after it");
	const said = tickets[ready]!.activity.filter(({ kind }) => kind === "chief").map(({ said }) => said!.split(":")[0]);
	assert.deepEqual(
		said.slice(0, before.history!.length),
		before.history!.map(({ kind }) => kind),
	);
	const file = before.latestReport!.visuals![0]!.file;
	assert.deepEqual(
		tickets[ready]!.attachments.map((each) => each.file.id),
		[file.id],
	);
	const { data } = await asTracker((tracker, ctx) => tracker.proofFile({ ticket: ready, file: file.id }, ctx));
	assert.deepEqual(Buffer.from(data), PICTURE);
});

it("copies proof again that could not be copied, and keeps what changed in Tickets meanwhile", async () => {
	await w.close();
	let fails = "";
	let tries = "";
	w = await world({
		chief: (copy) => {
			fails = join(copy, "..", "proof-fails");
			tries = join(copy, "..", "proof-tries");
			writeFileSync(fails, "");
			const server = join(copy, "..", "tickets");
			changeCopy(
				server,
				"server.ts",
				"const store = await ctx.get(TicketProofStore, {});\n\t\t\tconst kept",
				`if (existsSync(${JSON.stringify(fails)})) {
				appendFileSync(${JSON.stringify(tries)}, "x");
				throw new Error("disk full");
			}
			await board.change((draft) => {
				ticketIn(draft, ref).title = "Renamed meanwhile";
				touch(ticketIn(draft, ref));
				return null;
			}, ctx);
			const store = await ctx.get(TicketProofStore, {});
			const kept`,
			);
			changeCopy(server, "server.ts", "import ", 'import { appendFileSync, existsSync } from "node:fs";\nimport ');
			changeCopy(copy, "tickets-sync.ts", "PROOF_RETRY_MS = 60_000", "PROOF_RETRY_MS = 1_000");
		},
	});
	await w.lead();
	await rules("hand");
	writeFileSync(join(w.folder, "shot.png"), PICTURE);
	const model = await w.model("Doer", [
		callAnswer("codemode", {
			code: `${BOARD} const { ticket } = await board.status({});
				return board.report({ taskId: ticket.taskId, attemptId: ticket.attemptId, status: "done", outcome: "Done.",
					briefing: "You can export.", visuals: [{ caption: "The button", path: "shot.png" }] });`,
		}),
		"Reported.",
	]);
	const [{ id } = { id: "" }] = await w.person((board, ctx) =>
		board.add({ tickets: [{ title: "Reported", goal: "Do it.", useWorktree: false, model }] }, ctx),
	);
	await w.person((board, ctx) => board.startQueued({ taskId: id }, ctx));
	await w.ticket(id, ({ workState, execution }) => workState === "ready" && execution === "idle");
	await trackerBoard((now) => now.tickets[id]?.status === "in_review");
	await changeThere(id, { priority: "high" });
	await w.ticket(id, ({ priority }) => priority === "high");
	await sleep(2_000, context);
	assert.ok(readFileSync(tries, "utf8").length <= 6, "it waits between tries");

	rmSync(fails);
	await sleep(1_100, context);
	await asTracker((tracker, ctx) => tracker.comment({ ticket: id, text: "Again." }, ctx));
	await trackerBoard((now) => now.tickets[id]!.attachments.length === 1);
	await w.ticket(id, ({ title }) => title === "Renamed meanwhile");
	const { tickets } = await trackerBoard();
	assert.deepEqual([tickets[id]!.title, tickets[id]!.priority], ["Renamed meanwhile", "high"]);
});

it("keeps a deployment target until Tickets has stopped the old thread", async () => {
	await w.close();
	let gate = "";
	w = await world({
		chief: (copy) => {
			gate = join(copy, "..", "..", "stopping");
			changeCopy(copy, "thread.ts", "import ", 'import { existsSync } from "node:fs";\nimport ');
			changeCopy(
				copy,
				"thread.ts",
				"const session = childSession!;",
				`while (existsSync(${JSON.stringify(gate)})) await sleep(20, root);\nconst session = childSession!;`,
			);
		},
	});
	await w.lead();
	await rules("hand");
	const merged = await addHere("Merged");
	await w.person((board, ctx) => board.resolve({ taskId: merged, reason: "Merged." }, ctx));
	const deploy = { goal: "Deploy.", useWorktree: false, deploy: "artemis", dependsOn: merged };
	const [one, two] = await w.person((board, ctx) =>
		board.add(
			{
				tickets: [
					{ ...deploy, title: "One" },
					{ ...deploy, title: "Two" },
				],
			},
			ctx,
		),
	);
	const start = (taskId: string) => w.person((board, ctx) => board.startQueued({ taskId }, ctx));
	await start(one!.id);
	await isWorking(one!.id);
	await trackerBoard(({ tickets }) => tickets[one!.id]?.status === "in_progress");
	writeFileSync(gate, "");
	try {
		await changeThere(one!.id, { status: "backlog" });
		await w.ticket(one!.id, (task) => task.halt !== undefined && task.workState === "queued");
		await assert.rejects(start(two!.id), /another deployment is in progress/);
	} finally {
		rmSync(gate);
	}
	await w.ticket(one!.id, (task) => task.halt === undefined);
	await start(two!.id);
	await isWorking(two!.id);
});
