// Whether the reader may read a session's conversations now, which every way to one asks first.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { useLocate } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { createContext, type ReactNode, useContext, useEffect, useEffectEvent } from "react";

/**
 * The project whose board is shown. A session that moved out of it is none of its threads any more, and while the project
 * is not known none can be opened.
 */
export const BoardProject = createContext<WorkspaceId | undefined>(undefined);

/** For what Chief left in a conversation, which is drawn on that session's own page too: the project it is in. */
export function BoardOf({ session, children }: { readonly session: SessionId; readonly children: ReactNode }) {
	const located = useLocate({ kind: "workspace", workspace: session });
	const project =
		located.kind === "ready" ? located.path.findLast(({ kind }) => kind === Project.name)?.workspace : undefined;
	return <BoardProject value={project}>{children}</BoardProject>;
}

const NOTHING = [] as const;
type Readable = "loading" | "yes" | "no";

function useReadable(session: SessionId): Readable {
	const project = useContext(BoardProject);
	const agent = useSessionAgent(session, NOTHING);
	const located = useLocate({ kind: "workspace", workspace: session });
	if (project === undefined || agent.kind === "loading" || located.kind === "loading") return "loading";
	const isHere = located.kind === "ready" && located.path.some(({ workspace }) => workspace === project);
	return agent.kind === "ready" && agent.held.can.read !== undefined && isHere ? "yes" : "no";
}

/** Draws by whether `session` can be read; no session can't. */
export function IfReadable({
	session,
	children,
}: {
	readonly session: SessionId | null;
	readonly children: (readable: Readable) => ReactNode;
}) {
	return session === null ? children("no") : <Asked session={session}>{children}</Asked>;
}

function Asked({
	session,
	children,
}: {
	readonly session: SessionId;
	readonly children: (readable: Readable) => ReactNode;
}) {
	return children(useReadable(session));
}

/** Draws `children` while the session can be read, and says once when that ends. */
export function WhileReadable({
	session,
	onLost,
	otherwise = null,
	children,
}: {
	readonly session: SessionId;
	readonly onLost?: () => void;
	readonly otherwise?: ReactNode;
	readonly children: ReactNode;
}) {
	const readable = useReadable(session);
	const lost = readable === "no";
	const tell = useEffectEvent(() => onLost?.());
	useEffect(() => {
		if (lost) tell();
	}, [lost]);
	return readable === "yes" ? children : lost ? otherwise : null;
}
