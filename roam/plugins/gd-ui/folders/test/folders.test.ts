// Project folders on a real server with real git: This device holds the project, the desk (this computer again, with a
// home of its own) is the second machine, and fake-ssh.mjs serves the remotes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { after, before, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SelectionList,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, NodeExecutionEnv, Things, thingIdFor } from "@earendil-works/pi-roam/v1/server";
import { type MachineHost, reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import {
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { DESK_OFF, Desk } from "../../../../test/desk/contract.ts";
import { type Clone, FoldersKind, ProjectFolderThings } from "../contract.ts";
import { unwritable } from "../machine.ts";

const PLUGIN = join(import.meta.dirname, "..", "..");
const DESK_PLUGIN = join(PLUGIN, "..", "..", "test", "desk");
const FAKE_SSH = join(import.meta.dirname, "fake-ssh.mjs");

let t: TestServer;
let me: Awaited<ReturnType<typeof owner>>;
let root: string;
let home: string;
let remotes: string;
let device: MachineId;
let desk: MachineId;

const slashed = (path: string) => path.replaceAll("\\", "/");
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();

before(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), "gd-folders-")));
	home = join(root, "home");
	remotes = join(root, "remotes");
	await mkdir(home);
	await mkdir(remotes);
	// The desk's home is this one, and git reads no configuration of the person running the test.
	await writeFile(
		join(home, ".gitconfig"),
		[
			"[user]\nname = t\nemail = t@t",
			"[init]\ndefaultBranch = main",
			// These HTTPS URLs reach the fake ssh too (git may only use https and ssh), under hosts no `ssh -G` is run for.
			'[url "ssh://git@codeberg.org/stall/"]\ninsteadOf = https://github.com/stall/',
			'[url "ssh://git@codeberg.org/down/"]\ninsteadOf = https://github.com/down/',
			'[url "ssh://git@codeberg.org/lost/"]\ninsteadOf = https://github.com/lost/',
			'[url "ssh://git@bitbucket.org/refuse/"]\ninsteadOf = https://gitlab.com/refuse/',
			'[url "ssh://git@bitbucket.org/refuse/"]\ninsteadOf = https://github.com/private/',
		].join("\n"),
	);
	Object.assign(process.env, {
		HOME: home,
		USERPROFILE: home,
		GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_SSH_COMMAND: `"${slashed(process.execPath)}" "${slashed(FAKE_SSH)}"`,
		GIT_SSH_VARIANT: "ssh",
		FAKE_SSH_ROOT: remotes,
	});
	t = await testServer({ plugins: [PLUGIN, DESK_PLUGIN, TEST_MODEL_PROVIDER] }, context);
	me = await owner(t, context);
	({ device, desk } = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const by = { kind: "person", person: me.person } as const;
		const { thing } = await makeThing(things, Desk, { workspace: pi, name: "desk", input: {}, by }, ctx);
		const devices = await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" });
		const [row] = (await until(devices.list, ({ rows }) => rows.length > 0, within("this device", ctx)))!.rows;
		return { device: row!.thing as MachineId, desk: thing as MachineId };
	}, context));
});

after(async () => {
	await t?.close(context);
	await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** A bare repository `name` among the remotes, with one commit that ignores `.env*`, `*.bin` and `node_modules`. */
async function remote(name: string, extra?: Buffer) {
	const work = join(root, "work", name);
	await mkdir(work, { recursive: true });
	git(work, "init", "-q");
	await writeFile(join(work, ".gitignore"), ".env*\n*.bin\nnode_modules/\n");
	await writeFile(join(work, "app.ts"), "one\n");
	if (extra !== undefined) await writeFile(join(work, "assets"), extra);
	git(work, "add", ".");
	git(work, "commit", "-qm", "First");
	git(root, "clone", "-q", "--bare", work, join(remotes, `${name}.git`));
}

/** A clone of remote `name` at `folder`, its origin written as `url`. */
async function checkout(name: string, folder: string, url: string) {
	await mkdir(dirname(folder), { recursive: true });
	git(root, "clone", "-q", join(remotes, `${name}.git`), folder);
	git(folder, "remote", "set-url", "origin", url);
	return realpath(folder);
}

/** A project in `folder`, on This device unless on `machine`, once the server made its folders thing. */
function project(name: string, folder: string, machine?: MachineId) {
	return t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const by = { kind: "person", person: me.person } as const;
		const input = { folder: ids.folder(folder), ...(machine && { machine }), private: true };
		const { workspace } = await makeWorkspace(things, Project, { workspace: pi, name, input, by }, ctx);
		const list = await ctx.get(ThingsList, { workspace, kind: FoldersKind.name, from: "here" });
		await until(list.list, ({ rows }) => rows.length > 0, within("the folders thing", ctx));
		return { workspace, thing: thingIdFor(pi, FoldersKind, workspace) };
	}, context);
}
type Made = Awaited<ReturnType<typeof project>>;

