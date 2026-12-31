// A project's board on a real server, with a real repository and a remote others push to. Chief's own worker and page
// are left out: the test speaks for Chief and for the threads, as their sessions, and does their work in git.
import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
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
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type WidgetId, WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionControl,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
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
import { addOldBoards, changeCopy, withoutReviews } from "./copied.ts";
import { hostFile, TestHost } from "./hosts/contract.ts";
import { OldBoardStore } from "./old-board.ts";

const PLUGINS = join(import.meta.dirname, "..", "..");
/** The facets of each plugin that would act or draw by themselves. */
const LEFT_OUT: Readonly<Record<string, readonly string[]>> = {
	chief: ["worker.ts", "web.tsx"],
	"gd-git": ["worker.ts", "web.tsx"],
	"text-generator": ["worker.ts", "web.tsx"],
	orchestrate: ["web.tsx"],
	questions: ["web.tsx"],
	tickets: ["worker.ts", "web.tsx"],
};

type Call = Ctx<PiRoamPrincipal>;
/**
 * Before a letter is taken up, before it is sent, right after, or once it is there and the call that asked is told so.
 * `show`: a prototype is asked about without its version, as before version 8, and not asked about anew.
 */
/** `made`: a worktree is there and nothing says so; `kept`: Git's plugin knows it, and the board does not. */
type Cut = "made" | "kept" | "unsent" | "before" | "after" | "told" | "show";
export const HOST_RETRY_MS = 1_000;
export type World = Awaited<ReturnType<typeof world>>;

/**
 * `workers`: the sessions run Chief's own worker code too, so their calls ask Chief. `from`: the folder of an older
 * Chief, which runs until `upgrade`; of the places to wait it has only a report's `page-`, and only one that holds no uploads has that. `fromGit` and `fromOrchestrate`: the same for the Git and Orchestrate plugins. `reviews`: code work passes only with its thread's independent review, which most tests leave out. `baseMs`: how often a base is
 * asked for what others pushed, which is minutes otherwise. `hosts`: there are machines to lose, each asked for again
 * after `retryMs`. `stallMs`: how long a thread may rest without a report, which is minutes otherwise. `blockedMs`: how
 * often a merge that waits for changes in the way is looked at, which is a minute otherwise. `linesMs`: how often what a
 * thread does now is shown, which is five seconds otherwise.
 */
