// The session header's part: what there is to commit or push, how far a run is, and then its pull request.
import { Button } from "@earendil-works/elanor-react";
import { useAction, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useEffectEvent } from "react";
import styles from "./commits.module.css";
import { messages } from "./messages.ts";
import { ButtonShown, DialogOf, REPOSITORY, useCommits, useUpTo, WatchedRun } from "./page-state.ts";
import { CommitIcon, PullIcon, PullLink, PushIcon, Spinner } from "./parts.tsx";
import { reachable, refusalOf } from "./reach.ts";
import { progressWords } from "./run-words.ts";

/** A page coming back to the front reads again at most this often. */
const FRESH_MS = 5_000;

export function CommitButton({ session }: SessionPartProps) {
	const { t } = useMessages(messages);
	const held = useCommits(session, REPOSITORY);
	const send = held?.can.send;
	const { upTo } = useUpTo();
	const [, openDialog] = usePageSlot(DialogOf);
	const [watched, watch] = usePageSlot(WatchedRun, session);
	const [, setShown] = usePageSlot(ButtonShown, session);
	const reading = useAction(held);
	const pushing = useAction(held);
	const repository = held?.data.repository ?? undefined;
	const run = held?.data.run ?? undefined;

	const refresh = useEffectEvent(() => {
		if (send !== undefined) void reading.run((ctx) => send.refresh({}, ctx));
	});
	const may = send !== undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: another session is another repository.
	useEffect(() => {
		if (!may) return;
		refresh();
		let last = Date.now();
		const back = () => {
			if (document.visibilityState !== "visible" || Date.now() - last < FRESH_MS) return;
			last = Date.now();
			refresh();
		};
		window.addEventListener("focus", back);
		return () => window.removeEventListener("focus", back);
	}, [may, session]);
	useEffect(() => {
		setShown(true);
		return () => setShown(false);
	}, [setShown]);

	if (repository === undefined || held === undefined) return null;
	if (run?.state === "running" && run.root === repository.root)
		return (
			<Button
				className={styles.headerButton}
				data-commits-button="running"
				density="compact"
				hierarchy="secondary"
				iconStart={<Spinner />}
				pending
			>
				<span className={styles.headerWords}>{progressWords(t, run)}</span>
			</Button>
		);
	const { pull, dirty } = repository;
	// The notice of the run that opened it links it already.
	const told = run !== undefined && run.id === watched && run.state === "done" && run.pull !== null;
	const link = pull === null || told ? null : <PullLink pull={pull} />;
	if (send === undefined) return link;
	const button = (icon: ReactNode, words: ReactNode, press: () => void) => (
		<Button
			className={styles.headerButton}
			data-commits-button=""
			density="compact"
			hierarchy="secondary"
			iconStart={icon}
			onClick={press}
			pending={pushing.pending}
		>
			{words}
		</Button>
	);
	const brief = (words: string) => <span className={styles.headerWords}>{words}</span>;
	if (dirty) return button(<CommitIcon />, brief(t("commit")), () => openDialog(session));
	const opens =
		refusalOf(repository, "pull", 0) === undefined &&
		(repository.ahead === 0 ? !repository.onBase : reachable(repository, upTo, 0) === "pull");
	if (opens) return button(<PullIcon />, brief(t("openPull")), () => openDialog(session));
	if (refusalOf(repository, "push", 0) !== undefined) return link;
	// It runs at once, with no dialog, so it always says so.
	return button(<PushIcon />, t("push"), () =>
		pushing.run(async (ctx) => {
			const found = await send.changes({}, ctx);
			if (found.kind === "none") return;
			watch((await send.start({ snapshot: found.changes.snapshot, commits: [], upTo: "push" }, ctx)).run);
		}),
	);
}
