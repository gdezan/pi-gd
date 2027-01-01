// Work shipped from a worktree in real repositories: merged into a remote others push to too, without a remote, as a pull
// request, and taken back.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { ShipWork } from "../contract.ts";
import { createWorktree } from "../worktrees/git-ops.ts";
import { blockedBase, checkMerge, revertWork, shipWays, shipWork } from "../worktrees/ship.ts";
import { baseNews } from "../worktrees/upstream.ts";
import { GH, onGitHub, showsOnly } from "./fake-gh.ts";
import { world } from "./worktrees-world.ts";
import { standInGh } from "./world.ts";

const before = { ...process.env };
let base: string;
let repo: string;
let remote: string;
let other: string;
let host: Parameters<typeof shipWork>[0];

const git = (cwd: string, ...args: string[]) =>
	execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const save = (cwd: string, file: string, text: string) => {
	writeFileSync(join(cwd, file), text);
	git(cwd, "add", ".");
	git(cwd, "commit", "--quiet", "-m", `Change ${file}`);
	return git(cwd, "rev-parse", "HEAD");
};
const hook = (path: string, script: string) => {
	writeFileSync(path, `#!/bin/sh\n${script}\n`);
	chmodSync(path, 0o755);
};
const pulls = () => JSON.parse(readFileSync(process.env.FAKE_GH!, "utf8")) as Record<string, unknown>[];

beforeEach(() => {
	base = realpathSync.native(mkdtempSync(join(tmpdir(), "pi-ship-test-")));
	repo = join(base, "plants");
	remote = join(base, "remote.git");
	other = join(base, "other");
	standInGh(base, GH);
	const config = join(base, "gitconfig");
	writeFileSync(config, "[user]\n\tname = Ann\n\temail = ann@example.com\n[init]\n\tdefaultBranch = main\n");
	Object.assign(process.env, {
		GIT_CONFIG_GLOBAL: config,
		GIT_CONFIG_NOSYSTEM: "1",
		FAKE_GH: join(base, "pulls.json"),
	});
	writeFileSync(process.env.FAKE_GH!, "[]");
	mkdirSync(repo);
	git(repo, "init", "--quiet");
	save(repo, "care.txt", "water\nsun\nsoil\n");
	git(base, "clone", "--quiet", "--bare", repo, remote);
	git(repo, "remote", "add", "origin", remote);
	git(repo, "remote", "set-url", "--push", "origin", onGitHub(base, remote));
	git(repo, "fetch", "--quiet");
	git(base, "clone", "--quiet", remote, other);
	host = { env: new NodeExecutionEnv({ cwd: base }), home: ids.folder(base), platform: "posix" };
});
afterEach(() => {
	for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
	Object.assign(process.env, before);
	rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const worktree = () => createWorktree(host, { repoPath: repo }, context);
type Worktree = Awaited<ReturnType<typeof worktree>>;
const ship = (from: Worktree, commit: string, more: Partial<ShipWork> = {}) =>
	shipWork(
		host,
		from,
		{
			worktreeId: from.path,
			commit,
			how: "merge",
			ticket: "t1",
			title: "feat: ferns",
			body: "Ferns like shade.",
			...more,
		},
		context,
	);
const revert = (commit: string) =>
	revertWork(host, { folder: repo, base: "main", commit, title: "Take back ferns" }, context);

async function merged(from: Worktree, commit: string, more?: Partial<ShipWork>): Promise<string> {
	const result = await ship(from, commit, more);
	assert.equal(result.kind, "merged", JSON.stringify(result));
	return (result as { commit: string }).commit;
}

it("merges into a base others moved, touches no checkout, and finds its merge when called again", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	const theirs = save(other, "pests.txt", "aphids\n");
	git(other, "push", "--quiet");
	writeFileSync(join(repo, "care.txt"), "being edited\n");
	const head = git(repo, "rev-parse", "HEAD");

	const landed = await merged(from, commit.slice(0, 10));

	assert.equal(git(remote, "rev-parse", "main"), landed);
	assert.equal(git(remote, "log", "-1", "--format=%P", "main"), theirs);
	assert.equal(
		git(remote, "log", "-1", "--format=%B", "main"),
		`feat: ferns\n\nFerns like shade.\n\nTicket: t1\nTicket-Commit: ${commit}`,
	);
	assert.equal(git(remote, "ls-tree", "--name-only", "main"), "care.txt\nferns.txt\npests.txt");
	assert.deepEqual([git(repo, "rev-parse", "HEAD"), git(repo, "status", "--short")], [head, "M care.txt"]);
	assert.equal(git(from.path, "rev-parse", "HEAD"), commit);

	git(other, "pull", "--quiet");
	save(other, "ferns.txt", "changed since\n");
	git(other, "push", "--quiet");
	rmSync(from.path, { recursive: true });
	assert.equal(await merged(from, commit), landed);
	assert.equal(git(remote, "rev-list", "--count", "main"), "4");
});

it("tries again when the base moves under it, and gives up after three more", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	const race = (at: "reference-transaction" | "pre-push", times: number) =>
		hook(
			join(repo, ".git/hooks", at),
			`case "$1" in prepar*) exit 0 ;; esac
unset $(git rev-parse --local-env-vars)
cd '${other}' && [ "$(ls | grep -c race)" -lt ${times} ] || exit 0
echo x > "race$(ls | wc -l)" && git add . && git commit -qm Race && git push -q`,
		);
	// Another push lands after each fetch.
	race("reference-transaction", 9);
	const lost = await ship(from, commit);
	assert.equal(lost.kind === "refused" && lost.reason, "failed", JSON.stringify(lost));
	assert.match(lost.kind === "refused" ? lost.said : "", /\[rejected\]/);
	assert.equal(git(remote, "log", "--format=%s", "main"), `${"Race\n".repeat(4)}Change care.txt`);

	// And one while the push is on its way.
	rmSync(join(repo, ".git/hooks/reference-transaction"));
	race("pre-push", 5);
	const landed = await merged(from, commit);
	assert.equal(git(remote, "rev-parse", "main"), landed);
	assert.equal(git(remote, "rev-list", "--count", "main"), "7");
});

it("tries a merge on the base as it is now, tells an unread base from a clean one, and changes no branch", async () => {
	const from = await worktree();
	const commit = save(from.path, "care.txt", "water daily\nsun\nsoil\n");
	const check = (more: Partial<ShipWork> = {}) => checkMerge(host, from, { commit, ...more }, context);
	const branches = () => [
		git(repo, "for-each-ref", "refs/heads"),
		git(remote, "for-each-ref"),
		git(from.path, "status", "--short", "--branch"),
	];
	const push = (file: string, text: string) => {
		const pushed = save(other, file, text);
		git(other, "push", "--quiet");
		return pushed;
	};

	const tip = push("pests.txt", "aphids\n");
	const before = branches();
	assert.deepEqual(await check(), { kind: "clean", base: "main", tip });
	assert.deepEqual(branches(), before);

	const clashes = push("care.txt", "never water\nsun\nsoil\n");
	const moved = branches();
	assert.deepEqual(await check(), { kind: "conflict", files: ["care.txt"], tip: clashes });
	assert.deepEqual(branches(), moved);

	const reasonOf = async (more?: Partial<ShipWork>) => {
		const result = await check(more);
		return result.kind === "refused" && result.reason;
	};
	assert.equal(await reasonOf({ base: "gone" }), "failed");
	assert.equal(await reasonOf({ commit: "1".repeat(40) }), "moved");
	const branch = git(from.path, "branch", "--show-current");
	for (const name of ["HEAD", branch]) {
		assert.equal(await reasonOf({ commit: name }), "moved", `${name} is main in one folder and the work in another`);
		const shipped = await shipWork(
			host,
			from,
			{ worktreeId: "w", commit: name, how: "merge", ticket: "t", title: "Water", body: "" },
			context,
		);
		assert.ok(shipped.kind === "refused" && shipped.reason === "moved");
	}
	assert.deepEqual(branches(), moved);
	git(repo, "remote", "set-url", "origin", join(base, "nowhere.git"));
	assert.equal(await reasonOf(), "failed", "the last fetched base conflicts, but it is not the base of now");
});

