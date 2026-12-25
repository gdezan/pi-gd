// Managed worktrees on a real server with real git: making and removing them, the cleanup rules, what a removed session
// leaves, and what a session's worker does in one.
import assert from "node:assert/strict";
import { lstatSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it, mock } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { builtInPlugin, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import { eventually, type World, world } from "./worktrees-world.ts";

let w: World;
beforeEach(async () => {
	w = await world();
});
afterEach(async () => {
	mock.timers.reset();
	await w?.close();
});

const isLink = (path: string) => lstatSync(path).isSymbolicLink();

it("makes a worktree from the freshly fetched default branch, with the env files linked and nothing overwritten", async () => {
	// The remote is ahead of the local main, and the checkout is on a branch of its own.
	const other = join(w.base, "other");
	w.gitIn(w.base, "clone", "--quiet", w.remote, other);
	w.write(join(other, "pests.txt"), "aphids\n");
	w.write(join(other, ".env.local"), "FROM=the branch\n");
	w.gitIn(other, "add", "--force", ".");
	w.gitIn(other, "commit", "--quiet", "-m", "Pests");
	w.gitIn(other, "push", "--quiet", "origin", "main");
	w.git("switch", "--quiet", "-c", "topic");
	w.write(join(w.repo, ".env.local"), "FROM=the checkout\n");

	const { worktree, envSymlinked, envCopied, fetchedRemote } = await w.create({ folder: join(w.repo, "sub") });

	assert.match(worktree.path.slice(w.home.length), /^\/\.pi\/worktrees\/plants\/[0-9a-f]{8}$/);
	assert.equal(worktree.branch, `pi/${worktree.path.slice(-8)}`);
	assert.deepEqual(
		[worktree.repoRoot, worktree.baseBranch, fetchedRemote, envSymlinked, envCopied],
		[w.repo, "main", true, 2, 0],
	);
	assert.equal(w.branchIn(worktree.path), worktree.branch);
	assert.ok(w.exists(join(worktree.path, "pests.txt")), "starts from the fetched remote branch");
	assert.equal(readlinkSync(join(worktree.path, ".env")), join(w.repo, ".env"));
	assert.equal(readlinkSync(join(worktree.path, "sub/.env.local")), join(w.repo, "sub/.env.local"));
	assert.equal(readFileSync(join(worktree.path, ".env.local"), "utf8"), "FROM=the branch\n", "not overwritten");
	assert.equal(isLink(join(worktree.path, ".env.example")), false);
	assert.equal(w.exists(join(worktree.path, "node_modules")), false);
	assert.equal(w.gitIn(worktree.path, "status", "--porcelain"), "");
	const info = await w.info(worktree.id);
	assert.deepEqual([info!.exists, info!.dirty, info!.dirtyCount, info!.running], [true, false, 0, false]);
});

it("works offline, copies env files where they can't be linked, and refuses what is no repository of its own", async () => {
	w.git("remote", "set-url", "origin", join(w.base, "nowhere.git"));
	w.refuseLinks();
	const made = await w.create();
	assert.deepEqual([made.fetchedRemote, made.envSymlinked, made.envCopied], [false, 0, 2]);
	assert.equal(isLink(join(made.worktree.path, ".env")), false);
	assert.equal(readFileSync(join(made.worktree.path, ".env"), "utf8"), "KEY=secret\n");

	w.write(join(w.repo, "scratch/notes.txt"), "mine\n");
	const scratch = w.at(join(w.repo, "scratch"));
	assert.equal((await w.held((thing, ctx) => thing.branches({ location: scratch }, ctx))).isGitRepo, false);
	await assert.rejects(w.create({ folder: scratch.folder }), /in no git repository/);
	await assert.rejects(w.create({ baseBranch: "nothing" }), /there is no branch nothing/);

	const listed = await w.held((thing, ctx) => thing.branches({ location: w.at(w.repo) }, ctx));
	assert.deepEqual([listed.repoRoot, listed.currentBranch, listed.defaultBranch], [w.repo, "main", "main"]);
	assert.deepEqual(listed.branches[0], {
		name: "main",
		isDefault: true,
		current: true,
		hasRemote: true,
		remoteAhead: 0,
		remoteBehind: 0,
	});
});

it("removes a worktree by hand only with force when it has changes or sessions, and keeps its branch", async () => {
	const dirty = (await w.create()).worktree;
	const used = (await w.create()).worktree;
	w.write(join(dirty.path, "care.txt"), "less water\n");
	await w.session(used.path, used.id);
	const remove = (worktreeId: string, force?: boolean) =>
		w.held((thing, ctx) => thing.remove({ worktreeId, ...(force && { force }) }, ctx));

	await assert.rejects(remove(dirty.id), /uncommitted changes/);
	await assert.rejects(remove(used.id), /sessions work in the worktree/);
	assert.ok(w.exists(dirty.path) && w.exists(used.path));

	assert.deepEqual(await remove(dirty.id, true), { removed: true, branch: dirty.branch });
	await remove(used.id, true);
	assert.deepEqual(await w.list(), []);
	assert.equal(w.exists(dirty.path) || w.exists(used.path), false);
	assert.deepEqual(w.branches().sort(), ["main", dirty.branch, used.branch].sort());
	assert.equal(readFileSync(join(w.repo, ".env"), "utf8"), "KEY=secret\n", "a link's file stays");
});

it("cleans up by the three rules, dry first, and keeps what has changes; a project's rules stand over Global's", async () => {
	const merged = (await w.create()).worktree;
	const moved = (await w.create()).worktree;
	const archived = (await w.create()).worktree;
	const fresh = (await w.create()).worktree;
	const dirty = (await w.create()).worktree;
	const session = await w.session(archived.path, archived.id);
	await w.archive(session);
	w.write(join(dirty.path, "notes.txt"), "not yet\n");
	for (const [{ branch, path }, head] of [
		[merged, undefined],
		[moved, "0000000000000000000000000000000000000000"],
	] as const)
		w.pull(branch, {
			number: 7,
			url: "https://github.com/acme/plants/pull/7",
			state: "MERGED",
			mergedAt: "2026-01-01T00:00:00Z",
			headRefOid: head ?? w.gitIn(path, "rev-parse", "HEAD"),
		});
	const clean = (dryRun: boolean) => w.held((thing, ctx) => thing.cleanup({ dryRun }, ctx));
	const rules = (cleanup: Record<string, unknown>) =>
		w.held((thing, ctx) =>
			thing.setSettings(
				{ cleanup: { onPrMerged: false, inactiveDays: null, onNoActiveSessions: false, ...cleanup } },
				ctx,
			),
		);
	const said = (entries: readonly { id: string; reason: string }[]) =>
		Object.fromEntries(entries.map(({ id, reason }) => [id, reason]));

	assert.deepEqual(await clean(false), { removed: [], skipped: [] }, "no rule is on at first");
	assert.deepEqual((await w.info(merged.id))!.pull, {
		number: 7,
		url: "https://github.com/acme/plants/pull/7",
		merged: true,
	});

	await rules({ onPrMerged: true });
	assert.deepEqual(said((await clean(true)).removed), { [merged.id]: "its pull request is merged" });
	assert.ok(w.exists(merged.path), "a dry run removes nothing");

	await rules({ onNoActiveSessions: true });
	const idle = await clean(true);
	// The one just made is left for its session to arrive.
	assert.deepEqual(said(idle.removed), { [archived.id]: "no active sessions" });
	assert.equal(fresh.sessions.length, 0);

	await rules({ inactiveDays: 3 });
	assert.deepEqual(await clean(true), { removed: [], skipped: [] });
	mock.timers.enable({ apis: ["Date"], now: Date.now() + 4 * 86_400_000 });
	const late = await clean(false);
	mock.timers.reset();
	assert.deepEqual(late.removed.map(({ id }) => id).sort(), [merged.id, moved.id, archived.id, fresh.id].sort());
	assert.deepEqual(said(late.skipped), { [dirty.id]: "it has uncommitted changes" });
	assert.ok(w.exists(dirty.path) && !w.exists(merged.path) && !w.exists(archived.path));
	assert.ok(w.branches().includes(merged.branch));
	// Only the one a session still has stays known, to be made again when it is used.
	const left = await w.list();
	assert.deepEqual(
		left.map(({ record, exists, archivedSessions }) => [record.id, exists, archivedSessions]),
		[
			[archived.id, false, [session]],
			[dirty.id, true, []],
		],
	);
	assert.deepEqual(await w.held((thing, ctx) => thing.restore({ worktreeId: archived.id }, ctx)), { restored: true });
	assert.equal(w.branchIn(archived.path), archived.branch);
	assert.equal(readlinkSync(join(archived.path, ".env")), join(w.repo, ".env"));

	const project = await w.project(w.repo);
	const inProject = await w.held(async (thing, ctx) => {
		const made = await thing.create({ location: w.at(w.repo) }, ctx);
		await thing.setSettings({ cleanupMode: "off" }, ctx);
		return made.worktree;
	}, project);
	mock.timers.enable({ apis: ["Date"], now: Date.now() + 4 * 86_400_000 });
	assert.deepEqual(await w.held((thing, ctx) => thing.cleanup({}, ctx), project), { removed: [], skipped: [] });
	await w.held((thing, ctx) => thing.setSettings({ cleanupMode: "inherit" }, ctx), project);
	const inherited = await w.held((thing, ctx) => thing.cleanup({}, ctx), project);
	assert.deepEqual(said(inherited.removed), { [inProject.id]: "inactive for 3 days" });
	assert.ok(
		(await w.list()).every(({ record }) => record.id !== inProject.id),
		"a project keeps its own",
	);
});

it("removes a removed session's worktree only when it is clean and nobody else's", async () => {
	const clean = (await w.create()).worktree;
	const dirty = (await w.create()).worktree;
	const shared = (await w.create()).worktree;
	const first = await w.session(clean.path, clean.id);
	const second = await w.session(dirty.path, dirty.id);
	const third = await w.session(shared.path, shared.id);
	const fourth = await w.session(shared.path, shared.id);
	w.write(join(dirty.path, "care.txt"), "less water\n");

	await w.removeSession(third);
	await w.removeSession(second);
	await w.removeSession(first);
	const left = await eventually(w.list, (now) => now.every(({ record }) => record.id !== clean.id));
	const after = await eventually(
		w.list,
		(now) => now.find(({ record }) => record.id === dirty.id)!.record.sessions.length === 0,
	);
	assert.equal(left.length, 2);
	assert.deepEqual(
		after.map(({ record, exists }) => [record.id, record.sessions, exists]),
		[
			[dirty.id, [], true],
			[shared.id, [fourth], true],
		],
	);
	assert.equal(w.exists(clean.path), false);
	assert.ok(w.branches().includes(clean.branch));
});

it("names the branch after the first message, records the session and makes a missing folder again", async () => {
	const first = (await w.create()).worktree;
	const second = (await w.create()).worktree;
	const failing = (await w.create()).worktree;
	const hanging = (await w.create()).worktree;
	/** What a session in `path` leaves of its worktree after it hears `text`. */
	const hears = async (path: string, id: string, text: string, then?: () => void) => {
		const plugins = [...w.plugins.slice(0, 2), builtInPlugin("environments")];
		const h = await testHarness(w.server, { plugins, location: w.at(path) }, context);
		try {
			const say = async () => {
				h.respond([fauxAssistantMessage([fauxText("Done.")])]);
				assert.equal((await h.ask(text, context)).status, "done");
			};
			await say();
			if (then !== undefined) {
				then();
				await say();
			}
			const info = (await w.info(id))!;
			assert.deepEqual(info.record.sessions, [h.session]);
			return info.record;
		} finally {
			await h.close(context);
		}
	};

	const named = await hears(first.path, first.id, "Add search to the list", () =>
		rmSync(first.path, { recursive: true, force: true }),
	);
	assert.deepEqual([named.branch, named.renamed, named.path], ["feat/add-search", true, first.path]);
	assert.equal(w.branchIn(first.path), "feat/add-search", "made again on its new branch, at the same path");
	assert.equal(readlinkSync(join(first.path, ".env")), join(w.repo, ".env"));

	const taken = await hears(second.path, second.id, "Add search to the list");
	assert.equal(taken.branch, "feat/add-search-1");
	for (const [worktree, text] of [
		[failing, "FAIL to name this"],
		[hanging, "HANG while naming this"],
	] as const) {
		const kept = await hears(worktree.path, worktree.id, text);
		assert.deepEqual([kept.branch, kept.renamed], [worktree.branch, true]);
		assert.equal(w.branchIn(worktree.path), worktree.branch);
	}
	assert.equal(w.branches().filter((name) => name.startsWith("pi/")).length, 2);
});
