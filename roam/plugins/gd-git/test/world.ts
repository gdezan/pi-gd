// A real server with a session at work in a real repository, whose remote is a folder and whose `gh` is a stand-in.
import { execFileSync } from "node:child_process";
import {
	chmodSync,
	cpSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type KindName,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	owner as theOwner,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { TextGeneratorKind } from "../../text-generator/contract.ts";
import { type Changes, type Run, type RunInput, SessionCommits } from "../contract.ts";

export const COMMITS = join(import.meta.dirname, "..");
export const GENERATOR = join(COMMITS, "..", "text-generator");

const FAKE_GH = `
const fs = require("node:fs");
const [kind, verb, ...rest] = [basename(process.argv[1]), ...process.argv.slice(2)];
const option = (name) => rest[rest.indexOf(name) + 1];
const file = process.env.FAKE_GH_PULLS;
const pulls = JSON.parse(fs.readFileSync(file, "utf8"));
if (kind === "pr" && verb === "list")
	process.stdout.write(JSON.stringify(pulls.filter((pull) => pull.head === option("--head"))));
if (kind === "pr" && verb === "create") {
	const number = 42 + pulls.length;
	const url = "https://github.com/acme/plants/pull/" + number;
	const body = fs.readFileSync(option("--body-file"), "utf8");
	pulls.push({ number, url, head: option("--head"), base: option("--base"), title: option("--title"), body });
	fs.writeFileSync(file, JSON.stringify(pulls));
	process.stdout.write(url + "\\n");
}
process.exit(0);`;

/**
 * Puts `gh` on the PATH as a program of its own: Node under that name, running `script` before it would run anything.
 * Answers how to take it off again.
 */
export function standInGh(base: string, script: string): () => void {
	const bin = join(base, "bin");
	const main = join(base, "gh.cjs");
	mkdirSync(bin);
	writeFileSync(
		main,
		`const { basename } = require("node:path");\nif (/^gh(\\.exe)?$/.test(basename(process.execPath))) {${script}\n}`,
	);
	linkSync(realpathSync.native(process.execPath), join(bin, process.platform === "win32" ? "gh.exe" : "gh"));
	const before = { PATH: process.env["PATH"], NODE_OPTIONS: process.env["NODE_OPTIONS"] };
	process.env["PATH"] = `${bin}${delimiter}${before.PATH}`;
	process.env["NODE_OPTIONS"] = `${before.NODE_OPTIONS ?? ""} --require=${JSON.stringify(main.replaceAll("\\", "/"))}`;
	return () => {
		process.env["PATH"] = before.PATH;
		if (before.NODE_OPTIONS === undefined) delete process.env["NODE_OPTIONS"];
		else process.env["NODE_OPTIONS"] = before.NODE_OPTIONS;
	};
}

export type Folder = {
	readonly path: string;
	git(...args: string[]): string;
	write(name: string, text: string | Uint8Array): void;
	read(name: string): string;
	readonly pulls: () => readonly Record<string, unknown>[];
};

export function newFolder(): Folder & { readonly remove: () => void } {
	const base = realpathSync.native(mkdtempSync(join(tmpdir(), "pi-commits-test-")));
	const path = join(base, "plants");
	const remote = join(base, "remote.git");
	const pulls = join(base, "pulls.json");
	mkdirSync(path);
	writeFileSync(pulls, "[]");
	const restoreGh = standInGh(base, FAKE_GH);
	process.env["FAKE_GH_PULLS"] = pulls;
	const git = (...args: string[]) =>
		execFileSync("git", args, { cwd: path, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	git("init", "--quiet", "--initial-branch=main");
	git("init", "--quiet", "--bare", "--initial-branch=main", remote);
	for (const [name, value] of [
		["user.name", "Ann"],
		["user.email", "ann@example.com"],
		["core.autocrlf", "false"],
		["commit.gpgsign", "false"],
		["remote.origin.url", "https://github.com/acme/plants.git"],
		["remote.origin.pushurl", remote],
		["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"],
	])
		git("config", name!, value!);
	return {
		path,
		git,
		write: (name, text) => {
			mkdirSync(dirname(join(path, name)), { recursive: true });
			writeFileSync(join(path, name), text);
		},
		read: (name) => readFileSync(join(path, name), "utf8"),
		pulls: () => JSON.parse(readFileSync(pulls, "utf8")) as Record<string, unknown>[],
		remove: () => {
			restoreGh();
			rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
		},
	};
}

export function hook(folder: Folder, name: string, script: string): void {
	const path = join(folder.path, ".git", "hooks", name);
	writeFileSync(path, `#!/bin/sh\n${script}\n`);
	chmodSync(path, 0o755);
}

export type World = {
	readonly server: TestServer;
	readonly owner: PagePerson;
	readonly pi: WorkspaceId;
	/** A session at work in `folder`, its model answering `script`. */
	session(folder: string, ...script: string[]): Promise<SessionId>;
	/** A session at work in `folder` on `model`. */
	sessionOn(folder: string, model: ModelChoice): Promise<SessionId>;
	close(): Promise<void>;
};

/** `drafts`: what the text generator's model answers, one after the other. */
export async function world(drafts: readonly string[]): Promise<World> {
	const server = await testServer({ plugins: [COMMITS, GENERATOR, TEST_MODEL_PROVIDER] }, context);
	return over(server, await theOwner(server, context), drafts);
}

/** A text generator that answers with what it was told, as the drafted commit's description. */
const ECHO = `
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { TextWriter } from "./contract.worker.ts";
export default defineFacet((host) => {
	host.serve(TextWriter, () => ({
		write: async ({ system }) => JSON.stringify({ one: { title: "chore: echo", body: system } }),
	}));
});`;

/** As `world`, with `ECHO` in the text generator's place, which commits imports from the folder beside its own. */
export async function echoWorld(): Promise<World> {
	const root = mkdtempSync(join(tmpdir(), "pi-commits-echo-"));
	const [git, generator] = [join(root, "gd-git"), join(root, "text-generator")];
	cpSync(COMMITS, git, { recursive: true, filter: (path) => basename(path) !== "test" });
	mkdirSync(generator);
	for (const file of ["plugin.json", "plugin.ts", "contract.worker.ts"])
		cpSync(join(GENERATOR, file), join(generator, file));
	writeFileSync(join(generator, "worker.ts"), ECHO);
	const server = await testServer({ plugins: [git, generator, TEST_MODEL_PROVIDER] }, context);
	const world = await over(server, await theOwner(server, context));
	return {
		...world,
		close: async () => {
			await world.close();
			rmSync(root, { recursive: true, force: true });
		},
	};
}

export async function over(server: TestServer, owner: PagePerson, drafts?: readonly string[]): Promise<World> {
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const asOwner = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		(await server.client(owner, context)).root(run, context);
	const first = (kind: KindName, ctx: Ctx<PiRoamPrincipal>) =>
		ctx
			.get(ThingsList, { workspace: pi, kind, from: "" })
			.then(async (list) => (await until(list.list, ({ rows }) => rows.length > 0, within(kind, ctx))).rows[0]!);
	if (drafts !== undefined) {
		const writer = await testModelProvider(server, { workspace: pi, by: owner, script: [...drafts] }, context);
		await asOwner(async (ctx) => {
			const thing = await ctx.get(TextGeneratorKind.contract, {
				workspace: pi,
				thing: idOf(TextGeneratorKind, await first(TextGeneratorKind.name, ctx))!,
			});
			const model = { provider: writer, model: ids.model("faux-thinking"), thinking: "off" } as const;
			await withTicks(thing, "edit")!.setFields({ model, names: false, suggestions: false }, ctx);
		});
	}
	const sessionOn = async (folder: string, model: ModelChoice) => {
		const machine = idOf(Machine, await asOwner((ctx) => first(Machine.name, ctx)))!;
		return server.host.root(async (ctx) => {
			const { workspace } = await makeWorkspace(
				await ctx.get(Things, {}),
				SessionWorkspace,
				{
					workspace: pi,
					name: "Plants",
					input: { model, location: { kind: "folder", location: { machine, folder: ids.folder(folder) } } },
					by: { kind: "person", person: owner.person },
				},
				ctx,
			);
			return sessionOf(workspace);
		}, context);
	};
	return {
		server,
		owner,
		pi,
		sessionOn,
		session: async (folder, ...script) => {
			const provider = await testModelProvider(
				server,
				{ workspace: pi, by: owner, script: script.length === 0 ? ["Done."] : script },
				context,
			);
			return sessionOn(folder, { provider, model: ids.model("faux-1"), thinking: "off" });
		},
		close: () => server.close(context),
	};
}

const given = async (session: SessionId, ctx: Ctx<PiRoamPrincipal>) =>
	withTicks(await ctx.get(SessionCommits, { session }), "read", "send")!;

/** `run` over a session's commits as the owner's page holds them. */
export async function onPage<T>(
	{ server, owner }: World,
	session: SessionId,
	run: (commits: Awaited<ReturnType<typeof given>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return (await server.client(owner, context)).root(async (ctx) => run(await given(session, ctx), ctx), context);
}

export async function changesNow(world: World, session: SessionId): Promise<Changes> {
	return onPage(world, session, async (commits, ctx) => {
		const answer = await commits.changes({}, ctx);
		if (answer.kind === "none") throw new Error("no repository");
		return answer.changes;
	});
}

export async function runNow(world: World, session: SessionId, input: RunInput): Promise<Run> {
	return onPage(world, session, async (commits, ctx) => {
		const { run } = await commits.start(input, ctx);
		return (await until(commits.run, (now) => now?.id === run && now.state !== "running", within("the run", ctx)))!;
	});
}

/** What `code` returns, run by the agent of a new session in `folder`. It comes back through a file beside it. */
export async function byAgent(w: World, folder: Folder, code: string): Promise<Record<string, unknown>> {
	const result = join(dirname(folder.path), "result.json");
	const script = `const result = await (async () => { ${code} })().catch((error) => ({ error: String(error) }));
		await tools.write({ path: ${JSON.stringify(result)}, content: JSON.stringify(result) });`;
	const session = await w.session(folder.path, callAnswer("codemode", { code: script }), "Done.");
	await (await w.server.client(w.owner, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	}, context);
	for (let tries = 0; tries < 600; tries++) {
		try {
			return JSON.parse(readFileSync(result, "utf8")) as Record<string, unknown>;
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	}
	throw new Error("the agent's script never ended");
}
