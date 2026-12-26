// A project with a Chief: its agent runs in the test's process, on a real server that starts the workers of its threads.
// What the server sends the Chief itself, such as a digest, a worker of the server's own takes: read it with `heard`.
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	PI_WORKSPACE,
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
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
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
import { type ChiefBoardData, ChiefKind, type ChiefTask, type NextChiefChoice } from "../contract.ts";

const PLUGIN = join(import.meta.dirname, "..");
const beside = (name: string) => join(PLUGIN, "..", name);
/** Chief's server code imports gd-git's contract, whose plugin needs text-generator. */
export const PLUGINS = [
	PLUGIN,
	...["orchestrate", "gd-git", "text-generator", "questions"].map(beside),
	TEST_MODEL_PROVIDER,
];

type Call = Ctx<PiRoamPrincipal>;
export type World = Awaited<ReturnType<typeof world>>;

export async function world(options: { readonly usage?: boolean } = {}) {
	const extra = options.usage === true ? [beside("provider-usage")] : [];
	const server = await testServer({ plugins: [...PLUGINS, ...extra] }, context);
	const owner = await theOwner(server, context);
	const by = { kind: "person", person: owner.person } as const;
	const folder = await repository();
	const asServer = <T>(run: (ctx: Call) => Promise<T>) => server.host.root(run, context);
	const asOwner = async <T>(run: (ctx: Call) => Promise<T>) =>
		(await server.client(owner, context)).root(run, context);
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const project = await asServer(async (ctx) => {
		const args = { workspace: pi, name: "notes", input: { folder: ids.folder(folder) }, by };
		return (await makeWorkspace(await ctx.get(Things, {}), Project, args, ctx)).workspace;
	});
	const inPlace = ["subagents", "providers", "tools", "environments"].map(builtInPlugin);
	const h = await testHarness(
		server,
		{ plugins: [PLUGIN, beside("orchestrate"), ...inPlace, ...extra], settings: "agent thing" },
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

	const boardOf = async (workspace: WorkspaceId, ctx: Call) => {
		const things = await ctx.get(ThingsList, { workspace, kind: ChiefKind.name, from: "here" });
		const own = ({ from }: { readonly from: unknown }) => from === null;
		const { rows } = await until(things.list, (now) => now.rows.some(own), within("the board", ctx));
		return ctx.get(ChiefKind.contract, { workspace, thing: idOf(ChiefKind, rows.find(own)!)! });
	};
	/** The project's board as its owner sees it, once `done`. */
	const board = (done: (board: ChiefBoardData) => boolean = () => true) =>
		asOwner(async (ctx) =>
			until(withTicks(await boardOf(project, ctx), "read")!.board, done, within("the board", ctx)),
		);

	return {
		h,
		server,
		folder,
		project,
		board,
		/** Whether the project has a board of its own. */
		hasBoard: () =>
			asOwner(async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: project, kind: ChiefKind.name, from: "" });
				const { rows } = await until(things.list, (now) => now.rows.length > 0, within("Pi's board", ctx));
				return rows.some(({ from }) => from === null);
			}),
		/** Pi's own board, which the project's sessions reach until Chief is used there. */
		piBoard: () => asOwner(async (ctx) => until(withTicks(await boardOf(pi, ctx), "read")!.board, () => true, ctx)),
		/** Task `id`, once it is `done`. */
		task: async (id: string, done: (task: ChiefTask) => boolean): Promise<ChiefTask> =>
			(await board(({ tasks }) => tasks[id] !== undefined && done(tasks[id]))).tasks[id]!,
		/** What the project's owner does on the page, on the board in effect. */
		person: <T>(run: (board: Awaited<ReturnType<typeof edit>>, ctx: Call) => Promise<T>) =>
			asOwner(async (ctx) => run(await edit(ctx), ctx)),
		/** What the owner chooses on Pi's start screen for the session they start next. */
		chooseNext: (next: NextChiefChoice) =>
			asOwner(async (ctx) => withTicks(await boardOf(pi, ctx), "start")!.setNext(next, ctx)),
		/** A model of the project that answers with `script`, in turn. */
		model: async (name: string, script: readonly string[]): Promise<ModelChoice> => ({
			provider: await testModelProvider(server, { workspace: project, by: owner, name, script }, context),
			model: ids.model("faux-1"),
			thinking: "off",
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
			return JSON.parse(text.slice(text.indexOf("Output:") + 7)) as T;
		},
		/** Everything session `session` was told so far, by the server's own worker of it. */
		heard: (session: SessionId): Promise<Heard> =>
			asOwner(async (ctx) => {
				const conversation = withTicks(await mainOf(session, ctx), "read")!;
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
				await rm(folder, { recursive: true, force: true });
			}
		},
	};

	async function edit(ctx: Call) {
		const things = await ctx.get(ThingsList, { workspace: project, kind: ChiefKind.name, from: "" });
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("a board", ctx));
		return withTicks(
			await ctx.get(ChiefKind.contract, { workspace: project, thing: idOf(ChiefKind, rows.at(-1)!)! }),
			"edit",
		)!;
	}
}

export const BOARD = "const board = tools.gdezan.chief.board; const failed = (call) => call.then(() => '', String);";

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

async function mainOf(session: SessionId, ctx: Call) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** A repository with one commit. */
async function repository(): Promise<string> {
	const folder = await realpath(await mkdtemp(join(tmpdir(), "chief-")));
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: folder, stdio: "pipe" });
	git("init", "-q", "-b", "main");
	await writeFile(join(folder, "notes.ts"), "one\n");
	git("add", ".");
	git("commit", "-qm", "First");
	return folder;
}
