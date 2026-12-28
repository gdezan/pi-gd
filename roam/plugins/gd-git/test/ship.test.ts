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
import { checkMerge, revertWork, shipWays, shipWork } from "../worktrees/ship.ts";
import { baseNews } from "../worktrees/upstream.ts";
import { GH } from "./fake-gh.ts";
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
		{ worktreeId: "w", commit, how: "merge", ticket: "t1", title: "feat: ferns", body: "Ferns like shade.", ...more },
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

it("merges locally without a remote, bringing a clean checkout along and leaving one with changes alone", async () => {
	git(repo, "remote", "remove", "origin");
	const from = await worktree();
	const commit = save(from.path, "ferns.txt", "shade\n");
	const head = git(repo, "rev-parse", "HEAD");

	writeFileSync(join(repo, "care.txt"), "being edited\n");
	const refused = await ship(from, commit);
	assert.equal(refused.kind === "refused" && refused.reason, "base-in-use", JSON.stringify(refused));
	assert.deepEqual([git(repo, "rev-parse", "main"), git(repo, "status", "--short")], [head, "M care.txt"]);
	git(repo, "restore", ".");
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
	assert.deepEqual(await ship(from, second, { how: "pull" }), {
		...pull,
		number: 43,
		url: pull.url.replace("42", "43"),
	});
	assert.equal(pulls()[1]!.head, "renamed");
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
