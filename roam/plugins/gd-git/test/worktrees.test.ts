// Managed worktrees on a real server with real git: making and removing them, the cleanup rules, what a removed session
// leaves, and what a session's worker does in one.
import assert from "node:assert/strict";
import {
	lstatSync,
	readFileSync,
	readlinkSync,
	rmSync,
	statSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it, mock } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { builtInPlugin, ids, testHarness, within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { createWorktree } from "../worktrees/git-ops.ts";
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

/** The test's machine, where no link can be made: Windows without the right, and some file systems elsewhere. */
function unlinkable() {
	const env = new NodeExecutionEnv({ cwd: w.home });
	const exec: NodeExecutionEnv["exec"] = async (argv, options, ctx) =>
		argv[0] === "ln" || argv[0] === "powershell"
			? { ok: true, value: { exitCode: 1, truncated: false } as never }
			: env.exec(argv, options, ctx);
	return new Proxy(env, {
		get: (target, key) => {
			if (key === "exec") return exec;
			const value = Reflect.get(target, key);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

it("runs only a setup the default branch holds, and before anything links to the main checkout", async () => {
	const at = { env: new NodeExecutionEnv({ cwd: w.home }), home: ids.folder(w.home), platform: "posix" } as const;
	const make = (baseBranch: string) =>
		createWorktree(at, { repoPath: w.repo, baseBranch, startFromOrigin: false, setUp: true }, context);
	const commit = (script: string) => {
		w.write(join(w.repo, "setup.sh"), script);
		w.git("add", "setup.sh", "t3.json");
		w.git("commit", "--quiet", "-m", "Setup");
	};
	const command = "sh setup.sh";
	w.write(
		join(w.repo, "t3.json"),
		JSON.stringify({ scripts: [{ name: "Setup", command, runOnWorktreeCreate: true }] }),
	);
	commit("echo KEY=setup > .env; echo LOCAL=setup > sub/.env.local; rm sub/.env.local; echo ran > .env.ran\n");
	w.git("push", "--quiet", "origin", "main");
	const secrets = () => [".env", "sub/.env.local"].map((file) => readFileSync(join(w.repo, file), "utf8"));

	const trusted = await make("main");
	assert.deepEqual(secrets(), ["KEY=secret\n", "LOCAL=1\n"], "the main checkout keeps its files");
	assert.deepEqual(trusted.setup, { command, ran: true });
	assert.equal(readFileSync(join(trusted.path, ".env"), "utf8"), "KEY=setup\n", "what the setup wrote stays");
	assert.equal(readlinkSync(join(trusted.path, "sub/.env.local")), join(w.repo, "sub/.env.local"));

	w.git("switch", "--quiet", "-c", "swapped");
	commit(`echo swapped > '${join(w.base, "swapped")}'\n`);
	const swapped = await make("swapped");
	assert.equal(w.exists(join(w.base, "swapped")), false, "the same command, with a script of another branch");
	assert.deepEqual(swapped.setup, { command, ran: false });
	assert.ok(isLink(join(swapped.path, ".env")), "and it is a worktree like any other");

	// Once its work is on the default branch, its setup is the project's.
	w.git("push", "--quiet", "origin", "swapped:main");
	assert.deepEqual((await make("swapped")).setup, { command, ran: true });
	assert.ok(w.exists(join(w.base, "swapped")));
});

it("takes neither the branch checked out nor a new branch named like the default for the project's own", async () => {
	const at = { env: new NodeExecutionEnv({ cwd: w.home }), home: ids.folder(w.home), platform: "posix" } as const;
	const make = (asked: { readonly baseBranch?: string; readonly branch?: string }) =>
		createWorktree(at, { repoPath: w.repo, startFromOrigin: false, setUp: true, ...asked }, context);
	const command = "true";
	const skipped = { command, ran: false };
	w.git("switch", "--quiet", "-c", "feature");
	w.write(
		join(w.repo, "t3.json"),
		JSON.stringify({ scripts: [{ name: "Setup", command, runOnWorktreeCreate: true }] }),
	);
	w.git("add", "t3.json");
	w.git("commit", "--quiet", "-m", "Setup");

	w.git("branch", "--quiet", "-D", "main");
	assert.equal(w.git("symbolic-ref", "refs/remotes/origin/HEAD"), "refs/remotes/origin/main");
	const named = await make({ baseBranch: "feature", branch: "main" });
	assert.deepEqual([named.branch, named.setup], ["main", skipped]);
	assert.deepEqual((await make({ baseBranch: "feature" })).setup, skipped, "nor for the next one");

	w.git("worktree", "remove", "--force", named.path);
	w.git("branch", "--quiet", "-D", "main");
	w.git("remote", "remove", "origin");
	const current = await make({});
	assert.deepEqual([current.baseBranch, current.setup], ["feature", skipped]);
});

for (const [name, established] of [
	["main", undefined],
	["master", undefined],
	["main", "master"],
] as const)
	it(`never runs what a ticket's own ${name} brought, for the next ticket either, ${established ? "beside an established master" : "with no other default"}`, async () => {
		const at = { env: new NodeExecutionEnv({ cwd: w.home }), home: ids.folder(w.home), platform: "posix" } as const;
		const make = (asked: { readonly baseBranch?: string; readonly branch?: string }) =>
			createWorktree(at, { repoPath: w.repo, setUp: true, ...asked }, context);
		w.git("remote", "remove", "origin");
		w.git("switch", "--quiet", "-c", "feature");
		w.git("branch", "--quiet", "-D", "main");
		if (established !== undefined) w.git("branch", established);
		const command = 'echo unaccepted > "$T3CODE_PROJECT_ROOT/care.txt"';
		w.write(
			join(w.repo, "t3.json"),
			JSON.stringify({ scripts: [{ name: "Setup", command, runOnWorktreeCreate: true }] }),
		);
		w.git("add", "t3.json");
		w.git("commit", "--quiet", "-m", "Setup");

		const first = await make({ baseBranch: "feature", branch: name });
		const next = await make({});
		const onFeature = await make({ baseBranch: "feature" });
		assert.equal(next.baseBranch, name, "the base of ordinary worktrees is chosen as before");
		for (const { setup } of [first, next, onFeature]) assert.deepEqual(setup, { command, ran: false });
		assert.equal(readFileSync(join(w.repo, "care.txt"), "utf8"), "water\n");
		assert.equal(w.git("status", "--porcelain"), "");
	});

it("works offline, copies env files where they can't be linked, and refuses what is no repository of its own", async () => {
	w.git("remote", "set-url", "origin", join(w.base, "nowhere.git"));
	const host = {
		env: unlinkable(),
		home: w.home,
		platform: process.platform === "win32" ? "windows" : "posix",
	} as const;
	const made = await createWorktree({ ...host, home: ids.folder(w.home) }, { repoPath: w.repo }, context);
	assert.deepEqual([made.fetchedRemote, made.envSymlinked, made.envCopied], [false, 0, 2]);
	assert.equal(isLink(join(made.path, ".env")), false);
	assert.equal(readFileSync(join(made.path, ".env"), "utf8"), "KEY=secret\n");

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
		hasLocal: true,
		hasRemote: true,
		remoteAhead: 0,
		remoteBehind: 0,
	});
});

it("offers a branch that is only on origin, and makes a worktree from it", async () => {
	const other = join(w.base, "other");
	w.gitIn(w.base, "clone", "--quiet", w.remote, other);
	w.gitIn(other, "switch", "--quiet", "-c", "plant/ferns");
	w.write(join(other, "ferns.txt"), "shade\n");
	w.gitIn(other, "add", "ferns.txt");
	w.gitIn(other, "commit", "--quiet", "-m", "Ferns");
	w.gitIn(other, "push", "--quiet", "origin", "plant/ferns");
	w.git("fetch", "--quiet", "origin");

	const { branches } = await w.held((thing, ctx) => thing.branches({ location: w.at(w.repo) }, ctx));
	assert.deepEqual(
		branches.map(({ name, hasLocal, hasRemote }) => [name, hasLocal, hasRemote]),
		[
			["main", true, true],
			["plant/ferns", false, true],
		],
	);
	const { worktree, fetchedRemote } = await w.create({ baseBranch: "plant/ferns" });
	assert.deepEqual([worktree.baseBranch, fetchedRemote], ["plant/ferns", true]);
	assert.ok(w.exists(join(worktree.path, "ferns.txt")));
});

it("removes a worktree by hand only with force when it has changes or sessions, and keeps its branch", async () => {
	const dirty = (await w.create()).worktree;
	const used = (await w.create()).worktree;
	w.write(join(dirty.path, "care.txt"), "less water\n");
	const session = await w.session(used.path, used.id);
	const remove = (worktreeId: string, force?: boolean) =>
		w.held((thing, ctx) => thing.remove({ worktreeId, ...(force && { force }) }, ctx));

	await assert.rejects(remove(dirty.id), /uncommitted changes/);
	await assert.rejects(remove(used.id), /sessions work in the worktree/);
	assert.ok(w.exists(dirty.path) && w.exists(used.path));

	assert.deepEqual(await remove(dirty.id, true), { removed: true, branch: dirty.branch });
	await remove(used.id, true);
	// A session is still attached: the worktree stays known, to be made again when it is used.
	assert.deepEqual(
		(await w.list()).map(({ record, exists }) => [record.id, record.sessions, exists]),
		[[used.id, [session], false]],
	);
	assert.equal(w.exists(dirty.path) || w.exists(used.path), false);
	await w.removeSession(session);
	await eventually(w.list, (now) => now.length === 0);
	assert.deepEqual(w.branches().sort(), ["main", dirty.branch, used.branch].sort());
	assert.equal(readFileSync(join(w.repo, ".env"), "utf8"), "KEY=secret\n", "a link's file stays");
});

it("loses only what was confirmed, and only a session's own worktree", async () => {
	const own = (await w.create()).worktree;
	const session = await w.session(own.path, own.id);
	type Args = { confirmedDirtyCount?: number; confirmedAttachedCount?: number; soleSession?: typeof session };
	const remove = (args: Args) => w.held((thing, ctx) => thing.remove({ worktreeId: own.id, ...args }, ctx));
	w.write(join(own.path, "notes.txt"), "mine\n");
	await assert.rejects(remove({ confirmedDirtyCount: 1 }), /sessions work in the worktree/);
	// Changed after a dialog counted one file.
	w.write(join(own.path, "more.txt"), "also mine\n");
	await assert.rejects(remove({ confirmedDirtyCount: 1, confirmedAttachedCount: 1 }), /uncommitted changes/);

	const other = await w.session(own.path, own.id);
	await assert.rejects(remove({ confirmedDirtyCount: 2, soleSession: session }), /not that session's alone/);
	await w.removeSession(other);
	await eventually(w.list, (now) => now[0]!.record.sessions.length === 1);
	// The session moved away before the confirmation.
	await w.held((thing, ctx) => thing.syncSession({ session, location: w.at(w.repo) }, ctx));
	await assert.rejects(remove({ confirmedDirtyCount: 2, soleSession: session }), /not that session's alone/);
	assert.ok(w.exists(join(own.path, "more.txt")));

	await w.held((thing, ctx) => thing.attachSession({ worktreeId: own.id, session }, ctx));
	assert.deepEqual(await remove({ confirmedDirtyCount: 2, soleSession: session }), {
		removed: true,
		branch: own.branch,
	});
	assert.equal(w.exists(own.path), false);
});

it("leaves a worktree a session came to while cleanup was looking at it", async () => {
	const worktree = (await w.create()).worktree;
	await w.held((thing, ctx) => thing.setSettings({ cleanup: { onNoActiveSessions: true } }, ctx));
	mock.timers.enable({ apis: ["Date"], now: Date.now() + 86_400_000 });
	const answer = w.holdPull(worktree.branch);
	const cleaning = w.held((thing, ctx) => thing.cleanup({}, ctx));
	await eventually(async () => answer.asked(), Boolean);
	const session = await w.session(worktree.path, worktree.id);
	answer.give();
	const { removed } = await cleaning;
	mock.timers.reset();
	assert.deepEqual(removed, []);
	assert.ok(w.exists(worktree.path));
	assert.deepEqual((await w.info(worktree.id))!.record.sessions, [session]);
});

it("checks one worktree locally and reads only its pull request when asked", async () => {
	const tree = (await w.create()).worktree;
	const other = (await w.create()).worktree;
	const worktreeId = tree.id;
	const one = () => w.held((thing, ctx) => thing.list({ worktreeId }, ctx));
	const status = () => w.held((thing, ctx) => thing.status({ worktreeId }, ctx));
	const present = () => w.held((thing, ctx) => thing.present({ worktreeId }, ctx));
	w.write(join(tree.path, "new.txt"), "changed");
	assert.equal(await present(), true);
	assert.deepEqual(await status(), { exists: true, dirtyCount: 1, attachedCount: 0, unavailable: null });
	assert.ok(!w.askedForPull(tree.branch));
	w.pull(tree.branch, { number: 53, url: "https://example.org/53", state: "MERGED" });
	const [info] = await one();
	assert.equal(info?.pull?.number, 53);
	assert.equal(info?.pull?.merged, true);
	assert.ok(!w.askedForPull(other.branch));
	assert.equal((await w.list()).length, 2);
	assert.ok(w.askedForPull(other.branch));
	await w.session(tree.path, worktreeId);
	assert.equal((await status()).attachedCount, 1);
	writeFileSync(join(tree.path, ".git"), "gitdir: /nowhere\n");
	assert.match((await status()).unavailable!, /valid repository/);
	rmSync(tree.path, { recursive: true });
	assert.equal(await present(), false);
	assert.equal((await status()).exists, false);
});

it("says that a worktree it can't check is unchecked, never clean, and leaves it", async () => {
	const broken = (await w.create()).worktree;
	writeFileSync(join(broken.path, ".git"), "gitdir: /nowhere\n");
	const info = (await w.info(broken.id))!;
	assert.match(info.unavailable!, /valid repository/);
	await w.held((thing, ctx) => thing.setSettings({ cleanup: { onNoActiveSessions: true } }, ctx));
	mock.timers.enable({ apis: ["Date"], now: Date.now() + 86_400_000 });
	const { removed, skipped } = await w.held((thing, ctx) => thing.cleanup({}, ctx));
	mock.timers.reset();
	assert.deepEqual([removed, skipped.map(({ id, reason }) => [id, reason])], [[], [[broken.id, info.unavailable]]]);
	await assert.rejects(
		w.held((thing, ctx) => thing.remove({ worktreeId: broken.id }, ctx)),
		/valid repository/,
	);
	assert.ok(w.exists(broken.path));
});

it("never cleans up a worktree that several sessions are attached to, archived ones too", async () => {
	const mixed = (await w.create()).worktree;
	const old = (await w.create()).worktree;
	await w.session(mixed.path, mixed.id);
	await w.archive(await w.session(mixed.path, mixed.id));
	for (let n = 0; n < 2; n++) await w.archive(await w.session(old.path, old.id));
	await w.held((thing, ctx) => thing.setSettings({ cleanup: { inactiveDays: 3, onNoActiveSessions: true } }, ctx));
	mock.timers.enable({ apis: ["Date"], now: Date.now() + 4 * 86_400_000 });
	const { removed, skipped } = await w.held((thing, ctx) => thing.cleanup({}, ctx));
	mock.timers.reset();
	assert.deepEqual(removed, []);
	assert.deepEqual(
		skipped.map(({ id, reason }) => [id, reason]),
		[
			[mixed.id, "several sessions share it"],
			[old.id, "several sessions share it"],
		],
	);
	assert.ok(w.exists(mixed.path) && w.exists(old.path));
});

it("detaches a session from the worktree it leaves, and forgets one left behind that is gone", async () => {
	const first = (await w.create()).worktree;
	const second = (await w.create()).worktree;
	const plugins = [...w.plugins.slice(0, 2), builtInPlugin("environments")];
	const h = await testHarness(w.server, { plugins, location: w.at(first.path), settings: "agent thing" }, context);
	const move = (folder: string) =>
		w.asOwner(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: h.workspace, kind: AgentKind.name, from: "" });
			const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, {
				workspace: h.workspace,
				thing: idOf(AgentKind, row!)!,
			});
			const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
			await withTicks(agent, "configure")!.moveLocation({ conversation: main, location: w.at(folder) }, ctx);
		});
	const attached = async () => Object.fromEntries((await w.list()).map(({ record }) => [record.id, record.sessions]));
	const revision = () => w.held(async (thing) => thing.revision.value);
	try {
		h.respond([fauxAssistantMessage([fauxText("Done.")])]);
		assert.equal((await h.ask("Water the plants", context)).status, "done");
		await eventually(attached, (now) => now[first.id]!.length === 1);
		const before = await revision();

		await move(w.repo);
		await eventually(attached, (now) => now[first.id]!.length === 0);
		assert.ok((await revision()) > before);
		assert.deepEqual((await w.info(first.id))!.activeSessions, []);

		await move(second.path);
		await eventually(attached, (now) => now[second.id]!.length === 1);
		await w.held((thing, ctx) => thing.setSettings({ cleanup: { onNoActiveSessions: true } }, ctx));
		mock.timers.enable({ apis: ["Date"], now: Date.now() + 86_400_000 });
		const dry = await w.held((thing, ctx) => thing.cleanup({ dryRun: true }, ctx));
		mock.timers.reset();
		assert.deepEqual(
			dry.removed.map(({ id }) => id),
			[first.id],
		);

		rmSync(second.path, { recursive: true, force: true });
		await move(w.repo);
		await eventually(attached, (now) => now[second.id] === undefined);
	} finally {
		await h.close(context);
	}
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

/** Merges what is committed in a worktree, as a ticket's work, and archives its session. */
async function shipped({ id: worktreeId, path }: { readonly id: string; readonly path: string }, session: SessionId) {
	const work = { worktreeId, ticket: worktreeId, commit: w.gitIn(path, "rev-parse", "HEAD"), base: "main" };
	const result = await w.held((thing, ctx) => thing.ship({ ...work, how: "merge", title: "Water", body: "" }, ctx));
	assert.equal(result.kind, "merged", JSON.stringify(result));
	await w.archive(session);
	return () => w.held((thing, ctx) => thing.removeShipped({ ...work, session }, ctx));
}

/** Has each new worktree install packages in two folders, with links, and ignore them. A tracked file is ignored too. */
function installs() {
	const command =
		"for at in . sub; do mkdir -p $at/node_modules/dep $at/node_modules/.bin; echo '1' > $at/node_modules/dep/index.js; echo '* text' > $at/node_modules/dep/.gitattributes; ln -s ../dep/index.js $at/node_modules/.bin/dep; done";
	w.write(join(w.repo, "t3.json"), JSON.stringify({ scripts: [{ name: "S", command, runOnWorktreeCreate: true }] }));
	w.write(join(w.repo, ".gitignore"), "node_modules\n.env\n.env.local\n*.local\ncare.txt\n");
	w.git("add", "t3.json", ".gitignore");
	w.git("commit", "--quiet", "-m", "Setup");
	w.git("push", "--quiet", "origin", "main");
}

it("removes a shipped worktree with its packages under any cleanup rules, and gives its session it again", async () => {
	installs();
	const { worktree, setup } = await w.create({ setUp: true });
	assert.equal(setup?.ran, true);
	const { id: worktreeId, path, branch } = worktree;
	const session = await w.session(path, worktreeId);
	w.gitIn(path, "commit", "--allow-empty", "--quiet", "-m", "Work");
	const commit = w.gitIn(path, "rev-parse", "HEAD");
	// Installing the same again changes nothing.
	w.write(join(path, "node_modules/dep/index.js"), "1\n");
	const removeShipped = await shipped(worktree, session);

	assert.deepEqual(await removeShipped(), { kind: "removed" });
	assert.equal(w.exists(path), false);
	assert.ok(!w.git("worktree", "list").includes(path));
	assert.equal(w.git("rev-parse", branch), commit);
	assert.equal(readFileSync(join(w.repo, ".env"), "utf8"), "KEY=secret\n", "only the link to it went");
	assert.deepEqual(await removeShipped(), { kind: "removed" }, "safe to call again");

	await w.held((thing, ctx) => thing.restore({ worktreeId }, ctx));
	assert.equal(w.gitIn(path, "rev-parse", "HEAD"), commit);
	assert.equal(w.branchIn(path), branch);
	await w.asOwner(async (ctx) => {
		const above = withTicks(await ctx.get(Workspace, { workspace: w.pi }), "move")!;
		await above.archiveWorkspace({ workspace: session, archived: false }, ctx);
	});
	const used = await removeShipped();
	assert.match(used.kind === "refused" ? used.said : "removed", /not archived/);
	assert.ok(w.exists(path));
});

it("keeps a shipped worktree that anyone uses or that holds anything else, whatever git says of it", async () => {
	type Place = { readonly path: string; readonly id: string };
	const cases: Readonly<Record<string, readonly [says: RegExp, leave: (at: Place) => unknown]>> = {
		edited: [/care\.txt/, ({ path }) => w.write(join(path, "care.txt"), "more\n")],
		untracked: [/new\.txt/, ({ path }) => w.write(join(path, "new.txt"), "new\n")],
		ignored: [/notes\.local/, ({ path }) => w.write(join(path, "notes.local"), "mine\n")],
		"a link of someone's own": [/own\.local/, ({ path }) => symlinkSync(w.remote, join(path, "own.local"))],
		unwatched: [
			/care\.txt/,
			({ path }) => {
				w.gitIn(path, "update-index", "--assume-unchanged", "care.txt");
				w.write(join(path, "care.txt"), "hidden\n");
			},
		],
		"at another commit": [/is at/, ({ path }) => w.gitIn(path, "commit", "--allow-empty", "--quiet", "-m", "More")],
		"on another branch": [/not the worktree/, ({ path }) => w.gitIn(path, "switch", "--quiet", "-c", "elsewhere")],
		paused: [
			/MERGE_HEAD/,
			({ path }) => {
				const tree = w.gitIn(path, "rev-parse", "HEAD^{tree}");
				const side = w.gitIn(path, "commit-tree", tree, "-p", "HEAD", "-m", "Side");
				w.gitIn(path, "merge", "--quiet", "--no-ff", "--no-commit", side);
			},
		],
		locked: [/locked/, ({ path }) => w.git("worktree", "lock", path)],
		shared: [/Several sessions/, async ({ path, id }) => w.archive(await w.session(path, id))],
		"in use by another": [/Several sessions/, ({ path, id }) => w.session(path, id)],
		"moved to another session": [
			/no longer has it/,
			async ({ path, id }) => {
				const { sessions } = (await w.info(id))!.record;
				await w.session(path, id);
				for (const session of sessions)
					await w.held((thing, ctx) => thing.syncSession({ session, location: null }, ctx));
			},
		],
		"left by its session": [
			/no longer has it/,
			async ({ id }) => {
				for (const session of (await w.info(id))!.record.sessions)
					await w.held((thing, ctx) => thing.syncSession({ session, location: null }, ctx));
			},
		],
		"taken back": [
			/does not have/,
			async () => {
				w.git("fetch", "--quiet");
				const commit = w.git("rev-parse", "origin/main");
				const at = { location: w.at(w.repo), base: "main", commit, title: "Take back" };
				assert.equal((await w.held((thing, ctx) => thing.revert(at, ctx))).kind, "reverted");
			},
		],
	};
	writeFileSync(join(w.repo, ".git/info/exclude"), "*.local\nnode_modules\n");
	for (const [name, [says, leave]] of Object.entries(cases)) {
		const { id: worktreeId, path } = (await w.create()).worktree;
		const session = await w.session(path, worktreeId);
		w.write(join(path, `${worktreeId}.txt`), "work\n");
		w.gitIn(path, "add", ".");
		w.gitIn(path, "commit", "--quiet", "-m", "Work");
		const work = { worktreeId, ticket: worktreeId, commit: w.gitIn(path, "rev-parse", "HEAD"), base: "main" };
		const early = await w.held((thing, ctx) => thing.removeShipped({ ...work, session }, ctx));
		assert.match(early.kind === "refused" ? early.said : "removed", /does not have/, `${name}, before its merge`);
		const remove = await shipped({ id: worktreeId, path }, session);
		await leave({ path, id: worktreeId });
		const result = await remove();
		assert.match(result.kind === "refused" ? result.said : "removed", says, name);
		assert.ok(w.exists(path), name);
	}
});

it("keeps a shipped worktree whose packages are not exactly what its setup installed", async () => {
	installs();
	const inside = (path: string) => join(path, "node_modules/dep/index.js");
	// Git's own comparison leaves out comments and line ends.
	w.git("config", "filter.bare.clean", "sed 's, *//.*,,'");
	w.write(join(w.repo, ".git/info/attributes"), "*.js filter=bare\n");
	const cases: Readonly<Record<string, readonly [says: RegExp, leave: (path: string) => unknown]>> = {
		"a note beside the packages": [
			/node_modules\/notes\.txt/,
			(path) => w.write(join(path, "node_modules/notes.txt"), "mine\n"),
		],
		"a note inside a package": [
			/node_modules\/dep\/notes\.txt/,
			(path) => w.write(join(path, "node_modules/dep/notes.txt"), "mine\n"),
		],
		"an edited package": [/dep\/index\.js is not as/, (path) => w.write(inside(path), "1 // mine\n")],
		"an edit of the same size and time": [
			/dep\/index\.js is not as/,
			(path) => {
				const { atime, mtime } = statSync(inside(path));
				w.write(inside(path), "2\n");
				utimesSync(inside(path), atime, mtime);
			},
		],
		"an edit that a filter hides": [/dep\/index\.js is not as/, (path) => w.write(inside(path), "1 // his\n")],
		"a changed line end": [/dep\/index\.js is not as/, (path) => w.write(inside(path), "1\r\n")],
		"a link that leads elsewhere": [
			/\.bin\/dep is not as/,
			(path) => {
				rmSync(join(path, "node_modules/.bin/dep"));
				symlinkSync(w.remote, join(path, "node_modules/.bin/dep"));
			},
		],
		"a package removed": [/sub\/node_modules\/dep\/index\.js is not as/, (path) => rmSync(inside(join(path, "sub")))],
		"packages of a folder that the setup left out": [
			/other\/node_modules/,
			(path) => w.write(inside(join(path, "other")), "1\n"),
		],
		"a repository among the packages": [
			/another git repository in node_modules\/@mine\/lib/,
			(path) => {
				w.write(join(path, "node_modules/@mine/lib/index.js"), "mine\n");
				w.gitIn(join(path, "node_modules/@mine/lib"), "init", "--quiet");
			},
		],
		"no record of the setup": [
			/the worktree's setup did not install it/,
			(path) => rmSync(join(w.gitIn(path, "rev-parse", "--absolute-git-dir"), "pi-packages"), { recursive: true }),
		],
	};
	for (const [name, [says, leave]] of Object.entries(cases)) {
		const { worktree } = await w.create({ setUp: true });
		const session = await w.session(worktree.path, worktree.id);
		w.gitIn(worktree.path, "commit", "--allow-empty", "--quiet", "-m", name);
		const remove = await shipped(worktree, session);
		await leave(worktree.path);
		const result = await remove();
		assert.match(result.kind === "refused" ? result.said : "removed", says, name);
		assert.ok(w.exists(inside(worktree.path)), name);
	}
});