async function folders(made: Made, ctx: Ctx<PiRoamPrincipal>) {
	const ref = await ctx.get(FoldersKind.contract, { workspace: made.workspace, thing: made.thing });
	const edit = withTicks(ref, "edit");
	assert.ok(edit !== undefined);
	await until(edit.clones, () => true, ctx);
	return edit;
}
type Folders = Awaited<ReturnType<typeof folders>>;

const asOwner = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	(await t.client(me, context)).root(run, context);

const ended = async (edit: Folders, id: string, ctx: Ctx<PiRoamPrincipal>): Promise<Clone> => {
	const done = (clones: readonly Clone[]) =>
		clones.some((each) => each.id === id && !["running", "cancelling"].includes(each.state));
	const clones = await until(edit.clones, done, within(`clone ${id} ends`, ctx));
	return clones!.find((each) => each.id === id)!;
};

/** The temporary folders a clone into `parent` left. */
const leftovers = (parent: string) =>
	existsSync(parent) ? readdirSync(parent).filter((name) => name.includes(".pi-")) : [];

it("finds a copy on another machine by its remote, adds it, and doesn't offer it once taken off", async () => {
	await remote("owner/found");
	await remote("other/found");
	const source = await checkout("owner/found", join(root, "device", "found"), "git@github.com:owner/found.git");
	const copy = await checkout("owner/found", join(home, "code", "found"), "https://github.com/Owner/Found.git");
	await checkout("other/found", join(home, "other", "found"), "git@github.com:other/found.git");
	writeFileSync(join(copy, "app.ts"), "changed\n");
	const made = await project("found", source);
	const at = { machine: desk, folder: ids.folder(copy) };

	await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		const first = await edit.find({ machine: desk }, ctx);
		assert.deepEqual(first, {
			found: [{ ...at, repository: "github.com/owner/found", branch: "main" }],
			partial: false,
			remote: true,
		});
		// A folder picked to work in joins the list only when it is the project's repository.
		const stranger = { machine: desk, folder: join(home, "other", "found") };
		await edit.add({ ...stranger, ifSame: true }, ctx);
		assert.deepEqual(edit.folders.value, []);

		const added = await edit.add({ machine: desk, folder: "~/code/found" }, ctx);
		assert.deepEqual(added, first.found[0]);
		await edit.add({ ...at, ifSame: true }, ctx);
		assert.deepEqual(edit.folders.value, [added]);
		assert.deepEqual((await edit.find({ machine: desk }, ctx)).found, []);
		const own = { machine: device, folder: ids.folder(source) };
		assert.deepEqual(await edit.look({ places: [own, at] }, ctx), [
			{ ...own, reached: true, exists: true, repository: "github.com/owner/found", branch: "main", changed: 0 },
			{ ...at, reached: true, exists: true, repository: "github.com/owner/found", branch: "main", changed: 1 },
		]);

		await assert.rejects(edit.remove({ machine: device, folder: source }, ctx), /project's own folder/);
		await edit.remove(at, ctx);
		assert.deepEqual([edit.folders.value, edit.removed.value], [[], [at]]);
		assert.ok(existsSync(copy), "taking a folder off the list deletes nothing");
		assert.deepEqual((await edit.find({ machine: desk, again: true }, ctx)).found, []);
		await edit.add(at, ctx);
		assert.deepEqual([edit.folders.value.length, edit.removed.value], [1, []]);
	});

	// Someone removes the thing: the project gets it back, empty.
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		await things.remove({ thing: made.thing }, ctx);
		const list = await ctx.get(ThingsList, { workspace: made.workspace, kind: FoldersKind.name, from: "here" });
		await until(list.list, ({ rows }) => rows.length > 0, within("the thing again", ctx));
	}, context);
	await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		assert.deepEqual([edit.folders.value, edit.removed.value], [[], []]);
	});

	// The default is listed while its machine is off, so that another can take its place.
	const away = await checkout("owner/found", join(home, "away", "found"), "git@github.com:owner/found.git");
	const off = await project("away", away, desk);
	process.env[DESK_OFF] = "1";
	await t.host.root((ctx) => reconnectMachine(desk, ctx), context);
	const own = { machine: desk, folder: ids.folder(away) };
	await asOwner(async (ctx) => {
		const edit = await folders(off, ctx);
		const kept = { ...own, repository: "", branch: "" };
		assert.deepEqual(await edit.add(own, ctx), kept);
		assert.deepEqual(edit.folders.value, [kept]);
		await assert.rejects(edit.remove(own, ctx), /project's own folder/);
		delete process.env[DESK_OFF];
		await edit.look({ places: [own] }, ctx);
		assert.deepEqual(edit.folders.value, [{ ...own, repository: "github.com/owner/found", branch: "main" }]);
	});
});

