// The board of several Chiefs read as one Chief's.
import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue, type EpochMs, type SessionId, schemaFingerprint } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { StoredBoard } from "../board-store.ts";
import { Board } from "../contract.ts";
import { EMPTY_OLD_BOARD, fromOld, type OldBoard, type OldChief, type OldTask } from "../migrate.ts";
import { ProjectValue } from "../project-board.ts";

const at = (minute: number) => (1_798_300_000_000 + minute * 60_000) as EpochMs;
const FIRST = "01a2b0ab-6884-71db-a249-000000000001" as SessionId;
const SECOND = "01a2b0ab-6884-71db-a249-000000000002" as SessionId;
const THREAD = "01a2b0ab-6884-71db-a249-000000000003" as SessionId;
const model = (name: string) =>
	({ provider: "01a2a5e4-ed26-706c-bd2e-a4b130f2a238", model: name, thinking: "high" }) as ModelChoice;

const chief = (more: Partial<OldChief>): OldChief => ({
	on: true,
	updatedAt: at(0),
	childLeadModel: null,
	holdUntil: null,
	heldTaskIds: [],
	lastWakeAt: null,
	lastDigestBatchId: null,
	...more,
});
const task = (id: string, more: Partial<OldTask>): OldTask => ({
	id,
	title: `Task ${id}`,
	ownerChief: FIRST,
	ownerChiefName: "Old Chief",
	createdAt: at(0),
	updatedAt: at(1),
	goal: "Do it.",
	workState: "working",
	execution: "busy",
	subagentCount: 0,
	childSession: null,
	branch: null,
	worktreeId: null,
	worktreePath: null,
	model: null,
	orchestrate: false,
	attempts: [],
	latestReport: null,
	decisionAnswer: null,
	acceptedAt: null,
	stalledNudges: 0,
	...more,
});
const report = (status: "done" | "needs_decision") => ({ attemptId: "a1", status, outcome: "Done.", at: at(2) });

function moved(old: OldBoard): Board {
	const board = fromOld(old);
	assert.equal(checkValue(Board, board), undefined);
	return board;
}

it("keeps the exact schemas of both stored boards", () => {
	// Pi Roam refuses to read a value whose schema has another fingerprint at its version.
	assert.equal(schemaFingerprint(StoredBoard, "board-data"), "3e2bbd7e64d836cd");
	assert.equal(schemaFingerprint(ProjectValue, "project"), "1c1170fcab672507");
});

it("reads an empty board as a Chief nobody used, with no rules of its own", () => {
	assert.deepEqual(moved(EMPTY_OLD_BOARD), {
		chief: {
			session: null,
			past: [],
			holdUntil: null,
			heldTaskIds: [],
			lastWakeAt: null,
			lastDigestBatchId: null,
		},
		rules: {},
		tasks: {},
		decisions: [],
		docs: [],
		revision: 0,
	});
});

it("keeps one Chief's conversation, its closed tickets and what it knows, and turns its choices into rules", () => {
	const old: OldBoard = {
		...EMPTY_OLD_BOARD,
		autoPull: false,
		childLeadModel: model("project"),
		chiefs: { [FIRST]: chief({ childLeadModel: model("own"), lastWakeAt: at(3), lastDigestBatchId: "b1" }) },
		tasks: {
			accepted: task("accepted", {
				workState: "resolved",
				execution: "archived",
				orchestrate: true,
				priority: "high",
				queueOrder: 0,
				pulledFromQueue: true,
				previousWorkState: "ready",
				latestReport: report("done"),
				acceptedAt: at(4),
			}),
			closed: task("closed", { workState: "resolved", resolvedReason: "Not needed." }),
		},
		revision: 7,
	};
	const before = structuredClone(old);
	const { chief: now, rules, tasks, ...kept } = moved(old);
	assert.deepEqual(old, before, "the old board stays as it was, for a rollback");
	assert.deepEqual([now.session, now.heldTaskIds, now.lastWakeAt, now.lastDigestBatchId], [FIRST, [], at(3), "b1"]);
	assert.deepEqual(rules, { start: "hand", levels: { standard: model("own") } });
	assert.deepEqual(kept, { decisions: [], docs: [], revision: 7 });
	const { accepted, closed } = tasks;
	assert.deepEqual(
		[accepted!.level, accepted!.team, accepted!.queueOrder, accepted!.shipped],
		["standard", true, 0, { how: "none", at: at(4) }],
	);
	for (const gone of ["ownerChief", "ownerChiefName", "orchestrate", "priority", "acceptedAt", "previousWorkState"])
		assert.equal(gone in accepted!, false, gone);
	assert.deepEqual([closed!.team, closed!.shipped, closed!.resolvedReason], [false, undefined, "Not needed."]);
});

it("gives the Chief woken last the other one's running thread and every report it was not told of", () => {
	const attempts = [{ id: "a1", session: THREAD, startedAt: at(1), endedAt: null, status: "running" } as const];
	const old: OldBoard = {
		...EMPTY_OLD_BOARD,
		chiefs: {
			[FIRST]: chief({ updatedAt: at(9), lastWakeAt: at(2), heldTaskIds: ["heldByFirst", "deleted"] }),
			[SECOND]: chief({ lastWakeAt: at(5), holdUntil: at(60), holdReason: "Two more to come" }),
			[THREAD]: chief({ on: false, lastWakeAt: at(8) }),
		},
		tasks: {
			running: task("running", { childSession: THREAD, attempts, checkAt: at(12) }),
			heldByFirst: task("heldByFirst", { workState: "ready", latestReport: report("done") }),
			asksFirst: task("asksFirst", { workState: "needs_you", latestReport: report("needs_decision") }),
			asksSecond: task("asksSecond", { ownerChief: SECOND, workState: "needs_you" }),
			queued: task("queued", { ownerChief: SECOND, workState: "queued", execution: "idle", dependsOn: "running" }),
		},
	};
	const { chief: now, tasks } = moved(old);
	assert.equal(now.session, SECOND);
	assert.deepEqual(now.past, [], "the other Chief's session stays an ordinary one");
	assert.deepEqual([now.holdUntil, now.holdReason], [at(60), "Two more to come"]);
	assert.deepEqual(now.heldTaskIds, ["heldByFirst", "asksFirst"], "the second Chief knows of its own question");
	const { running, heldByFirst, queued } = tasks;
	assert.deepEqual(
		[running!.workState, running!.childSession, running!.attempts, running!.checkAt],
		["working", THREAD, attempts, at(12)],
	);
	assert.deepEqual([heldByFirst!.shipAs, running!.shipAs], ["ask", undefined]);
	assert.equal(queued!.dependsOn, "running");
});
