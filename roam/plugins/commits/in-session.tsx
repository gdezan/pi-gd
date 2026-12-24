// What a session shows of commits beside its header: the command, and how the person's last run ended.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	CloseIcon,
	type Command,
	ErrorIcon,
	useCommand,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./commits.module.css";
import type { Run } from "./contract.ts";
import { messages } from "./messages.ts";
import { ButtonShown, DialogOf, RUN, useCommits, WatchedRun } from "./page-state.ts";
import { Branch, CommitIcon, PullLink, Spinner, Tool } from "./parts.tsx";
import { commitsPlugin } from "./plugin.ts";
import { madeCount, progressWords, resultWords } from "./run-words.ts";

export const OpenCommit: Command = {
	id: commitsPlugin.id("commit"),
	title: messages.message("commandTitle"),
	icon: CommitIcon,
};

const DONE_MS = 10_000;

export function CommitsInSession({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : <InSession session={where.session} />;
}

function InSession({ session }: { readonly session: SessionId }) {
	const held = useCommits(session, RUN);
	const [, openDialog] = usePageSlot(DialogOf);
	const [watched, watch] = usePageSlot(WatchedRun, session);
	const [button] = usePageSlot(ButtonShown, session);
	const may = held?.can.send !== undefined;
	useCommand(OpenCommit, may ? () => openDialog(session) : undefined);
	const run = held?.data.run ?? undefined;
	const mine = run?.id === watched ? run : undefined;
	if (mine === undefined || (mine.state === "running" && button)) return null;
	return createPortal(<RunNotice key={mine.id} onDismiss={() => watch("")} run={mine} />, document.body);
}

function RunNotice({ run, onDismiss }: { readonly run: Run; readonly onDismiss: () => void }) {
	const { t } = useMessages(messages);
	const box = useRef<HTMLDivElement>(null);
	const [leaving, leave] = useState(false);
	const { state, pull, problem, branch } = run;
	useEffect(() => {
		if (state !== "done") return;
		const timer = setInterval(() => {
			if (!box.current?.matches(":hover, :focus-within")) leave(true);
		}, DONE_MS);
		return () => clearInterval(timer);
	}, [state]);
	const made = madeCount(run);
	return (
		<div
			className={styles.notice}
			data-commits-notice={state}
			data-leaving={leaving ? "" : undefined}
			onTransitionEnd={(event) => {
				if (leaving && event.target === box.current && event.propertyName === "opacity") onDismiss();
			}}
			ref={box}
			role={state === "failed" ? "alert" : "status"}
		>
			<div className={styles.noticeRow}>
				<span className={styles.mark}>
					{state === "running" ? <Spinner /> : state === "done" ? <CheckIcon /> : <ErrorIcon />}
				</span>
				<span className={styles.noticeText}>
					<strong>{state === "running" ? progressWords(t, run) : resultWords(t, run)}</strong>
					{state === "done" && pull !== null && made > 0 ? (
						<span className={styles.quiet}>
							{t("commitsOn", made)}
							<Branch name={branch} />
						</span>
					) : null}
					{state === "failed" && made > 0 ? <span className={styles.quiet}>{t("keptAfter", made)}</span> : null}
				</span>
				{state === "done" && pull !== null ? <PullLink pull={pull} /> : null}
				{state === "running" ? null : (
					<Tool label={t("dismiss")} onClick={() => leave(true)}>
						<CloseIcon />
					</Tool>
				)}
			</div>
			{state === "failed" && problem !== "" ? (
				// biome-ignore lint/a11y/noNoninteractiveTabindex: a long output scrolls by key.
				<pre className={styles.problem} tabIndex={0}>
					{problem}
				</pre>
			) : null}
		</div>
	);
}
