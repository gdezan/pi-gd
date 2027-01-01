import assert from "node:assert/strict";
import { it } from "node:test";
import {
	arr,
	bool,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	EpochMs,
	int,
	type JsonValue,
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
import type { WidgetId } from "@earendil-works/pi-roam/v1/html-widgets";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { BaseTold } from "../../gd-git/contract.ts";
import { DEFAULT_OVERRIDES } from "../../orchestrate/contract.ts";
import { serveMachines } from "../../orchestrate/machines.server.ts";
import { orchestratePlugin } from "../../orchestrate/plugin.ts";
import { type StoredBoard as KeptBoard, ProjectValue, storedBoard } from "../board-document.ts";
import { OldValue, StoredBoard } from "../board-store.ts";
import {
	BOARD,
	type Board,
	ChiefKind,
	DesignRound,
	ReportVisual,
	Ship,
	type Ticket,
	TicketAnswer,
	type TicketCheck,
	TicketDesign,
	TicketEvent,
	TicketQuestion,
	TicketReport,
	TicketReview,
} from "../contract.ts";
import { keptFiles } from "../design-rounds.ts";
import { chooserOf, comesFirst } from "../design-rules.ts";
import { messages } from "../messages.ts";
import {
	Answer,
	type AnsweredBoard,
	EMPTY_OLD_BOARD,
	fromOld,
	type LeveledBoard,
	OldBoard,
	OldTask,
	Report,
} from "../migrate.ts";
import { chiefPlugin } from "../plugin.ts";
import { type ChiefThingId, nextRevision } from "../project-board.ts";
import { refineDesign } from "../questions.ts";
import { modelOf, rulesOf } from "../rules.ts";
import server from "../server.ts";
import { checkVerdict, ship, shipIfCleared } from "../shipping.ts";
import { awaitsMergeCheck } from "../standing.ts";
import { boardAsKept } from "./copied.ts";
import {
	asCounted,
	BOARD_20,
	LegacyDecision,
	PROJECT_20,
	PROJECT_21,
	PROJECT_22,
	PROJECT_23,
	PROJECT_24,
	PROJECT_25,
	PROJECT_26,
	PROJECT_27,
	PROJECT_28,
	SLOTTED_BOARD,
	unsyncedTicket,
	without,
} from "./legacy.ts";

/** Chief reads the machines that Orchestrate's server part tries. */
const BESIDE = [{ name: orchestratePlugin.name, facet: defineFacet((host) => serveMachines(host)) }];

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
		project: storedBoard(self, thing).value,
	}));
});

it("opens a version 3 board, keeping archived reports, decisions and docs through the next write", async () => {
	assert.equal(schemaFingerprint(oldBoard, "board-data"), "33640217e7645fec");
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: oldServer },
		ChiefKind,
		context,
		BESIDE,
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
			await current.hold({ until: null }, ctx);
		});
		await k.world.reload(chiefPlugin.name, context);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const now = await until(withTicks(ref, "read")!.project, () => true, ctx);
			assert.deepEqual(now, fromOld(board));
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
/** Until version 20: a ticket that claimed nothing. */
const unclaimedTicket = without(unsyncedTicket, ["claims", "resumes", "questions"], {
	questions: arr(without(TicketQuestion, ["claim", "blocker"], {})),
});
/** Until version 19: a ticket that did not say which worktree was being made for it. */
const unmadeTicket = without(unclaimedTicket, ["making"], {});
/** Until version 18: a ticket that waited on one other at most. */
const singleTicket = without(unmadeTicket, ["dependsOn"], { dependsOn: opt(str()) });
/** Until version 17: a ticket whose merge was not tried before its review. */
const uncheckedTicket = without(singleTicket, ["mergeCheck", "history"], {
	history: opt(
		arr(
			without(TicketEvent, ["kind"], {
				kind: oneOf(
					"started",
					"reminded",
					"stalled",
					"told",
					"asked",
					"blocked",
					"answered",
					"answerTakenBack",
					"reported",
					"failed",
					"returned",
					"notPassed",
					"passed",
					"accepted",
					"conflict",
					"refused",
					"shipped",
					"takenBack",
					"closed",
				),
			}),
		),
	),
});
/** Until version 15: pictures with no design beside them, a review that compared none, and no change of a design to agree to. */
const unpaired = { visuals: opt(arr(without(ReportVisual, ["design"], {}))) };
const OldReport = without(TicketReport, ["visuals"], unpaired);
const OldQuestion = without(TicketQuestion, ["change", "claim", "blocker"], {});
const OldTicket = without(uncheckedTicket, ["latestReport", "review", "answers", "questions", "designRounds"], {
	latestReport: union([OldReport, nul()]),
	review: opt(without(TicketReview, ["designs"], {})),
	answers: opt(arr(without(TicketAnswer, ["agreed", "change", "withdrawn"], {}))),
	questions: arr(OldQuestion),
	designRounds: opt(arr(without(DesignRound, ["visuals"], unpaired))),
});
/** Until version 10: a report whose checks only passed or failed. */
const reportWithout = (...gone: readonly string[]) => ({
	latestReport: union([
		without(OldReport, [...gone, "revision", "checks"], {
			checks: opt(arr(obj({ command: str(), passed: bool(), detail: opt(str()) }))),
		}),
		nul(),
	]),
});
/** Until version 5: a report without its `prototype`. */
const unprototyped = reportWithout("prototype");
/** Until version 14: a design without its `major`, and no design rules. */
const DESIGN_RULES = ["designRules", "designAs"] as const;
const unruledDesign = { design: opt(without(TicketDesign, ["major"], {})) };
/** Until version 19: a board that said nothing of machines that are out. */
const { outages: _outages, ...UNLOST } = BOARD_20;
const BEFORE_OUTAGES = { ...UNLOST, tasks: map(unmadeTicket) } as typeof UNLOST;
const UNRULED = {
	...BEFORE_OUTAGES,
	rules: without(SLOTTED_BOARD.rules, ["designRules"], {}),
} as typeof BEFORE_OUTAGES;
/** Until version 7: a decision without what it was `about`. */
const BEFORE_ABOUT = { ...UNRULED, decisions: arr(without(LegacyDecision, ["about"], {})) };
/** Until version 6: a board without its activity. */
const BEFORE_HISTORY = { ...BEFORE_ABOUT, chief: without(BOARD.chief, ["sending"], {}) } as typeof BEFORE_ABOUT;
const ACTIVITY = ["history", "untold"] as const;
/** Until version 8: a ticket without its design's choice, and a question without its prototype's version. */
const DESIGN_WAIT = ["designChoice", "halt"] as const;
/** Until version 13: a ticket that did not count its reports. */
const COUNTED = ["reportRevision"] as const;
const unnumbered = { latestReport: union([without(OldReport, ["revision"], {}), nul()]) };
/** Until version 10: also without the checks of its earlier reports. */
const CHECKS = ["earlierChecks", ...COUNTED] as const;
/** Until version 12: a ticket without its design's rounds. */
const ROUNDS = ["designRounds"] as const;
/** Until version 11: a ticket without what was asked of its design. */
const WISHES = ["designWishes", ...ROUNDS] as const;
/** Until version 9: a ticket without the answers it got. */
const ANSWERS = ["answers"] as const;
/** Until version 7: a ticket's one question was its report's. */
const answered = { decisionAnswer: union([Answer, nul()]) };
const leveledTicket = without(
	OldTicket,
	[
		"slot",
		"slotWhy",
		"mode",
		"heavy",
		"design",
		"latestReport",
		"questions",
		"mail",
		...ACTIVITY,
		...DESIGN_WAIT,
		...CHECKS,
		...WISHES,
		...ANSWERS,
		...DESIGN_RULES,
	],
	{
		...answered,
		...unprototyped,
		level: oneOf("light", "standard", "heavy"),
		levelWhy: opt(str()),
		team: bool(),
	},
);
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
		obj({ ...BEFORE_HISTORY, rules: leveledRules, tasks: map(ticket) }),
		nul(),
	]) as unknown as Schema<LeveledBoard | null>;
