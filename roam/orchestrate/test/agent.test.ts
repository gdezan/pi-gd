// What orchestration changes for the session's agent, called as the agent does: its prompt, its rules, its tools.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type Chosen, OrchestrationKind } from "../contract.ts";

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

/** What the start screen's menu does for the session its person starts next. */
async function chooseNext(next: Chosen): Promise<void> {
	const person = await owner(t, context);
	const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await (await t.client(person, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: OrchestrationKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the thing", ctx))).rows;
		const thing = await ctx.get(OrchestrationKind.contract, { workspace: pi, thing: idOf(OrchestrationKind, row!)! });
		await withTicks(thing, "start")!.setNext(next, ctx);
	}, context);
}

it("has the instructions in a new session's first request, and takes the choice for that session alone", async () => {
	await chooseNext({ on: true, roles: {} });
	h.respond([says("Hello.")]);
	assert.equal((await h.ask("Hello?", context)).status, "done");
	assert.equal(instructed(), true, "the first request has them");
	h.respond([says("Again.")]);
	await h.ask("And now?", context);
	assert.equal(instructed(), true);

	await script(`${MINE} await mine.configure({ on: false }); return {};`);
	await chooseNext({ on: true, roles: {} });
	h.respond([says("Fine.")]);
	await h.ask("Still there?", context);
	assert.equal(instructed(), false, "a session under way leaves the next one's choice alone");
});
