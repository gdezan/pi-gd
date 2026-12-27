// What the conversation opens beside itself, such as a file or a folder. A session's own screen has an area for that;
// here it lies over the page's end, and closing it leads back to where it was opened.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { NotAvailable, useLinks, useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, type SessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import styles from "./chief.module.css";

export type SideView = { readonly part: string; readonly piece: readonly string[] };

const useSideParts = () => {
	const parts = useRegistry(SessionParts);
	return useMemo(() => parts?.filter((part) => part.slot === "side"), [parts]);
};

/** The side area of the conversation's session: it shows one view at a time, with `onOpen`. */
export function useSide(session: SessionId | null, onOpen: (view: SideView) => void): SessionSide | undefined {
	const parts = useSideParts();
	const links = useLinks();
	return useMemo(() => {
		if (session === null) return undefined;
		return {
			area: `chief/${session}`,
			open: (entry: unknown, value?: unknown) => {
				if (typeof entry === "string")
					return links.open({ kind: "thing", workspace: session, thing: entry as never });
				const { part } = entry as { readonly part: string };
				const found = parts?.find((each) => each.part === part);
				if (found !== undefined) onOpen({ part, piece: value === undefined ? [] : found.pieceOf(value) });
			},
		};
	}, [session, parts, links, onOpen]);
}

/** What a view is called: an open file by its name. */
export function useSideTitle(): (view: SideView) => string {
	const parts = useSideParts();
	const text = useMessageText();
	return ({ part, piece }) => {
		const found = parts?.find((each) => each.part === part);
		return found === undefined ? "" : (found.tabTitle(piece) ?? text(found.title));
	};
}

export function SideContent({
	session,
	view: { part, piece },
	onPiece,
}: {
	readonly session: SessionId;
	readonly view: SideView;
	readonly onPiece: (piece: readonly string[]) => void;
}) {
	const Part = useSideParts()?.find((each) => each.part === part)?.component;
	const main = useMainConversation(session);
	if (Part === undefined) return <NotAvailable />;
	return (
		<div className={styles.sideView}>
			{main.kind === "ready" && main.main !== undefined ? (
				<Part conversation={main.main} onPiece={onPiece} piece={piece} session={session} />
			) : null}
		</div>
	);
}
