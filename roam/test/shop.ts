// A Pi as untidy as a real one, for the tests of any plugin that draws projects and sessions: private projects, names too
// long for the sidebar, a pinned session, a question that waits, two machines and two clones of one repository.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	MyMarks,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { machineHome, reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { DESK_OFF, Desk } from "./desk/contract.ts";

export const GAPS = "Show gaps when a station sleeps";
export const OUTAGES = "Stop losing readings during outages";
export const STORAGE = "Move sensor storage to SQLite";
export const CERTIFICATES = "Rotate the tunnel certificates";
export const EXPORT = "Export notes as CSV, with a column for each tag and each place";
export const QUESTION = "Should I keep the old JSON files after the import?";
/** The second machine's name: none a computer that runs the tests has, so that the two are told apart. */
export const DESK = "atlas";
/** What the model answers when asked for `GAPS`'s next prompt. */
export const NEXT = "Run the tests";

export type Shop = {
	readonly page: OpenedPage;
	readonly pi: WorkspaceId;
	/** On both machines: `GAPS` and `OUTAGES` here, `STORAGE` with its question on the desk, `CERTIFICATES` pinned. */
	readonly shop: WorkspaceId;
	/** On this machine alone, with `EXPORT`. */
	readonly notes: WorkspaceId;
	readonly sessions: Readonly<Record<string, SessionId>>;
	/** Starts one more session in `workspace`, in `folder` or else the clone on that machine. */
	readonly start: (
		workspace: WorkspaceId,
		name: string,
		on: "here" | "desk",
		script: readonly string[],
		folder?: string,
	) => Promise<SessionId>;
	/** One more project, with no session. */
	readonly project: (name: string) => Promise<WorkspaceId>;
	/** The shop's folder here, and on the desk. */
	readonly folder: string;
	readonly deskFolder: string;
	/** Takes the desk off, as a computer that sleeps. */
	readonly deskOff: () => Promise<void>;
	readonly close: () => Promise<void>;
};

/**
 * Keeps what the page sends from here on, recorded in `window.sent`, until `deliver()`; `resume()` also lets the rest go
 * as it comes.
 */
export const holdRequests = (browser: OpenedPage["browser"]) =>
	browser.evaluate(`{
		const send = WebSocket.prototype.send;
		const held = [];
		const text = new TextDecoder();
		window.sent = [];
		WebSocket.prototype.send = function (data) {
			sent.push(typeof data === "string" ? data : text.decode(data));
			held.push(() => send.call(this, data));
		};
		window.deliver = () => { for (const each of held.splice(0)) each(); };
		window.resume = () => { WebSocket.prototype.send = send; deliver(); };
	}`);

/** Opens the shop's page with `plugins`, by their folders; the caller closes it. */
export async function openShop(plugins: readonly string[], viewport: Viewport = DESKTOP): Promise<Shop> {
	const page = await openPage(
		{
			plugins: [
				...plugins,
				...(plugins.some((path) => basename(path) === "questions")
					? []
					: [join(import.meta.dirname, "..", "plugins", "questions")]),
				join(import.meta.dirname, "desk"),
				TEST_MODEL_PROVIDER,
			],
			as: owner,
			viewport,
			colorScheme: "dark",
		},
		context,
	);
	const close = async () => {
		delete process.env[DESK_OFF];
		await page.close(context);
	};
	try {
		return { page, ...(await fill(page)), close };
	} catch (error) {
		await close();
		throw error;
	}
}