it("gives a project in a subfolder the same subfolder of a copy, with its ignored files there", async () => {
	const work = join(root, "work", "owner", "mono");
	await mkdir(join(work, "web"), { recursive: true });
	git(work, "init", "-q");
	await writeFile(join(work, ".gitignore"), ".env\n");
	await writeFile(join(work, "web", "app.ts"), "one\n");
	git(work, "add", ".");
	git(work, "commit", "-qm", "First");
	git(root, "clone", "-q", "--bare", work, join(remotes, "owner", "mono.git"));
	const source = await checkout("owner/mono", join(root, "device", "mono"), "git@github.com:owner/mono.git");
	await writeFile(join(source, "web", ".env"), "A=1");
	const copy = await checkout("owner/mono", join(home, "code", "mono"), "git@github.com:owner/mono.git");
	const made = await project("mono", join(source, "web"));
	const from = { machine: device, folder: ids.folder(join(source, "web")) };
	await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		assert.deepEqual(
			(await edit.find({ machine: desk, again: true }, ctx)).found.map((each) => each.folder),
			[join(copy, "web")],
		);
		// The check speaks of the same folder, whether it is given or the checkout's root.
		for (const given of [copy, join(copy, "web")]) {
			const checked = await edit.check({ from, machine: desk, path: given }, ctx);
			assert.deepEqual([checked.is, checked.folder, checked.saved], ["repository", join(copy, "web"), false]);
		}
		assert.deepEqual(
			(await edit.ignored({ from }, ctx)).files.map((each) => each.path),
			[".env"],
		);
		const path = join(home, "mono-clone");
		const { id } = await edit.clone({ from, machine: desk, path, files: [".env"], asked: null }, ctx);
		const clone = await ended(edit, id, ctx);
		assert.deepEqual([clone.state, clone.saved, clone.failed], ["done", join(path, "web"), []]);
		assert.equal(readFileSync(join(path, "web", ".env"), "utf8"), "A=1");
		assert.deepEqual(
			edit.folders.value.map((each) => each.folder),
			[join(path, "web")],
		);

		// The branch loses the subfolder: the files still go to their own place, and the clone's root is listed.
		git(work, "rm", "-qr", "web");
		await writeFile(join(work, "app.ts"), "two\n");
		git(work, "add", ".");
		git(work, "commit", "-qm", "Flat");
		git(work, "push", "-qf", join(remotes, "owner", "mono.git"), "HEAD");
		const flat = join(home, "mono-flat");
		const again = await edit.clone({ from, machine: desk, path: flat, files: [".env"], asked: null }, ctx);
		const lacking = await ended(edit, again.id, ctx);
		assert.deepEqual([lacking.state, lacking.saved, lacking.failed], ["done", flat, []]);
		assert.equal(readFileSync(join(flat, "web", ".env"), "utf8"), "A=1");
		assert.ok(!existsSync(join(flat, ".env")));
		const bare = await checkout("owner/mono", join(home, "mono-bare"), "git@github.com:owner/mono.git");
		const root = await edit.check({ from, machine: desk, path: bare }, ctx);
		assert.deepEqual([root.is, root.folder], ["repository", bare], "a checkout without the subfolder: its root");
	});
});

