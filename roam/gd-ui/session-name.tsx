import { Pi, type SessionId } from "@earendil-works/pi-roam/v1";
import { useLocate, useNames } from "@earendil-works/pi-roam/v1/web";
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

/** A session's name and the place it is in; no place for one at Global. */
export function useSessionName(session: SessionId | undefined): { readonly name?: string; readonly place?: string } {
	const names = useNames();
	const located = useLocate(session === undefined ? undefined : { kind: "workspace", workspace: session });
	if (located.kind !== "ready" || located.placement !== "workspace") return {};
	const at = located.path.at(-2);
	const name = names.place(located.row.kind, located.row.name);
	return at === undefined || at.kind === Pi.name ? { name } : { name, place: names.place(at.kind, at.name) };
}
