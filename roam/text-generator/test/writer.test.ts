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
	type Reference,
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
import { DEFAULT_SETTINGS, SessionText, type Settings, type SettingsChange, TextGeneratorKind } from "../contract.ts";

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

async function withGenerator<T>(
	run: (thing: Reference<typeof TextGeneratorKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return asOwner(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: pi, kind: TextGeneratorKind.name, from: "" });
		const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("the settings", ctx))).rows;
		const thing = await ctx.get(TextGeneratorKind.contract, {
			workspace: pi,
			thing: idOf(TextGeneratorKind, row!)!,
		});
		return run(thing, ctx);
	});
}

const change = (fields: Static<typeof SettingsChange>) =>
	withGenerator(async (thing, ctx) => {
		await withTicks(thing, "edit")!.setFields(fields, ctx);
	});

/** What `code` returns, run by the agent of a new session with its own role; it comes back through a setting. */
async function byAgent<T>(code: string, before?: (session: SessionId) => Promise<void>): Promise<T> {
	const script = `
		const generator = tools.gdezan.text_generator.settings;
		const result = await (async () => { ${code} })().catch(String);
		await generator.configure({ nameInstructions: JSON.stringify({ result }) });`;
	const session = await newSession(callAnswer("codemode", { code: script }), "Done.");
	await before?.(session);
	await say(session, FIRST);
	return withGenerator(async (thing, ctx) => {
		const { settings } = withTicks(thing, "read")!;
		const now = await until(settings, ({ nameInstructions }) => nameInstructions !== "", within("the result", ctx));
		return (JSON.parse(now.nameInstructions) as { result: T }).result;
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

it("gives agents the settings", async () => {
	const provider = await testModelProvider(t, { workspace: pi, by: owner }, context);
	const { before, after, refusal } = await byAgent<{
		before: Settings;
		after: Settings;
		refusal: string;
	}>(`
		const before = await generator.config({});
		const model = { provider: "${provider}", model: "faux-1", thinking: "off" };
		await Promise.all([generator.configure({ names: false }), generator.configure({ suggestions: false })]);
		await generator.configure({ model });
		const refusal = await generator.configure({ model: { ...model, model: "no-such-model" } }).then(() => "", String);
		return { before, after: await generator.config({}), refusal };
	`);
	assert.deepEqual(before, DEFAULT_SETTINGS);
	assert.deepEqual(after, {
		model: { provider, model: "faux-1", thinking: "off" },
		names: false,
		suggestions: false,
		nameInstructions: "",
	});
	assert.match(refusal, /not offered here/);
});

it("lets an agent name a session and read its suggestion, only with a role there", async () => {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Other model"] }, context);
	await change({ names: false, model: { provider, model: ids.model("faux-1"), thinking: "off" } });
	const other = await newSession("Answered.");
	const both = `
		const session = "${other}";
		return [
			await generator.suggestion({ session }).catch(String),
			await generator.regenerate_name({ session }).catch(String),
			await generator.regenerate_name({}).catch(String),
		];`;
	const [noSuggestion, noName, own] = await byAgent<unknown[]>(both);
	assert.match(String(noSuggestion), /no access/);
	assert.match(String(noName), /no access/);
	assert.deepEqual(own, { name: "Other model" });

	await change({ nameInstructions: "" });
	const allowed = await asOwner(async (open) => {
		// Held as by a person who has the session open: a worker nobody needs stops, and its suggestion with it.
		const text = withTicks(await open.get(SessionText, { session: other }), "send")!;
		await say(other, FIRST);
		await until(text.suggestion, (now) => now !== null, within("a suggestion", open));
		return byAgent<unknown[]>(both, (session) =>
			asOwner(async (ctx) => {
				const place = await ctx.get(Workspace, { workspace: other });
				await withTicks(place, "share")!.setRole({ party: { kind: "agent", session }, role: "editor" }, ctx);
			}),
		);
	});
	assert.deepEqual(allowed.slice(0, 2), [{ text: "Other model" }, { name: "Other model" }]);
});
