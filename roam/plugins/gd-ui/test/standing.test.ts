// How a session stands when a provider's usage limit stopped it: waiting alone, or needing you.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { Snooze } from "../contract.ts";
import { calls, DAY, type Facts, hasSign, type LimitWait, RANK, standingOf } from "../standing.ts";

const NOW = 1_800_000_000_000;
const at = (offset: number) => (NOW + offset) as EpochMs;

const facts = (over: Partial<Facts> = {}): Facts => ({
	touchedAt: at(0),
	attention: "failed",
	summary: null,
	marks: {},
	...over,
});

const short: LimitWait = { resetAt: at(60_000), longWait: false, blocked: false };
const long: LimitWait = { resetAt: at(3 * DAY), longWait: true, blocked: false };
const blocked: LimitWait = { resetAt: at(3 * DAY), longWait: true, blocked: true };
const paused: Snooze = { at: at(-60_000), until: at(60_000) };

it("waits quietly while an armed limit resumes by itself", () => {
	for (const wait of [short, long]) {
		assert.equal(standingOf(facts(), undefined, undefined, NOW, wait), "waiting");
		assert.equal(calls("waiting"), false, "a waiting session never counts as needing you");
		assert.equal(hasSign("waiting"), true, "a folded project still shows its clock");
		assert.equal(RANK.waiting, RANK.working, "waiting sorts with working sessions, not with what needs you");
	}
});

it("keeps a waiting session visible past a day, and keeps a snooze", () => {
	const old = facts({ touchedAt: at(-2 * DAY) });
	assert.equal(standingOf(old, undefined, undefined, NOW, short), "waiting");
	assert.equal(standingOf(old, undefined, undefined, NOW, long), "waiting");
	assert.equal(standingOf(facts(), undefined, paused, NOW, short), "snoozed");
	assert.equal(standingOf(facts(), undefined, paused, NOW, long), "snoozed");
	const ended: Snooze = { at: at(-600_000), until: at(-60_000) };
	assert.equal(standingOf(facts(), undefined, ended, NOW, short), "waiting", "an armed wait comes back as waiting");
});

it("escalates a blocked armed wait to a failure that needs you", () => {
	assert.equal(standingOf(facts(), undefined, undefined, NOW, blocked), "failed");
	assert.equal(calls("failed"), true);
	assert.equal(standingOf(facts({ touchedAt: at(-2 * DAY) }), undefined, undefined, NOW, blocked), "failed");
	assert.equal(standingOf(facts(), undefined, paused, NOW, blocked), "failed", "a blocked wait breaks a snooze");
});

it("still treats a failure with no armed wait as one that needs you", () => {
	assert.equal(standingOf(facts(), undefined, undefined, NOW), "failed");
	assert.equal(standingOf(facts(), undefined, paused, NOW), "failed");
	assert.equal(standingOf(facts({ touchedAt: at(-2 * DAY) }), undefined, undefined, NOW), "quiet");
});

it("lets a question win over an armed wait, and applies waiting only to a failure", () => {
	const asked = { text: "Which shop?", raisedAt: NOW };
	assert.equal(standingOf(facts(), asked, undefined, NOW, short), "asks");
	const idle = facts({ attention: "none", touchedAt: at(-2 * DAY) });
	assert.equal(standingOf(idle, undefined, undefined, NOW, long), "quiet");
});
