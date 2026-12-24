// The text generator on real session workers with a scripted model: what no page shows (work beside a run, the rename
// against Pi Roam's own first name, a model the session doesn't use). The script's one text answers every request.
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	type Static,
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
	callAnswer,
	ids,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	owner as theOwner,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { SessionText, type SettingsChange, TextGeneratorKind } from "../contract.ts";

const SOURCE = fileURLToPath(new URL("../", import.meta.url));
const FIRST = "please fix the login bug on safari";
const WRITTEN = "Safari login bug";

/** The plugin's own files alone: a server refuses one whose `node_modules` holds Pi Roam's plugins. */
let root: string;
before(async () => {
	root = join(await mkdtemp(join(tmpdir(), "text-generator-")), "text-generator");
	for (const { name } of (await readdir(SOURCE, { withFileTypes: true })).filter((entry) => entry.isFile()))
		await cp(join(SOURCE, name), join(root, name));
});
after(() => rm(join(root, ".."), { recursive: true, force: true }));

let t: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;
beforeEach(async () => {
	t = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	owner = await theOwner(t, context);
	pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
});
afterEach(() => t?.close(context));

const asOwner = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
	(await t.client(owner, context)).root(run, context);

/** A new session as the start screen makes one: its first message names it. */
async function newSession(...script: string[]): Promise<SessionId> {
	const provider = await testModelProvider(
		t,
		{ workspace: pi, by: owner, script: script.length === 0 ? [WRITTEN] : script },
		context,
	);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return t.host.root(async (ctx) => {
		const { workspace } = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{
				workspace: pi,
				name: "Session",
				input: { model, nameFromFirstMessage: true },
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return sessionOf(workspace);
	}, context);
}

async function change(fields: Static<typeof SettingsChange>): Promise<void> {
	await asOwner(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: pi, kind: TextGeneratorKind.name, from: "" });
		const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("the settings", ctx))).rows;
		const thing = await ctx.get(TextGeneratorKind.contract, {
			workspace: pi,
			thing: idOf(TextGeneratorKind, row!)!,
		});
		await withTicks(thing, "edit")!.setFields(fields, ctx);
	});
}

async function say(session: SessionId, text: string): Promise<void> {
	await asOwner(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
}

const nameBecomes = (session: SessionId, name: string) =>
	asOwner(async (ctx) => {
		const place = await ctx.get(Workspace, { workspace: session });
		await until(place.info, (info) => info.name === name, within(`the name ${name}`, ctx));
	});

const suggested = (session: SessionId) =>
	asOwner(async (ctx) => {
		const made = withTicks(await ctx.get(SessionText, { session }), "send")!;
		return until(made.suggestion, (now) => now !== null, within("a suggestion", ctx));
	});

it("names a new session and suggests the next prompt", async () => {
	const session = await newSession();
	await say(session, FIRST);
	await nameBecomes(session, WRITTEN);
	assert.equal((await suggested(session))?.text, WRITTEN);
	const own = t.errors.filter((error) => inspect(error, { depth: 9 }).includes("text-generator:"));
	assert.deepEqual(own, []);
});

it("writes with a chosen model the session itself doesn't use", async () => {
	const session = await newSession();
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Other model"] }, context);
	await change({ model: { provider, model: ids.model("faux-thinking"), thinking: "off" } });
	await say(session, FIRST);
	await nameBecomes(session, "Other model");
	assert.equal((await suggested(session))?.text, "Other model");
});

it("keeps the first message's name and suggests nothing while both are off, and renames on request", async () => {
	await change({ names: false, suggestions: false });
	const session = await newSession();
	await say(session, FIRST);
	await nameBecomes(session, FIRST);
	await asOwner(async (ctx) => {
		const made = withTicks(await ctx.get(SessionText, { session }), "send", "configure")!;
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		assert.equal(made.suggestion.value, null);
		assert.equal((await ctx.get(Workspace, { workspace: session })).info.value.name, FIRST);
		await made.regenerateName({}, ctx);
	});
	await nameBecomes(session, WRITTEN);
});

it("suggests nothing when the model sees no next prompt", async () => {
	const session = await newSession("NONE");
	await say(session, FIRST);
	await nameBecomes(session, "NONE");
	await asOwner(async (ctx) => {
		const made = withTicks(await ctx.get(SessionText, { session }), "send")!;
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		assert.equal(made.suggestion.value, null);
	});
});

it("suggests the next prompt after a run of many tool calls", async () => {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Ship it"] }, context);
	await change({ model: { provider, model: ids.model("faux-thinking"), thinking: "off" } });
	const calls = Array.from({ length: 60 }, () => callAnswer("codemode", { code: "return 1" }));
	const session = await newSession(...calls, "All sixty checks pass.");
	await say(session, FIRST);
	assert.equal((await suggested(session))?.text, "Ship it");
});

it("keeps the first message's name when the model replies instead of naming", async () => {
	const session = await newSession(
		"The conversation is empty, so there is nothing to name yet. Send your first message.",
	);
	await say(session, FIRST);
	await suggested(session);
	await nameBecomes(session, FIRST);
});

it("renames a session whose worker isn't running", async () => {
	await change({ names: false, suggestions: false });
	const session = await newSession();
	await say(session, FIRST);
	await nameBecomes(session, FIRST);
	t = await t.restart(context);
	await asOwner(async (ctx) => {
		await withTicks(await ctx.get(SessionText, { session }), "configure")!.regenerateName({}, ctx);
	});
	await nameBecomes(session, WRITTEN);
});