it("ships tickets that finish together", async () => {
	const all = await Promise.all(
		[1, 2, 3, 4, 5, 6].map(async (each) => {
			git(repo, "worktree", "add", "--quiet", "-b", `t${each}`, join(base, `t${each}`));
			const path = join(base, `t${each}`);
			const commit = save(path, `${each}.txt`, "new\n");
			return { from: { repoRoot: repo, path, branch: `t${each}` } as Worktree, commit, ticket: `t${each}` };
		}),
	);
	await Promise.all(all.map(({ from, commit, ticket }) => merged(from, commit, { ticket })));
	assert.equal(git(remote, "rev-list", "--count", "main"), "7");
});

it("names the files in conflict and changes nothing", async () => {
	const from = await worktree();
	save(from.path, "é b.txt", "mine\n");
	const commit = save(from.path, "care.txt", "water less\nsun\nsoil\n");
	save(other, "é b.txt", "theirs\n");
	const theirs = save(other, "care.txt", "water more\nsun\nsoil\n");
	git(other, "push", "--quiet");
	assert.deepEqual(await ship(from, commit), {
		kind: "conflict",
		files: ["care.txt", "é b.txt"],
		tip: git(remote, "rev-parse", "main"),
	});
	assert.equal(git(remote, "rev-parse", "main"), theirs);
	assert.equal(git(from.path, "status", "--short"), "");
});

it("refuses a worktree with changes or at another commit, and a protected base, in git's words", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	writeFileSync(join(from.path, "notes.txt"), "mine\n");
	assert.deepEqual(await ship(from, commit), { kind: "refused", reason: "dirty", said: "?? notes.txt" });
	const later = save(from.path, "notes.txt", "mine\n");
	for (const how of ["merge", "pull"] as const) {
		const moved = await ship(from, commit, { how });
		assert.equal(moved.kind === "refused" && moved.reason, "moved");
	}
	hook(join(remote, "hooks/pre-receive"), "echo 'main is protected' >&2; exit 1");
	const refused = await ship(from, later);
	assert.equal(refused.kind === "refused" && refused.reason, "protected");
	assert.match(refused.kind === "refused" ? refused.said : "", /main is protected/);
	assert.equal(git(remote, "rev-list", "--count", "--all"), "1");
});

it("takes a merge back once, and ships the same work again after that", async () => {
	const from = await worktree();
	const commit = save(from.path, "care.txt", "water less\nsun\nsoil\n");
	const landed = await merged(from, commit);
	git(other, "pull", "--quiet");
	save(other, "pests.txt", "aphids\n");
	git(other, "push", "--quiet");

	const back = await revert(landed);
	assert.equal(back.kind, "reverted", JSON.stringify(back));
	assert.equal(git(remote, "show", "main:care.txt"), "water\nsun\nsoil");
	assert.equal(git(remote, "show", "main:pests.txt"), "aphids");
	assert.deepEqual(await revert(landed), back);

	const again = await merged(from, commit);
	assert.notEqual(again, landed);
	assert.equal(git(remote, "show", "main:care.txt"), "water less\nsun\nsoil");
	assert.equal(await merged(from, commit), again);

	git(other, "pull", "--quiet");
	const theirs = save(other, "care.txt", "water never\nsun\nsoil\n");
	git(other, "push", "--quiet");
	assert.deepEqual(await revert(again), {
		kind: "conflict",
		files: ["care.txt"],
		tip: git(remote, "rev-parse", "main"),
	});
	assert.equal(git(remote, "rev-parse", "main"), theirs);
});

it("merges locally without a remote, bringing the base's checkout along, and takes it back", async () => {
	git(repo, "remote", "remove", "origin");
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	const head = git(repo, "rev-parse", "HEAD");

	writeFileSync(join(repo, "ferns.txt"), "in the way\n");
	const inTheWay = await ship(from, commit);
	assert.equal(inTheWay.kind === "refused" && inTheWay.reason, "base-in-use", JSON.stringify(inTheWay));
	assert.equal(readFileSync(join(repo, "ferns.txt"), "utf8"), "in the way\n");
	assert.equal(git(repo, "rev-parse", "main"), head);
	rmSync(join(repo, "ferns.txt"));
	writeFileSync(join(repo, "notes.txt"), "untracked\n");

	const landed = await merged(from, commit);
	assert.equal(git(repo, "rev-parse", "HEAD"), landed);
	assert.equal(git(repo, "status", "--short"), "?? notes.txt");
	assert.equal(readFileSync(join(repo, "ferns.txt"), "utf8"), "shade\n");
	assert.equal(await merged(from, commit), landed);

	assert.equal((await revert(landed)).kind, "reverted");
	assert.equal(existsSync(join(repo, "ferns.txt")), false);
	git(repo, "switch", "--quiet", "-c", "topic");
	const again = await merged(from, commit);
	assert.equal(git(repo, "rev-parse", "main"), again);
	assert.equal(existsSync(join(repo, "ferns.txt")), false, "another branch's checkout stays");
});

it("says which changes in the base's checkout keep a merge out, and takes nobody else's file or refusal for one", async () => {
	git(repo, "remote", "remove", "origin");
	writeFileSync(join(repo, ".gitignore"), "local.txt\nout\n");
	save(repo, "notes.txt", "one\n");
	const from = await worktree();
	save(from.path, "care.txt", "water less\n");
	writeFileSync(join(from.path, "local.txt"), "shared\n");
	mkdirSync(join(from.path, "out"));
	writeFileSync(join(from.path, "out/list.txt"), "shared\n");
	git(from.path, "add", "--force", "local.txt", "out/list.txt");
	mkdirSync(join(from.path, "beds"));
	const commit = save(from.path, "beds/ferns.txt", "shade\n");
	const head = git(repo, "rev-parse", "HEAD");
	const blocked = () => blockedBase(host, from, { commit, base: "main" }, context);
	const refused = async () => {
		const result = await ship(from, commit);
		assert.ok(result.kind === "refused", JSON.stringify(result));
		assert.deepEqual([result.reason, result.base], ["base-in-use", "main"]);
		assert.doesNotMatch(result.said, /notes\.txt|aside\.txt/, "only what overlaps is named");
		assert.equal(git(repo, "rev-parse", "main"), head);
	};
	assert.equal(await blocked(), null);

	writeFileSync(join(repo, "care.txt"), "being edited\n");
	writeFileSync(join(repo, "notes.txt"), "two\n");
	git(repo, "add", "notes.txt");
	writeFileSync(join(repo, "beds"), "a file where a folder is to come\n");
	writeFileSync(join(repo, "local.txt"), "mine\n");
	writeFileSync(join(repo, "aside.txt"), "in nobody's way\n");
	const status = git(repo, "status", "--short");
	assert.deepEqual(await blocked(), {
		path: repo,
		base: "main",
		count: 3,
		overlapping: 3,
		overlaps: ["care.txt", "beds", "local.txt"],
		others: [],
	});
	await refused();
	assert.equal(git(repo, "status", "--short"), status);
	assert.equal(git(from.path, "status", "--short"), "", "the worktree that ships was clean all along");

	git(repo, "add", "beds", "care.txt");
	assert.deepEqual((await blocked())?.overlaps, ["beds", "care.txt", "local.txt"], "staged ones too");
	await refused();
	git(repo, "restore", "--staged", "--worktree", "care.txt");
	git(repo, "rm", "--quiet", "--force", "beds");
	assert.deepEqual((await blocked())?.overlaps, ["local.txt"], "git itself would write over an ignored file");
	await refused();
	assert.equal(readFileSync(join(repo, "local.txt"), "utf8"), "mine\n");

	rmSync(join(repo, "local.txt"));
	writeFileSync(join(repo, "out"), "mine\n");
	assert.deepEqual((await blocked())?.overlaps, ["out"], "also where a folder is to come");
	await refused();
	assert.equal(readFileSync(join(repo, "out"), "utf8"), "mine\n");

	rmSync(join(repo, "out"));
	const calls = join(base, "hook-calls");
	const own = join(repo, ".git/hooks/reference-transaction");
	hook(own, `[ "$1" = prepared ] && grep -q refs/heads/main || exit 0\necho x >> '${calls}'\nexit 1`);
	assert.equal(await blocked(), null);
	const declined = await ship(from, commit);
	assert.equal(declined.kind === "refused" && declined.reason, "failed", JSON.stringify(declined));
	assert.equal(readFileSync(calls, "utf8"), "x\n", "a hook's no is not asked for again");
	assert.equal(git(repo, "rev-parse", "main"), head);
	assert.equal(readFileSync(join(repo, "notes.txt"), "utf8"), "two\n");
	rmSync(own);
	// Git had brought the files along before it asked the hook.
	git(repo, "reset", "--quiet", "--hard");

	writeFileSync(join(repo, "care.txt"), "never\n");
	save(repo, "care.txt", "never water\n");
	writeFileSync(join(repo, "notes.txt"), "three\n");
	assert.equal(await blocked(), null, "a conflict comes first");
	assert.equal((await ship(from, commit)).kind, "conflict");
	assert.equal(readFileSync(join(repo, "notes.txt"), "utf8"), "three\n");

	const landed = git(remote, "rev-parse", "main");
	git(repo, "remote", "add", "origin", remote);
	await assert.rejects(blocked(), /has a remote now/);
	const elsewhere = await ship(from, commit, { local: true });
	assert.match(elsewhere.kind === "refused" ? elsewhere.said : "", /has a remote now/);
	assert.equal(git(remote, "rev-parse", "main"), landed);
});