/** A board's tickets as versions up to 27 stored them; those from while they had levels stay as they are. */
const slottedTasks = <T extends { readonly tasks: Readonly<Record<string, object>> }>({ tasks, ...kept }: T) => ({
	...kept,
	tasks: Object.fromEntries(
		Object.entries(tasks).map(([id, ticket]) => {
			if (!("orchestrate" in ticket)) return [id, ticket];
			const { orchestrate, ...rest } = ticket;
			return [id, { ...rest, slot: "lead", mode: orchestrate === true ? "team" : "solo" }];
		}),
	),
});

/** A board as a version up to 20 stored it, beside which stood the project's decisions and documents. */
const withKnowledge = <T extends Parameters<typeof asCounted>[0]>(value: T) => ({
	...asCounted(slottedTasks(value)),
	decisions: board.decisions,
	docs: board.docs,
});
/** Chief as it was with `project` stored by version `version`, in `schema`. */
const chiefOf = <T extends LeveledBoard | AnsweredBoard | Board>(version: number, schema: Schema<T | null>) => {
	const kind = chiefPlugin.thing("board", {
		version: version + 3,
		state: { project: schema as unknown as Schema<JsonValue> },
		methods: {},
		ticks: { read: { label: messages.message("tickRead"), gives: ["project"], atLeast: viewer } },
	});
	const value = chiefPlugin.thingValue(kind, "project", {
		version,
		schema: schema as unknown as Schema<JsonValue>,
		empty: null,
	});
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
		...reportWithout("briefing", "visuals", "prototype"),
	},
} as unknown as Schema);
const first = chiefOf(1, firstProject);

/** `fromOld(board)` as it was while tickets had levels. */
const leveled = (changes: Partial<LeveledBoard["tasks"][string]>, rules: LeveledBoard["rules"] = {}): LeveledBoard => {
	const { orchestrate: _orchestrate, questions: _questions, mail: _mail, ...ticket } = fromOld(board).tasks.t!;
	return {
		...fromOld(board),
		rules,
		tasks: { t: { ...ticket, decisionAnswer: null, level: "standard", team: true, ...changes } },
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
		} as unknown as TicketReport,
		review: { commit: "87d29b9", pass: true, at },
	});
	const { level: _level, team: _team, decisionAnswer: _answer, ...ticket } = old.tasks.t!;
	const check = { command: "npm test", result: "passed", detail: "38 tests" };
	const checks = [{ id: `${at}:0`, ...check, purpose: "required", attemptId: "a", commit: "87d29b9", at }];
	const latestReport = { ...ticket.latestReport, checks };
	const stored = {
		...old,
		tasks: { t: { ...ticket, latestReport, orchestrate: true, questions: [], mail: [] } },
	};
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: first.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => first.value.start(thing, withKnowledge(old), ctx), context);
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const current = withTicks(ref, "use")!;
			assert.deepEqual(await until(current.project, () => true, ctx), stored);
			await current.hold({ until: null }, ctx);
		});
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const now = await until(withTicks(ref, "read")!.project, () => true, ctx);
			assert.deepEqual(now.tasks, stored.tasks);
		});
	} finally {
		await k.close();
	}
});

it("moves levels and helper roles to the Default model and the reviewer, and keeps what two of them chose", async () => {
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
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => second.value.start(thing, withKnowledge(old), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const now = (await until(withTicks(ref, "read")!.project, () => true, ctx))!;
			assert.deepEqual(now.rules, {
				ship: "merge",
				threads: 2,
				defaultModel: levels.standard,
				reviewer: helpers.reviewer,
				heavy: levels.heavy,
			});
			assert.deepEqual(
				Object.values(now.tasks).map(({ id, orchestrate, model, heavy }) => [id, orchestrate, model?.model, heavy]),
				[
					["light", false, undefined, undefined],
					["standard", false, undefined, undefined],
					["heavy", true, undefined, true],
					["named", false, "named", undefined],
				],
			);
			const inherited = rulesOf(DEFAULT_OVERRIDES, now.rules, {});
			assert.equal(modelOf(now.tasks.heavy!, inherited).model, "heavy", "also where only the shared rules named it");
			assert.equal("before" in now, false);
			await withTicks(ref, "use")!.hold({ until: null }, ctx);
		});
		await k.host.root(async (ctx) => {
			const { project: stored } = await ctx.get(Inspection, { thing });
			assert.deepEqual(stored.value?.before, { levels, helpers }, "the next write keeps them too");
		}, context);
	} finally {
		await k.close();
	}
});

/** The board of versions 3 to 6, which differ in a ticket. */
const slottedWith = (gone: readonly string[], report: object) =>
	union([
		obj({
			...(gone.some((name) => name === "history") ? BEFORE_HISTORY : BEFORE_ABOUT),
			tasks: map(
				without(
					OldTicket,
					[
						...gone,
						...DESIGN_WAIT,
						...CHECKS,
						...WISHES,
						...ANSWERS,
						...DESIGN_RULES,
						...Object.keys(report),
						"questions",
						"mail",
						"design",
					],
					{
						...(gone.some((name) => name === "design") ? {} : unruledDesign),
						...answered,
						...report,
					},
				),
			),
			before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
		}),
		nul(),
	]) as unknown as Schema<AnsweredBoard | null>;
