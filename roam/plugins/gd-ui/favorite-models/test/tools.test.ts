// The agents' tools through a real session worker, as a script calls them, by an agent with a new session's own role.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	builtInPlugin,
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

const PLUGIN = join(import.meta.dirname, "../..");
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [PLUGIN, builtInPlugin("subagents")] }, context);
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

type Row = { model: string; name?: string; providerName?: string; offered: boolean };

it("points the agent choosing a subagent model to its available favorites", async () => {
	h.respond([fauxAssistantMessage([fauxText("Done.")])]);
	assert.equal((await h.ask("Spawn a Faux subagent.", context)).status, "done");
	const prompt = h.sections().get("favorite-models")!;
	assert.match(prompt, /subagent models: honor an explicit choice/i);
	assert.match(prompt, /family.*prefer a matching favorite/);
	assert.match(prompt, /gdezan__favorite_models__favorites__list/);
	assert.match(prompt, /offered: true/);
});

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
