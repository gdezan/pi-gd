// A session whose model starts subagents, each on a model with a script of its own.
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
import { AgentConversation, AgentKind, type SendPart, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, type PagePerson, type TestServer, testModelProvider, within } from "@earendil-works/pi-roam/v1/testing";

export type World = { readonly server: TestServer; readonly owner: PagePerson };
/** The `model` argument of a spawn that runs on the script named so. */
export type Models = (name: string) => { provider: string; model: string; thinking: "off" };

/** Makes the session: `main` is its model's script, given the models of `subagents`, their scripts by name. */
export async function newSession(
	{ server, owner }: World,
	subagents: Readonly<Record<string, readonly string[]>>,
	main: (models: Models) => readonly string[],
): Promise<{ readonly session: SessionId; readonly address: string; readonly folder: string }> {
	const folder = await mkdtemp(join(tmpdir(), "threads-"));
	return server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "notes", input: { folder: ids.folder(folder) }, by },
			ctx,
		);
		const provider = (name: string, script: readonly string[]) =>
			testModelProvider(server, { workspace, by: owner, name, script: [...script] }, context);
		const made = new Map<string, string>();
		for (const [name, script] of Object.entries(subagents)) made.set(name, await provider(name, script));
		const script = main((name) => ({ provider: made.get(name)!, model: "faux-1", thinking: "off" }));
		const model = { provider: await provider("Main", script), model: ids.model("faux-1"), thinking: "off" } as const;
		const session = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace, name: "Export notes as CSV", input: { model }, by },
			ctx,
		);
		return {
			session: sessionOf(session.workspace),
			address: `/w/${pi}/${workspace}/${session.workspace}?app=pi.coding.app`,
			folder,
		};
	}, context);
}

export async function say(
	{ server, owner }: World,
	session: SessionId,
	...parts: readonly [string, ...SendPart[]]
): Promise<void> {
	await (await server.client(owner, context)).root(async (ctx) => {
		const send = withTicks(await mainOf(session, ctx), "send")!;
		await send.submit({ parts: [...parts], whenBusy: "steer", requestId: uuidv7() }, ctx);
	}, context);
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}