export async function world({
	workers = false,
	from,
	fromGit,
	fromOrchestrate,
	reviews = false,
	baseMs,
	hosts = false,
	retryMs = HOST_RETRY_MS,
	stallMs,
	blockedMs,
	linesMs,
}: {
	readonly workers?: boolean;
	readonly from?: string;
	readonly fromGit?: string;
	readonly fromOrchestrate?: string;
	readonly reviews?: boolean;
	readonly baseMs?: number;
	readonly hosts?: boolean;
	readonly retryMs?: number;
	readonly stallMs?: number;
	readonly blockedMs?: number;
	readonly linesMs?: number;
} = {}) {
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
		const filter = (path: string) =>
			basename(path) !== "test" && (!facets.includes(basename(path)) || (workers && basename(path) === "worker.ts"));
		cpSync(join(PLUGINS, name), copy, { recursive: true, filter });
		return copy;
	});
	addOldBoards(plugins[0]!);
	if (!reviews) withoutReviews(plugins[0]!);
	if (baseMs !== undefined) changeCopy(plugins[0]!, "reconcile.ts", "BASE_MS = 5 * MINUTE", `BASE_MS = ${baseMs}`);
	if (stallMs !== undefined) changeCopy(plugins[0]!, "reconcile.ts", "STALL_MS = 2 * MINUTE", `STALL_MS = ${stallMs}`);
	if (linesMs !== undefined) changeCopy(plugins[0]!, "reconcile.ts", "LINES_MS = 5_000", `LINES_MS = ${linesMs}`);
	if (blockedMs !== undefined) {
		changeCopy(plugins[0]!, "blocked.ts", "BLOCKED_MS = 60_000", `BLOCKED_MS = ${blockedMs}`);
		changeCopy(plugins[3]!, "machines.server.ts", "RETRY_MS = 30_000", `RETRY_MS = ${blockedMs}`);
	}
	if (hosts) {
		changeCopy(plugins[3]!, "machines.server.ts", "RETRY_MS = 30_000", `RETRY_MS = ${retryMs}`);
		changeCopy(plugins[3]!, "machines.server.ts", "FRESH_MS = 60_000", "FRESH_MS = 500");
		changeCopy(plugins[3]!, "machines.server.ts", "PROBE_MS = 20_000", "PROBE_MS = 3_000");
		changeCopy(plugins[0]!, "machines.ts", "WAYS_MS = 8_000", "WAYS_MS = 1_500");
		cpSync(join(import.meta.dirname, "hosts"), join(base, "plugins", "hosts"), { recursive: true });
		plugins.push(join(base, "plugins", "hosts"));
		Object.assign(process.env, { CHIEF_TEST_HOSTS: base });
	}
	const sent = join(base, "stop-once-sent");
	const settles = "await board.change(({ chief, tasks }) => {\n\t\t// Started fresh meanwhile";
	const waits = `while (existsSync(${JSON.stringify(sent)})) await sleep(50, root);`;
	changeCopy(plugins[0]!, "reconcile.ts", "import {", 'import { existsSync } from "node:fs";\nimport {');
	changeCopy(plugins[0]!, "reconcile.ts", settles, `${waits}\n\t${settles}`);
	const unsent = join(base, "stop-before-chief");
	const tellsChief =
		"await tellChief(\n\t\tside,\n\t\t{\n\t\t\ttext,\n\t\t\tentry: { kind: ChiefDigest.kind, data },\n\t\t\t// The same news";
	const holds = `while (existsSync(${JSON.stringify(unsent)})) await sleep(50, root);`;
	changeCopy(plugins[0]!, "reconcile.ts", tellsChief, `${holds}\n\t${tellsChief}`);
	const agesSoon = join(base, "merge-checks-age-soon");
	const age = "Date.now() - MERGE_CHECK_MS";
	const soon = `Date.now() - (existsSync(${JSON.stringify(agesSoon)}) ? 1_500 : MERGE_CHECK_MS)`;
	changeCopy(plugins[0]!, "reconcile.ts", age, soon);
	const unstoppable = join(base, "no-worker-stops");
	const stops = "export async function stopSession(session: SessionId, root: Call): Promise<void> {";
	const throws = `if (existsSync(${JSON.stringify(unstoppable)})) throw new Error("this worker can't be stopped");`;
	changeCopy(plugins[0]!, "thread.ts", "import {", 'import { existsSync } from "node:fs";\nimport {');
	changeCopy(plugins[0]!, "thread.ts", stops, `${stops}\n\t${throws}`);
	const cut = (at: Cut) => join(base, `cut-${at}`);
	const stopsAt = (at: Cut) => `while (existsSync(${JSON.stringify(cut(at))})) await sleep(20, root);`;
	const takes = "const letter = await board.change(";
	changeCopy(plugins[0]!, "reconcile.ts", takes, `${stopsAt("unsent")}\n${takes}`);
	const tells = "await sendTo({ host }, childSession!, input as Parameters<typeof sendTo>[2], root);";
	changeCopy(plugins[0]!, "reconcile.ts", tells, `${stopsAt("before")}\n${tells}\n${stopsAt("after")}`);
	const saves = "const { id: worktreeId, path: worktreePath, branch } = worktree;";
	changeCopy(plugins[0]!, "launch.ts", "import {", 'import { existsSync } from "node:fs";\nimport {');
	changeCopy(plugins[0]!, "launch.ts", saves, `${stopsAt("kept").replace("sleep(", "pauseFor(")}\n${saves}`);
	changeCopy(
		plugins[0]!,
		"launch.ts",
		"import {",
		'import { sleep as pauseFor } from "@earendil-works/pi-roam/v1";\nimport {',
	);
	const git1 = join(base, "plugins", "gd-git");
	const records = "const worktree = await keepMade(at, fields, ctx, id);";
	const stopped = stopsAt("made").replace("sleep(20, root)", "pauseFor(20, ctx)");
	changeCopy(git1, "worktrees/server.ts", records, `${stopped}\n${records}`);
	const gitImports =
		'import { existsSync } from "node:fs";\nimport { sleep as pauseFor } from "@earendil-works/pi-roam/v1";\n';
	changeCopy(git1, "worktrees/server.ts", "import {", `${gitImports}import {`);
	const anew = "const version = await versionOf(childSession!, prototype!, root);";
	changeCopy(plugins[0]!, "reconcile.ts", anew, `${stopsAt("show")}\n${anew}`);
	changeCopy(plugins[0]!, "server.ts", "import ", 'import { existsSync, readFileSync } from "node:fs";\nimport ');
	const clock = join(base, "report-clock");
	const reads = `existsSync(${JSON.stringify(clock)}) ? (Number(readFileSync(${JSON.stringify(clock)}, "utf8")) as typeof now.updatedAt) : epochNow()`;
	changeCopy(plugins[0]!, "server.ts", "const at = epochNow();", `const at = ${reads};`);
	const upload = (path: string, now: "held" | "begun") => join(base, `upload-${now}-${path}`);
	const copies = "const full = resolvedPath(folder, path);";
	/** Code that waits at the place `name`, an expression, while `holdUpload` of its value says so. */
	const pause = (name: string) => {
		const [held, begun] = (["held", "begun"] as const).map((now) => `${JSON.stringify(upload("", now))} + ${name}`);
		return `if (existsSync(${held})) writeFileSync(${begun}, "");\nwhile (existsSync(${held})) await pauseFor(20, ctx);`;
	};
	const imports =
		'import { existsSync, writeFileSync } from "node:fs";\nimport { sleep as pauseFor } from "@earendil-works/pi-roam/v1";';
	changeCopy(plugins[0]!, "proof.ts", "import ", `${imports}\nimport `);
	const paged =
		"const page = prototype && version ? await keepPage(now, { prototype, version }, upload, ctx) : undefined;";
	const more = imports.replace("existsSync, ", "");
	changeCopy(plugins[0]!, "server.ts", "import ", `${more}\nimport `);
	changeCopy(plugins[0]!, "server.ts", paged, `${paged}\n${pause('"page-" + report.outcome')}`);
	const verdict = "return direct(taskId, ctx, (ticket) => {\n\t\t\t\tcheckVerdict(";
	changeCopy(plugins[0]!, "server.ts", verdict, `${pause('"review"')}\n${verdict}`);
	const nextPiece = "const bytes = await read(";
	changeCopy(plugins[0]!, "proof.ts", nextPiece, `if (piece === 1) {\n${pause('"second-piece"')}\n}\n${nextPiece}`);
	const swept = `!existsSync(${JSON.stringify(upload("sweep", "held"))})`;
	changeCopy(plugins[0]!, "reconcile.ts", "if (unclaimed)", `if (unclaimed && ${swept})`);
	changeCopy(plugins[0]!, "proof.ts", copies, `${pause("path")}\n${copies}`);
	const unsaid = `existsSync(${JSON.stringify(cut("show"))}) ? undefined : version`;
	changeCopy(
		plugins[0]!,
		"server.ts",
		"askInReport(ticket, { approval, wasPersons }, at, { version, change })",
		`askInReport(ticket, { approval, wasPersons }, at, { version: ${unsaid}, change })`,
	);
	if (workers) {
		changeCopy(plugins[0]!, "worker.ts", "import ", 'import { existsSync } from "node:fs";\nimport ');
		const ends = "return { block: await api.memo<string>(ANSWERED, ANSWER_FOLLOWS, context) };";
		const stops = `if (existsSync(${JSON.stringify(cut("told"))})) await new Promise(() => {});`;
		changeCopy(plugins[0]!, "worker.ts", ends, `${stops}\n${ends}`);
	}
	const older = (
		[
			["gd-git", fromGit],
			["orchestrate", fromOrchestrate],
		] as const
	).flatMap(([name, folder]) => {
		if (folder === undefined) return [];
		const at = plugins[Object.keys(LEFT_OUT).indexOf(name)]!;
		const next = join(base, `next-${name}`);
		renameSync(at, next);
		cpSync(folder, at, {
			recursive: true,
			filter: (path) => basename(path) !== "test" && !LEFT_OUT[name]!.includes(basename(path)),
		});
		return [{ at, next }];
	});
	const next = join(base, "next-chief");
	/** Chief as the sessions of the version that runs know it: an older one serves no newer contract. */
	let kind = ChiefKind;
	if (from !== undefined) {
		renameSync(plugins[0]!, next);
		cpSync(from, plugins[0]!, {
			recursive: true,
			filter: (path) => basename(path) !== "test" && !LEFT_OUT.chief!.includes(basename(path)),
		});
		const modules = join(base, "node_modules");
		symlinkSync(join(PLUGINS, "..", "node_modules"), modules);
		const older = pathToFileURL(join(plugins[0]!, "contract.ts")).href;
		kind = ((await import(older)) as typeof import("../contract.ts")).ChiefKind;
		rmSync(modules);
		if (readFileSync(join(plugins[0]!, "server.ts"), "utf8").includes("const added = unused;")) {
			const copied = "const added = unused;";
			changeCopy(plugins[0]!, "server.ts", copied, `${copied}\n${pause('"page-" + report.outcome')}`);
			changeCopy(plugins[0]!, "server.ts", "import ", `${imports}\nimport `);
			const drops = "const dropProof = async (files: string[]) => {";
			const dies = `if (existsSync(${JSON.stringify(upload("drop", "held"))})) return;`;
			changeCopy(plugins[0]!, "server.ts", drops, `${drops}\n${dies}`);
		}
	}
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
		const held = await ctx.get(kind.contract, { workspace: at, thing: idOf(ChiefKind, rows.at(-1)!)! });
		return withTicks(held, "edit")!;
	};
	type Held = Awaited<ReturnType<typeof held>>;
	/** What session `session`'s agent does. */
	const agent = <T>(session: SessionId, run: (board: Held, ctx: Call) => Promise<T>) =>
		as({ kind: "worker", session }, async (ctx) => run(await held(session, ctx), ctx));
	const person = <T>(run: (board: Held, ctx: Call) => Promise<T>, at: WorkspaceId = project) =>
		as(owner, async (ctx) => run(await held(at, ctx), ctx));
	const models =
		from === undefined
			? { defaultModel: quiet, reader: quiet, reviewer: quiet }
			: // An older Chief had a model for each of a ticket's slots.
				({ models: { lead: quiet, worker: quiet, reviewer: quiet } } as object);
	await person((shared, ctx) => shared.setRules({ chiefModel: quiet, ...models }, ctx), pi);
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
		quiet,
		model,
		person,
		agent,
		board,
		chief,
		/** What the project's Chief does. */
		asChief: async <T>(run: (board: Held, ctx: Call) => Promise<T>) => agent(await chief(), run),
		/** What a ticket of an older Chief needs to be run as one is now, without a review of its thread's. */
		olderTicket: () => (kind === ChiefKind ? {} : ({ slot: "worker" } as object)),
		ticket: async (id: string, done: (ticket: Ticket) => boolean): Promise<Ticket> =>
			(await board(({ tasks }) => tasks[id] !== undefined && done(tasks[id]))).tasks[id]!,
		lead: (done: (lead: Lead) => boolean) => person((now, ctx) => until(now.lead, done, within("the lead", ctx))),
		otherProject: (name: string) => made("project", pi, name, { folder: ids.folder(other) }),
		session: async (name: string, at: WorkspaceId = project): Promise<SessionId> =>
			sessionOf(await made("session", at, name, { shared: true, model: quiet })),
		/** A widget in `session`, as its designer makes one. */
		widget: (session: SessionId, html = "<p>Tabs</p>") =>
			asServer(async (ctx) => {
				const args = { workspace: session, name: "Directions", input: { html }, by };
				return (await makeThing(await ctx.get(Things, {}), WidgetKind, args, ctx)).thing;
			}),
		/** Writes a prototype's next version in place. */
		rewrite: (session: SessionId, widget: WidgetId, html = "<p>Tabs, changed</p>") =>
			asServer(async (ctx) => {
				const held = await ctx.get(WidgetKind.contract, { workspace: session, thing: widget });
				return withTicks(held, "write")!.writeVersion({ html }, ctx);
			}),
		/** Removes a prototype for good, with every version. */
		discard: (session: SessionId, widget: WidgetId) =>
			asServer(async (ctx) => {
				const place = withTicks(await ctx.get(Workspace, { workspace: session }), "move")!;
				return place.removeThing({ thing: widget }, ctx);
			}),
		archive: (session: SessionId) =>
			asServer(async (ctx) => {
				const place = withTicks(await ctx.get(Workspace, { workspace: project }), "move")!;
				return place.archiveWorkspace({ workspace: session, archived: true }, ctx);
			}),
		isArchived: (session: SessionId) =>
			asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				return (await things.archivedOf({ workspaces: [session] }, ctx))[0]?.archived;
			}),
		/** A machine of its own, which `lose` takes away. */
		host: (name: string) =>
			asServer(async (ctx) => {
				const args = { workspace: pi, name, input: {}, by };
				return (await makeThing(await ctx.get(Things, {}), TestHost, args, ctx)).thing;
			}),
		/** Has what the project starts from now on work on `machine`. */
		workOn: (machine: MachineId) =>
			asServer(async (ctx) => {
				const list = await ctx.get(ThingsList, {
					workspace: project,
					kind: SessionDefaultsKind.name,
					from: "here",
				});
				const { rows } = await until(list.list, (now) => now.rows.length > 0, within("the defaults", ctx));
				const thing = idOf(SessionDefaultsKind, rows[0]!)!;
				const defaults = await ctx.get(SessionDefaultsKind.contract, { workspace: project, thing });
				const location = { kind: "folder", location: { machine, folder: ids.folder(repo) } } as const;
				await withTicks(defaults, "edit")!.setFields({ location }, ctx);
				const session = await chief();
				const agents = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
				const [row] = (await until(agents.list, (now) => now.rows.length > 0, within("the agent", ctx))).rows;
				const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
				await withTicks(agent, "configure")!.moveLocation({ location: location.location }, ctx);
			}),
		/** Has the agents on `machine` see it as a Windows one from now on. */
		asWindows: (machine: MachineId) => writeFileSync(hostFile("windows", machine), ""),
		/** `silent`: it answers nothing, where it would refuse otherwise. */
		lose: (machine: MachineId, how: "silent" | "" = "") => writeFileSync(hostFile("out", machine), how),
		/** Takes it away right after a command with `words` did its work there. */
		loseAfter: (machine: MachineId, words: string) => writeFileSync(hostFile("lost-after", machine), words),
		findAgain: (machine: MachineId) => {
			rmSync(hostFile("lost-after", machine), { force: true });
			rmSync(hostFile("out", machine));
		},
		/** When the plugin in folder `by` tried it while it was out. */
		tries: (machine: MachineId, by: string): number[] =>
			existsSync(hostFile("tried", machine))
				? readFileSync(hostFile("tried", machine), "utf8")
						.trim()
						.split("\n")
						.flatMap((each) => (each.startsWith(`${by} `) ? [Number(each.split(" ")[1])] : []))
				: [],
		/** Has `session` answer with `model` from its next request on. */
		setModel: (session: SessionId, model: ModelChoice) =>
			asServer(async (ctx) => {
				const agents = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
				const [row] = (await until(agents.list, (now) => now.rows.length > 0, within("the agent", ctx))).rows;
				const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
				const conversation = (await until(agent.main, (key) => key !== null, within("the conversation", ctx)))!;
				await withTicks(agent, "configure")!.setModel({ conversation, model }, ctx);
			}),
		/** What `session`, or its subagent `name`, was told, once `text` is part of it. */
		heard: (
			session: SessionId,
			text: string,
			role: Message["role"] = "user",
			name?: string,
		): Promise<readonly string[]> =>
			as(owner, async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
				const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
				const own = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
				const main = (await until(own.main, (key) => key !== null, within("the conversation", ctx)))!;
				const { rows } = name === undefined ? { rows: [] } : await until(own.subagents, () => true, ctx);
				const at = rows.find((each) => each.name === name)?.conversation ?? main;
				const conversation = withTicks(await ctx.get(AgentConversation, { session, conversation: at }), "read")!;
				for (const waits = within(text, ctx); ; await sleep(100, waits)) {
					const { items } = await conversation.entries({ limit: 100, order: "ascending" }, waits);
					const told = (items as readonly { readonly model?: readonly Message[] }[])
						.flatMap(({ model = [] }) => model)
						.flatMap((message) => (message.role === role ? [JSON.stringify(message.content)] : []));
					if (told.some((each) => each.includes(text))) return told;
				}
			}),
		stop: (session: SessionId) => asServer(async (ctx) => (await ctx.get(SessionControl, { session })).stop({}, ctx)),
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
		/** Has the board stop before it sends Chief its next news, until the next `restart`. */
		stopBeforeChief: () => writeFileSync(unsent, ""),
		/** Has Pi hang at `at` of the next letter to a thread, until the next restart or `goOn`. */
		cutMail: (at: Cut) => writeFileSync(cut(at), ""),
		/** Has a merge check count as old after 1.5 seconds. */
		ageMergeChecks: () => writeFileSync(agesSoon, ""),
		goOn: (at: Cut) => rmSync(cut(at)),
		/** Has every report from now on come in at the same millisecond. */
		stopReportClock: () => writeFileSync(clock, `${Date.now()}`),
		/** Has the upload of `path`, named from the thread's folder, wait; `page-` and a report's outcome: that report, once its files are copied; `review`: a verdict before it is written; `second-piece`: before that of any file; `drop`: what an older Chief removes of a report that failed; `sweep`: what the board reclaims as it starts. `begun`: once it does. */
		holdUpload: (path: string) => {
			rmSync(upload(path, "begun"), { force: true });
			writeFileSync(upload(path, "held"), "");
			return {
				begun: async () => {
					for (const waits = within(path, context); !existsSync(upload(path, "begun")); ) await sleep(20, waits);
				},
				goOn: () => rmSync(upload(path, "held")),
			};
		},
		/** From now on no thread's worker takes a stop. */
		refuseStops: () => writeFileSync(unstoppable, ""),
		/** The project's board as the server's own code names it. */
		boardThing: () =>
			asServer(async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: project, kind: ChiefKind.name, from: "here" });
				const { rows } = await until(things.list, (now) => now.rows.length > 0, within("a board", ctx));
				return idOf(ChiefKind, rows[0]!)!;
			}),
		/** Puts a new version of Chief in place while the server runs, as a deploy does. */
		reload: async () => {
			// Not a comment: a build leaves those out, and an equal one is not put in place.
			appendFileSync(join(plugins[0]!, "server.ts"), "\nconsole.debug();\n");
			await server.apply(context);
		},
		/** Puts this checkout's Chief in place of the older one while the server runs. */
		upgrade: async () => {
			rmSync(plugins[0]!, { recursive: true });
			cpSync(next, plugins[0]!, { recursive: true });
			for (const { at, next } of older) {
				rmSync(at, { recursive: true });
				cpSync(next, at, { recursive: true });
			}
			await server.apply(context);
			kind = ChiefKind;
		},
		restart: async () => {
			for (const stop of [sent, unsent]) rmSync(stop, { force: true });
			for (const at of ["made", "kept", "unsent", "before", "after", "told", "show"] as const)
				rmSync(cut(at), { force: true });
			// The next server of a real Pi is another process, which has none of this one's memory.
			Reflect.deleteProperty(globalThis, Symbol.for("gdezan.chief.proof-uploads"));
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
