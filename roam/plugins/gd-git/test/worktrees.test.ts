// Managed worktrees on a real server with real git: making and removing them, the cleanup rules, what a removed session
// leaves, and what a session's worker does in one.
import assert from "node:assert/strict";
import { lstatSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it, mock } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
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
