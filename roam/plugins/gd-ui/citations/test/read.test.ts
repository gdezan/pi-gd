import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { PartyMention } from "@earendil-works/pi-roam/v1/mentions";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type ConversationId,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions";
import { CitationMention } from "../citation.ts";

const PLUGIN = join(import.meta.dirname, "../..");

it("reads only sent citations from this conversation, in order, by the context tool's entry ID", async (t) => {
	const server = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	let h: TestHarness;
	t.after(async () => {
		try {
			await h?.close(context);
		} finally {
			await server.close(context);
		}
	});
	h = await testHarness(server, { plugins: [PLUGIN, builtInPlugin("mentions"), builtInPlugin("context")] }, context);
	const { person, name } = await owner(server, context);
	const open = await h.harness(context);
	const other = await open.durable.createConversation({ ownership: { kind: "ownerless" } }, context);
	const citations = [
		{ quote: "The first line.\nThe second line.", comment: "Why?" },
		{ quote: "The last line.", comment: "" },
	];
	const text = "@A @Me @B";
	const mentions = [
		{ type: CitationMention.name, subject: citations[0], label: "A", at: 0, end: 2 },
		{ type: PartyMention.name, subject: { kind: "person", person }, label: "Me", at: 3, end: 6 },
		{ type: CitationMention.name, subject: citations[1], label: "B", at: 7, end: 9 },
	];
	async function send(id: ConversationId) {
		const conversation = conversationKey(id);
		h.respond([fauxAssistantMessage([fauxText("Noted.")])]);
		const submission = await open.submit(
			conversation,
			{
				text,
				requestId: uuidv7(),
				author: { kind: "person", person, name },
				mentions: (deadline, call) =>
					h.host.root(
						async (ctx) => (await ctx.get(Expansion, {})).expand({ conversation, text, mentions, deadline }, ctx),
						call,
					),
			},
			context,
		);
		const record = await (await open.durable.submission(submission, context))!.wait(context);
		assert.equal(record.status, "done");
		assert.equal(record.type, "input");
		return record.entry;
	}
	const foreign = await send(other.id);
	const here = await send(ROOT_CONVERSATION_ID);
	const message = await open.durable.commit(async (tx) => (await tx.entry(here))?.model?.[0], context);
	assert.ok(message?.role === "user" && typeof message.content !== "string");
	const expanded = message.content.flatMap((part) => (part.type === "text" ? [part.text] : []));
	const references = expanded
		.filter((text) => text.includes("reference text"))
		.map((text) => JSON.parse(text.slice(text.indexOf("{"))));
	assert.deepEqual(references, citations);
	const code = `
		const { entries } = await tools.pi__context__tools__read({ mode: "range", from: ${here} });
		const read = tools.gdezan__citations__sent__read;
		return {
			label: entries[0].text,
			pairs: await read({ entry: entries[0].entry }),
			foreign: await read({ entry: ${foreign} }),
			plain: await read({ entry: entries.at(-1).entry }),
		};`;
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Read the quotes.", context)).status, "done");
	const result = h.results().at(-1)!;
	assert.equal(result.isError, false, result.text);
	assert.deepEqual(JSON.parse(result.text.slice(result.text.indexOf("{"))), {
		label: text,
		pairs: citations,
		foreign: [],
		plain: [],
	});
});