/** A project without a remote where `care.txt` changes and `ferns.txt` is new in the work, and `notes.txt` is in neither. */
async function local() {
	git(repo, "remote", "remove", "origin");
	writeFileSync(join(repo, ".gitignore"), "local.txt\n");
	save(repo, "notes.txt", "one\ntwo\nthree\n");
	const from = await worktree();
	save(from.path, "care.txt", "water less\n");
	writeFileSync(join(from.path, "local.txt"), "shared\n");
	git(from.path, "add", "--force", "local.txt");
	const commit = save(from.path, "ferns.txt", "shade\n");
	return { from, commit, head: git(repo, "rev-parse", "HEAD") };
}

it("merges around changes to other files, staged or not, whatever merge options the person has", async () => {
	const { from, commit, head } = await local();
	save(repo, "pests.txt", "aphids\n");
	save(repo, "soil.txt", "loam\n");
	const tip = git(repo, "rev-parse", "HEAD");
	git(repo, "config", "merge.ff", "false");
	git(repo, "config", "merge.autostash", "true");
	git(repo, "config", "branch.main.mergeoptions", "--squash --no-commit");
	writeFileSync(join(repo, "notes.txt"), "ONE\ntwo\nthree\n");
	writeFileSync(join(repo, "new.txt"), "staged\n");
	git(repo, "rm", "--quiet", "pests.txt");
	git(repo, "add", "notes.txt", "new.txt");
	writeFileSync(join(repo, "notes.txt"), "ONE\ntwo\nTHREE\n");
	writeFileSync(join(repo, "soil.txt"), "sand\n");
	writeFileSync(join(repo, "aside.txt"), "untracked\n");
	const mine = () => [
		git(repo, "status", "--short"),
		git(repo, "diff"),
		git(repo, "diff", "--cached"),
		readFileSync(join(repo, "aside.txt"), "utf8"),
	];
	const before = mine();

	const landed = await merged(from, commit);
	assert.deepEqual(mine(), before);
	assert.equal(git(repo, "symbolic-ref", "HEAD"), "refs/heads/main");
	assert.equal(git(repo, "rev-parse", "HEAD"), landed);
	assert.equal(git(repo, "log", "-1", "--format=%P"), tip, "one commit with one parent");
	assert.equal(git(repo, "diff", "--name-only", head, landed), "care.txt\nferns.txt\nlocal.txt\npests.txt\nsoil.txt");
	assert.equal(git(repo, "show", "main:notes.txt"), "one\ntwo\nthree", "nobody's changes are in the merge");
	assert.equal(readFileSync(join(repo, "care.txt"), "utf8"), "water less\n");
	assert.equal(git(repo, "stash", "list"), "");

	assert.equal((await revert(landed)).kind, "reverted");
	assert.deepEqual(mine(), before);
	assert.equal(existsSync(join(repo, "ferns.txt")), false);
});

/** Does `meanwhile` right before the first git command with `words`. */
function justBefore(words: string, meanwhile: () => void) {
	let isDone = false;
	const env = new Proxy(host.env, {
		get: (target, name) => {
			const member = Reflect.get(target, name, target);
			if (typeof member !== "function") return member;
			return (...args: unknown[]) => {
				if (!isDone && name === "exec" && String(args[0]).includes(words)) {
					isDone = true;
					meanwhile();
				}
				return member.apply(target, args);
			};
		},
	});
	host = { ...host, env };
	return () => assert.ok(isDone, `it came to ${words}`);
}

for (const [file, staged] of [
	["care.txt", false],
	["care.txt", true],
	["ferns.txt", false],
	["local.txt", false],
] as const)
	it(`leaves ${staged ? "a staged " : ""}${file} alone that is changed right before the merge`, async () => {
		const { from, commit, head } = await local();
		writeFileSync(join(repo, "notes.txt"), "mine\n");
		const came = justBefore("merge,--ff-only", () => {
			writeFileSync(join(repo, file), "mine too\n");
			if (staged) git(repo, "add", file);
		});
		const result = await ship(from, commit);
		came();
		assert.ok(result.kind === "refused" && result.reason === "base-in-use", JSON.stringify(result));
		assert.match(result.said, new RegExp(`: ${file}$`));
		assert.equal(git(repo, "rev-parse", "main"), head);
		const changed = {
			"care.txt": [staged ? "M  care.txt" : " M care.txt"],
			"ferns.txt": ["?? ferns.txt"],
			"local.txt": [],
		};
		assert.deepEqual(
			execFileSync("git", ["status", "--short"], { cwd: repo, encoding: "utf8" }).split("\n").filter(Boolean).sort(),
			[" M notes.txt", ...changed[file]].sort(),
		);
		assert.equal(readFileSync(join(repo, file), "utf8"), "mine too\n");
	});

it("merges onto what a person commits, or beside the branch they switch to, right before the merge", async () => {
	const { from, commit, head } = await local();
	writeFileSync(join(repo, "notes.txt"), "mine\n");
	let theirs = "";
	const committed = justBefore("merge,--ff-only", () => {
		git(repo, "commit", "--quiet", "--allow-empty", "-m", "Theirs");
		theirs = git(repo, "rev-parse", "HEAD");
	});
	const landed = await merged(from, commit);
	committed();
	assert.equal(git(repo, "rev-parse", "main^"), theirs);
	assert.equal(git(repo, "status", "--short"), "M notes.txt");

	const second = await worktree();
	const more = save(second.path, "moss.txt", "rain\n");
	const switched = justBefore("for-each-ref,--points-at", () => git(repo, "switch", "--quiet", "-c", "topic"));
	const next = await merged(second, more, { ticket: "t2" });
	switched();
	assert.deepEqual([git(repo, "rev-parse", "main"), git(repo, "rev-parse", "main^")], [next, landed]);
	assert.deepEqual([git(repo, "rev-parse", "topic"), git(repo, "status", "--short")], [landed, "M notes.txt"]);
	assert.equal(existsSync(join(repo, "moss.txt")), false);

	const third = await worktree();
	const last = save(third.path, "peat.txt", "dark\n");
	const back = justBefore("git,push", () => git(repo, "switch", "--quiet", "main"));
	await merged(third, last, { ticket: "t3" });
	back();
	assert.equal(readFileSync(join(repo, "peat.txt"), "utf8"), "dark\n", "checked out after all, so it came along");
	assert.equal(git(repo, "status", "--short"), "M notes.txt");
	assert.notEqual(git(repo, "rev-parse", "main"), head);
});

