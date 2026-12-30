// A real server and a real repository with a remote beside it, for the tests of managed worktrees. `gh` is a stand-in
// on the PATH, and the text generator one that answers by what it is told.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Machine, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	owner as theOwner,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type WorktreeInfo, WorktreesKind } from "../contract.ts";
import { standInGh } from "./world.ts";

const GIT_PLUGIN = join(import.meta.dirname, "..");

const GENERATOR = `
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { TextWriter } from "./contract.worker.ts";
export default defineFacet((host) => {
	host.serve(TextWriter, () => ({
		write: async ({ text }, context) => {
			if (text.includes("HANG"))
				await new Promise((_, reject) => context.abortSignal?.addEventListener("abort", () => reject(new Error("off"))));
			if (text.includes("FAIL")) throw new Error("no model");
			return JSON.stringify({ branch: "feat/Add Search" });
		},
	}));
});`;

const GH = `
const fs = require("node:fs");
const [kind, verb, branch] = [basename(process.argv[1]), ...process.argv.slice(2)];
const file = require("node:path").join(process.env.FAKE_GH_DIR, branch.replaceAll("/", "_") + ".json");
fs.writeFileSync(file + ".asked", "");
if (fs.existsSync(file + ".hold")) {
	while (fs.existsSync(file + ".hold")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}
if (kind !== "pr" || verb !== "view" || !fs.existsSync(file)) process.exit(1);
process.stdout.write(fs.readFileSync(file));
process.exit(0);`;

export type World = Awaited<ReturnType<typeof world>>;

