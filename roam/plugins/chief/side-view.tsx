// What the conversation opens beside itself, such as a file or a folder. A session's own screen has an area for that;
// here it lies over the page's end, and closing it leads back to where it was opened.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { NotAvailable, useLinks, useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, type SessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, useMemo, useState } from "react";
import styles from "./chief.module.css";
import { Drawer } from "./parts.tsx";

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

/** A file's title comes from its path; a subagent reports its name once its conversation loads. */
export function SideDrawer({
	session,
	view: { part, piece },
	onPiece,
	...drawer
}: Pick<ComponentProps<typeof Drawer>, "main" | "opener" | "onClose"> & {
	readonly session: SessionId;
	readonly view: SideView;
	readonly onPiece: (piece: readonly string[]) => void;
}) {
	const entry = useSideParts()?.find((each) => each.part === part);
	const text = useMessageText();
	const main = useMainConversation(session);
	const [name, setName] = useState<string>();
	const title = entry === undefined ? "" : (name ?? entry.tabTitle(piece) ?? text(entry.title));
	return (
		<Drawer {...drawer} name="view" title={title} wide>
			{entry?.tabName === undefined ? null : <entry.tabName session={session} piece={piece} onName={setName} />}
			<div className={styles.sideView}>
				{entry === undefined ? (
					<NotAvailable />
				) : main.kind === "ready" ? (
					<entry.component conversation={main.main} onPiece={onPiece} piece={piece} session={session} />
				) : null}
			</div>
		</Drawer>
	);
}
