// Server-side integration tests for Tickets: CRUD, key resolution, priorities, labels, dependencies/cycles, comments,
// linked docs, proof storage, normal session launch (main folder + git worktree), importTickets, and permissions.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, afterEach, beforeEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	epochNow,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	type WithTicks,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	person as newPerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	owner as theOwner,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { TrackerKind } from "../contract.ts";
import { byPickupPriority } from "../store.ts";

const PLUGINS = join(import.meta.dirname, "..", "..");
const ONE_PIXEL_PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);

/** Stands in for the Git plugin, with a worktree that no session attaches to. */
const FAILING_ATTACH = mkdtempSync(join(tmpdir(), "tickets-failing-attach-"));
writeFileSync(
	join(FAILING_ATTACH, "plugin.json"),
	JSON.stringify({ name: "zz.test-failing-attach", version: "0.1.0", title: "Attach fails", description: "Fails." }),
);
writeFileSync(
	join(FAILING_ATTACH, "server.ts"),
	`import { defineFacet, invalid, plugin } from "@earendil-works/pi-roam/v1";
const creators = plugin("gdezan.tickets").registry("worktree-creator", { version: 1 });
export default defineFacet((host, self) => {
	self.contribute(creators, async ({ location }) => ({
		location,
		attach: async (session) => {
			throw invalid("args", "cannot attach " + session);
		},
		discard: async () => {},
	}));
});
`,
);
after(() => rmSync(FAILING_ATTACH, { recursive: true }));

type Call = Ctx<PiRoamPrincipal>;

let base: string;
let folder: string;
let server: TestServer;
let project: WorkspaceId;
let owner: Awaited<ReturnType<typeof theOwner>>;

beforeEach(async () => {
	base = realpathSync.native(mkdtempSync(join(tmpdir(), "tickets-server-")));
	folder = join(base, "repo");
	mkdirSync(folder);
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
			cwd: folder,
			stdio: "pipe",
		});
	git("init", "-q", "-b", "main");
	writeFileSync(join(folder, "README.md"), "# Test\n");
	git("add", ".");
	git("commit", "-qm", "Initial");
	await serve(join(PLUGINS, "gd-git"));
});

/** A server with one project in `folder`, whose ticket worktrees come from the plugin in `worktrees`. */
async function serve(worktrees: string) {
	server = await testServer(
		{
			plugins: [join(PLUGINS, "tickets"), worktrees, join(PLUGINS, "text-generator"), TEST_MODEL_PROVIDER],
		},
		context,
	);
	owner = await theOwner(server, context);
	const by = { kind: "person", person: owner.person } as const;
	project = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const made = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "demo", input: { folder: ids.folder(folder) }, by },
			ctx,
		);
		const provider = await testModelProvider(
			server,
			{ workspace: made.workspace, by: owner, script: ["Hi."] },
			context,
		);
		const defaultsList = await ctx.get(ThingsList, {
			workspace: made.workspace,
			kind: SessionDefaultsKind.name,
			from: "here",
		});
		const { rows } = await until(defaultsList.list, (now) => now.rows.length > 0, within("defaults", ctx));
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
}

afterEach(async () => {
	await server?.close(context);
	if (base) rmSync(base, { recursive: true, force: true });
});

async function asOwner<T>(run: (tracker: WithTicks<typeof TrackerKind.contract, ["edit"]>, ctx: Call) => Promise<T>) {
	const client = await server.client(owner, context);
	return client.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: project, kind: TrackerKind.name, from: "" });
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("tracker", ctx));
		const held = await ctx.get(TrackerKind.contract, {
			workspace: project,
			thing: idOf(TrackerKind, rows.at(-1)!)!,
		});
		return run(withTicks(held, "edit")!, ctx);
	}, context);
}

