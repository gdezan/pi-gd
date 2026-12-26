import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { ProviderUsageKind as ServedUsageKind } from "../../provider-usage/contract.ts";
import { type ChiefBoardData, type ChiefTask, EMPTY_BOARD } from "../contract.ts";
import { buildChiefContext } from "../instructions.ts";
import { nextStep, pullCooling } from "../reconcile.ts";
import type { Thread } from "../thread.ts";
import { ProviderUsageKind } from "../usage-contract.ts";
import { activeLimits } from "../worker.ts";

const chief = "chief-session" as SessionId;
const model = {
	provider: "work-provider" as never,
	model: "faux-1" as never,
	thinking: "off" as const,
};

it("does not treat a failed thread waiting for a limit reset as stalled", () => {
	const task = {
		id: "t1",
		title: "Write the export",
		ownerChief: chief,
		createdAt: 0,
		updatedAt: 0,
		goal: "Write it.",
		workState: "working",
		execution: "failed",
		subagentCount: 0,
		activityLine: undefined,
		checkAt: null,
		childSession: "child-session" as SessionId,
		attempts: [],
		latestReport: null,
		decisionAnswer: null,
		acceptedAt: null,
		stalledNudges: 0,
	} as unknown as ChiefTask;
	const thread: Thread = { execution: "failed", subagentCount: 0, line: undefined, lastActivityAt: 0 };
	const later = (10 * 60_000) as EpochMs;
	assert.equal(nextStep(task, thread, later, true), undefined, "waiting for a reset is not a stall");
	assert.deepEqual(nextStep(task, thread, later, false), { kind: "tell" }, "a failure without a reset is reported");
});

it("defers auto-pull while the provider of the next task is in cooldown", () => {
	const task = {
		id: "t1",
		title: "Write the export",
		ownerChief: chief,
		createdAt: 0,
		workState: "queued",
		queueOrder: 0,
		model,
	} as unknown as ChiefTask;
	const board: ChiefBoardData = {
		...EMPTY_BOARD,
		childLeadModel: model,
		chiefs: {
			[chief]: {
				on: true,
				updatedAt: 0 as EpochMs,
				childLeadModel: model,
				holdUntil: null,
				heldTaskIds: [],
				lastWakeAt: null,
				lastDigestBatchId: null,
			},
		},
		tasks: { t1: task },
	};
	const cooldowns = {
		"work-provider": {
			provider: model.provider,
			resetAt: 10_000 as EpochMs,
			detectedAt: 0 as EpochMs,
			source: "error" as const,
			attempts: 1,
		},
	};
	assert.deepEqual(pullCooling(board, "t1", cooldowns, 5_000), { provider: "work-provider", resetAt: 10_000 });
	assert.equal(pullCooling(board, "t1", cooldowns, 10_000), undefined, "expired cooldown does not defer");
	assert.equal(pullCooling(board, "t1", {}, 5_000), undefined, "no cooldown does not defer");
});

it("tells a Chief which provider limits are in effect", () => {
	const resetAt = Date.UTC(2026, 0, 5, 12, 30);
	const withLimit = buildChiefContext(EMPTY_BOARD, chief, [{ provider: "work-provider", resetAt }]);
	assert.match(withLimit, /## Provider limits in effect/);
	assert.match(withLimit, /work-provider/);
	assert.match(withLimit, /2026-01-05T12:30:00.000Z/);
	assert.doesNotMatch(buildChiefContext(EMPTY_BOARD, chief), /Provider limits in effect/);
});

it("collects active provider limits from cooldowns and armed waits", () => {
	const armed = (resetAt: number, blocked = false) => ({
		session: "s" as SessionId,
		conversation: "c" as never,
		agentThing: "a" as never,
		provider: "work-provider" as never,
		failedAt: 0 as EpochMs,
		resetAt: resetAt as EpochMs,
		armedAt: 0 as EpochMs,
		armedBy: "auto" as const,
		blocked,
	});
	const state = {
		armed: {
			"a:c": armed(5_000),
			"b:c": armed(9_000, true),
			"c:c": { ...armed(8_000), provider: null },
		},
		cooldowns: {
			"work-provider": {
				provider: "work-provider" as never,
				resetAt: 3_000 as EpochMs,
				detectedAt: 0 as EpochMs,
				source: "error" as const,
				attempts: 1,
			},
			"other-provider": {
				provider: "other-provider" as never,
				resetAt: 2_000 as EpochMs,
				detectedAt: 0 as EpochMs,
				source: "usage" as const,
				attempts: 1,
			},
		},
	};
	assert.deepEqual(activeLimits(state, 1_000), [
		{ provider: "other-provider", resetAt: 2_000 },
		{ provider: "work-provider", resetAt: 5_000 },
	]);
	assert.deepEqual(activeLimits(state, 10_000), []);
	assert.deepEqual(activeLimits(undefined, 1_000), []);
});

it("keeps the chief copy of the provider usage contract at the served fingerprint", () => {
	assert.equal(ProviderUsageKind.name, ServedUsageKind.name);
	assert.equal(ProviderUsageKind.contract.fingerprint, ServedUsageKind.contract.fingerprint);
});
