// The worktrees made for subagents: nothing automatic takes one whose work is not taken over, and taking it over trusts
// what git says afterwards, not the record and not an exit code.
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it, mock } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { IntegrateResult, WorktreeRecord } from "../contract.ts";
import { eventually, type World, world } from "./worktrees-world.ts";

let w: World;
let session: SessionId;
beforeEach(async () => {
	w = await world();
	session = await w.session(w.repo);
});
afterEach(async () => {
	mock.timers.reset();
	await w?.close();
});

const writer = async (name: string, by = session): Promise<WorktreeRecord> =>
	(await w.held((thing, ctx) => thing.createForWriter({ location: w.at(w.repo), session: by, name }, ctx)))!.worktree;
const commits = (path: string, file: string): string => {
	w.write(join(path, file), `${file}\n`);
	w.gitIn(path, "add", file);
	w.gitIn(path, "commit", "--quiet", "-m", `Add ${file}`);
	return w.gitIn(path, "rev-parse", "HEAD");
};
const integrate = ({ id }: WorktreeRecord, commit: string): Promise<IntegrateResult> =>
	w.held((thing, ctx) => thing.integrateWriter({ worktreeId: id, session, commit, into: w.at(w.repo) }, ctx));
const hook = (script: string) => {
	const path = join(w.repo, ".git/hooks/post-merge");
	w.write(path, `#!/bin/sh\nunset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE\n${script}\n`);
	chmodSync(path, 0o755);
};
const isIn = (commit: string) => {
	try {
		w.git("merge-base", "--is-ancestor", commit, "HEAD");
		return true;
	} catch {
		return false;
	}
};

it("keeps a clean but unmerged subagent's worktree through every rule and its session's end", async () => {
	const theirs = await w.session(w.repo);
	const idle = await writer("worker-idle", theirs);
	const commit = commits(idle.path, "idle.txt");
	const empty = await writer("worker-empty", theirs);
	const { worktree: plain } = await w.create();
	await w.held((thing, ctx) =>
		thing.setSettings({ cleanup: { onPrMerged: true, inactiveDays: 1, onNoActiveSessions: true } }, ctx),
	);
	w.pull(idle.branch, {
		number: 7,
		url: "https://github.com/acme/plants/pull/7",
		state: "MERGED",
		mergedAt: "2026-01-01T00:00:00Z",
		headRefOid: commit,
	});
	await w.archive(theirs);
	mock.timers.enable({ apis: ["Date"], now: Date.now() + 4 * 86_400_000 });
	const { removed, skipped } = await w.held((thing, ctx) => thing.cleanup({}, ctx));
	mock.timers.reset();
	assert.deepEqual(
		removed.map(({ id }) => id),
		[plain.id],
	);
	assert.match(skipped.find(({ id }) => id === idle.id)!.reason, /worker-idle is not integrated/);

	await w.removeSession(theirs);
	await eventually(w.list, (now) => now.every(({ record }) => record.id !== empty.id));
	assert.equal(w.exists(empty.path), false, "one nothing was done in goes with its session");
	const kept = (await w.info(idle.id))!;
	assert.deepEqual(kept.record.writer, idle.writer);
	assert.equal(w.gitIn(idle.path, "rev-parse", "HEAD"), commit);
});

it("refuses what took the place of a subagent's worktree, and work that moved on", async () => {
	const own = await writer("worker-a");
	const commit = commits(own.path, "a.txt");
	const head = w.git("rev-parse", "HEAD");
	const refusedAs = async (reason: string, said: RegExp) => {
		const result = await integrate(own, commit);
		assert.ok(result.kind === "refused" && result.reason === reason, JSON.stringify(result));
		assert.match(result.said, said);
		assert.equal(w.git("rev-parse", "HEAD"), head);
		assert.ok(await w.info(own.id), "its record stays");
	};
	const aside = join(w.base, "aside");
	w.git("worktree", "move", own.path, aside);
	w.gitIn(w.base, "clone", "--quiet", "--branch", own.branch, w.repo, own.path);
	await refusedAs("failed", /is not the worktree on worker-a that Pi made/);
	w.gitIn(own.path, "switch", "--quiet", "-c", "else");
	await refusedAs("failed", /is not the worktree on worker-a that Pi made/);
	assert.ok(w.exists(join(own.path, "a.txt")) && w.exists(join(aside, "a.txt")));

	const second = await writer("worker-b");
	const first = commits(second.path, "b.txt");
	const next = commits(second.path, "more.txt");
	const moved = await integrate(second, first);
	assert.equal(moved.kind === "refused" && moved.reason, "moved");
	w.gitIn(second.path, "switch", "--quiet", "--detach");
	const detached = await integrate(second, next);
	assert.equal(detached.kind === "refused" && detached.reason, "failed");
	assert.equal(w.git("rev-parse", "HEAD"), head);
});

it("takes work over only when the checkout has it, whatever merge options and hooks do", async () => {
	for (const [name, options] of [
		["worker-staged", "--no-commit --no-ff"],
		["worker-squash", "--squash"],
	] as const) {
		w.git("config", "branch.main.mergeOptions", options);
		const own = await writer(name);
		const commit = commits(own.path, `${name}.txt`);
		commits(w.repo, `beside-${name}.txt`);
		assert.deepEqual(await integrate(own, commit), { kind: "integrated", commit: w.git("rev-parse", "HEAD") });
		assert.ok(isIn(commit), name);
		assert.equal(w.exists(own.path) || w.branches().includes(own.branch), false);
	}
	const undone = await writer("worker-undone");
	const commit = commits(undone.path, "undone.txt");
	hook("git reset --quiet --hard ORIG_HEAD");
	const result = await integrate(undone, commit);
	assert.equal(result.kind === "refused" && result.reason, "failed", JSON.stringify(result));
	assert.equal(isIn(commit), false);
	assert.equal(w.gitIn(undone.path, "rev-parse", "HEAD"), commit);
	assert.ok((await w.info(undone.id))?.record.writer);
});

it("keeps the worktree and its record when it can't go after the merge, and finishes when called again", async () => {
	const own = await writer("worker-late");
	const commit = commits(own.path, "late.txt");
	const kept = async (at: string, said: RegExp) => {
		const result = await integrate(own, at);
		assert.ok(result.kind === "integrated" && result.kept !== undefined, JSON.stringify(result));
		assert.match(result.kept, said);
		assert.ok(isIn(at) && w.exists(own.path) && w.branches().includes(own.branch));
		assert.deepEqual((await w.info(own.id))!.record.writer, own.writer);
	};
	hook(`cd "${own.path}" && echo more > more.txt && git add more.txt && git commit --quiet -m More`);
	await kept(commit, /is at/);
	hook("true");
	const next = w.gitIn(own.path, "rev-parse", "HEAD");
	assert.notEqual(next, commit);
	w.git("worktree", "lock", own.path);
	await kept(next, /lock/);
	w.git("worktree", "unlock", own.path);
	const at = await w.session(own.path, own.id);
	await kept(next, /session works in/);
	await w.held((thing, ctx) => thing.syncSession({ session: at, location: w.at(w.repo) }, ctx));
	assert.deepEqual(await integrate(own, next), { kind: "integrated", commit: next });
	assert.equal(w.exists(own.path) || w.branches().includes(own.branch), false);
	assert.equal(await w.info(own.id), undefined);
});
