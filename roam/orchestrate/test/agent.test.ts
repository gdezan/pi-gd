// What orchestration changes for the session's agent, called as the agent does: its prompt, its rules, its tools.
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

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(
		t,
		{
			plugins: [
				PLUGIN,
				builtInPlugin("subagents"),
				builtInPlugin("providers"),
				builtInPlugin("tools"),
				builtInPlugin("environments"),
			],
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

const calls = (tool: string, args: Record<string, unknown>) =>
	fauxAssistantMessage([fauxToolCall(tool, args as never)], { stopReason: "toolUse" });
const says = (text: string) => fauxAssistantMessage([fauxText(text)]);
const last = () => h.results().at(-1)!.text;
/** What a script of the agent's returned. */
async function script(code: string, ...then: Parameters<TestHarness["respond"]>[0]): Promise<Record<string, unknown>> {
	h.respond([calls("codemode", { code }), ...then, says("Done.")]);
	assert.equal((await h.ask("Go on.", context)).status, "done");
	const text = last();
	assert.match(text, /^Script completed/);
	return JSON.parse(text.slice(text.indexOf("Output:") + 7)) as Record<string, unknown>;
}
const instructed = () => h.sections().has("orchestration");
const MINE = "const mine = tools.gdezan.orchestrate.mode; const spawn = tools.pi__subagents__tools__spawn;";

it("delegates by role while it is on, and leaves the agent alone while it is off", async () => {
	const before = await script(`${MINE}
		const { on, roles, defaults } = await mine.status({});
		return { on, same: JSON.stringify(roles) === JSON.stringify(defaults), worker: roles.worker.model };`);
	assert.deepEqual(before, { on: false, same: true, worker: "deepseek-v4.1-flash" });
	assert.equal(instructed(), false);

	const refused = await script(`${MINE}
		await mine.configure({ on: true });
		const failed = (args) => spawn(args).then(() => "started", String);
		return { unnamed: await failed({ name: "csv-writer", task: "Write it." }), missing: await failed({ name: "worker-csv-writer", task: "Write it." }) };`);
	assert.match(String(refused.unnamed), /begin the subagent's name with its role/);
	assert.match(String(refused.missing), /deepseek-v4\.1-flash/);
	assert.equal(instructed(), true, "the instructions come with the next request");

	h.respond([calls("write", { path: "notes.md", content: "Mine" }), says("Done.")]);
	await h.ask("Write a note.", context);
	assert.match(last(), /you don't write or edit files yourself/);

	const made = await script(
		`${MINE}
		const [provider] = await tools.pi__providers__model_provider__models({});
		const other = await mine.configure({ roles: { worker: { provider: "none", model: "none", thinking: "off" } } }).then(() => "set", String);
		const worker = { provider: provider.provider, model: provider.models[0].model, thinking: "off" };
		const status = await mine.configure({ roles: { worker } });
		const answer = await spawn({ name: "worker-csv-writer", task: "Write it.", model: { ...worker, model: "wrong" }, wait: true });
		const reset = await mine.configure({ reset: true });
		return { other, set: status.roles.worker.model === worker.model, kept: status.defaults.worker.model, answer, reset: reset.roles.worker.model };`,
		says("Wrote it."),
	);
	assert.match(String(made.other), /none is not offered here/);
	assert.deepEqual(
		{ ...made, other: "" },
		{
			other: "",
			set: true,
			kept: "deepseek-v4.1-flash",
			answer: { text: "Wrote it." },
			reset: "deepseek-v4.1-flash",
		},
	);

	await h.restart(context);
	const after = await script(
		`${MINE} const { on } = await mine.status({}); await mine.configure({ on: false }); return { on };`,
	);
	assert.deepEqual(after, { on: true }, "the mode outlives the worker");
	assert.equal(instructed(), false);
});
