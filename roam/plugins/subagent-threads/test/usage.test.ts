import assert from "node:assert/strict";
import { it } from "node:test";
import { type EpochMs, NO_TIME } from "@earendil-works/pi-roam/v1";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import type { Line } from "../contract.ts";
import { type ArmedWait, resetTimeOf, stateOf, waitingOf } from "../usage.ts";

const armed = (blocked = false): ArmedWait => ({
	session: "s" as never,
	conversation: "c" as never,
	agentThing: "a" as never,
	provider: "work-provider" as never,
	failedAt: 0 as EpochMs,
	resetAt: 10_000 as EpochMs,
	armedAt: 0 as EpochMs,
	armedBy: "auto",
	blocked,
});

const row = (run: SubagentRow["run"], lastActivityAt = 5 as EpochMs): SubagentRow =>
	({ conversation: "c", name: "writer", run, lastActivityAt, forked: false }) as unknown as SubagentRow;

const line = (state: Line["state"]): Line => ({ state }) as unknown as Line;

it("shows a failed subagent as waiting for a reset, not as failed", () => {
	const failed = row({ kind: "failed", reason: "model_error" });
	assert.equal(stateOf(failed, line("failed"), armed()), "waiting");
	assert.equal(stateOf(failed, line("failed"), armed(true)), "failed", "a blocked wait needs a person");
	assert.equal(stateOf(failed, line("failed"), undefined), "failed");
	assert.deepEqual(waitingOf(armed()), armed());
	assert.equal(waitingOf(armed(true)), undefined);
});

it("keeps the working, asking, stopped and idle states", () => {
	assert.equal(stateOf(row({ kind: "busy" }), line("asks"), undefined), "asks");
	assert.equal(stateOf(row({ kind: "busy" }), line("working"), undefined), "working");
	assert.equal(stateOf(row({ kind: "busy" }), line("working"), undefined, { resetAt: null }), "waiting");
	assert.equal(stateOf(row({ kind: "stopped" }), undefined, undefined), "done");
	assert.equal(stateOf(row({ kind: "idle" }, NO_TIME), undefined, undefined), "working");
	assert.equal(stateOf(row({ kind: "idle" }), undefined, undefined), "done");
});

it("tells a reset today by its time, and a long wait or another day with the weekday", () => {
	const today = new Date().setHours(14, 5, 0, 0);
	assert.match(resetTimeOf(today, "en-US"), /^2:05\sPM$/);
	assert.match(resetTimeOf(today, "en-US", true), /^[A-Z][a-z]{2} 2:05\sPM$/);
	assert.match(resetTimeOf(new Date(2001, 0, 6, 14, 5).getTime(), "en-US"), /^Sat 2:05\sPM$/);
});