async function fill(page: OpenedPage): Promise<Omit<Shop, "page" | "close">> {
	const { server } = page;
	const by = { kind: "person", person: page.as.person } as const;
	const folders = await clones();
	return server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { thing: desk } = await makeThing(things, Desk, { workspace: pi, name: DESK, input: {}, by }, ctx);
		const devices = await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" });
		const [device] = (await until(devices.list, ({ rows }) => rows.length > 0, within("this device", ctx)))!.rows;
		const project = (name: string) =>
			server.host.root(async (own) => {
				const input = { folder: ids.folder(folders.here), private: true };
				const at = await own.get(Things, {});
				return (await makeWorkspace(at, Project, { workspace: pi, name, input, by }, own)).workspace;
			}, context);
		const shop = await project("shop");
		const notes = await project("Field notes from every tide station we run");

		const sessions: Record<string, SessionId> = {};
		const here = { machine: device!.thing as MachineId, folder: ids.folder(folders.here) };
		const there = { machine: desk as MachineId, folder: ids.folder(folders.desk) };
		const make = async (
			ctx: Ctx,
			workspace: WorkspaceId,
			name: string,
			location: typeof here,
			script: readonly string[],
		) => {
			const things = await ctx.get(Things, {});
			const provider = await testModelProvider(server, { workspace, by: page.as, script, name }, context);
			const input = {
				model: { provider, model: ids.model("faux-1"), thinking: "off" },
				location: { kind: "folder", location },
			} as const;
			const made = await makeWorkspace(things, SessionWorkspace, { workspace, name, input, by }, ctx);
			const session = sessionOf(made.workspace);
			await say(page, session, "Go on.");
			return session;
		};
		const session = async (
			workspace: WorkspaceId,
			name: string,
			location: typeof here,
			script: readonly string[],
		) => {
			sessions[name] = await make(ctx, workspace, name, location, script);
		};
		const start: Shop["start"] = (workspace, name, on, script, folder) => {
			const at = on === "here" ? here : there;
			const location = folder === undefined ? at : { ...at, folder: ids.folder(folder) };
			return server.host.root((own) => make(own, workspace, name, location, script), context);
		};
		await session(shop, CERTIFICATES, here, ["Rotated."]);
		await session(shop, GAPS, here, ["Done.", NEXT]);
		await session(shop, OUTAGES, here, ["Fixed."]);
		const options = [{ label: "Keep" }, { label: "Delete" }];
		const asks = { context: "The import is done.", questions: [{ question: QUESTION, options }] };
		await session(shop, STORAGE, there, [callAnswer("ask_user_question", asks), "Done."]);
		await session(notes, EXPORT, here, ["Exported."]);

		const pinned = sessions[CERTIFICATES]!;
		await asPerson(page, async (own) => {
			const marks = await own.get(MyMarks, {});
			await marks.set({ workspace: pinned, row: pinned, mark: "pi.coding.pinned", value: true }, own);
		});
		const deskOff = async () => {
			process.env[DESK_OFF] = "1";
			await server.host.root(async (own) => {
				await reconnectMachine(there.machine, own);
				await machineHome(pi, there.machine, own).catch(() => undefined);
			}, context);
		};
		return { pi, shop, notes, sessions, start, project, folder: here.folder, deskFolder: there.folder, deskOff };
	}, context);
}

/** Two clones of one repository, the same file changed in both, the second one on a branch of its own. */
async function clones(): Promise<{ readonly here: string; readonly desk: string }> {
	const root = await mkdtemp(join(tmpdir(), "shop-"));
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });
	const origin = join(root, "origin");
	await mkdir(origin);
	git(origin, "init", "-q", "-b", "main");
	await writeFile(join(origin, "store.ts"), "one\n");
	git(origin, "add", ".");
	git(origin, "commit", "-qm", "First");
	const clone = async (parent: string) => {
		await mkdir(join(root, parent));
		git(join(root, parent), "clone", "-q", origin, "shop");
		await writeFile(join(root, parent, "shop", "store.ts"), `${parent}\n`);
		return join(root, parent, "shop");
	};
	const here = await clone("here");
	const desk = await clone("desk");
	git(desk, "switch", "-qc", "sqlite-storage");
	await writeFile(join(desk, "import.ts"), "new\n");
	git(desk, "add", "import.ts");
	git(desk, "commit", "-qm", "Import");
	return { here, desk };
}

const asPerson = async <T>(page: OpenedPage, run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	(await page.server.client(page.as, context)).root(run, context);

const say = (page: OpenedPage, session: SessionId, text: string) =>
	asPerson(page, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx)))!.rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const send = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "send")!;
		await send.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
