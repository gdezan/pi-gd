import assert from "node:assert/strict";
import { it } from "node:test";
import {
	arr,
	bool,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	EpochMs,
	int,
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
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { STARTING_MODELS } from "../../orchestrate/presets.ts";
import { OldValue, StoredBoard } from "../board-store.ts";
import { BOARD, type Board, ChiefKind, Ship, Ticket, TicketReport } from "../contract.ts";
import { messages } from "../messages.ts";
import { EMPTY_OLD_BOARD, fromOld, type LeveledBoard, OldBoard, OldTask, Report } from "../migrate.ts";
import { chiefPlugin } from "../plugin.ts";
import { BoardValue, type ChiefThingId, ProjectValue } from "../project-board.ts";
import { modelOf, rulesOf } from "../rules.ts";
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
	members: { stored: StoredBoard, project: ProjectValue },
});
const inspectable = defineFacet((host, self) => {
	server.setup(host, self);
	host.serve(Inspection, ({ thing }, self) => ({
		stored: OldValue.at(self, thing).value,
		project: BoardValue.at(self, thing).value,
	}));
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

// The board's version 2 schema: three levels of tickets and a model for each helper role.
const without = (
	{ properties, required, ...schema }: Schema,
	gone: readonly string[],
	added: Parameters<typeof obj>[0],
) => {
	const fields = obj(added);
	return {
		...schema,
		properties: {
			...Object.fromEntries(Object.entries(properties as object).filter(([name]) => !gone.includes(name))),
			...(fields.properties as object),
		},
		required: [
			...(required as string[]).filter((name) => !gone.includes(name)),
			...((fields.required as string[] | undefined) ?? []),
		],
	} as unknown as Schema;
};
const fifthBoard = { ...BOARD, chief: without(BOARD.chief, ["sending"], {}) } as typeof BOARD;
const fifthTicket = without(Ticket, ["history", "untold"], {});
// Versions before 5: a report without its `prototype`.
const fourthTicket = without(fifthTicket, ["latestReport"], {
	latestReport: union([without(TicketReport, ["prototype"], {}), nul()]),
});
const leveledTicket = without(fourthTicket, ["slot", "slotWhy", "mode", "heavy", "design"], {
	level: oneOf("light", "standard", "heavy"),
	levelWhy: opt(str()),
	team: bool(),
});
const leveledRules = obj({
	ship: opt(Ship),
	threads: opt(int({ min: 1, max: 6 })),
	start: opt(oneOf("self", "hand")),
	chiefModel: opt(ModelChoice),
	levels: opt(obj({ light: opt(ModelChoice), standard: opt(ModelChoice), heavy: opt(ModelChoice) })),
	helpers: opt(
		obj({
			specialist: opt(ModelChoice),
			designer: opt(ModelChoice),
			worker: opt(ModelChoice),
			reviewer: opt(ModelChoice),
		}),
	),
});
const leveledWith = (ticket: Schema) =>
	union([
		obj({ ...fifthBoard, rules: leveledRules, tasks: map(ticket) }),
		nul(),
	]) as unknown as Schema<LeveledBoard | null>;
/** Chief as it was with `project` stored by version `version`, in `schema`. */
const chiefOf = <T extends LeveledBoard | Board>(version: number, schema: Schema<T | null>) => {
	const kind = chiefPlugin.thing("board", {
		version: version + 3,
		state: { project: schema },
		methods: {},
		ticks: { read: { label: messages.message("tickRead"), gives: ["project"], atLeast: viewer } },
	});
	const value = chiefPlugin.thingValue(kind, "project", { version, schema, empty: null });
	const server = defineFacet((host) => {
		thingServer(host, kind, {
			values: [value],
			implement: ({ self, thing }) => ({ project: () => value.at(self, thing).value }),
		});
	});
	return { value, server };
};
const secondProject = leveledWith(leveledTicket);
const second = chiefOf(2, secondProject);

// Version 1: also a report without its briefing and visuals.
const firstProject = leveledWith({
	...leveledTicket,
	properties: {
		...(leveledTicket.properties as object),
		latestReport: union([without(TicketReport, ["briefing", "visuals", "prototype"], {}), nul()]),
	},
} as unknown as Schema);
const first = chiefOf(1, firstProject);

/** `fromOld(board)` as it was while tickets had levels. */
const leveled = (changes: Partial<LeveledBoard["tasks"][string]>, rules: LeveledBoard["rules"] = {}): LeveledBoard => {
	const { slot: _slot, mode: _mode, ...ticket } = fromOld(board).tasks.t!;
	return {
		...fromOld(board),
		rules,
		tasks: { t: { ...ticket, level: "standard", team: true, ...changes } },
	};
};
it("opens a board whose reports have only text, and keeps every word of it through the next write", async () => {
	assert.equal(schemaFingerprint(firstProject, "project"), "1c1170fcab672507");
	const old = leveled({
		latestReport: {
			...report,
			notVerified: "Not on Windows.",
			commit: "87d29b9",
			checks: [{ command: "npm test", passed: true, detail: "38 tests" }],
		},
		review: { commit: "87d29b9", pass: true, at },
	});
	const { level: _level, team: _team, ...ticket } = old.tasks.t!;
	const stored = { ...old, tasks: { t: { ...ticket, slot: "lead", mode: "team" } } };
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: first.server },
		ChiefKind,
		context,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => first.value.start(thing, old, ctx), context);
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

it("moves levels and helper roles to the three models, and keeps what two of them chose", async () => {
	assert.equal(schemaFingerprint(secondProject, "project"), "d07f35c31d30e790");
	const model = (name: string) =>
		({ provider: "p" as ModelChoice["provider"], model: ids.model(name), thinking: "high" }) satisfies ModelChoice;
	const levels = { light: model("light"), standard: model("standard"), heavy: model("heavy") };
	const helpers = { specialist: model("specialist"), worker: model("worker"), reviewer: model("reviewer") };
	const { t } = leveled({}).tasks;
	const queued = {
		...t!,
		workState: "queued",
		execution: "idle",
		team: false,
		model: null,
		childSession: null,
	} as const;
	const old: LeveledBoard = {
		...leveled({}, { ship: "merge", threads: 2, levels, helpers }),
		tasks: {
			light: { ...queued, id: "light", level: "light", levelWhy: "One place" },
			standard: { ...queued, id: "standard", level: "standard" },
			heavy: { ...queued, id: "heavy", level: "heavy", team: true },
			named: { ...queued, id: "named", level: "heavy", model: model("named") },
		},
	};
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: second.server },
		ChiefKind,
		context,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => second.value.start(thing, old, ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const now = (await until(withTicks(ref, "read")!.project, () => true, ctx))!;
			assert.deepEqual(now.rules, {
				ship: "merge",
				threads: 2,
				models: { lead: levels.standard, worker: levels.light, reviewer: helpers.reviewer },
				heavy: levels.heavy,
			});
			assert.deepEqual(
				Object.values(now.tasks).map(({ id, slot, slotWhy, mode, model, heavy }) => [
					id,
					slot,
					slotWhy,
					mode,
					model?.model,
					heavy,
				]),
				[
					["light", "worker", "One place", "solo", undefined, undefined],
					["standard", "lead", undefined, "solo", undefined, undefined],
					["heavy", "lead", undefined, "team", undefined, true],
					["named", "lead", undefined, "solo", "named", undefined],
				],
			);
			const inherited = rulesOf(STARTING_MODELS, now.rules, {});
			assert.equal(modelOf(now.tasks.heavy!, inherited).model, "heavy", "also where only the shared rules named it");
			assert.equal("before" in now, false);
			await withTicks(ref, "use")!.attachDoc({ thingId: "next", title: "Next" }, ctx);
		});
		await k.host.root(async (ctx) => {
			const { project: stored } = await ctx.get(Inspection, { thing });
			assert.deepEqual(stored.value?.before, { levels, helpers }, "the next write keeps them too");
		}, context);
	} finally {
		await k.close();
	}
});