const design = { first: true, why: "Tabs or a drawer", asked: true };
const history: TicketEvent[] = [{ kind: "reported", at, said: "Potted." }];
const sending = {
	batchId: "news",
	text: "Shipped.",
	urgent: false,
	news: [{ id: "t", title: "T", at, shipped: true }],
};
const prototype = "01a2bb00-0000-7000-8000-000000000001" as WidgetId;
for (const [version, gone, less, fingerprint, chosen, tried] of [
	[3, ["design", ...ACTIVITY], unprototyped, "a671590a32580893", {}, {}],
	[4, ACTIVITY, unprototyped, "b26117f1d7f8a7c4", { design }, {}],
	[5, ACTIVITY, reportWithout(), "13714e56b4676f1f", { design }, { prototype }],
	[6, [], reportWithout(), "40016f66485d35ab", { design, history, untold: { batchId: "news" } }, { prototype }],
] as const)
	it(`opens a version ${version} board with its design choices, and leaves an open question with the person`, async () => {
		const schema = slottedWith(gone, less);
		assert.equal(schemaFingerprint(schema, "project"), fingerprint);
		const before = chiefOf(version, schema);
		const old = fromOld(board);
		const chief = version === 6 ? { ...old.chief, sending } : old.chief;
		const { questions: _questions, mail: _mail, ...base } = old.tasks.t!;
		const kept = { ...base, orchestrate: true, heavy: true, ...chosen } as const;
		const asks = { ...report, status: "needs_decision", question: "Which format?", ...tried } as const;
		const answer = { choice: "CSV", by: "Ann", at };
		const tasks = {
			t: { ...kept, decisionAnswer: null },
			open: { ...kept, id: "open", workState: "needs_you", latestReport: asks, decisionAnswer: null },
			answered: { ...kept, id: "answered", workState: "working", latestReport: asks, decisionAnswer: answer },
		} as const;
		const k = await kindServer(
			{ name: chiefPlugin.name, root: import.meta.dirname, server: before.server },
			ChiefKind,
			context,
			BESIDE,
		);
		try {
			const project = await k.workspace(ids.session("project"));
			const person = await k.person("Ann", project);
			const thing = await k.thingIn(project);
			await k.host.root((ctx) => before.value.start(thing, withKnowledge({ ...old, chief, tasks }), ctx), context);
			await k.world.reload(chiefPlugin.name, context, server);
			await k.holding(person, project, thing, async (ref, ctx) => {
				const held = withTicks(ref, "use")!;
				const { tasks: now, ...rest } = await until(held.project, () => true, ctx);
				assert.deepEqual(rest.chief, chief);
				assert.deepEqual(now.t, { ...kept, questions: [], mail: [] });
				const [open] = now.open!.questions;
				assert.partialDeepStrictEqual(open, { waitsFor: "person", question: "Which format?", ...tried });
				assert.partialDeepStrictEqual(now.open!.latestReport, tried);
				assert.partialDeepStrictEqual(now.answered!.questions, [{ answer: { ...answer, told: true } }]);
				assert.equal(now.answered!.designChoice, undefined, "a name says not that a person chose");
				assert.equal((await until(held.lead, () => true, ctx)).waiting, 1);
				await held.setTicket({ taskId: "t", design }, ctx);
			});
			await k.world.reload(chiefPlugin.name, context, server);
			await k.holding(person, project, thing, async (ref, ctx) => {
				const { t } = (await until(withTicks(ref, "read")!.project, () => true, ctx)).tasks;
				assert.deepEqual(t, { ...kept, design, questions: [], mail: [], updatedAt: t!.updatedAt });
			});
		} finally {
			await k.close();
		}
	});

const seventhProject = union([
	obj({
		...UNRULED,
		tasks: map(
			without(
				OldTicket,
				[...DESIGN_WAIT, ...CHECKS, ...WISHES, ...ANSWERS, ...DESIGN_RULES, "latestReport", "questions", "design"],
				{
					...unruledDesign,
					...reportWithout(),
					questions: arr(without(OldQuestion, ["version"], {})),
				},
			),
		),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;
const seventh = chiefOf(7, seventhProject);

it("opens a version 7 board with its questions, letters, activity and news, and keeps only a design that a person picked", async () => {
	assert.equal(schemaFingerprint(seventhProject, "project"), "e5acdca1a06471ca", "as it shipped");
	const old = fromOld(board);
	const kept: Ticket = { ...old.tasks.t!, design, history, untold: { batchId: "news" }, workState: "working" };
	const asks = { id: "q", waitsFor: "person", question: "Which one?", prototype, at } as const;
	const options = [{ label: "Tabs", detail: "A quick look" }, { label: "Columns" }];
	const given = (choice: string, more = {}) => ({ choice, by: "Ann", byPerson: true, at, decisionId: "d1", ...more });
	const letter = { id: "chief-answer:q:123", text: "Answer: Columns", sending: true };
	const tasks: Record<string, Ticket> = {
		open: { ...kept, id: "open", workState: "needs_you", questions: [{ ...asks, options }] },
		format: { ...kept, id: "format", questions: [{ ...asks, prototype: undefined!, waitsFor: "chief" }] },
		chosen: { ...kept, id: "chosen", questions: [{ ...asks, options, answer: given("Columns") }], mail: [letter] },
		words: { ...kept, id: "words", questions: [{ ...asks, answer: given("", { customText: "Wider", told: true }) }] },
		dropped: { ...kept, id: "dropped" },
		agents: {
			...kept,
			id: "agents",
			questions: [{ ...asks, options, answer: { ...given("Tabs"), byPerson: false } }],
		},
		other: { ...kept, id: "other", questions: [{ ...asks, options, answer: given("Drawer") }] },
		named: { ...kept, id: "named", questions: [{ ...asks, id: `named:${at}`, options, answer: given("Tabs") }] },
	};
	const stored = JSON.parse(JSON.stringify({ ...old, chief: { ...old.chief, sending }, tasks })) as Board;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: seventh.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => seventh.value.start(thing, withKnowledge(stored), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		const choice = { by: "Ann", at, prototype };
		const expected = {
			...stored.tasks,
			chosen: { ...stored.tasks.chosen, designChoice: { ...choice, choice: "Columns", questionId: "q" } },
		};
		await k.host.root(async (ctx) => {
			const { project: now } = await ctx.get(Inspection, { thing });
			assert.deepEqual(now.value, { ...stored, tasks: expected });
		}, context);
		await k.holding(person, project, thing, (ref, ctx) => withTicks(ref, "use")!.hold({ until: null }, ctx));
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			const { project: now } = await ctx.get(Inspection, { thing });
			for (const [id, { questions, mail, designChoice, untold, history }] of Object.entries(expected))
				assert.partialDeepStrictEqual(
					now.value!.tasks[id],
					{ questions, mail, ...(designChoice && { designChoice }), untold, history },
					`the next write keeps ${id}`,
				);
			assert.deepEqual(now.value!.chief.sending, sending);
		}, context);
	} finally {
		await k.close();
	}
});

/** The board of version 8, where each answer became a decision of the project. */
const eighthProject = union([
	obj({
		...UNRULED,
		tasks: map(
			without(OldTicket, [...CHECKS, ...WISHES, ...ANSWERS, ...DESIGN_RULES, "latestReport", "design"], {
				...unruledDesign,
				...reportWithout(),
			}),
		),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;

it("keeps every decision and design choice of a version 8 board, and undoes an answer that became one", async () => {
	assert.equal(schemaFingerprint(eighthProject, "project"), "8d393a9e975c7b41", "as it shipped");
	const before = chiefOf(8, eighthProject);
	const base = fromOld(board);
	const answered = (id: string, workState: "working" | "resolved") => ({
		...base.tasks.t!,
		id,
		workState,
		questions: [
			{
				id: `${id}-asks`,
				waitsFor: "chief" as const,
				question: `Which ${id}?`,
				at,
				answer: { choice: "This", by: "Ann", byPerson: true, at, decisionId: `${id}-decision`, told: true },
			},
		],
	});
	const folder = answered("folder", "resolved");
	const picked = {
		...folder.questions[0]!,
		waitsFor: "person" as const,
		prototype,
		version: 2,
		options: [{ label: "This" }],
	};
	const designChoice = { choice: "This", by: "Ann", at, questionId: "folder-asks", prototype, version: 2 };
	const old: Board = {
		...base,
		tasks: {
			branch: answered("branch", "working"),
			folder: { ...folder, design, designChoice, questions: [picked] },
			reopened: { ...folder, id: "reopened", design, questions: [picked] },
		},
	};
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: before.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => before.value.start(thing, withKnowledge(old), ctx), context);
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const held = withTicks(ref, "use")!;
			assert.deepEqual(boardAsKept(await until(held.project, () => true, ctx)), old, "it opens as it was");
			const back = await held.undoDecision(
				{ taskId: "branch", questionId: "branch-asks", decisionId: "branch-decision" },
				ctx,
			);
			assert.equal(back.workState, "needs_you");
		});
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const now = await until(withTicks(ref, "read")!.project, () => true, ctx);
			assert.deepEqual(now.tasks.folder, old.tasks.folder);
			assert.deepEqual(now.tasks.reopened, old.tasks.reopened, "a choice that was dropped stays so");
		});
	} finally {
		await k.close();
	}
});

