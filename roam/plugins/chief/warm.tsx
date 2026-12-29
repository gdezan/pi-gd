// What a screen of Chief's reads first, held before it shows, so that a tap on it draws at once. Nothing is drawn or
// marked read, and the reader counts in no presence. Holding a conversation starts its worker, so callers keep the
// number of these small.
import { type IdOf, type SessionId, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation, ReadAt, ROOT_MAIN, type SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import {
	type PreHold,
	preHoldLocate,
	useHeld,
	useLocate,
	usePreHold,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { preHoldSessionComposer } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { ChiefKind, Lead } from "./contract.ts";
import { BoardProject, WhileReadable } from "./readable.tsx";
import { AT_WORK } from "./standing.ts";

const NOTHING = [] as const;

/** The rows of the sessions in `project` that the reader may see. */
export function useRows(project: WorkspaceId | undefined) {
	const place = useWorkspace(project, NOTHING);
	return useWatch(place.kind === "ready" ? place.held.plain.children : undefined)?.rows;
}

/** What the list knows of `session`, while the reader may open it. */
function rowOf(rows: ReturnType<typeof useRows>, session: SessionId | null | undefined) {
	const presence = rows?.find(({ workspace }) => workspace === session)?.presence;
	return presence?.kind === "present" ? presence : undefined;
}

export const useSessionRow = (project: WorkspaceId | undefined, session: SessionId | null | undefined) =>
	rowOf(useRows(project), session);

type Row = NonNullable<ReturnType<typeof rowOf>>;

/** When the newest answer the reader has not seen came. */
export function unreadAnswer({ summary, marks }: Row): number | undefined {
	const answer = summary?.answeredAt;
	const read = marks[ReadAt.name];
	return typeof answer === "number" && answer > (typeof read === "number" ? read : 0) ? answer : undefined;
}

/** From the row, so that the conversation loads without first waiting for the session's own. */
export const mainOf = ({ summary }: Row) => (summary as SessionSummary | null)?.main ?? ROOT_MAIN;

const ACTIVITY = ["activity"] as const;

/**
 * Asks, at a press on a way to `session`, for what its screen draws first. Without its row its main conversation
 * isn't known, and only its facts are asked for.
 */
export function preholdSession(preHold: PreHold, session: SessionId, main: ReturnType<typeof mainOf> | undefined) {
	preHold(Workspace, { workspace: session }, ACTIVITY);
	if (main === undefined) return;
	preHold(AgentConversation, { session, conversation: main }, NOTHING);
	preHoldSessionComposer(preHold, session, main);
}

/** Asks, at a press on a way to Chief's page, for what that page reads first. It may start Chief's worker. */
export function useChiefPress(
	project: WorkspaceId,
	thing: IdOf<typeof ChiefKind> | undefined,
	session: SessionId | null | undefined,
) {
	const row = useSessionRow(session ? project : undefined, session);
	const main = row && mainOf(row);
	return useCallback(
		(preHold: PreHold) => {
			if (thing !== undefined) preHoldLocate(preHold, { kind: "thing", workspace: project, thing });
			// Its heading says the project's name.
			preHoldLocate(preHold, { kind: "workspace", workspace: project });
			if (session) preholdSession(preHold, session, main);
		},
		[project, thing, session, main],
	);
}

type Warmed = { readonly project: WorkspaceId; readonly session: SessionId; readonly row: Row };

/** A session of `project`'s, held only while the reader may read its conversations. */
function WarmSession({ project, session, row }: Warmed) {
	return (
		<BoardProject value={project}>
			<WhileReadable session={session}>
				<Feed session={session} row={row} />
			</WhileReadable>
		</BoardProject>
	);
}

function Feed({ session, row }: Omit<Warmed, "project">) {
	const main = mainOf(row);
	useMainConversation(session);
	useHeld(AgentConversation, { session, conversation: main }, NOTHING);
	const preHold = usePreHold();
	useEffect(() => preHoldSessionComposer(preHold, session, main), [preHold, session, main]);
	return null;
}

/** Chief's page of a project, with its conversation. */
export function WarmLead({
	project,
	thing,
	session,
}: {
	readonly project: WorkspaceId;
	readonly thing: IdOf<typeof ChiefKind>;
	readonly session: SessionId | null;
}) {
	useLocate({ kind: "thing", workspace: project, thing });
	const row = useSessionRow(project, session);
	return session === null || row === undefined ? null : <WarmSession project={project} session={session} row={row} />;
}

const watchShown = (changed: () => void) => {
	document.addEventListener("visibilitychange", changed);
	return () => document.removeEventListener("visibilitychange", changed);
};

/** The two threads of Chief's page most likely to be opened next, while the page is looked at. */
export function WarmThreads({
	project,
	threads,
}: {
	readonly project: WorkspaceId;
	readonly threads: Lead["threads"];
}) {
	const shown = useSyncExternalStore(watchShown, () => document.visibilityState === "visible");
	const rows = useRows(project);
	if (!shown || rows === undefined) return null;
	return threads
		.flatMap(({ session, workState, waits }) => {
			const row = rowOf(rows, session);
			if (row === undefined || workState === "resolved" || workState === "cancelled") return [];
			const rank = waits ? 0 : unreadAnswer(row) !== undefined ? 1 : AT_WORK.has(workState) ? 2 : undefined;
			return rank === undefined ? [] : [{ session, row, rank }];
		})
		.sort((a, b) => a.rank - b.rank)
		.slice(0, 2)
		.map(({ session, row }) => <WarmSession key={session} project={project} session={session} row={row} />);
}