const modesWith = (ticket: Schema) =>
	union([
		obj({
			...fifthBoard,
			tasks: map(ticket),
			before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
		}),
		nul(),
	]) as unknown as Schema<Board | null>;
// Version 3: also a ticket without its `design`.
const thirdProject = modesWith(without(fourthTicket, ["design"], {}));
const third = chiefOf(3, thirdProject);
const fourthProject = modesWith(fourthTicket);
const fourth = chiefOf(4, fourthProject);

it("opens a board from before a report could name its prototype as it was", async () => {
	assert.equal(schemaFingerprint(fourthProject, "project"), "b26117f1d7f8a7c4");
	const old = fromOld(board);
	const design = { first: true, why: "Tabs or a drawer" };
	const stored = { ...old, tasks: { t: { ...old.tasks.t!, design } } };
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: fourth.server },
		ChiefKind,
		context,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => fourth.value.start(thing, stored, ctx), context);
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			assert.deepEqual(await until(withTicks(ref, "read")!.project, () => true, ctx), stored);
		});
	} finally {
		await k.close();
	}
});

it("opens a board from before the design step as it was, and keeps a ticket's design from then on", async () => {
	assert.equal(schemaFingerprint(thirdProject, "project"), "a671590a32580893");
	const old = fromOld(board);
	const kept = { ...old.tasks.t!, slot: "worker", slotWhy: "One place", mode: "relay", heavy: true } as const;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: third.server },
		ChiefKind,
		context,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => third.value.start(thing, { ...old, tasks: { t: kept } }, ctx), context);
		await k.world.reload(chiefPlugin.name, context, server);
		const design = { first: true, why: "Tabs or a drawer", asked: true };
		await k.holding(person, project, thing, async (ref, ctx) => {
			const held = withTicks(ref, "use")!;
			assert.deepEqual((await until(held.project, () => true, ctx)).tasks, { t: kept });
			await held.setTicket({ taskId: "t", design }, ctx);
		});
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const { t } = (await until(withTicks(ref, "read")!.project, () => true, ctx)).tasks;
			assert.deepEqual(t, { ...kept, design, updatedAt: t!.updatedAt });
		});
	} finally {
		await k.close();
	}
});