it("ships tickets that finish together into a checkout with changes", async () => {
	await local();
	writeFileSync(join(repo, "notes.txt"), "mine\n");
	const all = await Promise.all(
		[1, 2, 3, 4].map(async (each) => {
			const path = join(base, `t${each}`);
			git(repo, "worktree", "add", "--quiet", "-b", `t${each}`, path);
			const commit = save(path, `${each}.txt`, "new\n");
			return { from: { repoRoot: repo, path, branch: `t${each}` } as Worktree, commit, ticket: `t${each}` };
		}),
	);
	const count = Number(git(repo, "rev-list", "--count", "main"));
	await Promise.all(all.map(({ from, commit, ticket }) => merged(from, commit, { ticket })));
	assert.equal(Number(git(repo, "rev-list", "--count", "main")), count + 4);
	assert.equal(git(repo, "status", "--short"), "M notes.txt");
});

it("waits for a git command that is not finished in the base's checkout", async () => {
	const { from, commit } = await local();
	git(repo, "switch", "--quiet", "-c", "side");
	const side = save(repo, "notes.txt", "side\n");
	const patch = join(base, "side.patch");
	writeFileSync(patch, execFileSync("git", ["format-patch", "-1", "--stdout"], { cwd: repo }));
	git(repo, "switch", "--quiet", "main");
	const head = save(repo, "notes.txt", "main\n");
	const stops = (...args: string[]) => assert.throws(() => git(repo, ...args));
	for (const [begin, end] of [
		[() => stops("merge", side), ["merge", "--abort"]],
		[() => stops("cherry-pick", side), ["cherry-pick", "--abort"]],
		[() => stops("am", patch), ["am", "--abort"]],
		[() => git(repo, "bisect", "start"), ["bisect", "reset"]],
		// These leave the branch for the time being, and come back to it.
		[() => stops("rebase", side), ["rebase", "--abort"]],
		[() => stops("rebase", "--apply", side), ["rebase", "--abort"]],
		[() => git(repo, "bisect", "start", "main", "main~2"), ["bisect", "reset"]],
	] as const) {
		begin();
		const status = git(repo, "status", "--short");
		const found = await blockedBase(host, from, { commit, base: "main" }, context);
		assert.deepEqual(found, { path: repo, base: "main", count: 0, overlapping: 0, overlaps: [], others: [] }, end[0]);
		const result = await ship(from, commit);
		assert.ok(result.kind === "refused" && result.reason === "base-in-use", JSON.stringify(result));
		assert.match(result.said, /is not finished$/);
		assert.deepEqual([git(repo, "rev-parse", "main"), git(repo, "status", "--short")], [head, status]);
		git(repo, ...end);
	}
	await merged(from, commit);
});

it("keeps a branch another writer created during the worktree fetch", async () => {
	save(other, "ferns.txt", "shade\n");
	git(other, "push", "--quiet");
	hook(
		join(repo, ".git/hooks/reference-transaction"),
		`[ "$1" = committed ] && grep -q ' refs/remotes/origin/main$' || exit 0
git branch ferns HEAD`,
	);
	await assert.rejects(createWorktree(host, { repoPath: repo, branch: "ferns" }, context), /already exists/);
	assert.equal(git(repo, "branch", "--list", "ferns"), "ferns");
});

it("takes back a registered worktree when its post-checkout hook fails and lets the branch be retried", async () => {
	const after = join(repo, ".git/hooks/post-checkout");
	const folder = join(base, "checkout");
	hook(
		after,
		`pwd > '${folder}'
echo 'checkout failed' >&2
exit 1`,
	);
	const create = () => createWorktree(host, { repoPath: repo, branch: "ferns" }, context);
	await assert.rejects(create(), /checkout failed/);
	const path = readFileSync(folder, "utf8").trim();
	assert.equal(git(repo, "worktree", "list").split("\n").length, 1);
	assert.equal(existsSync(path), false);
	assert.equal(git(repo, "branch", "--list", "ferns"), "");
	rmSync(after);
	assert.equal((await create()).branch, "ferns");
});

it("takes back its named branch and worktree if setup fails after checkout", async () => {
	const canonical = host.env.canonicalPath.bind(host.env);
	host.env.canonicalPath = async (path, ctx) => {
		if (path !== repo) throw new Error("Cannot resolve the new checkout");
		return canonical(path, ctx);
	};
	await assert.rejects(createWorktree(host, { repoPath: repo, branch: "ferns" }, context), /Cannot resolve/);
	assert.equal(git(repo, "branch", "--list", "ferns"), "");
	assert.equal(git(repo, "worktree", "list").split("\n").length, 1);
});

it("opens one pull request for the branch and keeps it up to date", async () => {
	const from = await worktree();
	const first = save(from.path, "ferns.txt", "shade\n");
	const pull = { kind: "pull", number: 42, url: "https://github.com/acme/plants/pull/42" };
	assert.deepEqual(await ship(from, first, { how: "pull" }), pull);
	assert.deepEqual(
		pulls().map(({ head, base, title, body }) => [head, base, title, body]),
		[[from.branch, "main", "feat: ferns", "Ferns like shade."]],
	);
	const second = save(from.path, "ferns.txt", "more shade\n");
	assert.deepEqual(await ship(from, second, { how: "pull" }), pull);
	assert.equal(git(remote, "rev-parse", from.branch), second);
	assert.equal(git(remote, "rev-list", "--count", "main"), "1");

	const gh = (now: Record<string, unknown> | null) =>
		writeFileSync(process.env.FAKE_GH!, JSON.stringify(now && [{ ...pulls()[0], ...now }]));
	gh({ headRefOid: second });
	writeFileSync(join(from.path, "notes.txt"), "next\n");
	assert.deepEqual(await ship(from, second, { how: "pull" }), pull, "it was opened before the worktree changed");
	rmSync(join(from.path, "notes.txt"));
	git(from.path, "switch", "-qc", "another");
	assert.deepEqual(await ship(from, second, { how: "pull" }), pull, "retry after switching branches");
	gh({ state: "MERGED", headRefOid: second });
	git(from.path, "switch", "--ignore-other-worktrees", "main");
	git(remote, "branch", "-D", from.branch);
	assert.deepEqual(await ship(from, second, { how: "pull" }), pull);
	assert.equal(git(remote, "branch", "--list", from.branch), "", "a merged branch isn't pushed again");
	git(from.path, "switch", from.branch);
	gh({ state: "CLOSED", headRefOid: second });
	git(from.path, "branch", "-m", "renamed");
	await refusedPull(from, second, /#42 of this work was closed/);
	assert.equal(git(remote, "branch", "--list", from.branch, "renamed"), "", "what a person closed stays closed");
});

const refusedPull = async (from: Worktree, commit: string, why: RegExp, into = "main") => {
	const result = await ship(from, commit, { how: "pull", base: into });
	assert.equal(result.kind, "refused", JSON.stringify(result));
	assert.match((result as { said: string }).said, why);
};
const pushes = () =>
	existsSync(join(base, "pushes")) ? readFileSync(join(base, "pushes"), "utf8").trim().split("\n").length : 0;
/** Ships as a pull request while the machine is lost right after, or before, its first command with `words`. */
async function lost(from: Worktree, commit: string, words: string, when: "after" | "before" = "after") {
	hook(join(remote, "hooks", "post-receive"), `echo push >> '${join(base, "pushes")}'`);
	const whole = host;
	let isOut = false;
	const env = new Proxy(whole.env, {
		get: (target, name) => {
			const member = Reflect.get(target, name, target);
			if (typeof member !== "function") return member;
			return async (...args: unknown[]) => {
				const hit = name === "exec" && String(args[0]).includes(words);
				if (isOut || (hit && when === "before")) {
					isOut = true;
					throw new Error("No route to host");
				}
				const answer = await member.apply(target, args);
				isOut ||= hit;
				if (isOut) throw new Error("The connection was lost");
				return answer;
			};
		},
	});
	host = { ...whole, env };
	try {
		const result = await ship(from, commit, { how: "pull" }).catch((error: unknown) => error);
		assert.ok(isOut, `it came to ${words}`);
		assert.notEqual((result as { kind?: string }).kind, "pull");
	} finally {
		host = whole;
	}
}

it("opens the pull request of a push whose answer was lost, and pushes once", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	await lost(from, commit, "git,push");
	assert.deepEqual([pushes(), pulls().length], [1, 0]);
	assert.equal((await ship(from, commit, { how: "pull" })).kind, "pull");
	assert.deepEqual([pushes(), pulls().length], [1, 1]);
});

