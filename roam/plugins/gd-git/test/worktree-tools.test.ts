// The agents' tools for managed worktrees, called from scripts by a session's own agent in a project's repository.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, PI_WORKSPACE, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { builtInPlugin, type TestHarness, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import type {
	CleanupResult,
	CreatedWorktree,
	ProjectWorktreeOverrides,
	RepoBranches,
	WorktreeInfo,
	WorktreeSettings,
} from "../contract.ts";
import { type World, world } from "./worktrees-world.ts";

type Settings = {
	readonly project: ProjectWorktreeOverrides;
	readonly global: ProjectWorktreeOverrides;
	readonly effective: WorktreeSettings;
	readonly lastSweepAt: { readonly project: number | null; readonly global: number | null };
};

let w: World;
let h: TestHarness;
beforeEach(async () => {
	w = await world();
	const plugins = [...w.plugins.slice(0, 2), builtInPlugin("environments")];
	h = await testHarness(w.server, { plugins, location: w.at(w.repo) }, context);
});
afterEach(async () => {
	await h?.close(context);
	await w?.close();
});

/** What `code` returns, run by the agent. */
async function script<T>(code: string): Promise<T> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go.", context)).status, "done");
	const { text, isError } = h.results().at(-1)!;
	assert.equal(isError, false, text);
	return JSON.parse(text.slice(text.search(/[[{]/))) as T;
}

it("lets an agent have the project's setup run in a new worktree, and hear why it failed", async () => {
	const project = await w.project(w.repo);
	await w.asOwner(async (ctx) => {
		const pi = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
		await withTicks(pi, "move")!.moveWorkspace({ workspace: h.workspace, to: project.workspace }, ctx);
	});
	const declare = (text: string) => {
		w.write(join(w.repo, "t3.json"), text);
		w.git("add", "t3.json");
		w.git("commit", "--quiet", "-m", "Setup");
		w.git("push", "--quiet", "origin", "main");
	};
	const create = (setUp: boolean) =>
		script<{ made?: CreatedWorktree; failed?: string }>(`
			const args = { location: ${JSON.stringify(w.at(w.repo))}, startFromOrigin: false, setUp: ${setUp} };
			return tools.gdezan.git.worktrees.create(args).then((made) => ({ made }), (error) => ({ failed: String(error) }));
		`);
	assert.equal((await create(true)).made!.setup, undefined, "a project without t3.json has none");
	const command = "echo ready > node_modules.txt";
	declare(JSON.stringify({ scripts: [{ name: "Setup", command, runOnWorktreeCreate: true }] }));
	const { made } = await create(true);
	assert.deepEqual(made!.setup, { command, ran: true });
	assert.ok(w.exists(join(made!.worktree.path, "node_modules.txt")));
	const plain = (await create(false)).made!;
	assert.deepEqual([plain.setup, w.exists(join(plain.worktree.path, "node_modules.txt"))], [undefined, false]);
	declare("{");
	assert.match((await create(true)).failed!, /setup \(t3\.json\) failed: .*JSON/);
	assert.equal(w.git("worktree", "list").split("\n").length, 4);
});

it("lets an agent make, list, restore, remove and clean up worktrees and change their settings", async () => {
	const project = await w.project(w.repo);
	await w.asOwner(async (ctx) => {
		const pi = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
		await withTicks(pi, "move")!.moveWorkspace({ workspace: h.workspace, to: project.workspace }, ctx);
	});
	const location = JSON.stringify(w.at(w.repo));
	const made = await script<{
		before: Settings;
		settings: Settings;
		nothing: string;
		branches: RepoBranches;
		first: CreatedWorktree;
		second: CreatedWorktree;
	}>(`
		const t = tools.gdezan.git.worktrees;
		const before = await t.config({});
		await t.configure({ global: true, defaultMode: "worktree", cleanupMode: "custom", cleanup: { inactiveDays: 30 } });
		const settings = await t.configure({ cleanupMode: "custom", cleanup: { onPrMerged: true } });
		const nothing = await t.configure({}).then(() => "changed", String);
		const branches = await t.branches({ location: ${location} });
		const first = await t.create({ location: ${location} });
		const second = await t.create({ location: ${location}, baseBranch: "main", startFromOrigin: false });
		return { before, settings, nothing, branches, first, second };
	`);
	assert.deepEqual(
		[made.before.project.defaultMode, made.before.project.cleanupMode, made.before.effective.defaultMode],
		[null, "inherit", "local"],
	);
	const { settings } = made;
	assert.deepEqual(
		[settings.global.cleanup.inactiveDays, settings.global.cleanup.onPrMerged, settings.project.cleanup.onPrMerged],
		[30, false, true],
	);
	assert.deepEqual(settings.effective, {
		defaultMode: "worktree",
		cleanup: { onPrMerged: true, inactiveDays: settings.project.cleanup.inactiveDays, onNoActiveSessions: false },
	});
	assert.match(made.nothing, /at least one field/);
	assert.deepEqual([made.branches.isGitRepo, made.branches.defaultBranch], [true, "main"]);
	const { worktree } = made.first;
	assert.deepEqual([worktree.baseBranch, made.first.envSymlinked, made.second.fetchedRemote], ["main", 2, false]);
	const second = made.second.worktree;
	w.write(join(second.path, "notes.txt"), "mine\n");
	const dropped = await script<{ worktrees: WorktreeInfo[]; refused: string; removed: unknown }>(`
		const t = tools.gdezan.git.worktrees;
		const { worktrees } = await t.list({ machine: ${JSON.stringify(w.machine)} });
		const refused = await t.remove({ worktreeId: ${JSON.stringify(second.id)} }).then(() => "removed", String);
		const removed = await t.remove({ worktreeId: ${JSON.stringify(second.id)}, force: true });
		return { worktrees, refused, removed };
	`);
	assert.deepEqual(
		dropped.worktrees.map((each) => [each.record.id, each.dirtyCount]),
		[
			[worktree.id, 0],
			[second.id, 1],
		],
	);
	assert.match(dropped.refused, /uncommitted changes/);
	assert.deepEqual(dropped.removed, { removed: true, branch: second.branch });
	// A project's worktrees are its own.
	assert.deepEqual(await w.list(), []);

	rmSync(worktree.path, { recursive: true, force: true });
	w.pull(worktree.branch, {
		number: 3,
		url: "https://github.com/acme/plants/pull/3",
		state: "MERGED",
		headRefOid: w.git("rev-parse", worktree.branch),
	});
	const after = await script<{ restored: unknown; branch: string; row: WorktreeInfo }>(`
		const t = tools.gdezan.git.worktrees;
		const restored = await t.restore({ worktreeId: ${JSON.stringify(worktree.id)} });
		const branch = (await t.branches({ location: { machine: ${JSON.stringify(w.machine)}, folder: ${JSON.stringify(worktree.path)} } })).currentBranch;
		const [row] = (await t.list({})).worktrees;
		return { restored, branch, row };
	`);
	assert.deepEqual([after.restored, after.branch], [{ restored: true }, worktree.branch]);
	assert.equal(after.row.pull?.merged, true);

	const swept = await script<{
		dry: CleanupResult;
		none: CleanupResult;
		still: number;
		done: CleanupResult;
		left: WorktreeInfo[];
		lastSweepAt: Settings["lastSweepAt"];
		global: CleanupResult;
	}>(`
		const t = tools.gdezan.git.worktrees;
		const dry = await t.cleanup({ dryRun: true });
		const none = await t.cleanup({ worktreeIds: [] });
		const still = (await t.list({})).worktrees.length;
		const done = await t.cleanup({ worktreeIds: dry.removed.map((each) => each.id) });
		const global = await t.cleanup({ dryRun: true, global: true });
		return { dry, none, still, done, global, left: (await t.list({})).worktrees, lastSweepAt: (await t.config({})).lastSweepAt };
	`);
	assert.deepEqual(
		swept.dry.removed.map((each) => each.reason),
		["its pull request is merged"],
	);
	assert.deepEqual(swept.none, { removed: [], skipped: [] });
	assert.equal(swept.still, 1);
	assert.deepEqual([swept.done.removed.map((each) => each.id), swept.left], [[worktree.id], []]);
	assert.equal(w.exists(worktree.path), false);
	assert.ok(w.branches().includes(worktree.branch));
	assert.equal(typeof swept.lastSweepAt.project, "number");
	assert.deepEqual(swept.global, { removed: [], skipped: [] });
});
