import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { STARTING_MODELS } from "../../orchestrate/presets.ts";
import { ProviderUsageKind } from "../../orchestrate/usage-contract.ts";
import { ProviderUsageKind as ServedUsageKind } from "../../provider-usage/contract.ts";
import { chiefContext } from "../instructions.ts";
import { addTicket, takeReady } from "../launch.ts";
import { EMPTY_OLD_BOARD, fromOld } from "../migrate.ts";
import { nextStep } from "../reconcile.ts";
import { rulesOf } from "../rules.ts";
import type { Thread } from "../thread.ts";
import { activeLimits } from "../worker.ts";

const empty = () => fromOld(EMPTY_OLD_BOARD);
const model = {
	provider: "work-provider" as never,
	model: "faux-1" as never,
	thinking: "off" as const,
};

it("does not treat a failed thread waiting for a limit reset as stalled", () => {
	const task = addTicket(empty(), { title: "Write the export", goal: "Write it." });
	task.execution = "failed";
	task.workState = "working";
	task.updatedAt = 0 as EpochMs;
	const thread: Thread = { asks: false, execution: "failed", subagentCount: 0, line: undefined, lastActivityAt: 0 };
	const later = (10 * 60_000) as EpochMs;
	assert.equal(nextStep(task, thread, later, true), undefined, "waiting for a reset is not a stall");
	assert.deepEqual(nextStep(task, thread, later, false), { kind: "tell" }, "a failure without a reset is reported");
});

it("defers auto-pull while the provider of the next task is in cooldown", () => {
	const board = empty();
	const task = addTicket(board, { title: "Write the export", goal: "Write it.", model });
	const rules = rulesOf(STARTING_MODELS, {});
	takeReady(board, rules, { [model.provider]: (Date.now() + 60000) as EpochMs });
	assert.equal(task.workState, "queued");
	takeReady(board, rules, { [model.provider]: Date.now() as EpochMs });
	assert.equal(task.workState, "launching", "expired cooldown does not defer");
	const next = addTicket(board, { title: "Read it", goal: "Read it.", model });
	takeReady(board, rules, {});
	assert.equal(next.workState, "launching", "no cooldown does not defer");
});

it("tells a Chief which provider limits are in effect", () => {
	const resetAt = Date.UTC(2026, 0, 5, 12, 30);
	const withLimit = chiefContext(empty(), {}, [{ provider: "work-provider", resetAt }]);
	assert.match(withLimit, /## Provider limits in effect/);
	assert.match(withLimit, /work-provider/);
	assert.match(withLimit, /2026-01-05T12:30:00.000Z/);
	assert.doesNotMatch(chiefContext(empty(), {}), /Provider limits in effect/);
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
