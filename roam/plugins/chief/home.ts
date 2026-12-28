// Chief's conversation: an ordinary session of the project, made at the first message or report and replaced by a fresh
// one when a person asks. What it says to and hears from the board goes by the board, so a new one takes over at once.
import {
	BACKGROUND_CONTEXT,
	epochNow,
	reportError,
	type SessionId,
	type Source,
	sessionOf,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { chiefPlugin } from "./plugin.ts";
import { type BoardSide, type Call, type ChiefThingId, handOver, projectOf, rulesAt } from "./project-board.ts";
import { ASIDE_WITHIN, archiveSession, presenceOf, SEND_WITHIN, sendTo, stopSession, within } from "./thread.ts";

/** By board, so that calls side by side make one conversation. */
const making = new Map<ChiefThingId, Promise<SessionId>>();

/** The conversation, made by `by` where there is none. */
export function conversationOf(side: BoardSide, by: Source): Promise<SessionId> {
	const { thing, board, host } = side;
	const made =
		making.get(thing) ??
		host
			.root(
				async (root) => {
					const { session } = board.value.value.chief;
					const presence = session === null ? "removed" : await presenceOf(session, root);
					// An archived session is given to nobody.
					if (presence === "archived") await archiveSession(side, session!, false, root);
					if (presence !== "removed") return session!;
					const [workspace, { chiefModel: model }] = await Promise.all([
						projectOf(side, root),
						rulesAt(side, root),
					]);
					const args = { workspace, name: "Chief", input: { shared: true, model }, by };
					const { workspace: own } = await makeWorkspace(await root.get(Things, {}), SessionWorkspace, args, root);
					await board.change((draft) => {
						if (session !== null) handOver(draft);
						draft.chief.session = sessionOf(own);
						return null;
					}, root);
					return sessionOf(own);
				},
				within(SEND_WITHIN, BACKGROUND_CONTEXT),
			)
			.finally(() => making.delete(thing));
	making.set(thing, made);
	return made;
}

/** Tells Chief something of the board. */
export async function tellChief(side: BoardSide, input: Parameters<typeof sendTo>[2], root: Call): Promise<void> {
	const session = await conversationOf(side, { kind: "plugin", plugin: chiefPlugin.name });
	await sendTo(side, session, input, root);
}

export async function startFresh({ board, host }: BoardSide, ctx: Call): Promise<null> {
	const ended = await board.change((draft) => {
		const { chief } = draft;
		const { session } = chief;
		if (session === null) return null;
		chief.past.push({ session, endedAt: epochNow() });
		Object.assign(chief, { session: null, holdUntil: null });
		delete chief.holdReason;
		handOver(draft);
		return session;
	}, ctx);
	if (ended !== null)
		await host
			.root((root) => stopSession(ended, root), within(ASIDE_WITHIN, ctx))
			.catch((error: unknown) => reportError("chief: stopping the conversation that ended", error, ctx));
	return null;
}
