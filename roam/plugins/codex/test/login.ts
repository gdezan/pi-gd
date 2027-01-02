import {
	BACKGROUND_CONTEXT as ctx,
	idOf,
	type SessionId,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { builtInKindOf, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, type TestServer, within } from "@earendil-works/pi-roam/v1/testing";
import { ASTRA } from "../contract.ts";
export async function login(server: TestServer, provider = "openai", session?: SessionId) {
	return server.host.root(async (c) => {
		const things = await c.get(Things, {});
		await until((await c.get(OneThing, { kind: FileVaultKind.name })).thing, (id) => id !== "", within("vault", c));
		const person = await things.owner({}, c);
		const workspace = session ?? (await things.pi({}, c));
		const kind = builtInKindOf(provider)!;
		const signIns = await c.get(CredentialSignIns, { person });
		const attempt = await signIns.hold(
			{
				flow: flowOf(kind),
				credential: {
					type: "oauth",
					access: `test.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: session ?? "test-account" } })).toString("base64url")}.test`,
					refresh: "refresh",
					expires: Date.now() + 3600000,
				},
			},
			c,
		);
		const { thing } = await makeThing(
			things,
			kind,
			{ workspace, name: "OpenAI", input: { attempt }, by: { kind: "person", person } },
			c,
		);
		return {
			workspace,
			model: { provider: thing as ProviderId, model: ids.model(ASTRA), thinking: "high" } as const,
		};
	}, ctx);
}
export async function choose(
	server: TestServer,
	session: SessionId,
	model: Awaited<ReturnType<typeof login>>["model"],
) {
	const client = await server.client(await owner(server, ctx), ctx);
	return client.root(async (c) => {
		const things = await c.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("agent", c))).rows;
		const agent = await c.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const conversation = (await until(agent.main, (k) => k !== null, within("main", c)))!;
		await withTicks(agent, "configure")!.setModel({ conversation, model }, c);
		return conversation;
	}, ctx);
}
