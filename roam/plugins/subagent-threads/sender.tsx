// Who sent a message, as Pi Roam's own line says it, but for a subagent's report, whose row is the line where it ended,
// and a checkpoint's news, which is for the agent.
import { Message } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ShapesIcon, SmartToyIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type SenderLineProps, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LineView, useEnds } from "./line.tsx";
import { messages } from "./messages.ts";
import { CHECK_NAME } from "./names.ts";
import { quietTurns } from "./quiet.ts";
import styles from "./threads.module.css";

type Reporter = Extract<SenderLineProps["sender"], { readonly kind: "subagent" }>;

/** The line of a report, in place of all else in its row. Pi Roam tells a sender neither its session nor its entry. */
function Ended({ sender }: { readonly sender: Reporter }) {
	const here = useRef<HTMLSpanElement>(null);
	const [at, setAt] = useState<{ readonly row: Element; readonly entry: number; readonly session: SessionId }>();
	useLayoutEffect(() => {
		const row = here.current?.closest("[data-row-key]");
		const entry = Number(row?.getAttribute("data-row-key")?.replace(/^e:/, ""));
		const session = row?.closest("[data-coding-session]")?.getAttribute("data-coding-session");
		if (row && session && entry > 0) setAt({ row, entry, session: session as SessionId });
	}, []);
	const read = useEnds(at?.session);
	const line = read?.ends.find(({ entry }) => entry === at?.entry)?.line;
	const lost = read !== undefined && !read.lines!.some(({ conversation }) => conversation === sender.conversation);
	return (
		<>
			<span data-subagent-hidden={line === undefined && !lost ? "report" : undefined} hidden ref={here} />
			{lost ? (
				<Message.Sender data-transcript-sender={sender.kind}>
					<SmartToyIcon aria-hidden />
					{sender.name}
				</Message.Sender>
			) : null}
			{at === undefined || line === undefined
				? null
				: createPortal(
						<div className={styles.end} data-subagent-end={sender.name}>
							<LineView
								conversation={sender.conversation}
								entry={at.entry}
								line={line}
								name={line.name}
								session={at.session}
							/>
						</div>,
						at.row,
					)}
		</>
	);
}

export function Sender({ sender }: SenderLineProps) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	if (sender.kind === "subagent" && sender.outcome !== undefined) return <Ended sender={sender} />;
	if (sender.kind === "plugin" && sender.name === CHECK_NAME)
		return <span data-subagent-hidden="check" hidden ref={quietTurns} />;
	return (
		<Message.Sender data-transcript-sender={sender.kind}>
			{sender.kind === "person" ? (
				(sender.name ?? t("someone"))
			) : sender.kind === "agent" ? (
				<>
					<SmartToyIcon aria-hidden />
					{sender.title ?? t("anAgent")}
				</>
			) : sender.kind === "plugin" ? (
				<>
					<ShapesIcon aria-hidden />
					{sender.name}
				</>
			) : open === undefined ? (
				<>
					<SmartToyIcon aria-hidden />
					{sender.name}
				</>
			) : (
				<button
					aria-label={t("open", sender.name)}
					className={styles.sender}
					data-transcript-sender-open={sender.conversation}
					onClick={() => open(sender.conversation)}
					type="button"
				>
					<SmartToyIcon aria-hidden />
					{sender.name}
				</button>
			)}
		</Message.Sender>
	);
}

/** `all_well`'s row, which nobody sees: the turn it ended is found by it where the checkpoint's own row is not drawn. */
export const Well = () => <span hidden ref={quietTurns} />;
