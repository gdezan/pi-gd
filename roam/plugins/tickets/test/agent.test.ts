// Agent-facing tests for Tickets (`gdezan__tickets__tracker__*`) through a real session worker in code mode:
// verifies every tool, default backlog status, key lookup, proof attach/save, start-session, and linked-ticket prompt.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	PI_WORKSPACE,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	builtInPlugin,
	ids,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testModelProvider,
	testServer,
	owner as theOwner,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const PLUGINS = join(import.meta.dirname, "..", "..");
const ONE_PIXEL_PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);

let base: string;
let folder: string;
let server: TestServer;
let h: TestHarness;
let project: WorkspaceId;

beforeEach(async () => {
	base = realpathSync.native(mkdtempSync(join(tmpdir(), "tickets-agent-")));
	folder = join(base, "work");
	mkdirSync(folder);
	writeFileSync(join(folder, "shot.png"), ONE_PIXEL_PNG);

	server = await testServer({ plugins: [join(PLUGINS, "tickets"), TEST_MODEL_PROVIDER] }, context);
	const owner = await theOwner(server, context);
	const by = { kind: "person", person: owner.person } as const;
	project = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const made = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "app", input: { folder: ids.folder(folder) }, by },
			ctx,
		);
		const provider = await testModelProvider(
			server,
			{ workspace: made.workspace, by: owner, script: ["Ready."] },
			context,
		);
		const list = await ctx.get(ThingsList, {
			workspace: made.workspace,
			kind: SessionDefaultsKind.name,
			from: "here",
		});
		const { rows } = await until(list.list, (now) => now.rows.length > 0, within("defaults", ctx));
		const defaults = await ctx.get(SessionDefaultsKind.contract, {
			workspace: made.workspace,
			thing: idOf(SessionDefaultsKind, rows[0]!)!,
		});
		await withTicks(defaults, "edit")!.setFields(
			{ model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			ctx,
		);
		return made.workspace;
	}, context);

	const inPlace = ["tools", "environments"].map(builtInPlugin);
	h = await testHarness(server, { plugins: [join(PLUGINS, "tickets"), ...inPlace], settings: "agent thing" }, context);

	// Move harness session into the project and set its machine location to `folder`.
	const client = await server.client(owner, context);
	await client.root(async (ctx) => {
		const above = withTicks(await ctx.get(Workspace, { workspace: PI_WORKSPACE }), "move")!;
		await above.moveWorkspace({ workspace: h.workspace, to: project }, ctx);
		const things = await ctx.get(ThingsList, { workspace: h.session, kind: AgentKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, ctx);
		const agent = withTicks(
			await ctx.get(AgentKind.contract, { workspace: h.session, thing: idOf(AgentKind, rows[0]!)! }),
			"configure",
		)!;
		const current = await until(agent.location, () => true, ctx);
		if (current !== null)
			await agent.moveLocation({ location: { machine: current.machine, folder: ids.folder(folder) } }, ctx);
	}, context);
});

afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await server?.close(context);
		if (base) rmSync(base, { recursive: true, force: true });
	}
});

const parseResult = (text: string) => {
	const at = text.indexOf("{");
	assert.notEqual(at, -1, `expected JSON output, got: ${text}`);
	try {
		return JSON.parse(text.slice(at));
	} catch (error) {
		throw new Error(`failed to parse tool output (${String(error)}): ${text}`);
	}
};

it("exercises every Linear-style ticket tool in code mode and injects linked ticket context into the prompt", async () => {
	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code: `
						const tracker = tools.gdezan.tickets.tracker;
						const cfg = await tracker.configure({
							prefix: "APP",
							labels: [{ id: "ui", name: "UI", color: "blue" }],
						});
						const made = await tracker.create({
							tickets: [
								{ title: "Build search bar", goal: "Filter tickets quickly", priority: "high", labels: ["ui"] },
								{ title: "Cleanup temp file", goal: "Remove scratch", status: "backlog" },
							],
						});
						const firstKey = made.tickets[0].key;
						const firstStatus = made.tickets[0].ticket.status;
						await tracker.update({
							ticket: firstKey,
							status: "in_progress",
							addDoc: { thingId: "doc-42", title: "Search spec" },
							linkSession: ${JSON.stringify(h.session)},
						});
						await tracker.comment({ ticket: firstKey, text: "Started implementation." });
						const withProof = await tracker.proof({
							action: "attach",
							ticket: firstKey,
							visuals: [{ caption: "Initial view", path: "shot.png" }],
						});
						const fileId = withProof.ticket.attachments[0].file.id;
						const saved = await tracker.proof({
							action: "save",
							ticket: firstKey,
							file: fileId,
							to: "copied.png",
						});
						const detail = await tracker.get({ ticket: firstKey });
						const listed = await tracker.list({ label: "UI" });
						const started = await tracker["start-session"]({ ticket: "APP-2" });
						await tracker.update({ ticket: "APP-2", status: "backlog" });
						const deleted = await tracker.delete({ ticket: "APP-2" });
						return {
							prefix: cfg.prefix,
							firstKey,
							firstStatus,
							comments: detail.ticket.comments.length,
							docs: detail.ticket.docs.length,
							attachments: detail.ticket.attachments.length,
							savedMime: saved.mime,
							listedCount: listed.tickets.length,
							startedSession: started.session,
							deleted: deleted.deleted,
						};
					`,
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("All ticket operations succeeded.")]),
	]);

	assert.equal((await h.ask("Manage tickets.", context)).status, "done");
	const out = parseResult(h.results()[0]!.text);
	assert.equal(out.prefix, "APP");
	assert.equal(out.firstKey, "APP-1");
	assert.equal(out.firstStatus, "backlog");
	assert.equal(out.comments, 1);
	assert.equal(out.docs, 1);
	assert.equal(out.attachments, 1);
	assert.equal(out.savedMime, "image/png");
	assert.equal(out.listedCount, 1);
	assert.equal(typeof out.startedSession, "string");
	assert.equal(out.deleted, true);
	assert.deepEqual(readFileSync(join(folder, "copied.png")), ONE_PIXEL_PNG);

	// On the next turn, the linked ticket's brief is automatically injected into this session's system prompt.
	h.respond([fauxAssistantMessage([fauxText("I see APP-1.")])]);
	assert.equal((await h.ask("What are we working on?", context)).status, "done");
	const promptText = [...h.sections().values()].join("\n");
	assert.match(promptText, /APP-1: Build search bar/);
	assert.match(promptText, /Goal: Filter tickets quickly/);
	assert.match(promptText, /Search spec/);
	assert.match(promptText, /Started implementation\./);
});