it("pushes nothing where a push may have been taken back or never arrived, until a person settles it", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	await lost(from, commit, "git,push");
	git(remote, "branch", "-D", from.branch);
	await refusedPull(from, commit, /Pi began to push .* before. The branch is not there now/);
	assert.deepEqual([pushes(), pulls().length], [1, 0]);
	git(from.path, "push", "--quiet", "origin", `${commit}:refs/heads/${from.branch}`);
	assert.equal((await ship(from, commit, { how: "pull" })).kind, "pull");

	const other = await worktree();
	const second = save(other.path, "moss.txt", "rain\n");
	await lost(other, second, "git,push", "before");
	await refusedPull(other, second, /Pi did not push again/);
	assert.equal(git(remote, "branch", "--list", other.branch), "");
});

it("leaves a branch that a person changed after a lost push as it is", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	await lost(from, commit, "git,push");
	git(other, "fetch", "--quiet");
	git(other, "switch", "--quiet", from.branch);
	const more = save(other, "ferns.txt", "deep shade\n");
	git(other, "push", "--quiet");
	await refusedPull(from, commit, /has more than the reviewed commit/);
	assert.equal(git(remote, "rev-parse", from.branch), more);
	assert.equal(pulls().length, 0);

	// Set to other work by hand.
	git(other, "reset", "--quiet", "--hard", "origin/main");
	const theirs = save(other, "ferns.txt", "no ferns\n");
	git(other, "push", "--quiet", "--force");
	await refusedPull(from, commit, /Pi did not push again/);
	assert.equal(git(remote, "rev-parse", from.branch), theirs);
});