/** The board of version 9, where a check only passed or failed. */
const ninthProject = union([
	obj({
		...UNRULED,
		tasks: map(
			without(OldTicket, [...CHECKS, ...WISHES, ...DESIGN_RULES, "latestReport", "design"], {
				...unruledDesign,
				...reportWithout(),
			}),
		),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;
const ninth = chiefOf(9, ninthProject);

it("opens a version 9 board with each check as a required one, and leaves its answers, activity and designs as they were", async () => {
	assert.equal(schemaFingerprint(ninthProject, "project"), "bf4949d181073458", "as it shipped");
	const old = fromOld(board);
	const options = [{ label: "Tabs" }, { label: "Columns" }];
	const answered = { choice: "Tabs", by: "Ann", byPerson: true, at, decisionId: "d1", told: true };
	const asks = { id: "q", waitsFor: "person", question: "Which one?", options, prototype, version: 1, at } as const;
	const designChoice = { choice: "Tabs", by: "Ann", at, questionId: "q", prototype, version: 1 };
	const answers = [{ id: "d1", question: "Which one?", choice: "Tabs", prototype, by: "Ann", at }];
	const said = { ...report, commit: "87d29b9" };
	const kept: Ticket = {
		...old.tasks.t!,
		workState: "ready",
		design,
		history,
		answers,
		untold: { batchId: "news" },
		questions: [{ ...asks, answer: answered }],
	};
	const failing = [
		{ command: "npm test", passed: true, detail: "38 tests" },
		{ command: "live check", passed: false, detail: "Not run" },
	];
	const withChecks = (checks: readonly object[]) => ({ ...said, checks }) as unknown as TicketReport;
	const tasks: Record<string, Ticket> = {
		failing: { ...kept, id: "failing", designChoice, latestReport: withChecks(failing) },
		passing: { ...kept, id: "passing", designChoice, latestReport: withChecks(failing.slice(0, 1)) },
		// A newer prototype dropped its choice.
		open: { ...kept, id: "open", halt: { id: "h", who: "all" }, latestReport: said },
	};
	const stored = JSON.parse(JSON.stringify({ ...old, tasks })) as Board;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: ninth.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => ninth.value.start(thing, withKnowledge(stored), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			const now = (await ctx.get(Inspection, { thing })).project.value!;
			const { failing: failed, passing, open } = now.tasks;
			const of = { purpose: "required", attemptId: "a", commit: "87d29b9", at };
			const PASS = { revision: null, commit: "87d29b9", pass: true };
			const checks = [
				{ id: `${at}:0`, command: "npm test", result: "passed", detail: "38 tests", ...of },
				{ id: `${at}:1`, command: "live check", result: "failed", detail: "Not run", ...of },
			];
			assert.deepEqual(failed, { ...stored.tasks.failing, latestReport: { ...said, checks } });
			assert.deepEqual(open, stored.tasks.open);
			assert.throws(() => checkVerdict(failed!, PASS), /live check failed/);
			assert.throws(() => checkVerdict(open!, PASS), /no required check/);
			// Read-only work, so that no review of its own is asked for on top of what was stored.
			const read = { ...passing!, useWorktree: false };
			assert.throws(() => checkVerdict(read, PASS), /no copy was kept of the approved design "Tabs"/);
			const { designChoice: _chosen, ...undesigned } = read;
			checkVerdict(undesigned, PASS);
		}, context);
	} finally {
		await k.close();
	}
});

/** Until version 14: a ticket without its design rules. */
const unruledTicket = without(OldTicket, [...DESIGN_RULES, "design"], unruledDesign);

/** The board of version 10, where a wish for other directions was an answer of its round. */
const tenthProject = union([
	obj({
		...UNRULED,
		tasks: map(without(unruledTicket, [...WISHES, ...COUNTED, "latestReport"], unnumbered)),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;

it("keeps the checks, answers and design choice of a version 10 board, and refines that design", async () => {
	assert.equal(schemaFingerprint(tenthProject, "project"), "15c3fbecd73921a9", "as it shipped");
	const before = chiefOf(10, tenthProject);
	const base = fromOld(board);
	const answer = { choice: "Dot", by: "Ann", byPerson: true, at, decisionId: "picked", told: true };
	const asks = {
		id: "asks",
		waitsFor: "person" as const,
		question: "Which mark?",
		options: [{ label: "Dot" }, { label: "Corner" }],
		at,
		prototype,
		version: 2,
		answer,
	};
	const icons = { id: "icons", question: "Which icons?", choice: "Material", by: "Ann", at };
	const of = { purpose: "optional", attemptId: "a", at } as const;
	const skipped = { id: "c", command: "npm run bench", result: "skipped", detail: "No device", ...of } as const;
	const task: Ticket = {
		...base.tasks.t!,
		workState: "ready",
		design,
		designChoice: { choice: "Dot", by: "Ann", at, questionId: "asks", prototype, version: 2 },
		questions: [asks],
		latestReport: { ...report, checks: [skipped] },
		answers: [icons, { id: "picked", question: "Which mark?", choice: "Dot", prototype, by: "Ann", at }],
	};
	const old: Board = { ...base, tasks: { t: task } };
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: before.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => before.value.start(thing, withKnowledge(old), ctx), context);
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			assert.deepEqual(
				boardAsKept(await until(withTicks(ref, "use")!.project, () => true, ctx)),
				old,
				"it opens as it was",
			);
		});
	} finally {
		await k.close();
	}
	refineDesign(
		task,
		"asks",
		{
			...{ how: "riff", directions: ["Dot"], words: "Calmer", by: "Chief", byPerson: false, decisionId: "picked" },
		},
		2,
	);
	assert.deepEqual([task.answers, task.designChoice, task.workState], [[icons], undefined, "working"]);
	assert.partialDeepStrictEqual(task.designWishes, [{ how: "riff", words: "Calmer", version: 2 }]);
});

/** The board of version 11, where a design's earlier rounds were gone. */
const eleventhProject = union([
	obj({
		...UNRULED,
		tasks: map(without(unruledTicket, [...ROUNDS, ...COUNTED, "latestReport"], unnumbered)),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;

it("opens a version 11 board as it was, and makes a round of directions that are answered or refined after that", async () => {
	assert.equal(schemaFingerprint(eleventhProject, "project"), "8a8595bb394417cc", "as it shipped");
	const before = chiefOf(11, eleventhProject);
	const base = fromOld(board);
	const answer = { choice: "Tabs", by: "Ann", byPerson: true, at, decisionId: "d2", told: true };
	const options = [{ label: "Tabs" }];
	const asks = { waitsFor: "person", question: "Which one?", options, at, prototype, version: 2 } as const;
	const of = { questionId: "q", prototype, version: 2, by: "Chief", byPerson: false, at };
	const wished = { id: "d1", how: "riff", directions: [{ label: "Tabs" }], words: "Flatter", ...of } as const;
	const run = { command: "npm test", purpose: "required", attemptId: "a", commit: "87d29b9", at } as const;
	const again: TicketCheck = {
		...run,
		id: "c2",
		result: "passed",
		applies: [{ commit: "9a", why: "Words only", at }],
	};
	const t: Ticket = {
		...base.tasks.t!,
		workState: "working",
		design,
		designChoice: { choice: "Tabs", by: "Ann", at, questionId: "q", prototype, version: 2 },
		designWishes: [{ ...wished, directions: [{ label: "Tabs" }] }],
		questions: [{ ...asks, options, id: "q", answer }],
		answers: [{ id: "d2", question: "Which one?", choice: "Tabs", prototype, by: "Ann", at }],
		earlierChecks: [{ ...run, id: "c1", result: "failed", supersededBy: "c2" }],
		latestReport: { ...report, commit: "87d29b9", checks: [again] },
	};
	const old: Board = { ...base, tasks: { t } };
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: before.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => before.value.start(thing, withKnowledge(old), ctx), context);
		await k.world.reload(chiefPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			assert.deepEqual(
				boardAsKept(await until(withTicks(ref, "use")!.project, () => true, ctx)),
				old,
				"it opens as it was",
			);
		});
	} finally {
		await k.close();
	}
	const wish = {
		how: "adjust",
		directions: [],
		words: "Wider",
		by: "Chief",
		byPerson: false,
		decisionId: "d2",
	} as const;
	refineDesign(t, "q", wish, 2);
	assert.deepEqual(
		t.designRounds!.map(({ feedback }) => feedback.map((said) => [said.how ?? said.choice, said.takenBack === true])),
		[
			[
				["riff", false],
				["Tabs", true],
				["adjust", false],
			],
		],
	);
});

/** The board of version 12, whose reports had no number. */
const twelfthProject = union([
	obj({
		...UNRULED,
		tasks: map(without(unruledTicket, [...COUNTED, "latestReport"], unnumbered)),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;

it("keeps the rounds, wishes, choice, approval and checks of a version 12 board, and counts reports from then on", async () => {
	assert.equal(schemaFingerprint(twelfthProject, "project"), "02726a98d3d15e71", "as it shipped");
	const before = chiefOf(12, twelfthProject);
	const base = fromOld(board);
	const from = { purpose: "required", attemptId: "a", at } as const;
	const by = { by: "Ann", at };
	const options = [{ label: "Tabs", detail: "A quick look" }, { label: "Columns" }];
	const shown = { prototype, version: 1 };
	const wish = {
		id: "w",
		how: "combine",
		directions: options,
		words: "Calmer",
		byPerson: true,
		questionId: "q1",
	} as const;
	const picture = { caption: "Tabs", file: { id: "picture", kind: "picture", mime: "image/png", size: 9 } } as const;
	const task: Ticket = {
		...base.tasks.t!,
		workState: "ready",
		design,
		designWishes: [{ ...wish, ...by, ...shown }],
		designChoice: { ...by, choice: "Tabs", questionId: "q2", prototype, version: 2 },
		designRounds: [
			{
				...shown,
				id: "q1",
				at,
				question: "Which one?",
				options,
				page: { id: "page", size: 11, directions: ["Tabs", "Columns"] },
				visuals: [picture],
				feedback: [{ ...by, decisionId: "w", choice: "", customText: "Calmer", how: "combine", byPerson: true }],
			},
		],
		approval: { ...by, words: "Ship it" },
		latestReport: { ...report, checks: [{ id: "one", command: "npm test", result: "passed", ...from }] },
		earlierChecks: [{ id: "zero", command: "npm test", result: "failed", ...from, supersededBy: "one" }],
	};
	const stored = JSON.parse(JSON.stringify({ ...base, tasks: { t: task } })) as Board;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: before.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => before.value.start(thing, withKnowledge(stored), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		const now = () => k.host.root(async (ctx) => (await ctx.get(Inspection, { thing })).project.value!, context);
		assert.deepEqual(await now(), stored, "it opens as it was");
		await k.holding(person, project, thing, (ref, ctx) => withTicks(ref, "use")!.hold({ until: null }, ctx));
		await k.world.reload(chiefPlugin.name, context, inspectable);
		assert.deepEqual((await now()).tasks, stored.tasks, "the next write keeps it");
	} finally {
		await k.close();
	}
	assert.deepEqual([nextRevision(task), nextRevision(task)], [1, 2]);
});

/** The board of version 13, before there were design rules. */
const thirteenthProject = union([
	obj({
		...UNRULED,
		tasks: map(unruledTicket),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;
const thirteenth = chiefOf(13, thirteenthProject);

it("opens a version 13 board with its design rounds, their files, wishes and choices, and its running design waits for the person as before", async () => {
	assert.equal(schemaFingerprint(thirteenthProject, "project"), "4f5feb847fc9115d", "as it shipped");
	const old = fromOld(board);
	const checks = [
		{ id: "c", command: "npm test", result: "skipped", purpose: "required", attemptId: "a", at },
	] as const;
	const running: Ticket = {
		...old.tasks.t!,
		workState: "working",
		design: { first: true, why: "Tabs or a drawer" },
		latestReport: { ...report, checks: [...checks], revision: 4 },
		reportRevision: 5,
		questions: [
			{
				id: "asks",
				waitsFor: "person",
				question: "Which mark?",
				options: [{ label: "Dot" }, { label: "Corner" }],
				at,
				prototype,
				version: 2,
				answer: { choice: "", customText: "Calmer", by: "Ann", byPerson: true, at, decisionId: "wish", told: true },
			},
		],
		designWishes: [
			{
				...{ id: "wish", how: "riff", directions: [{ label: "Dot" }], words: "Calmer", by: "Ann", byPerson: true },
				...{ at, questionId: "asks", prototype, version: 2 },
			},
		],
		designRounds: [
			{
				...{ id: "asks", at, question: "Which mark?", options: [{ label: "Dot" }, { label: "Corner" }] },
				...{ prototype, version: 2, page: { id: "page", size: 9, directions: ["Dot", "Corner"] } },
				visuals: [
					{
						caption: "Dot",
						file: { id: "after", kind: "picture", mime: "image/png", size: 3 },
						before: { id: "before", kind: "picture", mime: "image/png", size: 3 },
					},
				],
				feedback: [
					{ decisionId: "first", choice: "Dot", by: "Ann", byPerson: true, at, takenBack: true },
					{
						...{ decisionId: "wish", choice: "", customText: "Calmer", how: "riff", directions: ["Dot"] },
						...{ by: "Ann", byPerson: true, at },
					},
				],
			},
		],
	};
	const built: Ticket = {
		...old.tasks.t!,
		id: "built",
		workState: "working",
		design: { first: true, why: "Tabs or a drawer" },
		designChoice: { choice: "Tabs", by: "Ann", at, questionId: "chosen", prototype, version: 1 },
		approval: { by: "Ann", at },
	};
	const stored = JSON.parse(
		JSON.stringify({ ...old, rules: { ship: "pull" }, tasks: { t: running, built } }),
	) as Board;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: thirteenth.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => thirteenth.value.start(thing, withKnowledge(stored), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			const now = (await ctx.get(Inspection, { thing })).project.value!;
			assert.deepEqual(now, stored, "its rounds, wishes, choices, approvals, checks and report numbers stay");
			assert.deepEqual(keptFiles(now.tasks.t!), ["before", "after", "page"], "no picture or page is dropped");
			// Whatever the project chooses now, this thread began under the rules of its time.
			const rules = { when: "never", variants: 5, approver: "chief" } as const;
			assert.equal(comesFirst({ ...now.tasks.t!, childSession: ids.session("s") }, rules), true);
			assert.equal(chooserOf({ ...now.tasks.t!, childSession: ids.session("s") }, rules), "person");
		}, context);
	} finally {
		await k.close();
	}
});

/** The board of version 14, whose work was never held beside its design. */
const fourteenthProject = union([
	obj({
		...BEFORE_OUTAGES,
		tasks: map(OldTicket),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;
const fourteenth = chiefOf(14, fourteenthProject);

for (const [version, before] of [
	[13, thirteenth],
	[14, fourteenth],
] as const)
	it(`sends open work of a version ${version} board that passed review unseen back to Chief, and leaves all else as it was`, async () => {
		assert.equal(schemaFingerprint(fourteenthProject, "project"), "ef4cb347b43b5432", "as it shipped");
		const base = fromOld(board);
		const chosen = { choice: "Tabs", by: "Ann", at };
		const picture = { caption: "Tabs", file: { id: "p", kind: "picture", mime: "image/png", size: 9 } } as const;
		const review = { commit: null, pass: true, at };
		const { shipped: _shipped, approval: _approval, ...open } = base.tasks.t!;
		const task: Ticket = {
			...open,
			workState: "ready",
			design,
			shipAs: "ask",
			reportRevision: 2,
			// Version 14 has rules, by which Chief can choose.
			...(version === 13
				? {}
				: { designRules: { approver: "chief" }, designAs: { when: "ui", variants: 3, approver: "chief" } }),
			answers: [{ id: "d", question: "Which one?", choice: "Tabs", prototype, by: "Ann", at }],
			designChoice: { ...chosen, questionId: "q", prototype, version: 1 },
			designRounds: [
				{
					id: "q",
					at,
					question: "Which one?",
					prototype,
					version: 1,
					visuals: [picture],
					feedback: [{ ...chosen, decisionId: "d", byPerson: version === 13 }],
				},
			],
			latestReport: { ...report, visuals: [picture], revision: 2 },
		};
		const { designChoice: _choice, designRounds: _rounds, answers: _answers, ...undesigned } = task;
		const approval = { by: "Ann", at };
		const shipProblem = { reason: "dirty", said: "care.txt" } as const;
		const shipped = { how: "merge", commit: "87d29b9", base: "main", at } as const;
		const tasks: Record<string, Ticket> = {
			waits: { ...task, review },
			stuck: { ...task, review, approval, shipProblem },
			sent: { ...task, review, approval, workState: "shipping" },
			failed: { ...task, review: { ...review, pass: false } },
			shipped: { ...task, review, approval, shipped, workState: "resolved" },
			plain: { ...undesigned, review },
		};
		for (const [id, each] of Object.entries(tasks)) each.id = id;
		const stored = JSON.parse(JSON.stringify({ ...base, tasks })) as Board;
		const back = ["waits", "stuck", "sent"];
		const expected = structuredClone(stored);
		expected.chief.heldTaskIds = [...new Set([...stored.chief.heldTaskIds, ...back])];
		for (const id of back) {
			const { review: _review, shipProblem: _problem, ...kept } = expected.tasks[id]!;
			expected.tasks[id] = { ...kept, workState: "ready" };
		}
		const k = await kindServer(
			{ name: chiefPlugin.name, root: import.meta.dirname, server: before.server },
			ChiefKind,
			context,
			BESIDE,
		);
		try {
			const project = await k.workspace(ids.session("project"));
			const person = await k.person("Ann", project);
			const thing = await k.thingIn(project);
			await k.host.root((ctx) => before.value.start(thing, withKnowledge(stored), ctx), context);
			await k.world.reload(chiefPlugin.name, context, inspectable);
			const now = () => k.host.root(async (ctx) => (await ctx.get(Inspection, { thing })).project.value!, context);
			assert.deepEqual(await now(), expected);
			await k.holding(person, project, thing, async (ref, ctx) => {
				const held = withTicks(ref, "use")!;
				const accepted = await held.accept({ taskId: "waits" }, ctx);
				assert.deepEqual([accepted.workState, accepted.shipped], ["ready", undefined], "a yes alone ships nothing");
				await assert.rejects(held.shipAs({ taskId: "stuck", how: "merge" }, ctx), /no shipping problem/);
			});
			await k.world.reload(chiefPlugin.name, context, inspectable);
			const { waits, ...rest } = (await now()).tasks;
			const { waits: _waits, ...others } = expected.tasks;
			assert.deepEqual(rest, others, "the next write keeps it");
			assert.ok(waits!.approval !== undefined && waits!.review === undefined);
		} finally {
			await k.close();
		}
		const unseen = /no view beside the approved design "Tabs"/;
		assert.throws(
			() => checkVerdict(task, { revision: task.latestReport!.revision ?? null, commit: null, pass: true }),
			unseen,
		);
		for (const id of ["waits", "stuck"])
			assert.throws(() => ship(structuredClone(tasks[id]!)), unseen, "nor any other way");
		assert.throws(() => shipIfCleared({ ...task, review, approval }), unseen);
	});

/** The board of version 15, before it kept what each thread was told of its base. */
const fifteenthProject = union([
	obj({
		...BEFORE_OUTAGES,
		tasks: map(uncheckedTicket),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;
const fifteenth = chiefOf(15, fifteenthProject);

it("opens a version 15 board, and leaves its reviewed work, design rules and activity as they were", async () => {
	assert.equal(schemaFingerprint(fifteenthProject, "project"), "f95107c85bd27997", "as it shipped");
	const old = fromOld(board);
	const { shipped: _shipped, approval: _approval, ...open } = old.tasks.t!;
	const reviewed: Ticket = {
		...open,
		workState: "ready",
		history,
		design: { first: true, why: "Tabs or a drawer" },
		designRules: { when: "never" },
		designAs: { when: "never", variants: 4, approver: "chief", exact: true },
		designChoice: { choice: "Tabs", by: "Ann", at, questionId: "q", prototype, version: 1 },
		review: { commit: null, pass: true, at },
	};
	const rules = { ship: "merge", designRules: { variants: 4 } } as const;
	const stored = JSON.parse(JSON.stringify({ ...old, rules, tasks: { t: reviewed } })) as Board;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: fifteenth.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const thing = await k.thingIn(await k.workspace(ids.session("project")));
		await k.host.root((ctx) => fifteenth.value.start(thing, withKnowledge(stored), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			assert.deepEqual((await ctx.get(Inspection, { thing })).project.value, stored);
		}, context);
	} finally {
		await k.close();
	}
});

/** The board of version 16, before the merge of reported work was tried. */
const sixteenthProject = union([
	obj({
		...BEFORE_OUTAGES,
		tasks: map(uncheckedTicket),
		baseTold: opt(map(BaseTold)),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<KeptBoard | null>;
const sixteenth = chiefOf(16, sixteenthProject);

it("opens a version 16 board as it was, and has only the work that waits for its review tried on its base", async () => {
	assert.equal(schemaFingerprint(sixteenthProject, "project"), "f303c748d06f45cb", "as it shipped");
	const old = fromOld(board);
	const ready: Ticket = {
		...old.tasks.t!,
		workState: "ready",
		worktreeId: "w",
		latestReport: { ...report, commit: "87d29b9", revision: 1 },
		reportRevision: 1,
		history: [
			{ kind: "told", at, by: "Chief", said: "main moved to 4c1d2e" },
			{ kind: "reported", at },
		],
		mail: [{ id: "chief-letter:base", text: "The base of your ticket moved." }],
	};
	const baseTold = { t: { commit: "4c1d2e", files: ["care.txt"] }, passed: { commit: "4c1d2e" } };
	const passed: Ticket = { ...ready, id: "passed", shipAs: "ask", review: { commit: "87d29b9", pass: true, at } };
	const stored = JSON.parse(JSON.stringify({ ...old, baseTold, tasks: { t: ready, passed } })) as KeptBoard;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: sixteenth.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const thing = await k.thingIn(project);
		await k.host.root((ctx) => sixteenth.value.start(thing, withKnowledge(stored), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			const now = (await ctx.get(Inspection, { thing })).project.value!;
			assert.deepEqual(now, stored);
			assert.deepEqual([now.tasks.t!, now.tasks.passed!].map(awaitsMergeCheck), [true, false]);
		}, context);
	} finally {
		await k.close();
	}
});

/** The board of version 17, whose tickets waited on one other at most. */
const seventeenthProject = union([
	obj({
		...BEFORE_OUTAGES,
		tasks: map(singleTicket),
		baseTold: opt(map(BaseTold)),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<KeptBoard | null>;
const seventeenth = chiefOf(17, seventeenthProject);

it("keeps what each ticket of a version 17 board waits on, also a cancelled one, and drops only an id without a ticket", async () => {
	assert.equal(schemaFingerprint(seventeenthProject, "project"), "328260a6c7719d6f", "as it shipped");
	const old = fromOld(board);
	const { shipped: _shipped, shipAs: _shipAs, ...task } = old.tasks.t!;
	const ticket = (id: string, workState: Ticket["workState"], dependsOn?: string) => ({
		...task,
		id,
		workState,
		...(dependsOn === undefined ? {} : { dependsOn }),
	});
	const queued = { held: "cancelled", behind: "ready", lost: "deleted", free: undefined };
	const stored = JSON.parse(
		JSON.stringify({
			...old,
			tasks: {
				ready: ticket("ready", "ready"),
				cancelled: ticket("cancelled", "cancelled"),
				unstarted: { ...ticket("unstarted", "failed", "cancelled"), childSession: null },
				running: ticket("running", "working", "cancelled"),
				runningLost: ticket("runningLost", "working", "deleted"),
				...Object.fromEntries(
					Object.entries(queued).map(([id, on]) => [id, { ...ticket(id, "queued", on), holdQueue: true }]),
				),
			},
		}),
	) as KeptBoard;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: seventeenth.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const thing = await k.thingIn(await k.workspace(ids.session("project")));
		await k.host.root((ctx) => seventeenth.value.start(thing, withKnowledge(stored), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			const now = (await ctx.get(Inspection, { thing })).project.value!;
			const waits = {
				held: ["cancelled"],
				behind: ["ready"],
				lost: undefined,
				unstarted: ["cancelled"],
				running: ["cancelled"],
				runningLost: ["deleted"],
			};
			for (const [id, { dependsOn, ...ticket }] of Object.entries(now.tasks)) {
				const { dependsOn: _one, ...before } = stored.tasks[id]!;
				assert.deepEqual(ticket, before);
				assert.deepEqual(dependsOn, waits[id as keyof typeof waits], id);
			}
		}, context);
	} finally {
		await k.close();
	}
});

/** The board of version 18, which said nothing of machines that are out. */
const eighteenthProject = union([
	obj({
		...BEFORE_OUTAGES,
		baseTold: opt(map(BaseTold)),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;
const eighteenth = chiefOf(18, eighteenthProject);

it("keeps a version 18 board as it is, also the list of what a ticket waits on", async () => {
	assert.equal(schemaFingerprint(eighteenthProject, "project"), "abe0fbc2a30365c3", "as it shipped");
	const old = fromOld(board);
	const task = old.tasks.t!;
	const stored = {
		...old,
		tasks: { t: task, next: { ...task, id: "next", workState: "queued", holdQueue: true, dependsOn: ["t", "u"] } },
	} as Board;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: eighteenth.server },
		ChiefKind,
		context,
		BESIDE,
	);
	try {
		const thing = await k.thingIn(await k.workspace(ids.session("project")));
		await k.host.root((ctx) => eighteenth.value.start(thing, withKnowledge(stored), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			assert.deepEqual((await ctx.get(Inspection, { thing })).project.value, stored);
		}, context);
	} finally {
		await k.close();
	}
});

/** The board of version 19, whose tickets claimed nothing. */
const nineteenthProject = union([
	obj({
		...BOARD_20,
		tasks: map(unclaimedTicket),
		baseTold: opt(map(BaseTold)),
		before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
	}),
	nul(),
]) as unknown as Schema<Board | null>;
const nineteenth = chiefOf(19, nineteenthProject);

it("keeps a version 19 board as it is, also the machines that are out and a worktree being made", async () => {
	assert.equal(schemaFingerprint(nineteenthProject, "project"), "30596a15ea60abbc", "as it shipped");
	const old = fromOld(board);
	const task = old.tasks.t!;
	const machine = "11111111-1111-4111-8111-111111111111";
	const making = { id: "tree", location: { machine, folder: "/plants" } };
	const out = {
		name: "Laptop",
		since: at,
		said: "It does not answer",
		waiting: ["next"],
		told: ["t"],
		chiefTold: true,
	};
	const stored = {
		...old,
		outages: { [machine]: out },
		baseTold: { t: { commit: "4c1d2e", files: ["care.txt"] } },
		tasks: {
			t: task,
			next: { ...task, id: "next", workState: "queued", holdQueue: true, dependsOn: ["t", "u"], making },
		},
	} as unknown as Board;
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: nineteenth.server },
		ChiefKind,
		context,
	);
	try {
		const thing = await k.thingIn(await k.workspace(ids.session("project")));
		await k.host.root((ctx) => nineteenth.value.start(thing, withKnowledge(stored), ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			assert.deepEqual((await ctx.get(Inspection, { thing })).project.value, stored);
		}, context);
	} finally {
		await k.close();
	}
});

for (const [version, schema, fingerprint] of [
	[20, PROJECT_20, "ba500c1cc209417d"],
	[21, PROJECT_21, "d65b031685952c8f"],
	[22, PROJECT_22, "f49fd8fa018d0739"],
	[23, PROJECT_23, "0c21e37b327ee3ca"],
	[24, PROJECT_24, "b43c08608a80415f"],
	[25, PROJECT_25, "9a65899ac853e2fb"],
	[26, PROJECT_26, "8445b96665922047"],
] as const) {
	const previous = chiefOf(version, schema as unknown as Schema<Board | null>);
	it(`keeps a version ${version} board's claims, repairs and deployments when moving its tickets`, async () => {
		assert.equal(schemaFingerprint(schema, "project"), fingerprint, "as it shipped");
		const old = fromOld(board);
		const task = old.tasks.t!;
		const machine = "11111111-1111-4111-8111-111111111111";
		const making = { id: "tree", location: { machine, folder: "/plants" } };
		const out = {
			name: "Laptop",
			since: at,
			said: "It does not answer",
			waiting: ["next"],
			told: ["t"],
			chiefTold: true,
		};
		const stored = {
			...old,
			...(version >= 21
				? {
						failures: [
							{
								id: "f",
								test: "format",
								error: "missing",
								base: "a".repeat(40),
								at,
								owner: "t",
								members: [{ taskId: "t", attemptId: "a", checks: [{ command: "npm test", checkId: "c" }] }],
							},
						],
					}
				: {}),
			outages: { [machine]: out },
			baseTold: { t: { commit: "4c1d2e", files: ["care.txt"] } },
			tasks: {
				t: {
					...task,
					...(version >= 23 ? { shipProblem: { reason: "base-in-use", said: "It has changes" } } : {}),
					claims: ["notes format"],
					resumes: at,
					...(version >= 21 ? { restsForRepair: true } : {}),
					// Nothing says whether it is only technical, so it stays the person's.
					...(version >= 24
						? { questions: [{ id: "q", waitsFor: "person", question: "The phone did not answer", at }] }
						: {}),
				},
				next: {
					...task,
					id: "next",
					workState: "queued",
					holdQueue: true,
					dependsOn: ["t", "u"],
					...(version >= 22 ? { deploy: "artemis" } : {}),
					making,
					claims: ["notes format"],
				},
				// It says nothing of its worktree, so that stays.
				merged: {
					...task,
					id: "merged",
					workState: "resolved",
					execution: "archived",
					worktreeId: "old",
					shipped: { how: "merge", commit: "4c1d2e", base: "main", at },
				},
			},
		} as unknown as Board;
		const k = await kindServer(
			{ name: chiefPlugin.name, root: import.meta.dirname, server: previous.server },
			ChiefKind,
			context,
		);
		try {
			const thing = await k.thingIn(await k.workspace(ids.session("project")));
			await k.host.root(
				(ctx) =>
					previous.value.start(thing, version > 22 ? asCounted(slottedTasks(stored)) : withKnowledge(stored), ctx),
				context,
			);
			await k.world.reload(chiefPlugin.name, context, inspectable);
			await k.host.root(async (ctx) => {
				assert.deepEqual((await ctx.get(Inspection, { thing })).project.value, stored);
			}, context);
		} finally {
			await k.close();
		}
	});
}

it("turns a version 27 board's slots and modes into Orchestrate, the Default model and the reviewer", async () => {
	assert.equal(schemaFingerprint(PROJECT_27, "project"), "7d89f024daf760b7", "as it shipped");
	const previous = chiefOf(27, PROJECT_27 as unknown as Schema<Board | null>);
	const model = (name: string) =>
		({ provider: "p" as ModelChoice["provider"], model: ids.model(name), thinking: "high" }) satisfies ModelChoice;
	const models = { lead: model("lead"), worker: model("worker"), reviewer: model("reviewer") };
	const old = fromOld(board);
	const { orchestrate: _orchestrate, ...t } = old.tasks.t!;
	const queued = { ...t, workState: "queued", execution: "idle", childSession: null } as const;
	const tasks = {
		t: { ...t, slot: "lead", mode: "solo" },
		simple: { ...queued, id: "simple", slot: "worker", slotWhy: "One place", mode: "solo" },
		team: { ...queued, id: "team", slot: "lead", mode: "team" },
		relay: { ...queued, id: "relay", slot: "lead", mode: "relay", model: model("named") },
	};
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: previous.server },
		ChiefKind,
		context,
	);
	try {
		const thing = await k.thingIn(await k.workspace(ids.session("project")));
		const stored = { ...old, rules: { threads: 2, models }, tasks } as unknown as Board;
		await k.host.root((ctx) => previous.value.start(thing, stored, ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			const { value } = (await ctx.get(Inspection, { thing })).project;
			assert.deepEqual(value!.rules, { threads: 2, defaultModel: models.lead, reviewer: models.reviewer });
			assert.deepEqual(value!.tasks, {
				t: { ...t, orchestrate: false },
				simple: { ...queued, id: "simple", orchestrate: false },
				team: { ...queued, id: "team", orchestrate: true },
				relay: { ...queued, id: "relay", orchestrate: true, model: model("named") },
			});
		}, context);
	} finally {
		await k.close();
	}
});

it("keeps a version 28 board's rules and tasks while adding the optional worker rule", async () => {
	assert.equal(schemaFingerprint(PROJECT_28, "project"), "a68f96a679a8839b", "as it shipped");
	const previous = chiefOf(28, PROJECT_28 as unknown as Schema<Board | null>);
	const model = (name: string) =>
		({ provider: "p" as ModelChoice["provider"], model: ids.model(name), thinking: "high" }) satisfies ModelChoice;
	const stored = { ...fromOld(board), rules: { threads: 2, defaultModel: model("lead"), reviewer: model("rev") } };
	const k = await kindServer(
		{ name: chiefPlugin.name, root: import.meta.dirname, server: previous.server },
		ChiefKind,
		context,
	);
	try {
		const thing = await k.thingIn(await k.workspace(ids.session("project")));
		await k.host.root((ctx) => previous.value.start(thing, stored, ctx), context);
		await k.world.reload(chiefPlugin.name, context, inspectable);
		await k.host.root(async (ctx) => {
			assert.deepEqual((await ctx.get(Inspection, { thing })).project.value, stored);
		}, context);
	} finally {
		await k.close();
	}
});
