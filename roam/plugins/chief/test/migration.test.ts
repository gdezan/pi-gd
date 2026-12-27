import assert from "node:assert/strict";
import { it } from "node:test";
import {
	arr,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	EpochMs,
	map,
	nul,
	obj,
	oneOf,
	opt,
	type Schema,
	schemaFingerprint,
	str,
	union,
	until,
	viewer,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { OldValue, StoredBoard } from "../board-store.ts";
import { type Board, ChiefKind, Ticket, TicketReport } from "../contract.ts";
import { messages } from "../messages.ts";
import { EMPTY_OLD_BOARD, fromOld, OldBoard, OldTask, Report } from "../migrate.ts";
import { chiefPlugin } from "../plugin.ts";
import { type ChiefThingId, ProjectValue } from "../project-board.ts";
import server from "../server.ts";

const at = ids.epochMs(123);
const note = { topic: "Dates", text: "All dates are UTC." };
const report: NonNullable<OldTask["latestReport"]> = {
	attemptId: "a",
	at,
	status: "done",
	outcome: "Shipped",
	evidence: "Tested",
};
const task: OldTask = {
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
const board: OldBoard = {
	...EMPTY_OLD_BOARD,
	tasks: { t: task, previous: { ...task, id: "previous" } },
	revision: 10,
	autoPull: false,
	decisions: [{ id: "d", question: "Format?", choice: "CSV", by: "Chief", at }],
	docs: [{ thingId: "plan", title: "Plan", addedAt: at }],
};

// Restore the two fields of the version 3 JSON schema, including optional proposals in a report.
const oldReport = {
	...Report,
	properties: { ...(Report.properties as object), proposedLearnings: arr(obj({ topic: str(), text: str() })) },
};
const oldTask = {
	...OldTask,
	properties: { ...(OldTask.properties as object), latestReport: union([oldReport, nul()]) },
};
const oldBoard = {
	...OldBoard,
	required: [...(OldBoard.required as string[]), "memories"],
	properties: {
		...(OldBoard.properties as object),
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
	schema: oldBoard as Schema<OldBoard & Pick<typeof legacy, "memories">>,
	empty: { ...EMPTY_OLD_BOARD, memories: [] },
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
	members: { stored: StoredBoard },
});
const inspectable = defineFacet((host, self) => {
	server.setup(host, self);
	host.serve(Inspection, ({ thing }, self) => ({ stored: OldValue.at(self, thing).value }));
});

it("opens a version 3 board, keeping archived reports, decisions and docs through the next write", async () => {
	assert.equal(schemaFingerprint(oldBoard, "board-data"), "33640217e7645fec");
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: oldServer },
		ChiefKind,
		context,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => oldValue.start(thing, legacy, ctx), context);
		const other = await k.workspace(ids.session("other"));
		const notesOnly = await k.thingIn(other);
		await k.host.root(
			(ctx) => oldValue.start(notesOnly, { ...EMPTY_OLD_BOARD, memories: legacy.memories }, ctx),
			context,
		);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const current = withTicks(ref, "use")!;
			assert.deepEqual(await until(current.project, () => true, ctx), fromOld(board));
			await current.attachDoc({ thingId: "next", title: "Next" }, ctx);
		});
		await k.world.reload(chiefPlugin.name, context);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const now = await until(withTicks(ref, "read")!.project, () => true, ctx);
			assert.deepEqual(now, {
				...fromOld(board),
				revision: 11,
				docs: [...board.docs, { thingId: "next", title: "Next", addedAt: now.docs[1]?.addedAt }],
			});
		});
		await k.host.root(async (ctx) => {
			const current = await ctx.get(Inspection, { thing });
			assert.deepEqual(current.stored.value.board, board);
			assert.deepEqual(current.stored.value.legacy, {
				memories: legacy.memories,
				reports: [{ taskId: "t", attemptId: "a", at, proposedLearnings: [note] }],
			});
			const notes = await ctx.get(Inspection, { thing: notesOnly });
			assert.deepEqual(notes.stored.value.legacy?.memories, legacy.memories);
		}, context);
		await k.holding(await k.person("Sam", other), other, notesOnly, async (ref, ctx) => {
			assert.deepEqual(await until(withTicks(ref, "read")!.project, () => true, ctx), fromOld(EMPTY_OLD_BOARD));
		});
	} finally {
		await k.close();
	}
});

// The board's version 1 schema: a report without its briefing and visuals.
const {
	briefing: _briefing,
	visuals: _visuals,
	...oldReportFields
} = TicketReport.properties as Record<string, Schema>;
const [ofProject, none] = ProjectValue.anyOf as [Schema, Schema];
const firstTicket = {
	...Ticket,
	properties: {
		...(Ticket.properties as object),
		latestReport: union([{ ...TicketReport, properties: oldReportFields }, nul()]),
	},
};
const firstProject = {
	...ProjectValue,
	anyOf: [{ ...ofProject, properties: { ...(ofProject.properties as object), tasks: map(firstTicket) } }, none],
} as Schema<Board | null>;
const firstKind = chiefPlugin.thing("board", {
	version: 4,
	state: { project: firstProject },
	methods: {},
	ticks: { read: { label: messages.message("tickRead"), gives: ["project"], atLeast: viewer } },
});
const firstValue = chiefPlugin.thingValue(firstKind, "project", { version: 1, schema: firstProject, empty: null });
const firstServer = defineFacet((host) => {
	thingServer(host, firstKind, {
		values: [firstValue],
		implement: ({ self, thing }) => ({ project: () => firstValue.at(self, thing).value }),
	});
});

it("opens a board whose reports have only text, and keeps every word of it through the next write", async () => {
	assert.equal(schemaFingerprint(firstProject, "project"), "1c1170fcab672507");
	const stored: Board = {
		...fromOld(board),
		tasks: {
			t: {
				...fromOld(board).tasks.t!,
				latestReport: {
					...report,
					notVerified: "Not on Windows.",
					commit: "87d29b9",
					checks: [{ command: "npm test", passed: true, detail: "38 tests" }],
				},
				review: { commit: "87d29b9", pass: true, at },
			},
		},
	};
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: firstServer },
		ChiefKind,
		context,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => firstValue.start(thing, stored, ctx), context);
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const current = withTicks(ref, "use")!;
			assert.deepEqual(await until(current.project, () => true, ctx), stored);
			await current.attachDoc({ thingId: "next", title: "Next" }, ctx);
		});
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const now = await until(withTicks(ref, "read")!.project, () => true, ctx);
			assert.deepEqual(now.tasks, stored.tasks);
			assert.equal(now.revision, stored.revision + 1);
		});
	} finally {
		await k.close();
	}
});
