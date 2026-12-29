import { Pi, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useLocate, useNames, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { type RefObject, useLayoutEffect, useState } from "react";

/** The session whose area draws `element`: Pi Roam gives a tab no session, but marks the area's frame with it. */
export function useSessionAround(element: RefObject<HTMLElement | null>): SessionId | undefined {
	const [session, setSession] = useState<SessionId>();
	useLayoutEffect(() => {
		const frame = element.current?.closest<HTMLElement>("[data-coding-session]");
		setSession(frame?.dataset.codingSession as SessionId | undefined);
	}, [element]);
	return session;
}

/** The place a session is in; `undefined` until it is found. */
export function useSessionPlace(session: SessionId): WorkspaceId | undefined {
	const located = useLocate({ kind: "workspace", workspace: session });
	return located.kind === "ready" ? located.path.at(-2)?.workspace : undefined;
}

const INFO = ["info"] as const;

/** The name of the place `place`; none for Global, nor until it is read. */
export function usePlaceName(place: WorkspaceId | undefined): string | undefined {
	const names = useNames();
	const held = useWorkspace(place, INFO);
	const info = held.kind === "ready" ? held.held.data.info : undefined;
	return info === undefined || info.kind === Pi.name ? undefined : names.place(info.kind, info.name);
}

/** A session's name and the place it is in; no place for one at Global. */
export function useSessionName(session: SessionId | undefined): { readonly name?: string; readonly place?: string } {
	const names = useNames();
	const located = useLocate(session === undefined ? undefined : { kind: "workspace", workspace: session });
	if (located.kind !== "ready" || located.placement !== "workspace") return {};
	const at = located.path.at(-2);
	const name = names.place(located.row.kind, located.row.name);
	return at === undefined || at.kind === Pi.name ? { name } : { name, place: names.place(at.kind, at.name) };
}