const fifthProject = union([
	obj({
		...fifthBoard,
		tasks: map(fifthTicket),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;
const fifth = chiefOf(5, fifthProject);

it("opens a board from before the activity as it was, and keeps each step from then on", async () => {
	assert.equal(schemaFingerprint(fifthProject, "project"), "13714e56b4676f1f");
	const old = fromOld(board);
	const { t: first, ...others } = old.tasks;
	const asked = {
		...first!.latestReport!,
		status: "needs_decision" as const,
		question: "Tabs or a drawer?",
		options: [{ label: "Tabs" }, { label: "Drawer", detail: "Leaves more room" }],
		prototype: ids.thing("directions", WidgetKind),
	} satisfies Ticket["latestReport"];
	const design = { first: true, why: "Tabs or a drawer" };
	const kept = { ...first!, workState: "needs_you", design, latestReport: asked } as const;
	const stored: Board = { ...old, tasks: { ...others, t: kept } };
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: fifth.server },
		ChiefKind,
		context,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => fifth.value.start(thing, stored, ctx), context);
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const held = withTicks(ref, "use")!;
			assert.deepEqual(await until(held.project, () => true, ctx), stored);
			await held.cancel({ taskId: "t", reason: "Not needed." }, ctx);
			const { t } = (await until(withTicks(ref, "read")!.project, () => true, ctx)).tasks;
			assert.deepEqual(t!.latestReport, asked, "the next write keeps it too");
			assert.partialDeepStrictEqual(t!.history, [{ kind: "closed", said: "Not needed." }]);
		});
	} finally {
		await k.close();
	}
});
