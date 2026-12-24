// What the page reads of orchestration: the session's choice over the defaults, and the start screen's, which waits for
// the session it makes.
import { idOf, PI_WORKSPACE, type SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, useHeld, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { type Chosen, OrchestrationKind, SessionOrchestration } from "./contract.ts";

const page = plugin("gdezan.orchestrate");

export const NOTHING_CHOSEN: Chosen = { on: false, roles: {} };
export const hasRoles = (roles: Chosen["roles"]) => Object.keys(roles).length > 0;

/** What was chosen where no session is yet. */
export const ForNextSession = page.pageSlot<Chosen>("for-next-session", { initial: NOTHING_CHOSEN });

const INFO = ["info"] as const;
const ROLES_READ = ["roles"] as const;
const CHOSEN = ["chosen"] as const;

/** The roles' models everywhere, and the call that changes them where the person may. */
export function useDefaults() {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: OrchestrationKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(OrchestrationKind, row);
	const hold = useThing(OrchestrationKind, at ?? PI_WORKSPACE, thing, ROLES_READ);
	return hold.kind === "ready" ? hold.held : undefined;
}

export function useOrchestration(session: SessionId) {
	const hold = useHeld(SessionOrchestration, { session }, CHOSEN);
	return hold.kind === "ready" ? hold.held : undefined;
}

const NEW_MS = 60_000;

/** Whether `session` was made a moment ago, by the time in its id: a clock may be off by less than that. */
export const isNew = (session: SessionId): boolean =>
	Math.abs(Date.now() - Number.parseInt(session.replaceAll("-", "").slice(0, 12), 16)) < NEW_MS;