it("clones to another machine with the ignored files byte for byte, and another client sees it go", async () => {
	await remote("slow/big", randomBytes(2_000_000));
	const source = await checkout("slow/big", join(root, "device", "big"), "git@github.com:slow/big.git");
	const secret = Buffer.from("KEY=value\n");
	const binary = Buffer.from([0xef, 0xbb, 0xbf, 0x00, 0xff, 0x0a, 0x41]);
	await writeFile(join(source, ".env"), secret);
	await writeFile(join(source, "data.bin"), binary);
	await writeFile(join(source, "huge.bin"), Buffer.alloc(1024 * 1024 + 1));
	await mkdir(join(source, "node_modules"));
	await writeFile(join(source, "node_modules", "dep.bin"), "x");
	// A folder not committed yet: its ignored file is listed, what it ignores whole still isn't.
	await mkdir(join(source, "apps", "web", "node_modules"), { recursive: true });
	await writeFile(join(source, "apps", "web", "page.ts"), "new\n");
	await writeFile(join(source, "apps", "web", ".env.local"), "PORT=1\n");
	await writeFile(join(source, "apps", "web", "node_modules", "dep.bin"), "x");
	const made = await project("big", source);
	const from = { machine: device, folder: ids.folder(source) };
	const target = join(home, "work", "deep", "big");
	// Another project keeps its folders on the desk in one place: that is where the plan puts this one.
	const neighbour = await project("neighbour", source);
	await asOwner(async (ctx) => {
		const edit = await folders(neighbour, ctx);
		for (const name of ["one", "two"]) {
			await mkdir(join(home, "projects", name), { recursive: true });
			await edit.add({ machine: desk, folder: join(home, "projects", name) }, ctx);
		}
	});

	// The starter leaves at once: the clone goes on without them.
	const id = await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		assert.deepEqual(await edit.ignored({ from }, ctx), {
			files: [
				{ path: ".env", size: secret.length },
				{ path: "apps/web/.env.local", size: 7 },
				{ path: "data.bin", size: binary.length },
				{ path: "huge.bin", size: 1024 * 1024 + 1 },
			],
			truncated: false,
		});
		const planned = await edit.plan({ from, machine: desk }, ctx);
		assert.deepEqual(
			[planned.repository, planned.ssh, planned.https, planned.protocol],
			["slow/big", "git@github.com:slow/big.git", "https://github.com/slow/big.git", "ssh"],
		);
		assert.equal(planned.path, join(home, "projects", "big"));
		assert.equal((await edit.check({ from, machine: desk, path: target }, ctx)).is, "new");
		const files = [".env", "apps/web/.env.local", "data.bin", "huge.bin"];
		const started = await edit.clone({ from, machine: desk, path: target, files, asked: null }, ctx);
		await assert.rejects(
			edit.clone({ from, machine: desk, path: target, files: [], asked: null }, ctx),
			/already in progress/,
		);
		assert.equal((await edit.check({ from, machine: desk, path: target }, ctx)).is, "cloning");
		return started.id;
	});

	await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		const seen = new Set<string>();
		const done = await until(
			edit.clones,
			(clones) => {
				const [clone] = clones;
				if (clone?.stage === "receiving") seen.add(`${clone.percent}% ${clone.detail}`);
				return clone?.state === "done";
			},
			within("the clone", ctx),
		);
		assert.ok(seen.size > 3, `progress seen: ${[...seen].join("; ")}`);
		const [clone] = done!;
		assert.deepEqual(
			[clone!.id, clone!.saved, clone!.copied, clone!.total, clone!.failed, clone!.fellBack],
			[id, target, 3, 4, [{ path: "huge.bin", problem: "Too large to copy." }], false],
		);
		assert.deepEqual(readFileSync(join(target, ".env")), secret);
		assert.deepEqual(readFileSync(join(target, "data.bin")), binary);
		assert.equal(readFileSync(join(target, "apps", "web", ".env.local"), "utf8"), "PORT=1\n");
		assert.ok(!existsSync(join(target, "huge.bin")) && !existsSync(join(target, "node_modules")));
		assert.deepEqual(leftovers(dirname(target)), []);
		assert.deepEqual(
			edit.folders.value.map((each) => [each.machine, each.folder, each.repository]),
			[[desk, target, "github.com/slow/big"]],
		);
		const checked = await edit.check({ from, machine: desk, path: target }, ctx);
		assert.deepEqual([checked.is, checked.branch, checked.saved], ["repository", "main", true]);
		const taken = await edit.check({ from, machine: desk, path: dirname(target) }, ctx);
		assert.deepEqual([taken.is, taken.free], ["taken", `${dirname(target)}-2`]);
		await assert.rejects(
			edit.clone({ from, machine: desk, path: target, files: [], asked: null }, ctx),
			/already exists and is not empty/,
		);

		// Only the failed file again, now that it fits.
		writeFileSync(join(source, "huge.bin"), "small");
		const again = await edit.rerun({ id }, ctx);
		// A run for the failed files alone keeps the folder usable.
		await edit.add({ machine: desk, folder: target }, ctx);
		// Nobody asked to keep it and nothing failed: it goes by itself after 30 s.
		const after = await ended(edit, again.id, ctx);
		assert.deepEqual([after.state, after.copied, after.total, after.failed], ["done", 1, 1, []]);
		assert.equal(readFileSync(join(target, "huge.bin"), "utf8"), "small");
		await until(edit.clones, (clones) => clones.length === 0, within("the done clone goes", ctx));
	});
});

