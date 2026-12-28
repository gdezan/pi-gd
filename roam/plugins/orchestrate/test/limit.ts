// A provider that runs into its usage limit when a test wants it to, and that Provider usage then has on cooldown.
import { type Context, idOf, sessionOf, ThingsList, until, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, type TestServer, within } from "@earendil-works/pi-roam/v1/testing";
import { LIMITED_MODELS, LimitedProvider, scripted, testLimitedPlugin } from "../../../test/limited/contract.ts";

type Server = Pick<TestServer, "host" | "client">;

/** Makes the provider, named Claude, in Pi. */
export const limitedProvider = (server: Server, context: Context): Promise<ProviderId> =>
	server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const workspace = await things.pi({}, root);
		const by = { kind: "plugin", plugin: testLimitedPlugin.name } as const;
		const input = { type: "anthropic", token: "claude-token" };
		return (await makeThing(things, LimitedProvider, { workspace, name: "Claude", input, by }, root))
			.thing as ProviderId;
	}, context);

/** A session of its own, with its own worker process, runs into the limit of `provider`, which resets in `resetsIn` ms. */
export async function hitLimit(
	server: Server,
	provider: ProviderId,
	resetsIn: number,
	context: Context,
): Promise<void> {
	const person = await owner(server, context);
	const model = { provider, model: ids.model(LIMITED_MODELS[0]!.id), thinking: "off" } as const;
	const session = await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const by = { kind: "person", person: person.person } as const;
		const made = { workspace: await things.pi({}, root), name: "Tide gaps", input: { model }, by };
		return sessionOf((await makeWorkspace(things, SessionWorkspace, made, root)).workspace);
	}, context);
	await (await server.client(person, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx));
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const conversation = await ctx.get(AgentConversation, { session, conversation: main });
		const parts = [scripted({ resetsIn })];
		await withTicks(conversation, "send")!.submit({ parts, whenBusy: "steer", requestId: uuidv7() }, ctx);
		await until(
			agent.conversations!,
			(list) => list.rows.some(({ run }) => run.kind === "failed"),
			within("the failed run", ctx),
		);
	}, context);
}
