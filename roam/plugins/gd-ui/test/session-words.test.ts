// A session's last words, on the real server: what its worker tells, who gets them, and that reading them starts nothing.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { inspect } from "node:util";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	isChordError,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { SessionWords } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const ANSWER = "## Fixed\n\nA failed send puts **your words** back in the box.";
let t: TestServer;
let h: TestHarness | undefined;
let me: PagePerson;
beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	me = await owner(t, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
		h = undefined;
	} finally {
		await t?.close(context);
	}
});

const as = async <T>(who: PagePerson, run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
	(await t.client(who, context)).root(run, context);

/** A new session with a real worker, its model's first answer `script`, asked nothing yet. */
async function newSession(script: string): Promise<{ workspace: WorkspaceId; session: SessionId }> {
	const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = await testModelProvider(t, { workspace: pi, by: me, script: [script] }, context);
	return t.host.root(async (ctx) => {
		const { workspace } = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{
				workspace: pi,
				name: "Session",
				input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
				by: { kind: "person", person: me.person },
			},
			ctx,
		);
		return { workspace, session: sessionOf(workspace) };
	}, context);
}

const say = (session: SessionId) =>
	as(me, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});

const reads = (who: PagePerson, session: SessionId, words: string) =>
	as(who, async (ctx) => {
		const ref = withTicks(await ctx.get(SessionWords, { session }), "read")!;
		await until(ref.words, (now) => now === words, within(`the words ${words}`, ctx));
		assert.equal(withTicks(ref, "report"), undefined, "a person only reads");
	});

const stopped = async (session: SessionId) => {
	const ctx = within("the worker's idle stop", context);
	while (session in (await t.workers(ctx))) await new Promise((resolve) => setTimeout(resolve, 50));
};

it("gives the owner a session's last words, also with its worker stopped", async () => {
	const { session } = await newSession(ANSWER);
	await say(session);
	await reads(me, session, "Fixed");
	await stopped(session);
	const failures = t.errors.filter((error) => inspect(error, { depth: 9 }).includes("a session's last words"));
	assert.deepEqual(failures, []);
	t = await t.restart(context);
	await reads(me, session, "Fixed");
	await as(me, async (ctx) => {
		const ref = withTicks(await ctx.get(SessionWords, { session }), "read")!;
		assert.equal(ref.answer.value?.words, "Fixed");
	});
	assert.equal(session in (await t.workers(context)), false, "reading the words started a worker");
});

it("refuses a person who may not read the session, and another session's worker", async () => {
	const { workspace, session } = await newSession(ANSWER);
	await say(session);
	await reads(me, session, "Fixed");
	const viewer = await person(t, { name: "Vi", in: [workspace], role: "viewer" }, context);
	await reads(viewer, session, "Fixed");
	const stranger = await person(t, { name: "Sam" }, context);
	const forbidden = (error: unknown) => isChordError(error, "forbidden");
	await assert.rejects(
		as(stranger, (ctx) => ctx.get(SessionWords, { session })),
		forbidden,
	);
	h = await testHarness(t, { plugins: [PLUGIN] }, context);
	await assert.rejects(h.host.get(SessionWords, { session }, context), forbidden);
	const own = await h.host.get(SessionWords, { session: h.session }, context);
	assert.ok(withTicks(own, "report"));
	assert.equal(withTicks(own, "read"), undefined, "a worker only tells");
});

it("forgets the words of a session that is removed for good", async () => {
	const { workspace, session } = await newSession(ANSWER);
	await say(session);
	await reads(me, session, "Fixed");
	await t.host.root(async (ctx) => {
		const kept = withTicks(await ctx.get(SessionWords, { session }), "read")!;
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		await as(me, async (mine) => {
			const above = withTicks(await mine.get(Workspace, { workspace: pi }), "move")!;
			await above.removeWorkspace({ workspace }, mine);
		});
		await until(kept.words, (now) => now === null, within("the words to go", ctx));
		await until(kept.answer, (now) => now === null, within("the answer to go", ctx));
	}, context);
});

const CLEANED: readonly (readonly [said: string, words: string])[] = [
	["## Done: the *send* button\n\nMore.", "Done: the send button"],
	["- [x] **First**, the `__init__` file\n- second", "First, the __init__ file"],
	["> 1. Check   the\tbox", "Check the box"],
	["See [the docs](https://example.com/a_(b)) and ![a shot](shot.png).", "See the docs and a shot."],
	["```ts\n\nconst a = 1;\n```", "const a = 1;"],
	["| A | B |\n|---|---|\n| 1 | 2 |\n\nTwo rows.", "Two rows."],
	["---\n* * *\n___\n\nAfter the rules.", "After the rules."],
	["Renamed my_snake_case_name to _new_ __names__, 2 * 3 * 4.", "Renamed my_snake_case_name to new names, 2 * 3 * 4."],
	["x".repeat(250), "x".repeat(200)],
];

it("tells the newest text on one line, without Markdown, also from a message that calls tools", async () => {
	h = await testHarness(t, { plugins: [PLUGIN] }, context);
	for (const [said, words] of CLEANED) {
		h.respond([fauxAssistantMessage([fauxText(said)])]);
		await h.ask("Go.", context);
		await reads(me, h.session, words);
	}
	h.respond([
		fauxAssistantMessage([fauxText("Reading the file."), fauxToolCall("codemode", { code: "return 1;" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage([fauxThinking("Nothing to add.")]),
	]);
	await h.ask("Go.", context);
	await reads(me, h.session, "Reading the file.");
});

it("keeps the last final answer through tool progress, but not through a textless answer", async () => {
	h = await testHarness(t, { plugins: [PLUGIN] }, context);
	const session = h.session;
	const final = fauxAssistantMessage("**Exported.**");
	h.respond([final]);
	await h.ask("Export.", context);
	await reads(me, session, "Exported.");
	await as(me, async (ctx) => {
		const ref = withTicks(await ctx.get(SessionWords, { session }), "read")!;
		let during: unknown;
		h!.respond([
			fauxAssistantMessage([fauxText("Checking times."), fauxToolCall("codemode", { code: "return 1;" })], {
				stopReason: "toolUse",
			}),
			async () => {
				await until(ref.words, (now) => now === "Checking times.", within("the tool step", ctx));
				during = ref.answer.value;
				return fauxAssistantMessage([fauxThinking("No words.")]);
			},
		]);
		await h!.ask("Check.", context);
		assert.deepEqual(during, { at: final.timestamp, words: "Exported." });
		await until(ref.answer, (now) => now === null, within("no answer preview", ctx));
		assert.equal(ref.words.value, "Checking times.");
	});
});

it("tells the words a session already had, when its worker first runs with gd-ui", async () => {
	const withGdUi = t;
	t = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, context);
	const before = t;
	try {
		me = await owner(t, context);
		const { session } = await newSession(ANSWER);
		await say(session);
		await stopped(session);
		await before.stop(context);
		t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER], dataDir: before.dataDir }, context);
		me = await owner(t, context);
		// Holding the conversation starts the session's worker, as opening the session does.
		await as(me, async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
			await ctx.get(AgentConversation, { session, conversation: main });
			await reads(me, session, "Fixed");
		});
	} finally {
		await t.close(context);
		await before.close(context);
		t = withGdUi;
	}
});
