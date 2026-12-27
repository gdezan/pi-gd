import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { SessionWords } from "./contract.ts";

const READ = ["words"] as const;

/** What `session` said last, on one line; `undefined` while that isn't known. */
export function useSessionWords(session: SessionId | undefined): string | undefined {
	const hold = useHeld(SessionWords, session === undefined ? undefined : { session }, READ);
	return hold.kind === "ready" ? (hold.held.data.words ?? undefined) : undefined;
}
