// What the server reads of any session: its agent, and the question a call of it waits with.
import { type Ctx, idOf, type PiRoamPrincipal, type SessionId, ThingsList, until } from "@earendil-works/pi-roam/v1";
import { AgentKind, type ConversationInfo } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView, LiveState } from "@earendil-works/pi-roam/v1/worker";

export async function agentOf(session: SessionId, root: Ctx<PiRoamPrincipal>) {
	const things = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const { rows } = await until(things.list, (list) => list.rows.length > 0, root);
	return root.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
}

/** The rounds `conversations` may be held up in by a call, which reads as `working` once it is parked for a person. */
export const callsOf = (conversations: readonly ConversationInfo[]): string =>
	conversations
		.flatMap(({ conversation, run }) => {
			const work = run.kind === "busy" ? run.work : undefined;
			return work?.step.kind === "tools" || work?.step.kind === "working" ? [`${conversation}:${work.rounds}`] : [];
		})
		.join();

const PARKED: ReadonlySet<string> = new Set(["sleeping", "waiting"]);

/** The calls under way, a script's own before the ones it makes. */
export function slotsOf({ docs, entries }: ConversationView) {
	const live = docs["pi.live"] as LiveState | undefined;
	const calls = new Map<string, unknown>();
	for (const { model } of entries) {
		const message = model?.[0];
		if (message?.role !== "assistant") continue;
		for (const part of message.content) if (part.type === "toolCall") calls.set(part.id, part.arguments);
	}
	return [
		...(live?.tools ?? []).map((slot) => ({ ...slot, arguments: calls.get(slot.callId) })),
		...(live?.nestedTools ?? []),
	].filter(({ status }) => status === "running" || PARKED.has(status));
}

/** The question of a call that waits for a person, whichever plugin's tool it is. */
export function questionOf(slot: { status: string; details?: unknown; arguments?: unknown }): string | undefined {
	// A call that works on beside its question says so in its details.
	const { asks } = (slot.details ?? {}) as { readonly asks?: unknown };
	if (typeof asks === "string") return asks;
	if (!PARKED.has(slot.status)) return undefined;
	const args = (slot.arguments ?? {}) as { readonly question?: unknown; readonly questions?: unknown };
	const first = Array.isArray(args.questions) ? (args.questions[0] as typeof args | undefined) : args;
	return typeof first?.question === "string" ? first.question : undefined;
}
