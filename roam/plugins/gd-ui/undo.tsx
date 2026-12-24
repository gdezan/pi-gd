import { createPortal, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { useDrawerOpen } from "./drawer.ts";
import { moves } from "./entrance.ts";
import { messages } from "./messages.ts";
import { type Notice, notice } from "./session-acts.ts";
import styles from "./session-list.module.css";

const SHOWN_MS = 6000;
/** As long as its way out in the style sheet. */
const LEAVES_MS = 140;

/** What was just done to a session, and its way back, over the sidebar's foot; on the page while a phone's is closed. */
export function UndoBar() {
	const now = notice.use();
	const here = useRef<HTMLSpanElement>(null);
	const closed = !useDrawerOpen(here);
	const onPage = useNarrowViewport() && closed;
	return (
		<>
			<span hidden ref={here} />
			{now === undefined ? null : onPage ? createPortal(<Bar now={now} onPage />, document.body) : <Bar now={now} />}
		</>
	);
}

/** One bar for a run of acts, so that archiving several in a row changes its words and moves nothing. */
function Bar({ now, onPage = false }: { readonly now: Notice; readonly onPage?: boolean }) {
	const { t } = useMessages(messages);
	const { key, how } = now;
	const [held, setHeld] = useState(false);
	const [left, setLeft] = useState<number>();
	const leaves = left === key;
	useEffect(() => {
		if (held || leaves) return;
		const timer = setTimeout(() => setLeft(key), SHOWN_MS);
		return () => clearTimeout(timer);
	}, [held, leaves, key]);
	useEffect(() => {
		if (!leaves) return;
		const timer = setTimeout(() => notice.set(undefined), how === "key" || !moves() ? 0 : LEAVES_MS);
		return () => clearTimeout(timer);
	}, [leaves, how]);
	return (
		<output
			className={styles.undo}
			data-gd-undo=""
			data-page={onPage ? "" : undefined}
			data-leaves={leaves ? "" : undefined}
			data-still={how === "key" ? "" : undefined}
			onBlur={() => setHeld(false)}
			onFocus={() => setHeld(true)}
			onPointerEnter={() => setHeld(true)}
			onPointerLeave={() => setHeld(false)}
		>
			<span className={styles.undoText}>{now.text}</span>
			<button
				className={styles.act}
				disabled={leaves}
				onClick={() => {
					now.undo();
					setLeft(key);
				}}
				type="button"
			>
				{t("undo")}
			</button>
		</output>
	);
}
