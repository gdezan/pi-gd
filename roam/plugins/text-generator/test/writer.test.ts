// The text generator on real session workers with a scripted model: what no page shows (work beside a run, the rename
// against Pi Roam's own first name, a model the session doesn't use). The scripted model picks its answer by how many
// assistant messages a request holds, so a suggestion reading `script[n + 1]` was asked with all `n + 1` of them.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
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
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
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
import { dropAgy, fakeAgy, makeAntigravity, TEST_ANTIGRAVITY } from "../../../test/fake-agy/agy.ts";
import { DEFAULT_SETTINGS, SessionText, type Settings, type SettingsChange, TextGeneratorKind } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const FIRST = "please fix the login bug on safari";
const WRITTEN = "Safari login bug";

let t: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;
beforeEach(async () => {
	await fakeAgy();
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER, ...TEST_ANTIGRAVITY] }, context);
	owner = await theOwner(t, context);
	pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
});
afterEach(async () => {
	await t?.close(context);
	await dropAgy();
});

const asOwner = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
	(await t.client(owner, context)).root(run, context);
const antigravity = () => makeAntigravity(t, pi, owner, context);

/** A new session as the start screen makes one: its first message names it. */
async function newSession(...script: string[]): Promise<SessionId> {
	const provider = await testModelProvider(
		t,
		{ workspace: pi, by: owner, script: script.length === 0 ? [WRITTEN] : script },
		context,
	);
	return sessionWith({ provider, model: ids.model("faux-1"), thinking: "off" });
}

async function sessionWith(model: ModelChoice): Promise<SessionId> {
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

async function say(session: SessionId, text: string, to?: "people"): Promise<void> {
	await asOwner(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit(
			{ parts: [text], whenBusy: "steer", ...(to === undefined ? {} : { to }), requestId: uuidv7() },
			ctx,
		);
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

it("names with the chosen model and suggests with the session's own", async () => {
	const session = await newSession("Answered.", "Run the tests");
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Other model"] }, context);
	await change({ model: { provider, model: ids.model("faux-thinking"), thinking: "off" } });
	await say(session, FIRST);
	await nameBecomes(session, "Other model");
	assert.equal((await suggested(session))?.text, "Run the tests");
});

it("keeps the suggestion after the session's worker stopped", async () => {
	const session = await newSession("Answered.", "Run the tests");
	await say(session, FIRST);
	const shown = await suggested(session);
	t = await t.restart(context);
	await asOwner(async (ctx) => {
		const made = withTicks(await ctx.get(SessionText, { session }), "send")!;
		assert.deepEqual(await made.current({}, ctx), shown);
		assert.deepEqual(made.suggestion.value, shown);
	});
});

it("keeps the stored suggestion after a non-turn entry, and clears it on a new turn", async () => {
	const session = await newSession("Answered.", "Run the tests", "");
	await say(session, FIRST);
	const shown = await suggested(session);
	await say(session, "note to teammate", "people");
	t = await t.restart(context);
	await asOwner(async (ctx) => {
		const made = withTicks(await ctx.get(SessionText, { session }), "send")!;
		assert.deepEqual(await made.current({}, ctx), shown);
		assert.deepEqual(made.suggestion.value, shown);
	});
	await say(session, "Follow up");
	await asOwner(async (ctx) => {
		const made = withTicks(await ctx.get(SessionText, { session }), "send")!;
		await until(made.suggestion, (now) => now === null, within("the cleared suggestion", ctx));
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		assert.equal(made.suggestion.value, null);
	});
	t = await t.restart(context);
	await asOwner(async (ctx) => {
		const made = withTicks(await ctx.get(SessionText, { session }), "send")!;
		assert.equal(await made.current({}, ctx), null);
	});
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

it("suggests nothing when the model replies with nothing", async () => {
	const session = await newSession(WRITTEN, "");
	await say(session, FIRST);
	await nameBecomes(session, WRITTEN);
	await asOwner(async (ctx) => {
		const made = withTicks(await ctx.get(SessionText, { session }), "send")!;
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		assert.equal(made.suggestion.value, null);
	});
});

it("suggests the next prompt after a run of many tool calls", async () => {
	const calls = Array.from({ length: 60 }, () => callAnswer("codemode", { code: "return 1" }));
	const session = await newSession(...calls, "All sixty checks pass.", "Ship it");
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
	const other = await newSession("Answered.", "Run the tests");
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
	await say(other, FIRST);
	await suggested(other);
	const allowed = await byAgent<unknown[]>(both, (session) =>
		asOwner(async (ctx) => {
			const place = await ctx.get(Workspace, { workspace: other });
			await withTicks(place, "share")!.setRole({ party: { kind: "agent", session }, role: "editor" }, ctx);
		}),
	);
	assert.deepEqual(allowed.slice(0, 2), [{ text: "Run the tests" }, { name: "Other model" }]);
});

it("writes for an Antigravity session with the chosen model alone, never with Antigravity's", async () => {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: [WRITTEN] }, context);
	await change({ model: { provider, model: ids.model("faux-1"), thinking: "off" } });
	const session = await sessionWith(await antigravity());
	await say(session, FIRST);
	await nameBecomes(session, WRITTEN);
	// Asked again with the answer, as a suggestion of the session's own model is, it would say something else.
	assert.equal((await suggested(session))?.text, WRITTEN);
});

it("passes over a chosen model that only holds conversations", async () => {
	await change({ model: await antigravity() });
	const session = await newSession(WRITTEN);
	await say(session, FIRST);
	await nameBecomes(session, WRITTEN);
});

it("writes nothing where only Antigravity is left, and says why", async () => {
	const session = await sessionWith(await antigravity());
	await say(session, FIRST);
	await asOwner(async (ctx) => {
		const made = withTicks(await ctx.get(SessionText, { session }), "send", "configure")!;
		await assert.rejects(made.regenerateName({}, ctx), /only models that hold conversations/);
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		assert.equal(made.suggestion.value, null);
		assert.equal((await ctx.get(Workspace, { workspace: session })).info.value.name, FIRST);
	});
});

it("refuses an agent that chooses Antigravity's model as the writer", async () => {
	const choice = JSON.stringify(await antigravity());
	const refusal = await byAgent<string>(
		`return await generator.configure({ model: ${choice} }).then(() => "", String);`,
	);
	assert.match(refusal, /only holds conversations/);
});
