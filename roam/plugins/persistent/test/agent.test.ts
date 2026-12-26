import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Mode } from "../contract.ts";
import { choose, login } from "./login.ts";

const PLUGIN = join(import.meta.dirname, "..");
const call = (code: string) => ({
	type: "function_call",
	name: "codemode",
	arguments: JSON.stringify({ code }),
	status: "completed",
});
const done = {
	type: "message",
	role: "assistant",
	content: [{ type: "output_text", text: "Done." }],
	status: "completed",
};
function stream(step: object, i: number) {
	const id = `resp_${i}`;
	const item = { ...step, id: `fc_${i}`, call_id: `call_${i}` };
	const events = [
		{ type: "response.created", response: { id } },
		{ type: "response.output_item.added", item, output_index: 0 },
		{ type: "response.output_item.done", item, output_index: 0 },
		{ type: "response.completed", response: { id, status: "completed", output: [item] } },
	];
	return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), {
		headers: { "content-type": "text/event-stream" },
	});
}
it("takes the start choice, keeps one deadline across a tool call and restores the level after a worker restart", async (t) => {
	const server = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	const { model, workspace } = await login(server);
	const h = await testHarness(
		server,
		{
			plugins: [PLUGIN, builtInPlugin("providers"), builtInPlugin("tools"), builtInPlugin("mentions")],
			settings: "agent thing",
		},
		context,
	);
	t.after(() => h.close(context));
	t.after(() => server.close(context));
	const client = await server.client(await owner(server, context), context);
	await client.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace, kind: Mode.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("mode", ctx))).rows;
		const mode = await ctx.get(Mode.contract, { workspace, thing: idOf(Mode, row!)! });
		await withTicks(mode, "start")!.pending({ workspace, choice: model }, ctx);
	}, context);
	const requests: { reasoning: { effort: string }; input: { type?: string; output?: unknown }[] }[] = [];
	const steps = [
		call(`const next = tools.gdezan__persistent__mode__next;
             return {
                 status: await tools.gdezan__persistent__mode__status({}),
                 before: await next({}), after: await next({on:true}),
                 read: await next({}), cleared: await next({on:false})
             }`),
		done,
		call("return await tools.gdezan__persistent__mode__configure({on:false})"),
		done,
		call("return await tools.gdezan__persistent__mode__configure({on:true})"),
		done,
	];
	const original = globalThis.fetch;
	t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init: RequestInit) => {
		if (!String(url).startsWith("https://api.openai.com/")) return original(url, init);
		requests.push(JSON.parse(String(init.body)));
		return stream(steps.shift() ?? done, requests.length);
	});
	await choose(server, h.session, model);
	const ask = async () => {
		const r = await h.ask("Check it.", context);
		assert.equal(r.status, "done", JSON.stringify(r));
	};
	await ask();
	const deadline = (i: number) => JSON.stringify(requests[i]?.input).match(/Task deadline: (\S+Z)/)?.[1];
	assert.deepEqual(
		requests.map((r) => r.reasoning.effort),
		["disabled", "disabled"],
	);
	assert.ok(deadline(0));
	assert.equal(deadline(0), deadline(1));
	const result = String(requests[1]?.input.find((i) => i.type?.endsWith("_call_output"))?.output);
	const { status, before, after, read, cleared } = JSON.parse(result.slice(result.indexOf("{")));
	assert.deepEqual(status, {
		model,
		available: true,
		on: true,
		lastRequest: { number: 1, effort: "disabled", deadline: deadline(0) },
	});
	assert.deepEqual(
		[before, after, read, cleared],
		[{ choice: null }, { choice: model }, { choice: model }, { choice: null }],
	);
	await h.restart(context);
	await ask();
	await ask();
	assert.deepEqual(
		requests.map((r) => r.reasoning.effort),
		["disabled", "disabled", "disabled", "high", "high", "disabled"],
	);
	assert.notEqual(deadline(0), deadline(2));
	assert.equal(deadline(3), undefined);
	assert.deepEqual(h.errors, []);
});