it("clones over HTTPS when SSH can't reach the host, also into an empty folder", async () => {
	for (const owner of ["down", "lost"]) {
		await remote(`${owner}/away`);
		const url = `git@github.com:${owner}/away.git`;
		const source = await checkout(`${owner}/away`, join(root, "device", owner), url);
		const made = await project(owner, source);
		const from = { machine: device, folder: ids.folder(source) };
		const path = join(home, "empty", owner);
		await mkdir(path, { recursive: true });
		await asOwner(async (ctx) => {
			const edit = await folders(made, ctx);
			const { id } = await edit.clone({ from, machine: desk, path, files: [], asked: null }, ctx);
			const clone = await ended(edit, id, ctx);
			assert.deepEqual([clone.state, clone.problem, clone.fellBack, clone.protocol], ["done", "", true, "https"]);
			assert.ok(existsSync(join(path, "app.ts")));
		});
	}
});

it("ends an ssh that says nothing and clones over HTTPS instead", async () => {
	await remote("stall/quiet");
	const source = await checkout("stall/quiet", join(root, "device", "quiet"), "git@github.com:stall/quiet.git");
	const made = await project("quiet", source);
	const from = { machine: device, folder: ids.folder(source) };
	await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		const started = Date.now();
		const path = join(home, "quiet");
		const { id } = await edit.clone({ from, machine: desk, path, files: [], asked: null }, ctx);
		const clone = await ended(edit, id, ctx);
		assert.deepEqual([clone.state, clone.problem, clone.fellBack, clone.protocol], ["done", "", true, "https"]);
		assert.ok(Date.now() - started >= 20_000);
		assert.equal(readFileSync(join(path, "app.ts"), "utf8").trim(), "one");
	});
});

