import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { conversationKey, INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import {
	builtInPlugin,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Follower } from "../follow.ts";
import { HistoryDoc } from "../history.ts";
import { pause } from "../pause.ts";

it("resumes line history after restart and reads the full report only on demand", async (t) => {
	const server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const h = await testHarness(server, { plugins: [] }, context);
	t.after(() => h.close(context));
	const { durable } = await h.harness(context);
	const main = (await durable.root(context)).id;
	const child = (await durable.createConversation({ ownership: { kind: "ownerless" } }, context)).id;
	const key = conversationKey(child);
	const settings = {
		known: true,
		ended: false,
		main: conversationKey(main),
		model: null,
		location: null,
		conversations: new Map([[key, { name: "writer" }]]),
	} as const;
	const report = `Completed the export\n\n${"Full report. ".repeat(800)}`;
	const ask = (content: string) => ({
		kind: INPUT_ENTRY,
		data: { author: { kind: "conversation", main: true } },
		model: [{ role: "user" as const, content, timestamp: 1 }],
	});
	const reply = (words: string) => ({ kind: "pi.assistant", model: [fauxAssistantMessage([fauxText(words)])] });
	const { entry, end } = await durable.commit(async (tx) => {
		await tx.appendEntry(child, ask("Write the export"));
		for (let i = 0; i < 240; i++)
			await tx.appendEntry(child, { kind: "example.output", data: { output: "x".repeat(16_000) } });
		const entry = await tx.appendEntry(child, reply(report));
		const end = await tx.appendEntry(main, {
			kind: INPUT_ENTRY,
			data: { author: { kind: "subagent", conversation: key, outcome: "answered" } },
			model: [{ role: "user", content: report, timestamp: Date.now() }],
		});
		return { entry: entry.id, end: end.id };
	}, context);
	const start = async () => {
		const opened = await h.harness(context);
		const f = new Follower(() => {}, context);
		const began = performance.now();
		f.sync(opened, settings);
		for (const waiting = within("the lines", context); f.now() === undefined; ) await pause(1, waiting);
		t.diagnostic(`Loaded the lines in ${Math.round(performance.now() - began)} ms`);
		return f;
	};
	const first = await start();
	assert.equal(first.now()?.ends[0]?.line.said, "Completed the export");
	first.close();
	await h.restart(context);
	const again = (await h.harness(context)).durable;
	const index = await again.snapshot(HistoryDoc, child, context);
	assert.equal(index?.through, entry);
	assert.ok(JSON.stringify(index).length < 1024);
	t.diagnostic(`Stored ${JSON.stringify(index).length} bytes for 240 output entries of 16,000 bytes each`);
	assert.equal((await again.snapshot(HistoryDoc, main, context))?.through, end);
	await again.commit(async (tx) => {
		await tx.appendEntry(child, ask("Add tests"));
		for (let i = 0; i < 10; i++) await tx.appendEntry(child, { kind: "example.output" });
		await tx.appendEntry(child, reply("Tests passed"));
	}, context);
	const open = again.conversation.bind(again);
	const fetched: number[] = [];
	t.mock.method(again, "conversation", async (...args: Parameters<typeof open>) => {
		const conversation = await open(...args);
		if (conversation) {
			const entries = conversation.entries.bind(conversation);
			t.mock.method(conversation, "entries", async (...args: Parameters<typeof entries>) => {
				const page = await entries(...args);
				for (const item of page.items) fetched.push(item.id);
				return page;
			});
		}
		return conversation;
	});
	const second = await start();
	try {
		t.diagnostic(`Fetched ${fetched.length} entries beyond the live window on restart`);
		assert.ok(fetched.length > 0 && fetched.length <= 12, "read at most the 12 new entries");
		assert.ok(
			fetched.every((id) => id > end),
			"restart reread saved history",
		);
		assert.deepEqual(
			second.now()?.lines.map((l) => [l.asked, l.said]),
			[
				["Write the export", "Completed the export"],
				["Add tests", "Tests passed"],
			],
		);
		assert.equal(await second.report(key, 0, context), report);
		assert.equal(await second.reported(end, context), report);
		assert.equal(await second.reported(entry, context), "");
		const latest = await again.commit(async (tx) => {
			await tx.appendEntry(child, ask("Review changes"));
			for (let i = 0; i < 12; i++) await tx.appendEntry(child, { kind: "example.output" });
			return (await tx.appendEntry(child, reply("VERDICT: APPROVE"))).id;
		}, context);
		for (
			const waiting = within("the live report", context);
			(await again.snapshot(HistoryDoc, child, context))?.through !== latest;
		)
			await pause(10, waiting);
		assert.equal(second.now()?.lines[2]?.review?.approved, true);
	} finally {
		second.close();
	}
});

it("gives the agent its earlier lines after a restart", async (t) => {
	const plugin = join(import.meta.dirname, "..");
	const server = await testServer({ plugins: [TEST_MODEL_PROVIDER, plugin] }, context);
	t.after(() => server.close(context));
	const h = await testHarness(
		server,
		{
			plugins: [
				plugin,
				builtInPlugin("subagents"),
				builtInPlugin("providers"),
				builtInPlugin("tools"),
				builtInPlugin("environments"),
			],
			settings: "agent thing",
		},
		context,
	);
	t.after(() => h.close(context));
	const script = (code: string) =>
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
	h.respond([
		script('return await tools.pi__subagents__tools__spawn({name:"writer",task:"Export notes",wait:true});'),
		fauxAssistantMessage("Exported notes.\n\nWith tags."),
		fauxAssistantMessage("Done."),
	]);
	assert.equal((await h.ask("Export them.", context)).status, "done");
	assert.match(h.results().at(-1)!.text, /With tags/);
	await h.restart(context);
	h.respond([script("return await tools.gdezan.subagent_threads.lines.activity({});"), fauxAssistantMessage("Done.")]);
	assert.equal((await h.ask("How did it go?", context)).status, "done");
	const result = h.results().at(-1)!.text;
	assert.match(result, /Exported notes/);
	assert.doesNotMatch(result, /With tags/);
});
