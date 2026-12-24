// The tool on a real server with a real session worker: what the model reads for each way its questions can end.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Request, RequestInbox, until } from "@earendil-works/pi-roam/v1";
import {
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { Answered, Question } from "../contract.ts";
import { as, asking, newSession, PLUGIN, results, say, stop, type World } from "./world.ts";

const QUEUE: Question = { question: "Which queue?", options: [{ label: "Kafka" }, { label: "SQS" }] };
const EXTRAS: Question = {
	question: "What else?",
	multiSelect: true,
	options: [{ label: "Retries" }, { label: "Metrics" }, { label: "Tracing" }],
};
const NAME: Question = { question: "What should it be called?" };

let t: TestServer;
let world: World;
beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	world = { server: () => t, owner: await machineOwner(t, context) };
});
afterEach(() => t?.close(context));

/** The request the owner may answer now, once there is one. */
const waiting = () =>
	as(world, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		for (;;) {
			const revision = inbox.revision.value;
			const [row] = (await inbox.actionablePage({ limit: 1 }, ctx)).rows;
			if (row !== undefined) return row;
			await until(inbox.revision, (now) => now !== revision, within("the questions", ctx));
		}
	});
const open = () => as(world, async (ctx) => (await ctx.get(RequestInbox, {})).count({}, ctx));
async function answer(value: Answered): Promise<void> {
	const { request } = await waiting();
	await as(world, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: value }, ctx));
}

it("gives the model every answer: a pick, several, own words", async () => {
	const { session } = await newSession(world, [asking([QUEUE, EXTRAS, NAME]), "Done."]);
	await say(world, session, "Build it.");
	assert.equal((await waiting()).why, "The queue has to survive a restart.");
	await answer({
		replies: [
			{ selected: ["SQS"] },
			{ selected: ["Retries", "Tracing"], text: "and alerts" },
			{ selected: [], text: "ingest" },
		],
	});
	const [result] = await results(world, session);
	assert.match(result!, /1\. Which queue\?\n {3}- SQS\n2\. What else\?\n {3}- Retries\n {3}- Tracing\n.*and alerts/);
	assert.match(result!, /3\. What should it be called\?\n.*ingest$/);
});

it("refuses an answer that doesn't fit the questions", async () => {
	const { session } = await newSession(world, [asking([QUEUE]), "Done."]);
	await say(world, session, "Build it.");
	await assert.rejects(answer({ replies: [{ selected: ["Kafka", "SQS"] }] }));
	await assert.rejects(answer({ replies: [{ selected: ["RabbitMQ"] }] }));
	await assert.rejects(answer({ replies: [] }));
	await assert.rejects(answer({ replies: [{ selected: [] }] }));
	await answer({ replies: [{ selected: ["Kafka"] }] });
	assert.match((await results(world, session))[0]!, /Kafka/);
});

it("keeps waiting across a restart of the server", async () => {
	const { session } = await newSession(world, [asking([QUEUE]), "Done."]);
	await say(world, session, "Build it.");
	await waiting();
	t = await t.restart(context);
	await answer({ replies: [{ selected: ["Kafka"] }] });
	assert.match((await results(world, session))[0]!, /- Kafka/);
});

it("tells the model when the person dismisses the questions", async () => {
	const { session } = await newSession(world, [asking([QUEUE]), "Done."]);
	await say(world, session, "Build it.");
	const { request } = await waiting();
	await as(world, async (ctx) => (await ctx.get(Request, { request })).decline!({}, ctx));
	assert.match((await results(world, session))[0]!, /dismissed the questions/);
});

it("asks nothing when the person would see no reason for it, or two options alike", async () => {
	const twice = { question: "Which?", options: [{ label: "A" }, { label: "A" }] };
	const { session } = await newSession(world, [asking([QUEUE], ""), asking([twice]), "Done."]);
	await say(world, session, "Build it.");
	const [silent, alike] = await results(world, session);
	assert.match(silent!, /were not shown/);
	assert.match(alike!, /same label/);
	assert.equal(await open(), 0);
});

it("withdraws the questions of a stopped run", async () => {
	const { session } = await newSession(world, [asking([QUEUE]), "Done."]);
	await say(world, session, "Build it.");
	await waiting();
	await stop(world, session);
	await as(world, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		while ((await inbox.count({}, ctx)) > 0) {
			const revision = inbox.revision.value;
			await until(inbox.revision, (now) => now !== revision, within("the withdrawal", ctx));
		}
	});
});
