// The standalone SessionView has no bar or conversation opener. Host the session's parts here so its
// subagents open in the same drawer as a file, without replacing the ticket column.
import { Notice } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { AgentConversation, SessionPresence } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, usePreHold } from "@earendil-works/pi-roam/v1/web";
import { MainConversationOf, NOT_TOLD, SessionPlaceCommands } from "@earendil-works/pi-roam/v1/web/sessions";
import { ConversationCommands, SubagentPane, SubagentsBar } from "@earendil-works/pi-roam/v1/web/subagents";
import {
	AttachDrop,
	type OpenConversation,
	OpenConversationProvider,
	preHoldSessionComposer,
	SessionComposer,
	type SessionComposerHandle,
	Transcript,
	TranscriptDock,
	useMarkRead,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./chief.module.css";
import { Refusal } from "./parts.tsx";

const NO_READ = [] as const;

export function Conversation({ session }: { readonly session: SessionId }) {
	const [{ main, agent }, setTold] = useState(NOT_TOLD);
	const composer = useRef<SessionComposerHandle>(null);
	const frame = useRef<HTMLDivElement>(null);
	const side = useSessionSide();
	const open = useCallback<OpenConversation>(
		(conversation) => {
			if (conversation === main) frame.current?.focus();
			else side?.open(SubagentPane, conversation);
		},
		[main, side],
	);
	useHeld(SessionPresence, { session }, NO_READ);
	const { onShown, error } = useMarkRead(session);
	const feed = useHeld(AgentConversation, main === undefined ? undefined : { session, conversation: main }, NO_READ);
	const writes = feed.kind === "ready" && feed.held.can.send !== undefined;
	const preHold = usePreHold();
	useEffect(() => {
		if (main !== undefined) preHoldSessionComposer(preHold, session, main);
	}, [preHold, session, main]);
	return (
		<OpenConversationProvider value={open}>
			<MainConversationOf onTold={setTold} session={session} />
			{/* SenderLine gets no session. Subagent threads finds it on the frame, also used for focus after Clear. */}
			<AttachDrop to={composer}>
				<div className={styles.conversation} data-coding-session={session} ref={frame} tabIndex={-1}>
					{error === undefined ? null : (
						<Notice.Root semantic="warning">
							<Notice.Icon />
							<Notice.Title>{error}</Notice.Title>
						</Notice.Root>
					)}
					{agent === undefined ? null : <Refusal hold={agent} />}
					<Transcript
						session={session}
						conversation={main}
						onShown={onShown}
						onQuote={writes ? (quote) => composer.current?.quote(quote) : undefined}
						onPickModel={writes ? () => composer.current?.pickModel() : undefined}
					/>
					<TranscriptDock>
						{main === undefined || feed.kind === "loading" ? null : (
							<div className={styles.subagents}>
								<SubagentsBar session={session} />
							</div>
						)}
						{writes && main !== undefined ? (
							<SessionComposer session={session} conversation={main} key={main} ref={composer} />
						) : null}
					</TranscriptDock>
				</div>
			</AttachDrop>
			<SessionPlaceCommands session={session} />
			<ConversationCommands session={session} />
		</OpenConversationProvider>
	);
}
