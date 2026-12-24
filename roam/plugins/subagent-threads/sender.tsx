// Who sent a message, as Pi Roam's own line says it, but for a subagent's report, which its line has already, and a
// checkpoint's news, which is for the agent.
import { Message } from "@earendil-works/elanor-react";
import { ShapesIcon, SmartToyIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type SenderLineProps, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { CHECK_NAME } from "./names.ts";
import { quietTurns } from "./quiet.ts";
import styles from "./threads.module.css";

export function Sender({ sender }: SenderLineProps) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	if (sender.kind === "subagent" && sender.outcome !== undefined) return <span data-subagent-hidden="report" hidden />;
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