/** `more`: further plugins to load, by the names of their folders beside this one. */
export async function world(more: readonly string[] = []) {
	const base = realpathSync.native(mkdtempSync(join(tmpdir(), "pi-worktrees-test-")));
	const repo = join(base, "plants");
	const remote = join(base, "remote.git");
	const pulls = join(base, "pulls");
	for (const folder of [repo, pulls]) mkdirSync(folder);
	const config = join(base, "gitconfig");
	writeFileSync(config, "[user]\n\tname = Ann\n\temail = ann@example.com\n[init]\n\tdefaultBranch = main\n");
	const before = { ...process.env };
	standInGh(base, GH);
	Object.assign(process.env, {
		GIT_CONFIG_GLOBAL: config,
		GIT_CONFIG_NOSYSTEM: "1",
		FAKE_GH_DIR: pulls,
	});

	const gitIn = (cwd: string, ...args: string[]) =>
		execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	const git = (...args: string[]) => gitIn(repo, ...args);
	const write = (path: string, text: string) => {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text);
	};

	git("init", "--quiet");
	gitIn(base, "init", "--quiet", "--bare", remote);
	write(join(repo, ".gitignore"), ".env*\n!.env.example\nnode_modules/\n");
	write(join(repo, "care.txt"), "water\n");
	write(join(repo, ".env.example"), "KEY=\n");
	write(join(repo, "sub/care.txt"), "sun\n");
	git("add", ".");
	git("commit", "--quiet", "-m", "Start");
	git("remote", "add", "origin", remote);
	git("push", "--quiet", "origin", "main");
	git("remote", "set-head", "origin", "main");
	write(join(repo, ".env"), "KEY=secret\n");
	write(join(repo, "sub/.env.local"), "LOCAL=1\n");
	write(join(repo, "node_modules/dep/.env"), "NOT=ours\n");

	const root = join(base, "plugins");
	const copy = join(root, "gd-git");
	const generator = join(root, "text-generator");
	cpSync(GIT_PLUGIN, copy, { recursive: true, filter: (path) => basename(path) !== "test" });
	mkdirSync(generator);
	for (const file of ["plugin.json", "plugin.ts", "contract.worker.ts"])
		cpSync(join(GIT_PLUGIN, "..", "text-generator", file), join(generator, file));
	writeFileSync(join(generator, "worker.ts"), GENERATOR);
	const others = more.map((name) => {
		cpSync(join(GIT_PLUGIN, "..", name), join(root, name), {
			recursive: true,
			filter: (path) => basename(path) !== "test",
		});
		return join(root, name);
	});
	const plugins = [copy, generator, TEST_MODEL_PROVIDER, ...others];

	const server: TestServer = await testServer({ plugins }, context);
	const owner: PagePerson = await theOwner(server, context);
	const asServer = <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => server.host.root(run, context);
	const asOwner = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		(await server.client(owner, context)).root(run, context);
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const rows = (workspace: WorkspaceId, kind: typeof Machine.name | typeof WorktreesKind.name) =>
		asOwner(async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace, kind, from: kind === Machine.name ? "" : "here" });
			return (await until(list.list, (now) => now.rows.length > 0, within(kind, ctx))).rows;
		});
	const machine = idOf(Machine, (await rows(pi, Machine.name))[0]!) as MachineId;
	const global = idOf(WorktreesKind, (await rows(pi, WorktreesKind.name))[0]!)!;
	const provider = await testModelProvider(server, { workspace: pi, by: owner }, context);
	const by = { kind: "person", person: owner.person } as const;
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;

	/** The worktrees thing as the owner's page holds it. */
	const held = async <T>(
		run: (thing: Awaited<ReturnType<typeof edit>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
		at: { readonly workspace: WorkspaceId; readonly thing: typeof global } = { workspace: pi, thing: global },
	) => asOwner(async (ctx) => run(await edit(at, ctx), ctx));
	const edit = async (
		at: { readonly workspace: WorkspaceId; readonly thing: typeof global },
		ctx: Ctx<PiRoamPrincipal>,
	) => withTicks(await ctx.get(WorktreesKind.contract, at), "edit")!;

	return {
		base,
		repo,
		remote,
		home: server.home,
		server,
		owner,
		plugins,
		pi,
		machine,
		git,
		gitIn,
		write,
		asOwner,
		asServer,
		held,
		at: (folder: string) => ({ machine, folder: ids.folder(folder) }),
		/** A new managed worktree of the repository. */
		create: (args: { readonly baseBranch?: string; readonly folder?: string; readonly setUp?: boolean } = {}) =>
			held((thing, ctx) =>
				thing.create(
					{
						location: { machine, folder: ids.folder(args.folder ?? repo) },
						...(args.baseBranch === undefined ? {} : { baseBranch: args.baseBranch }),
						...(args.setUp === undefined ? {} : { setUp: args.setUp }),
					},
					ctx,
				),
			),
		list: () => held((thing, ctx) => thing.list({}, ctx)),
		info: async (id: string): Promise<WorktreeInfo | undefined> =>
			(await held((thing, ctx) => thing.list({}, ctx))).find(({ record }) => record.id === id),
		/** A session at work in `folder`, attached to worktree `id`. */
		session: async (folder: string, id?: string): Promise<SessionId> => {
			const session = await asServer(async (ctx) => {
				const location = { kind: "folder" as const, location: { machine, folder: ids.folder(folder) } };
				const input = { model, location };
				const made = await makeWorkspace(
					await ctx.get(Things, {}),
					SessionWorkspace,
					{ workspace: pi, name: "Plants", input, by },
					ctx,
				);
				return sessionOf(made.workspace);
			});
			if (id !== undefined) await held((thing, ctx) => thing.attachSession({ worktreeId: id, session }, ctx));
			return session;
		},
		archive: (session: SessionId) =>
			asOwner(async (ctx) => {
				const above = withTicks(await ctx.get(Workspace, { workspace: pi }), "move")!;
				await above.archiveWorkspace({ workspace: session, archived: true }, ctx);
			}),
		removeSession: (session: SessionId) =>
			asOwner(async (ctx) => {
				const above = withTicks(await ctx.get(Workspace, { workspace: pi }), "move")!;
				await above.removeWorkspace({ workspace: session }, ctx);
			}),
		/** A new project in `folder`, once the server gave it its worktrees thing. */
		project: async (folder: string) => {
			const workspace = await asServer(async (ctx) => {
				const input = { folder: ids.folder(folder), private: true };
				const things = await ctx.get(Things, {});
				return (await makeWorkspace(things, Project, { workspace: pi, name: "plants", input, by }, ctx)).workspace;
			});
			return { workspace, thing: idOf(WorktreesKind, (await rows(workspace, WorktreesKind.name))[0]!)! };
		},
		/** The branch checked out in `folder`. */
		branchIn: (folder: string) => gitIn(folder, "branch", "--show-current"),
		branches: () => git("for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n"),
		pull: (branch: string, pull: Record<string, unknown>) =>
			writeFileSync(join(pulls, `${branch.replaceAll("/", "_")}.json`), JSON.stringify(pull)),
		askedForPull: (branch: string) => existsSync(join(pulls, `${branch.replaceAll("/", "_")}.json.asked`)),
		/** Keeps `gh` from answering about `branch` until `give`. */
		holdPull: (branch: string) => {
			const file = join(pulls, `${branch.replaceAll("/", "_")}.json`);
			writeFileSync(`${file}.hold`, "");
			return { asked: () => existsSync(`${file}.asked`), give: () => rmSync(`${file}.hold`) };
		},
		exists: (path: string) => existsSync(path),
		close: async () => {
			await server.close(context);
			for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
			Object.assign(process.env, before);
			rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
		},
	};
}

/** Waits for what `read` gives to satisfy `done`: cleanup after a removal runs on its own. */
export async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
	for (let tries = 0; ; tries++) {
		const value = await read();
		if (done(value)) return value;
		if (tries === 200) throw new Error(`still ${JSON.stringify(value)}`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}