it("finds a pull request whose answer was lost, and opens none for one that was closed meanwhile", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	await lost(from, commit, "pr,create");
	assert.equal(pulls().length, 1);
	assert.deepEqual(await ship(from, commit, { how: "pull" }), {
		kind: "pull",
		number: 42,
		url: "https://github.com/acme/plants/pull/42",
	});
	const close = () => writeFileSync(process.env.FAKE_GH!, JSON.stringify([{ ...pulls()[0], state: "CLOSED" }]));
	close();
	await refusedPull(from, commit, /#42 of this work was closed/);
	git(remote, "branch", "-D", from.branch);
	await refusedPull(from, commit, /#42 of this work was closed/);
	// Work that builds on what was closed is the same work.
	await refusedPull(from, save(from.path, "ferns.txt", "more shade\n"), /#42 of this work was closed/);
	assert.deepEqual([pushes(), pulls().length], [1, 1]);
});

/** What GitHub says of pull requests from now on. */
const gh = (...now: readonly Record<string, unknown>[]) => writeFileSync(process.env.FAKE_GH!, JSON.stringify(now));

for (const [what, changed] of [
	["a commit that someone added", undefined],
	["no commit", { headRefOid: "" }],
	["a commit of other work", { headRefOid: "0".repeat(40) }],
] as const)
	it(`opens no other pull request for one whose answer was lost and that was closed at ${what}`, async () => {
		const from = await worktree();
		const commit = save(from.path, "ferns.txt", "shade\n");
		await lost(from, commit, "pr,create");
		git(other, "fetch", "--quiet");
		git(other, "switch", "--quiet", from.branch);
		const more = save(other, "ferns.txt", "deep shade\n");
		git(other, "push", "--quiet");
		gh({ ...pulls()[0], state: "CLOSED", headRefOid: more, ...changed });
		git(other, "push", "--quiet", "--force", "origin", `${commit}:${from.branch}`);
		assert.equal(git(remote, "rev-parse", from.branch), commit);
		await refusedPull(from, commit, /#42 of this work was closed/);
		git(from.path, "switch", "--quiet", "-c", "another");
		await refusedPull(from, commit, /#42 of this work was closed/);
		await refusedPull(from, save(from.path, "ferns.txt", "more shade\n"), /#42 of this work was closed/);
		assert.deepEqual([pushes(), pulls().length], [3, 1], "the two others are the person's");
		gh({ ...pulls()[0], state: "OPEN" });
		git(from.path, "switch", "--quiet", from.branch);
		assert.partialDeepStrictEqual(await ship(from, commit, { how: "pull" }), { kind: "pull", number: 42 });
	});

it("asks for a pull request once where nobody knows whether it was opened, and takes the one a person opens", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	const older = {
		number: 7,
		url: "https://github.com/acme/plants/pull/7",
		state: "CLOSED",
		headRefOid: "",
		base: "main",
		head: from.branch,
	};
	gh(older);
	await lost(from, commit, "pr,create", "before");
	await refusedPull(from, commit, /can't tell how that ended: GitHub lists none/);
	assert.equal(pulls().length, 1);
	gh(older, { ...older, number: 50, url: older.url.replace("7", "50"), state: "OPEN" });
	assert.partialDeepStrictEqual(await ship(from, commit, { how: "pull" }), { kind: "pull", number: 50 });
	assert.equal(pulls().length, 2);
});

it("tells a pull request that GitHub refused from one it may have opened", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	const fails = `${process.env.FAKE_GH}.fails`;
	writeFileSync(fails, "pull request create failed: GraphQL: must be a collaborator (createPullRequest)");
	await refusedPull(from, commit, /must be a collaborator/);
	rmSync(fails);
	assert.partialDeepStrictEqual(await ship(from, commit, { how: "pull" }), { kind: "pull", number: 42 });

	const other = await worktree();
	const second = save(other.path, "moss.txt", "rain\n");
	writeFileSync(fails, "HTTP 502: Bad Gateway (https://api.github.com/graphql)");
	await refusedPull(other, second, /502/);
	rmSync(fails);
	const [first, made] = pulls();
	gh(first!, { ...made, state: "CLOSED", headRefOid: "" });
	await refusedPull(other, second, /#43 of this work was closed/);
	assert.equal(pulls().length, 2);
});

it("opens another pull request for work that goes on after its last one was merged", async () => {
	const from = await worktree();
	const first = save(from.path, "ferns.txt", "shade\n");
	await ship(from, first, { how: "pull" });
	gh({ ...pulls()[0], state: "MERGED" });
	assert.partialDeepStrictEqual(await ship(from, first, { how: "pull" }), { number: 42 });
	const second = save(from.path, "ferns.txt", "more shade\n");
	assert.partialDeepStrictEqual(await ship(from, second, { how: "pull" }), { number: 43 });
});

for (const [what, takeBack] of [
	["deleted", (branch: string) => git(remote, "branch", "-D", branch)],
	["set back", (branch: string) => git(remote, "update-ref", `refs/heads/${branch}`, "main")],
] as const)
	it(`does not push again where the remote took a push, the connection ended and the branch was ${what}`, async () => {
		const from = await worktree();
		const commit = save(from.path, "ferns.txt", "shade\n");
		const taken = join(base, "taken");
		// The remote ends right after the branch is there, before it answers.
		const ends = join(remote, "hooks", "reference-transaction");
		hook(ends, `[ "$1" = committed ] || exit 0\necho taken >> '${taken}'\nkill -9 $PPID`);
		const whole = host;
		const env = new Proxy(whole.env, {
			get: (target, name) => {
				const member = Reflect.get(target, name, target);
				if (typeof member !== "function") return member;
				return async (...args: unknown[]) => {
					const answer = await member.apply(target, args);
					if (name === "exec" && String(args[0]).includes("git,push")) {
						rmSync(ends);
						assert.equal(git(remote, "rev-parse", from.branch), commit, "the remote took it");
						takeBack(from.branch);
					}
					return answer;
				};
			},
		});
		host = { ...whole, env };
		await refusedPull(from, commit, /hung up|unexpected disconnect/);
		host = whole;
		const tip = () => git(remote, "for-each-ref", "--format=%(objectname)", `refs/heads/${from.branch}`);
		const left = tip();
		await refusedPull(from, commit, /Pi did not push again/);
		assert.equal(tip(), left);
		assert.equal(readFileSync(taken, "utf8"), "taken\n");
		assert.equal(pulls().length, 0);
	});

it("finds the pull request of its work where a person pushed more to it", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	await lost(from, commit, "pr,create");
	git(other, "fetch", "--quiet");
	git(other, "switch", "--quiet", from.branch);
	const more = save(other, "ferns.txt", "deep shade\n");
	git(other, "push", "--quiet");
	assert.equal((await ship(from, commit, { how: "pull" })).kind, "pull");
	assert.equal(git(remote, "rev-parse", from.branch), more);
	assert.equal(pulls().length, 1);
});

it("pushes again after a push that is known to have failed", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	const refuses = join(remote, "hooks", "pre-receive");
	hook(refuses, "echo no ferns >&2; exit 1");
	await refusedPull(from, commit, /no ferns/);
	rmSync(refuses);
	assert.equal((await ship(from, commit, { how: "pull" })).kind, "pull");
});

it("has the repository's pre-push hook decide on each push itself, by what the remote has then", async () => {
	const from = await worktree();
	const own = join(repo, ".git", "hooks", "pre-push");
	const seen = join(base, "seen");
	const seenNow = () => readFileSync(seen, "utf8").trim().split("\n");
	const none = "0".repeat(40);
	const head = `refs/heads/${from.branch}`;
	hook(own, `cat >> '${seen}'\necho no moss >&2\nexit 1`);
	const first = save(from.path, "ferns.txt", "shade\n");
	await refusedPull(from, first, /no moss/);
	assert.equal(seenNow().length, 1);
	assert.equal(git(remote, "branch", "--list", from.branch), "", "nothing went past the hook");
	// Nothing says for sure that it was the hook, so the same commit is not pushed again.
	await refusedPull(from, first, /Pi did not push again/);
	assert.equal(seenNow().length, 1);
	assert.equal(pulls().length, 0);

	hook(own, `cat >> '${seen}'`);
	const second = save(from.path, "ferns.txt", "more shade\n");
	assert.partialDeepStrictEqual(await ship(from, second, { how: "pull" }), { kind: "pull", number: 42 });
	const third = save(from.path, "ferns.txt", "deep shade\n");
	assert.partialDeepStrictEqual(await ship(from, third, { how: "pull" }), { kind: "pull", number: 42 });
	assert.deepEqual(
		seenNow().map((row) => row.split(" ").slice(1)),
		[
			[first, head, none],
			[second, head, none],
			[third, head, second],
		],
		"once for each push, with what the remote had",
	);
});

/** A first pull request at one commit, then a push of a second one whose answer is lost. */
async function lostUpdate(when: "after" | "before" = "after") {
	const from = await worktree();
	const first = save(from.path, "ferns.txt", "shade\n");
	assert.partialDeepStrictEqual(await ship(from, first, { how: "pull" }), { number: 42 });
	const second = save(from.path, "ferns.txt", "more shade\n");
	await lost(from, second, "git,push", when);
	return { from, first, second };
}

it("finds a known pull request again that others added to and merged after the answer to an update was lost", async () => {
	const { from, second } = await lostUpdate();
	git(other, "fetch", "--quiet");
	git(other, "switch", "--quiet", from.branch);
	const more = save(other, "moss.txt", "rain\n");
	git(other, "push", "--quiet", "origin", "HEAD", "HEAD:main");
	gh({ ...pulls()[0], state: "MERGED", headRefOid: more });
	git(other, "push", "--quiet", "--force", "origin", `${second}:${from.branch}`);
	const count = pushes();
	assert.partialDeepStrictEqual(await ship(from, second, { how: "pull" }), { kind: "pull", number: 42 });
	assert.deepEqual([pushes(), pulls().length], [count, 1]);
	assert.equal(git(remote, "rev-parse", from.branch), second);
});

for (const [what, when, headOf] of [
	["at a commit that is nowhere now", "after", () => "1".repeat(40)],
	["before the update came", "before", (first: string) => first],
] as const)
	it(`opens no other pull request where a known one was merged ${what}`, async () => {
		const { from, first, second } = await lostUpdate(when);
		gh({ ...pulls()[0], state: "MERGED", headRefOid: headOf(first) });
		git(from.path, "push", "--quiet", "origin", `${second}:refs/heads/${from.branch}`);
		const count = pushes();
		await refusedPull(from, second, /#42 was merged, and Pi can't tell that it had/);
		await refusedPull(from, save(from.path, "ferns.txt", "deep shade\n"), /#42 was merged, and Pi can't tell/);
		assert.deepEqual([pushes(), pulls().length], [count, 1]);
	});

it("takes a pull request only for its own repository, base and branch", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	git(remote, "branch", "release", "main");
	await lost(from, commit, "pr,create");
	const [made] = pulls();
	gh({ ...made, base: "release" });
	await refusedPull(from, commit, /#42 goes into release/);
	gh({ ...made, isCrossRepository: true });
	await refusedPull(from, commit, /GitHub lists none/);
	gh({ ...made }, { ...made, number: 43, url: made!.url!.toString().replace("42", "43") });
	await refusedPull(from, commit, /GitHub lists #42 and #43/);
	gh({ ...made });
	const moved = `${process.env.FAKE_GH}.repository`;
	writeFileSync(moved, "https://github.com/other/plants");
	await refusedPull(from, commit, /the repository on GitHub is https:\/\/github.com\/other\/plants now/);
	rmSync(moved);
	assert.partialDeepStrictEqual(await ship(from, commit, { how: "pull" }), { kind: "pull", number: 42 });
	await refusedPull(from, commit, /into main, as pull request #42. It is on .* now and meant for release/, "release");
	assert.equal(pushes(), 1);

	// One that a person opened into another base before is not what is asked for.
	const second = await worktree();
	const work = save(second.path, "moss.txt", "rain\n");
	git(second.path, "push", "--quiet", "origin", `${work}:refs/heads/${second.branch}`);
	gh(made!, {
		...made,
		number: 43,
		url: made!.url!.toString().replace("42", "43"),
		head: second.branch,
		base: "release",
	});
	assert.partialDeepStrictEqual(await ship(second, work, { how: "pull" }), { kind: "pull", number: 44 });
	assert.equal(pulls()[2]!.base, "main");
});

it("never pushes work of one branch to another one that has its pull request", async () => {
	const from = await worktree();
	const first = save(from.path, "ferns.txt", "shade\n");
	await ship(from, first, { how: "pull" });
	git(from.path, "switch", "--quiet", "-c", "another");
	const second = save(from.path, "ferns.txt", "more shade\n");
	await refusedPull(from, second, /as pull request #42. It is on another now/);
	assert.equal(git(remote, "rev-parse", from.branch), first);
	assert.equal(git(remote, "branch", "--list", "another"), "");
	assert.equal(pulls().length, 1);
});

/** Another repository on GitHub, with `main` as the work's own has it. */
function another(name: string): string {
	const folder = join(base, `${name.replace("/", "-")}.git`);
	git(base, "clone", "--quiet", "--bare", remote, folder);
	return folder;
}

it("pushes nothing where the remote takes it to another repository than the pull request's", async () => {
	const from = await worktree();
	const first = save(from.path, "ferns.txt", "shade\n");
	const own = git(repo, "remote", "get-url", "--push", "origin");
	const to = (address: string) => git(repo, "remote", "set-url", "--push", "origin", address);
	const fork = another("ann/plants");
	const wrong =
		/origin pushes to https:\/\/github.com\/ann\/plants, and the pull request belongs in https:\/\/github.com\/acme\/plants/;
	to(onGitHub(base, fork, "ann/plants"));
	await refusedPull(from, first, wrong);
	to(own);
	assert.partialDeepStrictEqual(await ship(from, first, { how: "pull" }), { kind: "pull", number: 42 });

	const second = save(from.path, "ferns.txt", "more shade\n");
	to("git@github.com:ann/plants.git");
	await refusedPull(from, second, wrong);
	to("https://ann:s3cret@github.com/ann/plants.git");
	const said = await ship(from, second, { how: "pull" });
	assert.match(JSON.stringify(said), wrong);
	assert.doesNotMatch(JSON.stringify(said), /s3cret/);
	for (const address of [fork, "git@mirror:acme/plants.git", "https://git.example.com/acme/plants.git"]) {
		to(address);
		await refusedPull(from, second, /origin pushes to an address that is not known to be on GitHub/);
	}
	to(own);
	git(repo, "remote", "set-url", "--push", "--add", "origin", "git@github.com:ann/plants.git");
	await refusedPull(from, second, wrong);
	assert.equal(git(fork, "branch", "--list", from.branch), "");
	assert.equal(git(remote, "rev-parse", from.branch), first);

	git(repo, "config", "--unset-all", "remote.origin.pushurl");
	git(repo, "config", "remote.origin.pushurl", own);
	assert.partialDeepStrictEqual(await ship(from, second, { how: "pull" }), { kind: "pull", number: 42 });
	assert.equal(git(remote, "rev-parse", from.branch), second);
});

for (const [what, address] of [
	["a name of the ssh config", "git@github-work:acme/plants.git"],
	["GitHub's other ssh host", "ssh://git@ssh.github.com:443/acme/plants.git"],
	["git's own short name", "gh:acme/plants"],
	["the name before a rename", "git@github.com:acme/seeds.git"],
] as const)
	it(`ships over a remote with ${what}`, async () => {
		const from = await worktree();
		const commit = save(from.path, "ferns.txt", "shade\n");
		onGitHub(base, remote, "acme/seeds");
		symlinkSync(remote, `${process.env.FAKE_GH}.hub/acme/plants`);
		git(repo, "config", "url.git@github.com:.insteadOf", "gh:");
		writeFileSync(
			`${process.env.FAKE_GH}.renamed`,
			JSON.stringify({ "https://github.com/acme/seeds": "https://github.com/acme/plants" }),
		);
		git(repo, "remote", "set-url", "--push", "origin", address);
		assert.partialDeepStrictEqual(await ship(from, commit, { how: "pull" }), { kind: "pull", number: 42 });
		assert.equal(git(remote, "rev-parse", from.branch), commit);
	});

it("counts work as shipped only once GitHub shows it in the pull request, and looks again without a push", async () => {
	hook(join(remote, "hooks", "post-receive"), `echo push >> '${join(base, "pushes")}'`);
	const from = await worktree();
	const main = git(repo, "rev-parse", "main");
	const first = save(from.path, "ferns.txt", "shade\n");
	const never = () => rmSync(`${process.env.FAKE_GH}.shows`);
	showsOnly(main);
	await refusedPull(from, first, new RegExp(`GitHub shows the pull request #42 into main at ${main}`));
	await refusedPull(from, first, /GitHub shows the pull request #42 into main/);
	assert.deepEqual([pushes(), pulls().length], [1, 1]);
	never();
	assert.partialDeepStrictEqual(await ship(from, first, { how: "pull" }), { kind: "pull", number: 42 });

	const second = save(from.path, "ferns.txt", "more shade\n");
	showsOnly(first);
	await refusedPull(from, second, new RegExp(`GitHub shows the pull request #42 into main at ${first}`));
	await refusedPull(from, second, /GitHub shows the pull request #42 into main/);
	assert.equal(git(remote, "rev-parse", from.branch), second);
	assert.deepEqual([pushes(), pulls().length], [2, 1]);
	never();
	assert.partialDeepStrictEqual(await ship(from, second, { how: "pull" }), { kind: "pull", number: 42 });
	assert.deepEqual([pushes(), pulls().length], [2, 1]);

	// It takes GitHub a moment.
	const third = save(from.path, "ferns.txt", "deep shade\n");
	showsOnly(second, 3);
	assert.partialDeepStrictEqual(await ship(from, third, { how: "pull" }), { kind: "pull", number: 42 });
	assert.deepEqual([pushes(), pulls().length], [3, 1]);
});

it("looks again without a push where GitHub showed an update late and its answer was lost", async () => {
	const { from, first, second } = await lostUpdate();
	const count = pushes();
	showsOnly(first);
	await refusedPull(from, second, new RegExp(`GitHub shows the pull request #42 into main at ${first}`));
	rmSync(`${process.env.FAKE_GH}.shows`);
	assert.partialDeepStrictEqual(await ship(from, second, { how: "pull" }), { kind: "pull", number: 42 });
	assert.deepEqual([pushes(), pulls().length], [count, 1]);
});

for (const [what, more] of [
	["the commit itself", false],
	["a commit on top of it", true],
] as const)
	it(`does not push over a person who published ${what} and took it back before GitHub showed it`, async () => {
		hook(join(remote, "hooks", "post-receive"), `echo push >> '${join(base, "pushes")}'`);
		const from = await worktree();
		const first = save(from.path, "ferns.txt", "shade\n");
		assert.partialDeepStrictEqual(await ship(from, first, { how: "pull" }), { kind: "pull", number: 42 });
		const second = save(from.path, "ferns.txt", "more shade\n");
		git(other, "fetch", "--quiet", from.path, second);
		git(other, "switch", "--quiet", "--detach", second);
		if (more) save(other, "moss.txt", "rain\n");
		git(other, "push", "--quiet", "origin", `HEAD:${from.branch}`);
		showsOnly(first);
		const stale = new RegExp(`GitHub shows the pull request #42 into main at ${first}`);
		await refusedPull(from, second, stale);
		await refusedPull(from, second, stale);

		git(other, "push", "--quiet", "--force", "origin", `${first}:${from.branch}`);
		rmSync(`${process.env.FAKE_GH}.shows`);
		const count = pushes();
		await refusedPull(from, second, /Pi did not push again/);
		assert.deepEqual([pushes(), pulls().length], [count, 1]);
		assert.equal(count, 3, "the first is Pi's, the others are the person's");
		assert.equal(git(remote, "rev-parse", from.branch), first);

		git(other, "push", "--quiet", "origin", `HEAD:${from.branch}`);
		assert.partialDeepStrictEqual(await ship(from, second, { how: "pull" }), { kind: "pull", number: 42 });
	});

it("pushes no work of a worktree that is on no known branch, and still finds what was shipped", async () => {
	const from = await worktree();
	const first = save(from.path, "ferns.txt", "shade\n");
	git(from.path, "checkout", "--quiet", "--detach");
	await refusedPull(from, first, /not known to be on a branch, so Pi pushed nothing/);
	assert.equal(git(remote, "branch", "--list", from.branch), "");
	git(from.path, "switch", "--quiet", from.branch);
	assert.partialDeepStrictEqual(await ship(from, first, { how: "pull" }), { kind: "pull", number: 42 });
	git(from.path, "checkout", "--quiet", "--detach");
	assert.partialDeepStrictEqual(await ship(from, first, { how: "pull" }), { kind: "pull", number: 42 });
	const second = save(from.path, "ferns.txt", "more shade\n");
	await refusedPull(from, second, /It is on no known branch now/);

	// Git can't say which branch it is.
	git(from.path, "switch", "--quiet", "-C", from.branch);
	const whole = host;
	const env = new Proxy(whole.env, {
		get: (target, name) => {
			const member = Reflect.get(target, name, target);
			if (typeof member !== "function") return member;
			return (...args: unknown[]) =>
				name === "exec" && String(args[0]).includes("--show-current")
					? member.call(target, ["git", "no-such-command"], ...args.slice(1))
					: member.apply(target, args);
		},
	});
	host = { ...whole, env };
	await refusedPull(from, second, /It is on no known branch now/);
	host = whole;
	assert.equal(git(remote, "rev-parse", from.branch), first);
	assert.equal(pulls().length, 1);
	assert.partialDeepStrictEqual(await ship(from, second, { how: "pull" }), { kind: "pull", number: 42 });
});

it("keeps no sign-in of a remote's address in what it notes", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	git(repo, "remote", "set-url", "origin", "https://ann:s3cret@github.com/acme/plants.git");
	await lost(from, commit, "pr,create");
	const noted = git(repo, "config", "--local", "--get-regexp", "^pi-ship");
	assert.match(noted, /"repository":"https:\/\/github.com\/acme\/plants"/);
	assert.doesNotMatch(noted, /s3cret|ann/);
});

it("makes one worktree for one id, and none beside what an earlier call left unfinished", async () => {
	const w = await world();
	try {
		const args = { location: w.at(w.repo), id: "ticket-1" };
		const once = () => w.held((thing, ctx) => thing.createOnce(args, ctx));
		const [one, two] = await Promise.all([once(), once()]);
		assert.equal(one.worktree.id, "ticket-1");
		assert.deepEqual(two.worktree, one.worktree);
		const listed = () => w.gitIn(w.repo, "worktree", "list").split("\n").length;
		assert.equal(listed(), 2);
		const left = { ...args, id: "ticket-2" };
		const home = {
			env: new NodeExecutionEnv({ cwd: w.repo }),
			home: one.worktree.path.split("/.pi/")[0],
			platform: "posix",
		};
		await createWorktree(home as unknown as typeof host, { repoPath: w.repo, id: left.id }, context);
		await assert.rejects(
			w.held((thing, ctx) => thing.createOnce(left, ctx)),
			/an earlier start left an unfinished worktree/,
		);
		assert.equal(listed(), 3);
	} finally {
		await w.close();
	}
});

it("says why a way to ship can't work, and pushes nothing then", async () => {
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	const refusal = async (how: ShipWork["how"]) => {
		const result = await ship(from, commit, { how });
		return result.kind === "refused" && [result.reason, result.said];
	};
	assert.deepEqual(await shipWays(host, repo, context), { merge: null, pull: null });

	writeFileSync(process.env.FAKE_GH!, "null");
	assert.deepEqual(await shipWays(host, repo, context), { merge: null, pull: "no-github" });
	assert.deepEqual(await refusal("pull"), ["no-github", "To get started with GitHub CLI, please run:  gh auth login"]);

	const bin = join(base, "only-git");
	mkdirSync(bin);
	const real = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
	hook(join(bin, "git"), `[ "$1" = version ] && echo 'git version 2.34.1' && exit\nexec '${real}' "$@"`);
	const path = process.env.PATH;
	process.env.PATH = `${bin}${delimiter}${path}`;
	assert.deepEqual(await refusal("merge"), ["old-git", "git version 2.34.1"]);
	assert.equal((await shipWays(host, repo, context)).merge, "old-git");
	process.env.PATH = bin;
	assert.equal((await shipWays(host, repo, context)).pull, "no-github");
	assert.deepEqual(await refusal("pull"), ["no-github", "gh can't be started."]);
	process.env.PATH = path;

	assert.equal(git(remote, "branch", "--format=%(refname:short)"), "main");
	git(repo, "remote", "remove", "origin");
	assert.deepEqual(await shipWays(host, repo, context), { merge: null, pull: "no-remote" });
	assert.equal(((await refusal("pull")) || [])[0], "no-remote");
	assert.deepEqual(await shipWays(host, base, context), { merge: "failed", pull: "failed" });
});

it("finds what landed in files a worktree changes too, not what it has already, also without a remote", async () => {
	const from = await worktree();
	const { path } = from;
	const asked = (told?: { commit: string; files?: string[] }) =>
		baseNews(
			new Map([["desk" as MachineId, [{ record: { ...from, id: "w" }, ...(told === undefined ? {} : { told }) }]]]),
			async () => host,
			(what, error) => assert.fail(`${what}: ${error}`),
			context,
		);
	const push = (file: string, text: string) => {
		const landed = save(other, file, text);
		git(other, "push", "--quiet", "--force", "origin", "main");
		return landed;
	};
	save(path, "care.txt", "water\nsun\nsand\n");
	writeFileSync(join(path, "ferns.txt"), "shade\n");
	// Without a commit of its own before it, the same change in the same second would be the very same commit.
	push("soil.txt", "loam\n");
	push("care.txt", "water\nsun\nsand\n");
	assert.deepEqual(await asked(), [], "the same change is there already");

	const first = push("ferns.txt", "sun\n");
	const [news] = await asked();
	assert.deepEqual([news?.base, news?.commit, news?.fresh], ["main", first, ["ferns.txt"]]);
	assert.deepEqual(await asked({ commit: first, files: ["ferns.txt"] }), []);
	assert.deepEqual((await asked({ commit: first, files: [] }))[0]?.fresh, ["ferns.txt"], "taken up since");

	const second = push("pests.txt", "aphids\n");
	writeFileSync(join(path, "pests.txt"), "mites\n");
	const [after] = await asked({ commit: first });
	assert.deepEqual(
		[after?.fresh, after?.files.sort()],
		[["pests.txt"], ["care.txt", "ferns.txt", "pests.txt", "soil.txt"]],
	);
	rmSync(join(path, "pests.txt"));
	assert.deepEqual(await asked({ commit: second, files: after!.files }), [], "all up to a conflict stays told");
	git(other, "reset", "--quiet", "--hard", "HEAD~1");

	git(other, "reset", "--quiet", "--hard", "HEAD~1");
	const rewritten = push("ferns.txt", "mist\n");
	assert.equal((await asked({ commit: first, files: ["ferns.txt"] }))[0]?.commit, rewritten);

	git(repo, "remote", "remove", "origin");
	assert.deepEqual(await asked(), [], "the local base has none of it");
	const local = save(repo, "ferns.txt", "moss\n");
	assert.equal((await asked())[0]?.commit, local);
});

it("finds the news of a healthy base beside a missing branch, a remote and a machine out of reach", async () => {
	const from = await worktree();
	save(from.path, "care.txt", "water\nsun\nsand\n");
	const landed = save(other, "care.txt", "water more\nsun\nsoil\n");
	git(other, "push", "--quiet");
	const lost = ids.folder(join(base, "lost"));
	git(base, "clone", "--quiet", repo, lost);
	git(lost, "remote", "set-url", "origin", join(base, "nowhere.git"));
	const [desk, laptop] = ["desk" as MachineId, "laptop" as MachineId];
	const failures: string[] = [];
	const news = await baseNews(
		new Map([
			[laptop, [{ record: { ...from, id: "asleep" } }]],
			[
				desk,
				[
					{ record: { ...from, id: "missing" }, base: "gone" },
					{ record: { ...from, id: "lost", repoRoot: lost, path: lost } },
					{ record: { ...from, id: "healthy" } },
				],
			],
		]),
		async (machine) => {
			if (machine === laptop) throw new Error("asleep");
			return host;
		},
		(what) => void failures.push(what),
		context,
	);
	assert.deepEqual(
		news.map(({ worktreeId, commit }) => [worktreeId, commit]),
		[["healthy", landed]],
	);
	assert.deepEqual(failures.sort(), [
		`the base by default of ${lost}`,
		`the base gone of ${from.repoRoot}`,
		`the machine ${laptop}`,
	]);
});

it("ships and takes back through a project's worktrees", async () => {
	const w = await world();
	try {
		const { worktree } = await w.create();
		const commit = save(worktree.path, "ferns.txt", "shade\n");
		const location = w.at(w.repo);
		assert.equal((await w.held((thing, ctx) => thing.canShip({ location }, ctx))).merge, null);
		const work = { worktreeId: worktree.id, commit, how: "merge", ticket: "t1", title: "Ferns", body: "" } as const;
		const shipped = await w.held((thing, ctx) => thing.ship(work, ctx));
		assert.equal(shipped.kind, "merged", JSON.stringify(shipped));
		const landed = (shipped as { commit: string }).commit;
		assert.equal(w.gitIn(w.remote, "rev-parse", "main"), landed);
		const back = await w.held((thing, ctx) =>
			thing.revert({ location, base: "main", commit: landed, title: "Take back ferns" }, ctx),
		);
		assert.equal(back.kind, "reverted", JSON.stringify(back));
	} finally {
		await w.close();
	}
});
