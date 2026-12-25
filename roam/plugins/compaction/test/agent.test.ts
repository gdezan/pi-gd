// The limit on a real session's agent: its tools, and when its conversation is summarized.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	builtInPlugin,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const PLUGIN = join(import.meta.dirname, "..");
/** About 30,000 tokens. The test model's window is 128,000, so Pi Roam alone starts to summarize at about 79,000. */
const LONG = "word ".repeat(24_000);

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(
		t,
		{
			plugins: [PLUGIN, builtInPlugin("providers"), builtInPlugin("mentions"), builtInPlugin("tools")],
			settings: "agent thing",
		},
		context,
	);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

const says = (text: string) => fauxAssistantMessage([fauxText(text)]);
async function script(code: string): Promise<unknown> {
	h.respond([fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }), says("Done.")]);
	assert.equal((await h.ask("Go on.", context)).status, "done");
	const { text } = h.results().at(-1)!;
	assert.match(text, /^Script completed/);
	return JSON.parse(text.slice(text.indexOf("Output:") + 7));
}
/** Says two long messages (about 60,000 tokens) and one short; whether the conversation was summarized. */
async function summarizes(): Promise<boolean> {
	h.respond([says("Read."), says("Read."), says("SUMMARY"), says("SUMMARY"), says("SUMMARY")]);
	for (const text of [LONG, LONG, "And now?"]) await h.ask(text, context);
	const { durable } = await h.harness(context);
	for (let tries = 0; tries < 20; tries++) {
		const conversation = await durable.root(context);
		const { items } = await conversation.entries({ order: "descending" }, 50, undefined, context);
		if (items.some(({ kind }) => kind.includes("compaction") || kind.includes("summary"))) return true;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	return false;
}
const MINE = "const mine = tools.gdezan.compaction.settings;";

it("summarizes at the limit an agent sets, below the model's own", async () => {
	const settings = await script(
		`${MINE} const before = await mine.config({}); const after = await mine.configure({ limit: 50000 });
		const refused = await mine.configure({ limit: 10 }).then(() => "set", () => "refused");
		return { before, after, read: await mine.config({}), refused };`,
	);
	const after = { on: true, limit: 50_000 };
	assert.deepEqual(settings, { before: { on: true, limit: 300_000 }, after, read: after, refused: "refused" });
	assert.equal(await summarizes(), true);
	assert.deepEqual(h.errors, []);
});

it("leaves compaction to the model's window while it is off", async () => {
	await script(`${MINE} return await mine.configure({ on: false, limit: 50000 });`);
	assert.equal(await summarizes(), false);
});