it("creates tickets defaulting to backlog, resolves human keys, validates cycles, and reorders columns", async () => {
	const [first, second] = await asOwner((tracker, ctx) =>
		tracker.create(
			{
				tickets: [
					{ title: "Add dark mode", goal: "Support dark theme", priority: "low" },
					{ title: "Fix crash on startup", goal: "Prevent null deref", status: "todo", priority: "urgent" },
				],
			},
			ctx,
		),
	);
	assert.equal(first!.number, 1);
	assert.equal(first!.status, "backlog");
	assert.equal(second!.number, 2);
	assert.equal(second!.status, "todo");

	// Configure prefix and labels, then update using human key `DEMO-1`.
	const configured = await asOwner((tracker, ctx) =>
		tracker.configure(
			{
				prefix: "demo",
				labels: [{ id: "bug", name: "Bug", color: "red" }],
			},
			ctx,
		),
	);
	assert.equal(configured.prefix, "DEMO");

	const updated = await asOwner((tracker, ctx) =>
		tracker.update(
			{
				ticket: "DEMO-1",
				status: "todo",
				labels: ["bug"],
				dependsOn: ["#2"],
				addDoc: { thingId: "doc-1", title: "Spec", note: "Design notes" },
			},
			ctx,
		),
	);
	assert.equal(updated.status, "todo");
	assert.deepEqual(updated.labels, ["bug"]);
	assert.deepEqual(updated.dependsOn, [second!.id]);
	assert.equal(updated.docs.length, 1);

	// Cycle detection rejects making #2 depend on #1.
	await assert.rejects(
		() => asOwner((tracker, ctx) => tracker.update({ ticket: "#2", dependsOn: ["DEMO-1"] }, ctx)),
		/cycle/i,
	);

	// Priority ordering puts urgent (#2) ahead of low (#1) regardless of manual order.
	await asOwner((tracker, ctx) => tracker.reorder({ status: "todo", ticketIds: [first!.id, second!.id] }, ctx));
	const board = await asOwner((tracker, ctx) => until(tracker.board, (b) => Object.keys(b.tickets).length === 2, ctx));
	const pickup = Object.values(board.tickets).sort(byPickupPriority);
	assert.equal(pickup[0]!.id, second!.id);
	assert.equal(pickup[1]!.id, first!.id);

	// Delete refuses a ticket depended on by another ticket.
	await assert.rejects(() => asOwner((tracker, ctx) => tracker.delete({ ticket: "#2" }, ctx)), /depends/i);
});

it("handles comments, raw proof uploads, signed URLs, and proof cleanup on delete", async () => {
	await asOwner((tracker, ctx) =>
		tracker.create({ tickets: [{ title: "Polish card spacing", goal: "Align header" }] }, ctx),
	);

	const commented = await asOwner((tracker, ctx) =>
		tracker.comment({ ticket: "#1", text: "Checking desktop layout." }, ctx),
	);
	assert.equal(commented.comments.length, 1);
	assert.equal(commented.comments[0]!.byPerson, true);

	const withProof = await asOwner((tracker, ctx) =>
		tracker.attachRawProof(
			{
				ticket: "#1",
				upload: { caption: "After fix", data: new Uint8Array(ONE_PIXEL_PNG) },
			},
			ctx,
		),
	);
	assert.equal(withProof.attachments.length, 1);
	const fileId = withProof.attachments[0]!.file.id;

	const file = await asOwner((tracker, ctx) => tracker.proofFile({ ticket: "#1", file: fileId }, ctx));
	assert.equal(file.mime, "image/png");
	assert.deepEqual(Buffer.from(file.data), ONE_PIXEL_PNG);

	// Delete removes ticket cleanly when unstarted.
	await asOwner((tracker, ctx) => tracker.delete({ ticket: "#1" }, ctx));
	const board = await asOwner((tracker, ctx) => until(tracker.board, () => true, ctx));
	assert.equal(Object.keys(board.tickets).length, 0);
});

it("starts a normal session in the project folder and optionally in a git worktree", async () => {
	const [first, second] = await asOwner((tracker, ctx) =>
		tracker.create(
			{
				tickets: [
					{ title: "Update docs", goal: "Refresh README" },
					{ title: "Isolate refactor", goal: "Refactor store in worktree" },
				],
			},
			ctx,
		),
	);

	const started = await asOwner((tracker, ctx) => tracker.startSession({ ticket: first!.id }, ctx));
	assert.equal(started.ticket.status, "in_progress");
	assert.deepEqual(started.ticket.assignee, { kind: "session", session: started.session });
	assert.ok(started.ticket.linkedSessions.includes(started.session));

	const wtStarted = await asOwner((tracker, ctx) =>
		tracker.startSession({ ticket: second!.id, useWorktree: true }, ctx),
	);
	assert.equal(wtStarted.ticket.status, "in_progress");
	assert.deepEqual(wtStarted.ticket.assignee, { kind: "session", session: wtStarted.session });

	// The first worktree's branch still exists, so the second one takes the next free name.
	const again = await asOwner((tracker, ctx) => tracker.startSession({ ticket: second!.id, useWorktree: true }, ctx));
	assert.notEqual(again.session, wtStarted.session);
	assert.equal(again.ticket.linkedSessions.length, 2);
	const branches = execFileSync("git", ["branch", "--format=%(refname:short)"], { cwd: folder, encoding: "utf8" });
	assert.match(branches, /^ticket\/2-isolate-refactor$/m);
	assert.match(branches, /^ticket\/2-isolate-refactor-2$/m);
});

