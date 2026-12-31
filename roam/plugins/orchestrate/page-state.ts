// What the page reads of orchestration: the default overrides, next-session choices, and a session's live state.
import { idOf, PI_WORKSPACE, type SessionId } from "@earendil-works/pi-roam/v1";
import { type Read, useHeld, useMe, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { SessionConditions } from "./condition.ts";
import { NOTHING_CHOSEN, OrchestrationKind, SessionOrchestration } from "./contract.ts";

const INFO = ["info"] as const;
const OVERRIDES_READ = ["overrides"] as const;
const NEXT_READ = ["next"] as const;
const CHOSEN = ["chosen", "paused", "alerts", "experiment"] as const;

function useMode<const R extends Read<typeof OrchestrationKind.contract>>(read: R) {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: OrchestrationKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(OrchestrationKind, row);
	const hold = useThing(OrchestrationKind, at ?? PI_WORKSPACE, thing, read);
	return hold.kind === "ready" ? hold.held : undefined;
}

/** The default reader/reviewer overrides everywhere, and the call that changes them where the person may. */
export const useDefaults = () => useMode(OVERRIDES_READ);

const NOW = ["now"] as const;
/** Why each of a session's agents goes on or doesn't; `undefined` until it is known. */
export function useConditions(session: SessionId) {
	const hold = useHeld(SessionConditions, { session }, NOW);
	return hold.kind === "ready" ? (hold.held.data.now ?? undefined) : undefined;
}

export function useOrchestration(session: SessionId) {
	const hold = useHeld(SessionOrchestration, { session }, CHOSEN);
	return hold.kind === "ready" ? hold.held : undefined;
}

/** What the person chose on the start screen, for the session they start next. */
export function useNext() {
	const me = useMe();
	const held = useMode(NEXT_READ);
	const start = held?.can.start;
	if (me?.kind !== "person" || held === undefined || start === undefined) return undefined;
	const { on, overrides } = held.data.next[me.person] ?? NOTHING_CHOSEN;
	return { held, chosen: { on, overrides }, start };
}
