// A Pi with Antigravity added, a stand-in for agy that does what a test's script says, and what came of it.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, type PagePerson, type TestServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { makeAntigravity, TEST_ANTIGRAVITY } from "../../../test/fake-agy/agy.ts";
import { AntigravityKind } from "../contract.ts";

export const PLUGIN = join(import.meta.dirname, "..");
export const beside = (name: string) => join(PLUGIN, "..", name);
export const PLUGINS = [...TEST_ANTIGRAVITY];
export const PROBE = join(PLUGIN, "..", "..", "test", "fake-agy");

export type World = {
	readonly server: TestServer;
	readonly owner: PagePerson;
	readonly pi: WorkspaceId;
	readonly project: WorkspaceId;
	readonly provider: string;
	readonly folder: string;
};

export async function newWorld(server: TestServer, owner: PagePerson): Promise<World> {
	const folder = await mkdtemp(join(tmpdir(), "tide-"));
	return server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const pi = await things.pi({}, ctx);
		const { workspace: project } = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Tide log", input: { folder: ids.folder(folder) }, by },
			ctx,
		);
		const { provider } = await makeAntigravity(server, pi, owner, context);
		const held = await ctx.get(AntigravityKind.contract, { workspace: pi, thing: provider as never });
		await until(held.models, ({ rows }) => rows.length > 0, within("agy's models", ctx));
		return { server, owner, pi, project, provider, folder };
	}, context);
}

export const gemini = ({ provider }: World, model = "gemini-helium") =>
	({ provider: provider as never, model: ids.model(model), thinking: "low" }) as const;

export async function newSession(
	world: World,
	model: { readonly provider: string; readonly model: string; readonly thinking: string } = gemini(world),
	name = "Tide gaps",
): Promise<{ readonly session: SessionId; readonly address: string }> {
	return world.server.host.root(async (ctx) => {
		const { workspace } = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{
				workspace: world.project,
				name,
				input: { model: model as never },
				by: { kind: "person", person: world.owner.person },
			},
			ctx,
		);
		return {
			session: sessionOf(workspace),
			address: `/w/${world.pi}/${world.project}/${workspace}?app=pi.coding.app`,
		};
	}, context);
}

export const as = async <T>({ server, owner }: World, run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
	(await server.client(owner, context)).root(run, context);

export async function agentOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
	return ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
}

export async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const agent = await agentOf(session, ctx);
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

export const say = (world: World, session: SessionId, text: string, whenBusy: "steer" | "followUp" = "steer") =>
	as(world, async (ctx) => {
		const send = withTicks(await mainOf(session, ctx), "send")!;
		await send.submit({ parts: [text], whenBusy, requestId: uuidv7() }, ctx);
	});

/** Says `before`, a file of the project as a mention, and `after`. */
export const mentioning = (world: World, session: SessionId, file: string, before: string, after: string) =>
	as(world, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: world.pi, kind: ThisDevice.name, from: "" });
		const [device] = (await until(things.list, ({ rows }) => rows.length > 0, within("this device", ctx))).rows;
		const subject = { machine: device!.thing, path: join(world.folder, file) };
		const mention = { kind: "mention", type: "pi.files.file" as never, subject, label: file } as const;
		const send = withTicks(await mainOf(session, ctx), "send")!;
		await send.submit({ parts: [`${before} `, mention, after], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});

export const stop = (world: World, session: SessionId) =>
	as(world, async (ctx) => withTicks(await mainOf(session, ctx), "stop")!.abort(ctx));

/** Waits until the main conversation's view passes `test`. */
export const seen = (world: World, session: SessionId, what: string, test: (view: ConversationView) => boolean) =>
	as(world, async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		return (await until(
			read.view,
			(view) => view !== null && test(view as unknown as ConversationView),
			within(what, ctx),
		)) as unknown as ConversationView;
	});

type Live = { readonly run?: object; readonly runFailure?: { readonly reason: string; readonly detail?: string } };
export const liveOf = (view: ConversationView) => (view.docs["pi.live"] ?? {}) as Live;
/** The view once the run that started after `after` entries ended. */
export const idle = (world: World, session: SessionId, after = 0) =>
	seen(
		world,
		session,
		"the end of the run",
		(view) =>
			liveOf(view).run === undefined &&
			view.entries.length > after &&
			(liveOf(view).runFailure !== undefined || view.entries.at(-1)?.model?.[0]?.role === "assistant"),
	);

/** The conversation as lines: what was said, and each call with its result. */
export function linesOf(entries: readonly EntryRecord[]): string[] {
	const words = (content: unknown) =>
		typeof content === "string"
			? content
			: (content as { type: string; text?: string }[]).map(({ text }) => text ?? "").join("");
	return entries.flatMap(({ kind, model }) => {
		if (kind === "pi.things.request") return ["request"];
		return (model ?? []).flatMap((message) => {
			if (message.role === "assistant")
				return [
					...message.content.map((part) =>
						part.type === "text"
							? `says: ${part.text}`
							: part.type === "toolCall"
								? `${part.name} ${part.arguments.action}: ${part.arguments.text}`
								: "thinks",
					),
					...(message.errorMessage === undefined ? [] : [`error: ${message.errorMessage}`]),
				];
			if (message.role === "toolResult")
				return [`${message.isError ? "failed" : "result"}: ${words(message.content)}`];
			return message.role === "user" ? ["person"] : [];
		});
	});
}

/** The request the owner may answer now, once there is one. */
export const waiting = (world: World) =>
	as(world, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		for (;;) {
			const revision = inbox.revision.value;
			const [row] = (await inbox.actionablePage({ limit: 1 }, ctx)).rows;
			if (row !== undefined) return row;
			await until(inbox.revision, (now) => now !== revision, within("a request", ctx));
		}
	});
export const openRequests = (world: World) =>
	as(world, async (ctx) => (await ctx.get(RequestInbox, {})).count({}, ctx));
export async function decide(world: World, answer: unknown) {
	const { request } = await waiting(world);
	await as(world, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: answer as never }, ctx));
	return request;
}

/** The provider as the owner sees it. */
export const provider = <T>(world: World, run: (held: Provider, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	as(world, async (ctx) => run(await hold(world, ctx), ctx));
type Provider = Awaited<ReturnType<typeof hold>>;
const hold = (world: World, ctx: Ctx<PiRoamPrincipal>) =>
	ctx.get(AntigravityKind.contract, { workspace: world.pi, thing: world.provider as never });

export const configure = (world: World, change: { approvals?: "ask" | "edits" | "all"; claude?: boolean }) =>
	provider(world, async (held, ctx) => void (await withTicks(held, "edit")!.configure(change, ctx)));

export const chooseModel = (
	world: World,
	session: SessionId,
	model: { readonly provider: string; readonly model: string; readonly thinking: string },
) =>
	as(world, async (ctx) => {
		const agent = await agentOf(session, ctx);
		const conversation = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		await withTicks(agent, "configure")!.setModel({ conversation, model: model as never }, ctx);
		// The worker hears of it a moment later, as after a pick on the page.
		await new Promise((resolve) => setTimeout(resolve, 500));
	});