it("archives the new session when its worktree cannot be attached", async () => {
	await server.close(context);
	await serve(FAILING_ATTACH);
	await asOwner((tracker, ctx) => tracker.create({ tickets: [{ title: "Isolate" }] }, ctx));

	let session: SessionId | undefined;
	await assert.rejects(
		() => asOwner((tracker, ctx) => tracker.startSession({ ticket: "#1", useWorktree: true }, ctx)),
		(error: Error) => {
			session = /cannot attach (\S+)/.exec(error.message)?.[1] as SessionId | undefined;
			return session !== undefined;
		},
	);
	const [place] = await server.host.root(
		async (ctx) => (await ctx.get(Things, {})).archivedOf({ workspaces: [session!] }, ctx),
		context,
	);
	assert.equal(place?.archived, true);
});

it("resolves labels by id or name and refuses a label the board does not have", async () => {
	await asOwner((tracker, ctx) =>
		tracker.configure(
			{
				labels: [
					{ id: "bug", name: "Bug", color: "red" },
					{ id: "ui-polish", name: "UI Polish", color: "blue" },
				],
			},
			ctx,
		),
	);
	const [made] = await asOwner((tracker, ctx) =>
		tracker.create({ tickets: [{ title: "Named labels", labels: ["ui polish", "BUG", "bug"] }] }, ctx),
	);
	assert.deepEqual(made!.labels, ["ui-polish", "bug"]);

	await assert.rejects(
		() => asOwner((tracker, ctx) => tracker.create({ tickets: [{ title: "Typo", labels: ["bgu"] }] }, ctx)),
		/unknown label "bgu"/,
	);
	await assert.rejects(
		() => asOwner((tracker, ctx) => tracker.update({ ticket: "#1", labels: ["Bug", "missing"] }, ctx)),
		/unknown label "missing"/,
	);
	const board = await asOwner((tracker, ctx) => until(tracker.board, () => true, ctx));
	assert.deepEqual(
		Object.values(board.tickets).map(({ title, labels }) => ({ title, labels })),
		[{ title: "Named labels", labels: ["ui-polish", "bug"] }],
	);
});

it("stores the signed-in person when a ticket is assigned to `me`", async () => {
	const me = { kind: "person", person: "me", name: "Me" } as const;
	const [made] = await asOwner((tracker, ctx) =>
		tracker.create({ tickets: [{ title: "Mine", assignee: me }, { title: "Later" }] }, ctx),
	);
	const updated = await asOwner((tracker, ctx) => tracker.update({ ticket: "#2", assignee: me }, ctx));
	for (const { assignee } of [made!, updated]) {
		assert.equal(assignee?.kind, "person");
		assert.equal(assignee?.kind === "person" && assignee.person, owner.person);
		assert.notEqual(assignee?.kind === "person" && assignee.name, "Me");
	}
});

it("moves one ticket within a column and leaves every other ticket's status and timestamp alone", async () => {
	await asOwner((tracker, ctx) =>
		tracker.create({ tickets: ["A", "B", "C", "D"].map((title) => ({ title, status: "todo" as const })) }, ctx),
	);
	const read = async () => {
		const board = await asOwner((tracker, ctx) => until(tracker.board, () => true, ctx));
		return Object.values(board.tickets).sort((a, b) => a.number - b.number);
	};
	const column = (tickets: Awaited<ReturnType<typeof read>>) =>
		tickets
			.filter(({ status }) => status === "todo")
			.sort((a, b) => a.order - b.order)
			.map(({ title }) => title);

	const before = await read();
	await asOwner((tracker, ctx) => tracker.reorder({ status: "todo", move: { ticket: "#2", before: "#2" } }, ctx));
	assert.deepEqual(await read(), before);

	// Only `D` and `B` are on screen, as under a filter: the hidden `A` and `C` keep their places.
	await asOwner((tracker, ctx) => tracker.reorder({ status: "todo", move: { ticket: "#4", before: "#2" } }, ctx));
	const moved = await read();
	assert.deepEqual(column(moved), ["A", "D", "B", "C"]);
	assert.equal(moved[0]!.updatedAt, before[0]!.updatedAt);

	// `B` is finished by someone else while the person still sees it in Todo and drops `C` on it.
	await asOwner((tracker, ctx) => tracker.update({ ticket: "#2", status: "done" }, ctx));
	const finished = await read();
	await asOwner((tracker, ctx) => tracker.reorder({ status: "todo", move: { ticket: "#3", before: "#2" } }, ctx));
	const after = await read();
	assert.equal(after[1]!.status, "done");
	assert.equal(after[1]!.updatedAt, finished[1]!.updatedAt);
	assert.deepEqual(column(after), ["A", "D", "C"]);
});

