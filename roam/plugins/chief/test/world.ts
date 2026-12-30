// A project and one of its sessions, whose agent runs in the test's process, on a real server that starts the workers of
// every other session. What the server sends the session itself, such as a report once `lead` made it Chief, a worker of
// the server's own takes: read it with `heard`.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	epochNow,
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	sleep,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import {
	AgentConversation,
	AgentKind,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	builtInPlugin,
	ids,
	TEST_MODEL_PROVIDER,
	testHarness,
	testModelProvider,
	testServer,
	owner as theOwner,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall, type Message } from "@earendil-works/pi-roam/v1/worker";
import { Desk } from "../../../test/desk/contract.ts";
import { type Board, ChiefKind, type Ticket } from "../contract.ts";
import { EMPTY_OLD_BOARD, type OldBoard } from "../migrate.ts";
import { addOldBoards, changeCopy } from "./copied.ts";
import { OldBoardStore } from "./old-board.ts";

const PLUGINS = join(import.meta.dirname, "..", "..");

type Call = Ctx<PiRoamPrincipal>;
export type World = Awaited<ReturnType<typeof world>>;

type Options = {
	readonly stallMs?: number;
	readonly usage?: boolean;
	readonly desk?: boolean;
	/** Changes the copy of Chief before the server builds it. */
	readonly chief?: (copy: string) => void;
};
/**
 * `stallMs`: how long a thread may rest without a report, which is minutes otherwise. `desk`: new threads start on a
 * second machine, which `DESK_OFF` takes away.
 */
