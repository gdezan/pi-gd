// A session's texts for an agent of any session: a session's worker admits no other session's worker, so the server
// asks it, once the caller's own access to that session allows it.
import {
	type Ctx,
	forbidden,
	type Host,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SessionText } from "./contract.ts";
import { messages } from "./messages.ts";

type Server = Pick<Host<PiRoamPrincipal>, "root">;

export function regenerateName(server: Server, session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	return asServer(server, session, "configure", ctx, async (root) => {
		await (await root.get(SessionText, { session })).regenerateName!({}, root);
		return { name: (await root.get(Workspace, { workspace: session })).info.value.name };
	});
}

export function readSuggestion(server: Server, session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	return asServer(server, session, "read", ctx, async (root) => ({
		text: (await (await root.get(SessionText, { session })).current!({}, root))?.text ?? null,
	}));
}

/** `run` as the server, for a caller holding `tick` on the session's agent. */
async function asServer<T>(
	server: Server,
	session: SessionId,
	tick: "configure" | "read",
	ctx: Ctx<PiRoamPrincipal>,
	run: (root: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const { principal } = ctx;
	if (principal === undefined) throw notAllowed();
	return server.root(async (root) => {
		const access = await root.get(SessionAccess, { session, callerKey: callerKey(principal) });
		const given = await until(access.answer, (now) => now !== undefined, root);
		if (!given?.ticks.includes(tick)) throw notAllowed();
		return run(root);
	}, ctx);
}

const notAllowed = () =>
	forbidden("text-generator: you have no access to that session, or too little", {
		message: messages.message("sessionNotAllowed"),
	});