it("supports idempotent importTickets preserving UUIDs and refuses Viewer edits", async () => {
	const now = epochNow();
	const imported = await asOwner((tracker, ctx) =>
		tracker.importTickets(
			{
				tickets: [
					{
						id: "legacy-1",
						title: "Legacy task",
						goal: "Migrated from Chief",
						status: "todo",
						createdAt: now,
						updatedAt: now,
					},
				],
			},
			ctx,
		),
	);
	assert.equal(imported.length, 1);
	assert.equal(imported[0]!.id, "legacy-1");
	assert.equal(imported[0]!.number, 1);

	// Importing again is idempotent.
	const again = await asOwner((tracker, ctx) =>
		tracker.importTickets(
			{
				tickets: [
					{
						id: "legacy-1",
						title: "Legacy task",
						goal: "Migrated from Chief",
						status: "todo",
						createdAt: now,
						updatedAt: now,
					},
				],
			},
			ctx,
		),
	);
	assert.equal(again[0]!.number, 1);

	// A Viewer in the project can read but cannot create or configure.
	const ann = await newPerson(server, { name: "Ann", in: [project], role: "viewer" }, context);
	const annClient = await server.client(ann, context);
	await annClient.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: project, kind: TrackerKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, within("tracker", ctx));
		const held = await ctx.get(TrackerKind.contract, {
			workspace: project,
			thing: idOf(TrackerKind, rows.at(-1)!)!,
		});
		assert.notEqual(withTicks(held, "read"), undefined);
		assert.equal(withTicks(held, "use"), undefined);
		assert.equal(withTicks(held, "edit"), undefined);
	}, context);
});

it("stores small ticket edits as deltas and replays them across a checkpoint and restart", async (t) => {
	const tickets = Array.from({ length: 150 }, (_, index) => ({
		title: `Water bed ${index}`,
		goal: "Water the ferns and record the state of the soil. ".repeat(60),
	}));
	const made = await asOwner((tracker, ctx) => tracker.create({ tickets }, ctx));
	const board = () => asOwner((tracker, ctx) => until(tracker.board, () => true, ctx));
	const bytes = Buffer.byteLength(JSON.stringify(await board()));
	const db = new DatabaseSync(join(server.dataDir, "server", "store.sqlite"));
	try {
		db.exec("PRAGMA busy_timeout = 5000");
		// The backup outbox records even the revisions that a newer checkpoint replaces.
		db.exec("UPDATE chord_meta SET outbox = 1, outbox_floor = last_seq");
		server = await server.restart(context);
		const changes = (after: number) =>
			db
				.prepare(`
			SELECT json_extract(w.value, '$.content.kind') AS kind, length(CAST(w.value AS BLOB)) AS size
			FROM chord_outbox o, json_each(o.writes) w
			JOIN chord_documents d ON d.id = json_extract(w.value, '$.id')
			WHERE o.seq > ? AND d.kind = 'gdezan.tickets.board' AND json_extract(w.value, '$.kind') = 'document.change'
		`)
				.all(after);
		const sequence = () => Number(db.prepare("SELECT last_seq FROM chord_meta").get()!.last_seq);
		const start = sequence();
		await asOwner(async (tracker, ctx) => {
			for (const [i, ticket] of made.slice(0, 16).entries())
				await tracker.update({ ticket: ticket.id, title: `Fern ${i}` }, ctx);
		});
		const edits = changes(start);
		const written = edits.reduce((sum, row) => sum + Number(row.size), 0);
		t.diagnostic(`${bytes}-byte board, ${edits.length} edits, ${written} bytes in the backup outbox`);
		assert.equal(edits.length, 16);
		assert.ok(written < bytes / 10, "the backup must not contain every other ticket for each edit");
		assert.ok(edits.every(({ kind }) => kind === "delta"));
		const edited = await board();
		server = await server.restart(context);
		assert.deepEqual(await board(), edited);

		const before = sequence();
		await asOwner(async (tracker, ctx) => {
			for (let i = 0; i < 256; i++) await tracker.update({ ticket: made[0]!.id, goal: `Round ${i}` }, ctx);
			await Promise.all([
				tracker.comment({ ticket: made[0]!.id, text: "Watered" }, ctx),
				tracker.update({ ticket: made[0]!.id, proof: "Photo" }, ctx),
			]);
			await tracker.delete({ ticket: made[1]!.id }, ctx);
		});
		const log = changes(before);
		assert.equal(log.filter(({ kind }) => kind === "base").length, 1);
		assert.equal(log.at(-1)?.kind, "delta");
		const final = await board();
		const first = final.tickets[made[0]!.id]!;
		assert.deepEqual(
			[first.title, first.goal, first.proof, first.comments[0]!.text],
			["Fern 0", "Round 255", "Photo", "Watered"],
		);
		assert.equal(final.tickets[made[1]!.id], undefined);
		server = await server.restart(context);
		assert.deepEqual(await board(), final);
	} finally {
		db.close();
	}
});
