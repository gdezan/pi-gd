// The agents' tools through a real session worker, as a script calls them, by an agent with a new session's own role.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type Look, lookOf } from "../pieces.ts";

const PLUGIN = join(import.meta.dirname, "..");
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [PLUGIN] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

/** What `code` returns, run by the agent. */
async function script<T>(code: string): Promise<T> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go.", context)).status, "done");
	const { text } = h.results().at(-1)!;
	const at = text.search(/[[{]/);
	assert.notEqual(at, -1, text);
	return JSON.parse(text.slice(at)) as T;
}

it("reads the look and turns pieces on and off", async () => {
	const { before, changed, after, refusal } = await script<{
		before: Look;
		changed: Look;
		after: Look;
		refusal: string;
	}>(`
		const look = tools.gdezan.gd_ui.look;
		const before = await look.config({});
		const changed = await look.configure({ archive: true, box: false });
		const after = await look.config({});
		const refusal = await look.configure({}).then(() => "none", String);
		return { before, changed, after, refusal };
	`);
	assert.deepEqual(before, lookOf({}));
	assert.deepEqual(changed, lookOf({ archive: true, box: false }));
	assert.deepEqual(after, changed);
	assert.match(refusal, /at least one piece/);
});

it("snoozes a session, lists it and wakes it", async () => {
	const { until, listed, woken, refusal } = await script<{
		until: string;
		listed: { sessions: { session: string; until: string; ended: boolean }[] };
		woken: { sessions: unknown[] };
		refusal: string;
	}>(`
		const look = tools.gdezan.gd_ui.look;
		const { until } = await look.snooze({ session: "s1", minutes: 90 });
		await look.snooze({ session: "s2", until: "2100-01-01T09:00:00Z" });
		const listed = await look.snoozed({});
		await look.wake({ session: "s1" });
		await look.wake({ session: "s2" });
		const woken = await look.snoozed({});
		const refusal = await look.snooze({ session: "s1", until: "2001-01-01T09:00:00Z" }).then(() => "none", String);
		return { until, listed, woken, refusal };
	`);
	const minutes = (Date.parse(until) - Date.now()) / 60_000;
	assert.ok(minutes > 88 && minutes <= 90, until);
	assert.deepEqual(listed.sessions, [
		{ session: "s1", until, ended: false },
		{ session: "s2", until: "2100-01-01T09:00:00.000Z", ended: false },
	]);
	assert.deepEqual(woken.sessions, []);
	assert.match(refusal, /future/);
});