it("keeps git's words of a failure without a login, leaves nothing, retries, and cancels", async () => {
	await remote("refuse/locked");
	const url = "https://someone:secret@gitlab.com/refuse/locked.git";
	const source = await checkout("refuse/locked", join(root, "device", "locked"), url);
	const made = await project("locked", source);
	const from = { machine: device, folder: ids.folder(source) };
	const parent = join(home, "new-parent");
	const path = join(parent, "locked");
	await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		const { id } = await edit.clone({ from, machine: desk, path, files: [], asked: null }, ctx);
		const failed = await ended(edit, id, ctx);
		assert.equal(failed.state, "failed");
		assert.match(failed.problem, /Permission denied \(publickey\)\.\nfatal: Could not read from remote repository/);
		assert.doesNotMatch(JSON.stringify(edit.clones.value), /secret|someone/);
		assert.ok(!existsSync(parent), "the folders made for it are gone too");
		assert.deepEqual(edit.folders.value, []);

		writeFileSync(join(remotes, "let-in"), "");
		const again = await edit.rerun({ id }, ctx);
		assert.equal((await ended(edit, again.id, ctx)).state, "done");
		rmSync(join(remotes, "let-in"));
		assert.doesNotMatch(readFileSync(join(path, ".git", "config"), "utf8"), /secret|someone/);
		assert.deepEqual(
			edit.clones.value.map((each) => each.id),
			[again.id],
		);
		await edit.dismiss({ id: again.id }, ctx);
		assert.deepEqual(edit.clones.value, []);
	});

	// A refused GitHub login over HTTPS goes on over SSH.
	await remote("private/key");
	const keyed = await checkout("private/key", join(root, "device", "key"), "https://github.com/private/key.git");
	const keyedProject = await project("key", keyed);
	await asOwner(async (ctx) => {
		const edit = await folders(keyedProject, ctx);
		const from = { machine: device, folder: ids.folder(keyed) };
		const { id } = await edit.clone({ from, machine: desk, path: join(home, "key"), files: [], asked: null }, ctx);
		const clone = await ended(edit, id, ctx);
		assert.deepEqual([clone.state, clone.problem, clone.fellBack, clone.protocol], ["done", "", true, "ssh"]);
	});

	await remote("slow/slow", randomBytes(2_000_000));
	const slow = await checkout("slow/slow", join(root, "device", "slow"), "git@github.com:slow/slow.git");
	const other = await project("slow", slow);
	const target = join(home, "cancelled", "slow");
	await asOwner(async (ctx) => {
		const edit = await folders(other, ctx);
		const source = { machine: device, folder: ids.folder(slow) };
		// An empty destination, which could be added as any folder.
		await mkdir(target, { recursive: true });
		const { id } = await edit.clone({ from: source, machine: desk, path: target, files: [], asked: null }, ctx);
		await until(edit.clones, ([clone]) => clone?.stage === "receiving", within("receiving", ctx));
		const [temporary] = leftovers(dirname(target));
		for (const reserved of [target, `${target}${sep}`, join(dirname(target), temporary!)]) {
			await assert.rejects(edit.add({ machine: desk, folder: reserved }, ctx), /still being cloned/);
			const checked = await edit.check({ from: source, machine: desk, path: reserved }, ctx);
			assert.equal(checked.is, "cloning");
		}
		await assert.rejects(edit.dismiss({ id }, ctx), /cancel it first/);
		await edit.cancel({ id }, ctx);
		assert.equal((await ended(edit, id, ctx)).state, "cancelled");
		// The destination was there before, so it stays; nothing the clone made does.
		assert.deepEqual(readdirSync(dirname(target)), ["slow"]);
		assert.deepEqual(readdirSync(target), []);
		assert.deepEqual(edit.folders.value, []);
		await edit.dismiss({ id }, ctx);
	});
});

it("goes on with a clone after Pi restarts", async () => {
	await remote("slow/again", randomBytes(2_000_000));
	const source = await checkout("slow/again", join(root, "device", "again"), "git@github.com:slow/again.git");
	const made = await project("again", source);
	const from = { machine: device, folder: ids.folder(source) };
	const path = join(home, "restarted", "again");
	const id = await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		const started = await edit.clone({ from, machine: desk, path, files: [], asked: null }, ctx);
		await until(edit.clones, ([clone]) => clone?.stage === "receiving", within("receiving", ctx));
		return started.id;
	});
	t = await t.restart(context);
	assert.ok(!existsSync(path));
	writeFileSync(join(remotes, "fast"), "");
	await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		assert.equal((await ended(edit, id, ctx)).state, "done");
		assert.deepEqual(
			edit.folders.value.map((each) => each.folder),
			[path],
		);
		assert.deepEqual(leftovers(dirname(path)), []);
	});
	rmSync(join(remotes, "fast"));
});

