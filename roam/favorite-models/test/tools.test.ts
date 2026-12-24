// The agents' tools through a real session worker, as a script calls them, by an agent with a new session's own role.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { STARTING_FAVORITES } from "../starting-favorites.ts";
import { pluginCopy } from "./plugin-copy.ts";

let copy: Awaited<ReturnType<typeof pluginCopy>>;
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	copy = await pluginCopy();
	t = await testServer({ plugins: [copy.root, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [copy.root] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		await copy.remove();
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

type Row = { model: string; name?: string; providerName?: string; offered: boolean };

it("lists, adds and removes favorites", async () => {
	const by = await owner(t, context);
	const provider = await testModelProvider(t, { workspace: h.workspace, by, name: "Alpha" }, context);
	const { before, added, removed, refusal } = await script<{
		before: Row[];
		added: Row[];
		removed: Row[];
		refusal: string;
	}>(`
		const favorites = tools.gdezan.favorite_models.favorites;
		const provider = "${provider}", model = "faux-1";
		const before = await favorites.list({});
		await Promise.all(["faux-1", "faux-thinking"].map((model) => favorites.add({ provider, model })));
		await favorites.add({ provider, model });
		const added = await favorites.list({});
		await favorites.remove({ provider, model });
		const removed = await favorites.list({});
		const refusal = await favorites.add({ provider, model: "no-such-model" }).then(() => "none", String);
		return { before, added, removed, refusal };
	`);
	assert.equal(before.length, STARTING_FAVORITES.length);
	assert.ok(before.every(({ offered }) => !offered));
	const stars = added.filter(({ offered }) => offered);
	assert.deepEqual(stars.map(({ model }) => model).sort(), ["faux-1", "faux-thinking"]);
	assert.ok(stars.every(({ name, providerName }) => name !== undefined && providerName === "Alpha"));
	assert.equal(removed.length, added.length - 1);
	assert.match(refusal, /not offered here/);
});
