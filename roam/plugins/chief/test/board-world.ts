// A project's board on a real server, with a real repository and a remote others push to. Chief's own worker and page
// are left out: the test speaks for Chief and for the threads, as their sessions, and does their work in git.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	sleep,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	owner as theOwner,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { type Board, ChiefKind, type Lead, type Ticket } from "../contract.ts";
import type { OldBoard } from "../migrate.ts";
import { addOldBoards, changeCopy } from "./copied.ts";
import { OldBoardStore } from "./old-board.ts";

const PLUGINS = join(import.meta.dirname, "..", "..");
/** The facets of each plugin that would act or draw by themselves. */
const LEFT_OUT: Readonly<Record<string, readonly string[]>> = {
	chief: ["worker.ts", "web.tsx"],
	"gd-git": ["worker.ts", "web.tsx"],
	"text-generator": ["worker.ts", "web.tsx"],
	orchestrate: ["web.tsx"],
	questions: ["web.tsx"],
};

type Call = Ctx<PiRoamPrincipal>;
export type World = Awaited<ReturnType<typeof world>>;

export async function world() {
	const base = realpathSync.native(mkdtempSync(join(tmpdir(), "chief-board-")));
	const repo = join(base, "plants");
	const remote = join(base, "remote.git");
	const other = join(base, "other");
	const config = join(base, "gitconfig");
	writeFileSync(config, "[user]\n\tname = Ann\n\temail = ann@example.com\n[init]\n\tdefaultBranch = main\n");
	const before = { ...process.env };
	Object.assign(process.env, { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" });
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	const save = (cwd: string, file: string, text: string) => {
		writeFileSync(join(cwd, file), text);
		git(cwd, "add", ".");
		git(cwd, "commit", "--quiet", "-m", `Change ${file}`);
		return git(cwd, "rev-parse", "HEAD");
	};
	mkdirSync(repo);
	git(repo, "init", "--quiet");
	save(repo, "care.txt", "water\nsun\nsoil\n");
	git(base, "clone", "--quiet", "--bare", repo, remote);
	git(repo, "remote", "add", "origin", remote);
	git(repo, "fetch", "--quiet");
	git(base, "clone", "--quiet", remote, other);

	const plugins = Object.entries(LEFT_OUT).map(([name, facets]) => {
		const copy = join(base, "plugins", name);
		const filter = (path: string) => basename(path) !== "test" && !facets.includes(basename(path));
		cpSync(join(PLUGINS, name), copy, { recursive: true, filter });
		return copy;
	});
	addOldBoards(plugins[0]!);
	const sent = join(base, "stop-once-sent");
	const settles = "await board.change(({ chief, tasks }) => {\n\t\t// Started fresh meanwhile";
	const stops = `while (existsSync(${JSON.stringify(sent)})) await sleep(50, root);`;
	changeCopy(plugins[0]!, "reconcile.ts", "import {", 'import { existsSync } from "node:fs";\nimport {');
	changeCopy(plugins[0]!, "reconcile.ts", settles, `${stops}\n\t${settles}`);
	const options = { plugins: [...plugins, TEST_MODEL_PROVIDER] };
	let server: TestServer = await testServer(options, context);
	const owner = await theOwner(server, context);
	const by = { kind: "person", person: owner.person } as const;

	const as = async <T>(principal: PiRoamPrincipal, run: (ctx: Call) => Promise<T>) =>
		server.host.root(run, context, { principal });
	const asServer = <T>(run: (ctx: Call) => Promise<T>) => server.host.root(run, context);
	const made = async (kind: "project" | "session", workspace: WorkspaceId, name: string, input: object) =>
		asServer(async (ctx) => {
			const args = { workspace, name, input, by };
			const things = await ctx.get(Things, {});
			return (await makeWorkspace(things, (kind === "project" ? Project : SessionWorkspace) as never, args, ctx))
				.workspace;
		});
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const project = await made("project", pi, "plants", { folder: ids.folder(repo) });
	const model = async (name: string, script: readonly string[]): Promise<ModelChoice> => ({
		provider: await testModelProvider(server, { workspace: pi, by: owner, name, script }, context),
		model: ids.model("faux-1"),
		thinking: "off",
	});
	/** Threads and Chief answer nothing of use: the test reports and reviews in their place. */
	const quiet = await model("Quiet", ["Fine."]);

	/** The nearest board as `who` holds it: Pi's, until the project has its own. */
	const held = async (at: WorkspaceId, ctx: Call) => {
		const things = await ctx.get(ThingsList, { workspace: at, kind: ChiefKind.name, from: "" });
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("a board", ctx));
		const held = await ctx.get(ChiefKind.contract, { workspace: at, thing: idOf(ChiefKind, rows.at(-1)!)! });
		return withTicks(held, "edit")!;
	};
	type Held = Awaited<ReturnType<typeof held>>;
	/** What session `session`'s agent does. */
	const agent = <T>(session: SessionId, run: (board: Held, ctx: Call) => Promise<T>) =>
		as({ kind: "worker", session }, async (ctx) => run(await held(session, ctx), ctx));
	const person = <T>(run: (board: Held, ctx: Call) => Promise<T>, at: WorkspaceId = project) =>
		as(owner, async (ctx) => run(await held(at, ctx), ctx));
	await person(
		(shared, ctx) =>
			shared.setRules({ chiefModel: quiet, models: { lead: quiet, worker: quiet, reviewer: quiet } }, ctx),
		pi,
	);
	const board = (done: (board: Board) => boolean = () => true) =>
		person((now, ctx) => until(now.project, done, within("the board", ctx)));
	const chief = async () => (await board(({ chief }) => chief.session !== null)).chief.session!;

	return {
		base,
		repo,
		remote,
		other,
		pi,
		project,
		git,
		save,
		model,
		person,
		agent,
		board,
		chief,
		/** What the project's Chief does. */
		asChief: async <T>(run: (board: Held, ctx: Call) => Promise<T>) => agent(await chief(), run),
		ticket: async (id: string, done: (ticket: Ticket) => boolean): Promise<Ticket> =>
			(await board(({ tasks }) => tasks[id] !== undefined && done(tasks[id]))).tasks[id]!,
		lead: (done: (lead: Lead) => boolean) => person((now, ctx) => until(now.lead, done, within("the lead", ctx))),
		session: async (name: string, at: WorkspaceId = project): Promise<SessionId> =>
			sessionOf(await made("session", at, name, { shared: true, model: quiet })),
		isArchived: (session: SessionId) =>
			asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				return (await things.archivedOf({ workspaces: [session] }, ctx))[0]?.archived;
			}),
		/** What `session` was told, once `text` is part of it. */
		heard: (session: SessionId, text: string): Promise<readonly string[]> =>
			as(owner, async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
				const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
				const own = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
				const main = (await until(own.main, (key) => key !== null, within("the conversation", ctx)))!;
				const conversation = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "read")!;
				for (const waits = within(text, ctx); ; await sleep(100, waits)) {
					const { items } = await conversation.entries({ limit: 100, order: "ascending" }, waits);
					const told = (items as readonly { readonly model?: readonly Message[] }[])
						.flatMap(({ model = [] }) => model)
						.flatMap((message) => (message.role === "user" ? [JSON.stringify(message.content)] : []));
					if (told.some((each) => each.includes(text))) return told;
				}
			}),
		/** Has every push to the remote run `script` first. */
		beforePush: (script: string) => {
			const hook = join(remote, "hooks", "pre-receive");
			writeFileSync(hook, `#!/bin/sh\n${script}\n`);
			chmodSync(hook, 0o755);
		},
		exists: async (path: string) => {
			for (const waits = within(path, context); !existsSync(path); ) await sleep(50, waits);
		},
		/** Has the board stop between sending Chief its news and noting that, until the next `restart`. */
		stopOnceSent: () => writeFileSync(sent, ""),
		restart: async () => {
			rmSync(sent, { force: true });
			server = await server.restart(context);
		},
		/** Gives the project, or Pi itself, a board as several Chiefs left it, and starts the server on it. */
		oldBoard: async (old: OldBoard, at: WorkspaceId = project) => {
			await asServer(async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: at, kind: ChiefKind.name, from: "here" });
				const { rows } = await until(things.list, () => true, ctx);
				const args = { workspace: at, name: "Chief", input: {}, by };
				const thing =
					rows[0] === undefined
						? (await makeThing(await ctx.get(Things, {}), ChiefKind, args, ctx)).thing
						: idOf(ChiefKind, rows[0])!;
				await (await ctx.get(OldBoardStore, { thing })).put({ board: JSON.stringify(old) }, ctx);
			});
			server = await server.restart(context);
		},
		/** The tickets a board has stored, also those it shows nobody. */
		storedTickets: (at: WorkspaceId) =>
			asServer(async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: at, kind: ChiefKind.name, from: "here" });
				const { rows } = await until(things.list, (now) => now.rows.length > 0, within("a board", ctx));
				return (await ctx.get(OldBoardStore, { thing: idOf(ChiefKind, rows[0]!)! })).tickets({}, ctx);
			}),
		errors: () => server.errors,
		as,
		asServer,
		held,
		owner,
		server: () => server,
		close: async () => {
			try {
				await server.close(context);
			} finally {
				for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
				Object.assign(process.env, before);
				rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
			}
		},
	};
}
