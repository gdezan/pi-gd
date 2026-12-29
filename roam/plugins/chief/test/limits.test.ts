import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { ResourcesKind } from "../../orchestrate/resources-contract.ts";
import { ProviderUsageKind } from "../../orchestrate/usage-contract.ts";
import { ProviderUsageKind as ServedUsageKind } from "../../provider-usage/contract.ts";
import { ResourcesKind as ServedResourcesKind } from "../../resources/contract.ts";
import { addTicket } from "../launch.ts";
import { EMPTY_OLD_BOARD, fromOld } from "../migrate.ts";
import { nextStep } from "../reconcile.ts";
import type { Thread } from "../thread.ts";
import { activeLimits } from "../worker.ts";

const empty = () => fromOld(EMPTY_OLD_BOARD);

it("does not treat a failed thread waiting for a limit reset as stalled", () => {
	const task = addTicket(empty(), { title: "Write the export", goal: "Write it." });
	task.execution = "failed";
	task.workState = "working";
	task.updatedAt = 0 as EpochMs;
	const thread: Thread = { asks: false, execution: "failed", subagentCount: 0, line: undefined, lastActivityAt: 0 };
	const later = (10 * 60_000) as EpochMs;
	assert.equal(nextStep(task, thread, later, undefined), undefined, "waiting for a reset is not a stall");
	assert.deepEqual(nextStep(task, thread, later, 0), { kind: "tell" }, "a failure without a reset is reported");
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

it("keeps the copies of other plugins' contracts at the served fingerprints", () => {
	assert.equal(ProviderUsageKind.name, ServedUsageKind.name);
	assert.equal(ProviderUsageKind.contract.fingerprint, ServedUsageKind.contract.fingerprint);
	assert.equal(ResourcesKind.name, ServedResourcesKind.name);
	assert.equal(ResourcesKind.contract.fingerprint, ServedResourcesKind.contract.fingerprint);
});
