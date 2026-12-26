import assert from "node:assert/strict";
import { it } from "node:test";
import {
	arr,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	EpochMs,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type Schema,
	str,
	union,
	until,
	viewer,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { BoardValue, StoredBoard } from "../board-store.ts";
import { ChiefBoardData, ChiefKind, ChiefTask, ChildReport, EMPTY_BOARD } from "../contract.ts";
import { boardSide, type ChiefThingId } from "../launch.ts";
import { messages } from "../messages.ts";
import { chiefPlugin } from "../plugin.ts";
import { pruneBoard } from "../project-board.ts";
import server from "../server.ts";

const at = ids.epochMs(123);
const note = { topic: "Dates", text: "All dates are UTC." };
const report: ChildReport = { attemptId: "a", at, status: "done", outcome: "Shipped", evidence: "Tested" };
const task: ChiefTask = {
	id: "t",
	title: "Ship",
	goal: "Ship it",
	ownerChief: ids.session("owner"),
	createdAt: at,
	updatedAt: at,
	workState: "resolved",
	execution: "archived",
	subagentCount: 0,
	childSession: ids.session("child"),
	branch: "main",
	worktreeId: null,
	worktreePath: null,
	model: null,
	orchestrate: true,
	attempts: [{ id: "a", session: ids.session("child"), startedAt: at, endedAt: at, status: "reported" }],
	latestReport: report,
	decisionAnswer: null,
	acceptedAt: at,
	stalledNudges: 0,
};
const board: ChiefBoardData = {
	...EMPTY_BOARD,
	tasks: { t: task, previous: { ...task, id: "previous" } },
	revision: 10,
	autoPull: false,
	decisions: [{ id: "d", question: "Format?", choice: "CSV", by: "Chief", at }],
	docs: [{ thingId: "plan", title: "Plan", addedAt: at }],
};

// Restore the two fields of the version 3 JSON schema, including optional proposals in a report.
const oldReport = {
	...ChildReport,
	properties: { ...(ChildReport.properties as object), proposedLearnings: arr(obj({ topic: str(), text: str() })) },
};
const oldTask = {
	...ChiefTask,
	properties: { ...(ChiefTask.properties as object), latestReport: union([oldReport, nul()]) },
};
const oldBoard = {
	...ChiefBoardData,
	required: [...(ChiefBoardData.required as string[]), "memories"],
	properties: {
		...(ChiefBoardData.properties as object),
		tasks: map(oldTask),
		memories: arr(
			obj({
				id: str(),
				topic: str(),
				text: str(),
				sourceTaskId: opt(str()),
				sourceTitle: opt(str()),
				status: oneOf("curated", "proposed"),
				at: EpochMs,
			}),
		),
	},
};
const legacy = {
	...board,
	memories: [
		{ id: "m", ...note, text: "UTC only.", status: "curated", sourceTaskId: "t", at },
		{ id: "p", topic: "Units", text: "Metres", status: "proposed", sourceTaskId: "t", at },
	],
	tasks: { ...board.tasks, t: { ...task, latestReport: { ...report, proposedLearnings: [note] } } },
};
const oldKind = chiefPlugin.thing("board", {
	version: 2,
	state: { board: oldBoard },
	methods: {},
	ticks: { read: { label: messages.message("tickRead"), gives: ["board"], atLeast: viewer } },
});
const oldValue = chiefPlugin.thingValue(oldKind, "board-data", {
	version: 3,
	schema: oldBoard as Schema<ChiefBoardData & Pick<typeof legacy, "memories">>,
	empty: { ...EMPTY_BOARD, memories: [] },
});
const oldServer = defineFacet((host) => {
	thingServer(host, oldKind, {
		values: [oldValue],
		implement: ({ self, thing }) => ({ board: () => oldValue.at(self, thing).value }),
	});
});

const Inspection = chiefPlugin.local("test-inspection", {
	version: 1,
	params: { thing: str<ChiefThingId>() },
	members: { stored: StoredBoard, prune: method() },
});
const inspectable = defineFacet((host, self) => {
	server.setup(host, self);
	host.serve(Inspection, ({ thing }, self) => {
		const side = boardSide(self, thing);
		return {
			stored: BoardValue.at(self, thing).value,
			prune: async (ctx) => {
				await pruneBoard(side, ctx);
				return null;
			},
		};
	});
});

it("opens a version 3 board, keeping archived reports, decisions and docs through the next write", async () => {
	const machines = defineFacet((host) => {
		host.serve(MachineConnections, {
			compose: () => ({ reach: async () => undefined, status: () => "unavailable" as const }),
		});
	});
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: oldServer },
		ChiefKind,
		context,
		[{ name: "pi.environments", facet: machines }],
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => oldValue.start(thing, legacy, ctx), context);
		const other = await k.workspace(ids.session("other"));
		const notesOnly = await k.thingIn(other);
		await k.host.root(
			(ctx) => oldValue.start(notesOnly, { ...EMPTY_BOARD, memories: legacy.memories }, ctx),
			context,
		);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const current = withTicks(ref, "edit")!;
			assert.deepEqual(await until(current.board, () => true, ctx), board);
			await current.setAutoPull({ on: true }, ctx);
		});
		await k.world.reload(chiefPlugin.name, context);
		await k.holding(person, project, thing, async (ref, ctx) => {
			assert.deepEqual(await until(withTicks(ref, "read")!.board, () => true, ctx), {
				...board,
				revision: 11,
				autoPull: true,
			});
		});
		await k.host.root(async (ctx) => {
			const current = await ctx.get(Inspection, { thing });
			assert.deepEqual(current.stored.value.legacy, {
				memories: legacy.memories,
				reports: [{ taskId: "t", attemptId: "a", at, proposedLearnings: [note] }],
			});
			const notes = await ctx.get(Inspection, { thing: notesOnly });
			await notes.prune(ctx);
			assert.deepEqual(notes.stored.value.legacy?.memories, legacy.memories);
		}, context);
		await k.holding(await k.person("Sam", other), other, notesOnly, async (ref, ctx) => {
			assert.deepEqual(await until(withTicks(ref, "read")!.board, () => true, ctx), EMPTY_BOARD);
		});
	} finally {
		await k.close();
	}
});
