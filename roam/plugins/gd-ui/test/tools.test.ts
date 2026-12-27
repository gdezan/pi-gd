// The agents' tools through a real session worker, as a script calls them, by an agent with a new session's own role.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	PI_WORKSPACE,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { IdentityKind } from "../identity.ts";
import { type Look, lookOf } from "../pieces.ts";
import { type Sizes, sizesOf } from "../sizes.ts";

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
	const { before, changed, after, reset, refusal } = await script<{
		before: Look;
		changed: Look;
		after: Look;
		reset: Look;
		refusal: string;
	}>(`
		const look = tools.gdezan.gd_ui.look;
		const before = await look.config({});
		const changed = await look.configure({ archive: true, box: false });
		const after = await look.config({});
		const refusal = await look.configure({}).then(() => "none", String);
		const reset = await look.configure({ archive: false, box: true });
		return { before, changed, after, reset, refusal };
	`);
	const sizes = sizesOf({});
	assert.deepEqual(before, { ...lookOf({}), sizes });
	assert.deepEqual(changed, { ...lookOf({ archive: true, box: false }), sizes });
	assert.deepEqual(after, changed);
	assert.deepEqual(reset, before);
	assert.match(refusal, /at least one piece/);
});

it("sets a text size for one screen, within its limits, and resets it", async () => {
	const { before, changed, after, reset, refusal } = await script<{
		before: { sizes: Sizes };
		changed: { sizes: Sizes; chat: boolean };
		after: { sizes: Sizes };
		reset: { sizes: Sizes };
		refusal: string;
	}>(`
		const look = tools.gdezan.gd_ui.look;
		const before = await look.config({});
		await look.configure({ sizes: { conversation: { phone: 18 }, code: { computer: 11 } } });
		const changed = await look.configure({ sizes: { interface: { computer: 16 } } });
		const after = await look.config({});
		const refusal = await look.configure({ sizes: { code: { phone: 19 } } }).then(() => "none", String);
		const reset = await look.configure({
			sizes: { conversation: { phone: 16 }, code: { computer: 14 }, interface: { computer: 14 } },
		});
		return { before, changed, after, reset, refusal };
	`);
	assert.deepEqual(before.sizes, sizesOf({}));
	const set = sizesOf({ conversation: { phone: 18 }, code: { computer: 11 }, interface: { computer: 16 } });
	assert.deepEqual(changed.sizes, set);
	assert.equal(changed.chat, true, "the pieces stay");
	assert.deepEqual(after.sizes, set);
	assert.deepEqual(reset.sizes, sizesOf({}));
	assert.notEqual(refusal, "none", "19 px is over code's limit");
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

it("reads, changes and resets the current project's sidebar icon through code mode", async () => {
	const me = await owner(t, context);
	const project = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{
				workspace: await things.pi({}, ctx),
				name: "store",
				by: { kind: "person", person: me.person },
				input: { folder: ids.folder(PLUGIN) },
			},
			ctx,
		);
		const icons = await ctx.get(ThingsList, { workspace, kind: IdentityKind.name, from: "here" });
		await until(icons.list, ({ rows }) => rows.length === 1, within("the project icon", ctx));
		return workspace;
	}, context);
	await (await t.client(me, context)).root(async (ctx) => {
		const pi = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
		await withTicks(pi, "move")!.moveWorkspace({ workspace: h.workspace, to: project }, ctx);
	}, context);
	const missingPixels = "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAAAAAAAAAAAAAAAAAElFTkSuQmCC";
	const yellow =
		"iVBORw0KGgoAAAANSUhEUgAAAEAAAABAAQMAAACQp+OdAAAAA1BMVEX//wCKxvRFAAAAD0lEQVQoz2NgGAWjgHwAAAJAAAGMxat3AAAAAElFTkSuQmCC";
	const result = await script(`
		const icons = tools.gdezan.gd_ui.identity;
		const before = await icons.read({});
		await icons.set({ icon: "globe" });
		const rejects = png => icons.set({ icon: { png } }).then(() => false, () => true);
		const truncated = await rejects("iVBORw0KGgoAAA==");
		const rejected = await rejects("${missingPixels}");
		const saved = await icons.read({});
		await icons.set({ icon: { png: "${yellow}" } });
		const image = await icons.read({});
		await icons.reset({});
		return {
			before: before.icon, offered: before.choices.includes("globe"), truncated, rejected,
			saved: saved.icon, image: image.icon, after: (await icons.read({})).icon,
		};
	`);
	assert.deepEqual(result, {
		before: null,
		offered: true,
		truncated: true,
		rejected: true,
		saved: "globe",
		image: { png: yellow },
		after: null,
	});
});
