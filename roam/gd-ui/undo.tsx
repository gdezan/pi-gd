import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { messages } from "./messages.ts";
import { type Notice, notice } from "./session-acts.ts";
import styles from "./session-list.module.css";

const SHOWN_MS = 6000;

/** What was just done to a session, and its way back, over the sidebar's foot. */
export function UndoBar() {
	const now = notice.use();
	return now === undefined ? null : <Bar key={now.key} now={now} />;
}

function Bar({ now }: { readonly now: Notice }) {
	const { t } = useMessages(messages);
	const [held, setHeld] = useState(false);
	useEffect(() => {
		if (held) return;
		const timer = setTimeout(() => notice.set(undefined), SHOWN_MS);
		return () => clearTimeout(timer);
	}, [held]);
	return (
		<output
			className={styles.undo}
			data-gd-undo=""
			data-still={now.how === "key" ? "" : undefined}
			onBlur={() => setHeld(false)}
			onFocus={() => setHeld(true)}
			onPointerEnter={() => setHeld(true)}
			onPointerLeave={() => setHeld(false)}
		>
			<span className={styles.undoText}>{now.text}</span>
			<button className={styles.act} onClick={now.undo} type="button">
				{t("undo")}
			</button>
		</output>
	);
}
