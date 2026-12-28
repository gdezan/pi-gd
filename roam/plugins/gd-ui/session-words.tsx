import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { SessionWords } from "./contract.ts";
import type { ProjectLead } from "./contract.web.ts";

const READ = ["words"] as const;

/** What `session` said last, on one line; `undefined` while that isn't known. */
export function useSessionWords(session: SessionId | undefined): string | undefined {
	const hold = useHeld(SessionWords, session === undefined ? undefined : { session }, READ);
	return hold.kind === "ready" ? (hold.held.data.words ?? undefined) : undefined;
}

const ANSWER = ["answer"] as const;

/** The summary and the quoted words arrive separately. Never pair the dot with a different answer. */
export function useUnreadAnswer(unread: ProjectLead["unread"]): string | undefined {
	const hold = useHeld(SessionWords, unread && { session: unread.session }, ANSWER);
	const answer = hold.kind === "ready" ? hold.held.data.answer : null;
	return answer && answer.at === unread?.at ? answer.words : undefined;
}