export async function world({ stallMs, usage, desk, chief }: Options = {}) {
	const base = realpathSync.native(mkdtempSync(join(tmpdir(), "chief-")));
	const folder = join(base, "notes");
	const remote = join(base, "remote.git");
	const config = join(base, "gitconfig");
	writeFileSync(config, "[user]\n\tname = Ana\n\temail = ana@example.com\n[init]\n\tdefaultBranch = main\n");
	const before = { ...process.env };
	Object.assign(process.env, { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" });
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	mkdirSync(folder);
	git(folder, "init", "--quiet");
	writeFileSync(join(folder, "notes.ts"), "one\n");
	git(folder, "add", ".");
	git(folder, "commit", "--quiet", "-m", "First");
	git(base, "clone", "--quiet", "--bare", folder, remote);
	git(folder, "remote", "add", "origin", remote);
	git(folder, "fetch", "--quiet");

	const copyOf = (name: string) => join(base, "plugins", name);
	// Chief's server code imports gd-git's contract, whose plugin needs text-generator.
	const copied = ["chief", "tickets", "orchestrate", "gd-git", "text-generator", "questions"].map((name) => {
		cpSync(join(PLUGINS, name), copyOf(name), {
			recursive: true,
			filter: (path) => basename(path) !== "test",
		});
		return copyOf(name);
	});
	addOldBoards(copyOf("chief"));
	if (stallMs !== undefined)
		changeCopy(copyOf("chief"), "reconcile.ts", "STALL_MS = 2 * MINUTE", `STALL_MS = ${stallMs}`);
	chief?.(copyOf("chief"));

	const extra = [
		...(usage ? [join(PLUGINS, "provider-usage"), join(PLUGINS, "../test/limited")] : []),
		...(desk ? [join(PLUGINS, "../test/desk")] : []),
	];
	const server = await testServer({ plugins: [...copied, ...extra, TEST_MODEL_PROVIDER] }, context);
	const owner = await theOwner(server, context);
	const by = { kind: "person", person: owner.person } as const;
	const asServer = <T>(run: (ctx: Call) => Promise<T>) => server.host.root(run, context);
	const asOwner = async <T>(run: (ctx: Call) => Promise<T>) =>
		(await server.client(owner, context)).root(run, context);
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const project = await asServer(async (ctx) => {
		const args = { workspace: pi, name: "notes", input: { folder: ids.folder(folder) }, by };
		return (await makeWorkspace(await ctx.get(Things, {}), Project, args, ctx)).workspace;
	});
	let second: MachineId | undefined;
	if (desk)
		await asServer(async (ctx) => {
			const args = { workspace: pi, name: "desk", input: {}, by };
			const { thing: machine } = await makeThing(await ctx.get(Things, {}), Desk, args, ctx);
			second = machine;
			const list = await ctx.get(ThingsList, { workspace: project, kind: SessionDefaultsKind.name, from: "here" });
			const { rows } = await until(list.list, (now) => now.rows.length > 0, within("the defaults", ctx));
			const thing = idOf(SessionDefaultsKind, rows[0]!)!;
			const defaults = await ctx.get(SessionDefaultsKind.contract, { workspace: project, thing });
			const location = { kind: "folder", location: { machine, folder: ids.folder(folder) } } as const;
			await withTicks(defaults, "edit")!.setFields({ location }, ctx);
		});
	const inPlace = ["subagents", "providers", "tools", "environments"].map(builtInPlugin);
	const h = await testHarness(
		server,
		{
			plugins: [copyOf("chief"), copyOf("tickets"), copyOf("orchestrate"), ...inPlace, ...extra],
			settings: "agent thing",
		},
		context,
	);
	await asOwner(async (ctx) => {
		const above = withTicks(await ctx.get(Workspace, { workspace: PI_WORKSPACE }), "move")!;
		await above.moveWorkspace({ workspace: h.workspace, to: project }, ctx);
		const things = await ctx.get(ThingsList, { workspace: h.session, kind: AgentKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, ctx);
		const agent = withTicks(
			await ctx.get(AgentKind.contract, { workspace: h.session, thing: idOf(AgentKind, rows[0]!)! }),
			"configure",
		)!;
		const current = await until(agent.location, () => true, ctx);
		if (current !== null)
			await agent.moveLocation({ location: { machine: current.machine, folder: ids.folder(folder) } }, ctx);
	});

	/** The board in effect in `workspace`: Pi's, until the project has its own. */
	const edit = async (workspace: WorkspaceId, ctx: Call) => {
		const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "" });
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("a board", ctx));
		const held = await ctx.get(ChiefKind.contract, { workspace, thing: idOf(ChiefKind, rows.at(-1)!)! });
		return withTicks(held, "edit")!;
	};
	/** The board as its project's owner sees it, once `done`. */
	const board = async (done: (board: Board) => boolean = () => true): Promise<Board> => {
		for (;;) {
			const now = await asOwner(async (ctx) =>
				(await hasBoard()) ? until((await edit(project, ctx)).project, done, within("the board", ctx)) : undefined,
			);
			if (now !== undefined) return now;
			await sleep(50, within("the project's board", context));
		}
	};
	const hasBoard = () =>
		asOwner(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: project, kind: ChiefKind.name, from: "" });
			const { rows } = await until(things.list, (now) => now.rows.length > 0, within("Pi's board", ctx));
			return rows.some(({ from }) => from === null);
		});
	const model = async (name: string, script: readonly string[]): Promise<ModelChoice> => ({
		provider: await testModelProvider(server, { workspace: pi, by: owner, name, script }, context),
		model: ids.model("faux-1"),
		thinking: "off",
	});
	/** Threads and Chief without a script of their own. */
	const quiet = await model("Quiet", ["Hello."]);
	await asOwner(async (ctx) =>
		(await edit(pi, ctx)).setRules(
			{ chiefModel: quiet, models: { lead: quiet, worker: quiet, reviewer: quiet } },
			ctx,
		),
	);

	return {
		h,
		server,
		folder,
		project,
		board,
		remote,
		base,
		quiet,
		git,
		/** Drops the connection to the desk, so that the next use makes one. */
		dropDesk: () => asServer((ctx) => reconnectMachine(second!, ctx)),
		hasBoard,
		/**
		 * Makes the session whose agent runs here the project's Chief, as one that was it before the last update.
		 * `storedBoard` is stored as the board of a later version.
		 */
		lead: (storedBoard?: object) =>
			asServer(async (ctx) => {
				const args = { workspace: project, name: "Chief", input: {}, by };
				const { thing } = await makeThing(await ctx.get(Things, {}), ChiefKind, args, ctx);
				const state = {
					on: true,
					updatedAt: epochNow(),
					childLeadModel: null,
					holdUntil: null,
					heldTaskIds: [],
					lastWakeAt: null,
					lastDigestBatchId: null,
				};
				const old: OldBoard = { ...EMPTY_OLD_BOARD, chiefs: { [h.session]: state } };
				const store = await ctx.get(OldBoardStore, { thing });
				await store.put({ board: JSON.stringify(old) }, ctx);
				if (storedBoard !== undefined) await store.putProject({ board: JSON.stringify(storedBoard) }, ctx);
			}),
		/** Ticket `id`, once it is `done`. */
		ticket: async (id: string, done: (ticket: Ticket) => boolean): Promise<Ticket> =>
			(await board(({ tasks }) => tasks[id] !== undefined && done(tasks[id]))).tasks[id]!,
		/** What the project's owner does on the page. */
		person: <T>(run: (board: Awaited<ReturnType<typeof edit>>, ctx: Call) => Promise<T>) =>
			asOwner(async (ctx) => run(await edit(project, ctx), ctx)),
		/** A model that answers with `script`, in turn. */
		model,
		sessionBoard: (session: SessionId) =>
			server.host.root(async (ctx) => (await edit(session, ctx)).sessionBoard.value!, context, {
				principal: { kind: "worker", session },
			}),
		/** One more session in the project. */
		session: (name: string, model: ModelChoice): Promise<SessionId> =>
			asServer(async (ctx) => {
				const args = { workspace: project, name, input: { model }, by };
				return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
			}),
		/** What a script of the Chief's returned. */
		script: async <T = Record<string, unknown>>(code: string): Promise<T> => {
			h.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code: BOARD + code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Done.")]),
			]);
			const { status } = await h.ask("Go on.", context);
			const { text } = h.results().at(-1)!;
			if (status !== "done" || !text.startsWith("Script completed")) throw new Error(text);
			// Under the script's own output stands the text of the pages it read.
			return JSON.parse(text.slice(text.indexOf("Output:") + 7).split(/chief-page-\w+: /)[0]!) as T;
		},
		/** Everything session `session`, or its subagent `name`, was told so far, by the server's own worker of it. */
		heard: (session: SessionId, name?: string): Promise<Heard> =>
			asOwner(async (ctx) => {
				const conversation = withTicks(await conversationOf(session, name, ctx), "read")!;
				const { items } = await conversation.entries({ limit: 100, order: "ascending" }, ctx);
				const entries = items as readonly { readonly kind?: string; readonly model?: readonly Message[] }[];
				const messages = entries.flatMap(({ model = [] }) => model);
				const sections = Object.assign(
					{},
					...messages.map((message) => (message.role === "system" ? message.sections : {})),
				);
				return {
					kinds: entries.flatMap(({ kind }) => kind ?? []),
					inputs: messages.filter(({ role }) => role === "user").map(textOf),
					roles: messages.map(({ role }) => role).filter((role) => role !== "system"),
					answers: messages.filter(({ role }) => role === "assistant").map(textOf),
					results: messages.filter(({ role }) => role === "toolResult").map(textOf),
					sections,
				};
			}),
		close: async () => {
			try {
				await h.close(context);
			} finally {
				await server.close(context);
				for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
				Object.assign(process.env, before);
				rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
			}
		},
	};
}

/** Only Chief and its threads have the board's tools, and reading a missing one throws. */
export const BOARD =
	"let board; try { board = tools.gdezan.chief.board; } catch {} const failed = (call) => call.then(() => '', String);";

type Heard = {
	readonly kinds: readonly string[];
	readonly inputs: readonly string[];
	/** Who each message is from, the system's left out. */
	readonly roles: readonly string[];
	/** The words of each of the agent's messages; `""` for one that only calls tools. */
	readonly answers: readonly string[];
	readonly results: readonly string[];
	readonly sections: Readonly<Record<string, string | null>>;
};

const textOf = (message: Message): string =>
	!("content" in message) || typeof message.content === "string"
		? String("content" in message ? message.content : "")
		: message.content.map((part) => ("text" in part ? part.text : "")).join("\n");

async function conversationOf(session: SessionId, name: string | undefined, ctx: Call) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	const { rows } = name === undefined ? { rows: [] } : await until(agent.subagents, () => true, ctx);
	const conversation = rows.find((each) => each.name === name)?.conversation ?? main;
	return ctx.get(AgentConversation, { session, conversation });
}