it("lets a Viewer read the list and change nothing", async () => {
	await remote("owner/seen");
	const source = await checkout("owner/seen", join(root, "device", "seen"), "git@github.com:owner/seen.git");
	const made = await project("seen", source);
	// The page finds every project's clones from Pi, by this selection.
	await asOwner(async (ctx) => {
		const params = { screen: "test", selection: ProjectFolderThings.name, workspace: PI_WORKSPACE };
		const { list } = await ctx.get(SelectionList, params);
		const listed = await until(list, ({ rows }) => rows.some((row) => row.row === made.thing), within("listed", ctx));
		assert.equal(listed!.rows.find((row) => row.row === made.thing)?.parent, made.workspace);
	});
	const viewer = await person(t, { name: "Vi", in: [made.workspace], role: "viewer" }, context);
	await (await t.client(viewer, context)).root(async (ctx) => {
		const ref = await ctx.get(FoldersKind.contract, { workspace: made.workspace, thing: made.thing });
		await until(withTicks(ref, "read")!.folders, () => true, ctx);
		assert.equal(withTicks(ref, "edit"), undefined);
		const forced = ref as unknown as Folders;
		for (const call of [
			() => forced.add({ machine: device, folder: source }, ctx),
			() => forced.remove({ machine: device, folder: source }, ctx),
			() =>
				forced.clone(
					{
						from: { machine: device, folder: ids.folder(source) },
						machine: desk,
						path: join(home, "seen"),
						files: [],
						asked: null,
					},
					ctx,
				),
		])
			await assert.rejects(async () => call());
	}, context);
	assert.ok(!existsSync(join(home, "seen")));
});

it("refuses a path, a file and a URL that aren't safe", async () => {
	await remote("owner/safe");
	const source = await checkout("owner/safe", join(root, "device", "safe"), "git@github.com:owner/safe.git");
	await writeFile(join(source, ".env"), "A=1");
	writeFileSync(join(root, "device", "outside"), "not the project's");
	const made = await project("safe", source);
	const from = { machine: device, folder: ids.folder(source) };
	await asOwner(async (ctx) => {
		const edit = await folders(made, ctx);
		const clone = (path: string, files: string[]) =>
			edit.clone({ from, machine: desk, path, files, asked: null }, ctx);
		for (const file of ["../outside", "app.ts", ".git/config"])
			await assert.rejects(clone(join(home, "safe"), [file]), /not an ignored file/);
		await assert.rejects(clone("relative/path", []), /full path/);
		await assert.rejects(clone(join(source, "app.ts"), []), /not a directory/);
		const marker = join(root, "ran");
		for (const url of [`ext::sh -c "touch ${slashed(marker)}"`, `file://${slashed(remotes)}/owner/safe.git`]) {
			git(source, "remote", "set-url", "origin", url);
			await assert.rejects(edit.plan({ from, machine: desk }, ctx), /remote/);
			await assert.rejects(clone(join(home, "safe"), []), /remote/);
		}
		assert.ok(!existsSync(marker) && !existsSync(join(home, "safe")));
	});
});

it("writes no file into Git's own folder, through a link either, or under a name Windows reads as another", async () => {
	const clone = join(root, "guarded");
	await mkdir(join(clone, ".git", "hooks"), { recursive: true });
	await mkdir(join(clone, "web"));
	await mkdir(join(root, "elsewhere"));
	// Junctions: a link Windows lets anyone make. Elsewhere the same call makes a symlink.
	await symlink(join(clone, ".git", "hooks"), join(clone, "hooks"), "junction");
	await symlink(join(root, "elsewhere"), join(clone, "out"), "junction");
	await symlink(join(root, "nowhere"), join(clone, "dangling"), "junction");
	const host = (platform: "posix" | "windows") =>
		({ env: new NodeExecutionEnv({ cwd: root }), platform }) as unknown as MachineHost;
	const asked = async (path: string, platform: "posix" | "windows" = "windows") =>
		[path, (await unwritable(host(platform), clone, path, context)) ?? "written"] as const;
	const git = "Nothing is written into Git's own folder.";
	const into = "A link leads into Git's own folder.";
	const outside = "A link leads outside the clone.";
	const name = "Windows can't keep a file of that name.";
	const rows: readonly (readonly [string, string])[] = [
		[".env", "written"],
		["web/.env", "written"],
		["new/deep/.env", "written"],
		[".git/config", git],
		["web/.GIT/config", git],
		["git~1/config", git],
		["hooks/pre-commit", into],
		["hooks/deeper/pre-commit", into],
		["out/.env", outside],
		["dangling/.env", outside],
		["web\\..\\.git", name],
		[".env:stream", name],
		["web./.env", name],
		["web/.env ", name],
	];
	for (const [path, expected] of rows) assert.deepEqual(await asked(path), [path, expected]);
	// Only a Windows machine has that rule.
	assert.deepEqual(await asked("a:b.env", "posix"), ["a:b.env", "written"]);
});

