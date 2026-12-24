// A session whose model asks questions, and what its owner and its model see of it.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	type PagePerson,
	type TestServer,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { ASK_TOOL, type Question } from "../contract.ts";

export const PLUGIN = join(import.meta.dirname, "..");
export type World = { readonly server: () => TestServer; readonly owner: PagePerson };

/** The model's script: one call of the tool, then "Done.". */
export const asking = (questions: readonly Question[], why = "The queue has to survive a restart.") =>
	callAnswer(ASK_TOOL, { ...(why === "" ? {} : { context: why }), questions: questions as never });

export async function newSession(
	{ server, owner }: World,
	script: readonly string[],
): Promise<{ readonly session: SessionId; readonly address: string }> {
	const folder = await mkdtemp(join(tmpdir(), "questions-"));
	return server().host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Shop", input: { folder: ids.folder(folder) }, by },
			ctx,
		);
		const provider = await testModelProvider(server(), { workspace, by: owner, script: [...script] }, context);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace, name: "Checkout", input: { model }, by },
			ctx,
		);
		return {
			session: sessionOf(made.workspace),
			address: `/w/${pi}/${workspace}/${made.workspace}?app=pi.coding.app`,
		};
	}, context);
}

export async function say(world: World, session: SessionId, text: string): Promise<void> {
	await as(world, async (ctx) => {
		const send = withTicks(await mainOf(session, ctx), "send")!;
		await send.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
}

export async function stop(world: World, session: SessionId): Promise<void> {
	await as(world, async (ctx) => withTicks(await mainOf(session, ctx), "stop")!.abort(ctx));
}

/** What the model got back from its calls, once it said "Done.". */
export function results(world: World, session: SessionId): Promise<readonly string[]> {
	return as(world, async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		const view = (await until(
			read.view,
			(now) => texts(now, "assistant").includes("Done."),
			within("the end", ctx),
		))!;
		return texts(view, "toolResult");
	});
}

function texts(view: unknown, role: "assistant" | "toolResult"): readonly string[] {
	return ((view as ConversationView | null)?.entries ?? []).flatMap(({ model }) =>
		(model ?? []).flatMap((message) =>
			message.role === role ? [message.content.map((part) => (part.type === "text" ? part.text : "")).join("")] : [],
		),
	);
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

export async function as<T>({ server, owner }: World, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await server().client(owner, context)).root(fn, context);
}