it("gives an agent every tool", async () => {
	await remote("slow/agent", randomBytes(2_000_000));
	const source = await checkout("slow/agent", join(root, "device", "agent"), "git@github.com:slow/agent.git");
	await writeFile(join(source, ".env"), "A=1");
	await writeFile(join(source, "note.bin"), "not copied by default");
	const copy = await checkout("slow/agent", join(home, "copies", "agent"), "git@github.com:slow/agent.git");
	const made = await project("agent", source);
	const h = await testHarness(t, { plugins: [PLUGIN] }, context);
	try {
		await asOwner(async (ctx) => {
			const pi = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
			await withTicks(pi, "move")!.moveWorkspace({ workspace: h.workspace, to: made.workspace }, ctx);
		});
		const path = join(home, "by-agent", "agent");
		writeFileSync(join(remotes, "fast"), "");
		const script = async (code: string) => {
			h.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Done.")]),
			]);
			assert.equal((await h.ask("Go.", context)).status, "done");
			const { text } = h.results().at(-1)!;
			const at = text.search(/[[{]/);
			assert.notEqual(at, -1, text);
			return JSON.parse(text.slice(at));
		};
		const first = await script(`
			const f = tools.gdezan.gd_ui.folders;
			const listed = await f.list({});
			const own = listed.folders.find((each) => each.own);
			const desk = listed.machines.find((each) => each.name === "desk").machine;
			const from = { machine: own.machine, folder: own.folder };
			const found = await f.find({ machine: desk, again: true });
			const added = await f.add({ machine: desk, folder: found.found[0].folder });
			await f.remove({ machine: desk, folder: added.folder });
			const removed = (await f.list({})).removed;
			await f.add({ machine: desk, folder: added.folder });
			const planned = await f.plan({ from, machine: desk, path: ${JSON.stringify(path)} });
			const ignored = await f.ignored({ from });
			const { id } = await f.clone({ from, machine: desk, path: ${JSON.stringify(path)} });
			let clone;
			do clone = (await f.list({})).clones.find((each) => each.id === id);
			while (clone.state === "running");
			const after = await f.list({});
			return { own, found, added, removed, planned, ignored, clone, folders: after.folders };
		`);
		assert.deepEqual([first.own.folder, first.own.reached, first.own.branch], [source, true, "main"]);
		assert.equal(first.added.folder, copy);
		assert.deepEqual(first.removed, [{ machine: desk, folder: copy }]);
		assert.deepEqual(
			[first.planned.plan.repository, first.planned.check.is, first.ignored.files.length],
			["slow/agent", "new", 2],
		);
		assert.deepEqual([first.clone.state, first.clone.copied, first.clone.asked], ["done", 1, h.session]);
		assert.ok(existsSync(join(path, ".env")) && !existsSync(join(path, "note.bin")));
		assert.deepEqual(
			first.folders.map((each: { folder: string }) => each.folder).sort(),
			[source, copy, path].sort(),
		);

		rmSync(join(remotes, "fast"));
		const slow = join(home, "by-agent", "cancelled");
		const second = await script(`
			const f = tools.gdezan.gd_ui.folders;
			const listed = await f.list({});
			const own = listed.folders.find((each) => each.own);
			const desk = listed.machines.find((each) => each.name === "desk").machine;
			const { id } = await f.clone({ from: { machine: own.machine, folder: own.folder }, machine: desk,
				path: ${JSON.stringify(slow)}, files: [] });
			await f.cancel({ id });
			const state = async (id) => (await f.list({})).clones.find((each) => each.id === id)?.state;
			while ((await state(id)) === "cancelling" || (await state(id)) === "running");
			const cancelled = await state(id);
			const again = await f.retry({ id });
			await f.cancel({ id: again.id });
			while ((await state(again.id)) === "cancelling" || (await state(again.id)) === "running");
			for (const clone of (await f.list({})).clones) await f.dismiss({ id: clone.id });
			return { cancelled, left: (await f.list({})).clones };
		`);
		assert.deepEqual(second, { cancelled: "cancelled", left: [] });
		assert.ok(!existsSync(slow));
	} finally {
		await h.close(context);
	}
});
