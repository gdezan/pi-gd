// What the session's work has changed: the Changes view it opens in, the lines read for it, and the card's section.
import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import {
	CallSplitIcon,
	useAction,
	useHeld,
	useMessages,
	useNarrowViewport,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs";
import { useEffect, useEffectEvent, useState } from "react";
import styles from "./card.module.css";
import { useCard } from "./card-section.tsx";
import { type CardSection, HeaderGit } from "./contract.web.ts";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";

const { part } = ChangesPaneToken;
export const CHANGES = `side:${part}` as PaneId;
const NOTHING = [] as const;
const CONVERSATIONS = ["conversations"] as const;

type File = { readonly path: string; readonly additions: number; readonly deletions: number };
type WorkingCopy = {
	readonly branch: string;
	readonly added: number;
	readonly removed: number;
	readonly files: readonly File[];
};

export type Repository = WorkingCopy & { readonly ahead: number; readonly behind: number };

/** Whether the session's area offers the Changes view, and whether it is open: neither without a version control plugin. */
export function useChangesView() {
	const tabs = useSessionTabs();
	const open = tabs?.views.some((view) => view.pane === CHANGES) === true;
	return { open, offered: open || tabs?.entries.some((entry) => entry.part === part) === true };
}

export function Counts({ added, removed }: { readonly added: number; readonly removed: number }) {
	return (
		<span className={styles.counts} data-gd-lines="">
			{added === 0 ? null : <span className={styles.added}>+{added}</span>}
			{removed === 0 ? null : <span className={styles.removed}>−{removed}</span>}
		</span>
	);
}

export const ChangesSection: CardSection["component"] = ({ Section }) => {
	const { t } = useMessages(messages);
	const { repository, close } = useCard();
	const tabs = useSessionTabs();
	const { open } = useChangesView();
	const narrow = useNarrowViewport();
	const shows = useShows("changes");
	if (!shows || tabs === undefined || repository === undefined || repository.files.length === 0) return null;
	const { added, removed, files } = repository;
	// A group's body names the view it shows: behind another tab, a press brings the changes forward first.
	const inSight =
		tabs.shown === CHANGES ||
		(!narrow && open && tabs.area.current?.querySelector(`[data-pane="${CSS.escape(CHANGES)}"]`) != null);
	const show = () => (open ? tabs.show(CHANGES) : tabs.open({ kind: "part", part }));
	return (
		<Section
			action={{ label: t(inSight ? "hide" : "show"), onPress: inSight ? () => tabs.close([CHANGES]) : show }}
			facts={<Counts added={added} removed={removed} />}
			icon={<CallSplitIcon />}
			lead={t("filesChanged", files.length)}
		>
			{files.map((file) => (
				<button
					className={`${styles.item} ${styles.sub}`}
					data-gd-card-file=""
					key={file.path}
					onClick={() => {
						close();
						if (!inSight) show();
					}}
					title={file.path}
					type="button"
				>
					<span className={styles.path}>
						<bdi>{file.path}</bdi>
					</span>
					<Counts added={file.additions} removed={file.deletions} />
				</button>
			))}
		</Section>
	);
};

/** Lines come only from the working copy. The review stack's base need not be the branch's upstream. */
export function useRepository(session: SessionId, active: boolean): Repository | undefined {
	const where = useConversationLocation(session, undefined);
	const machine = where.kind === "ready" ? where.chosen?.machine : undefined;
	const folder = where.kind === "ready" ? where.chosen?.folder : undefined;
	const agent = useSessionAgent(session, CONVERSATIONS);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : undefined;
	const busy = rows?.some((row) => row.run.kind === "busy") === true;
	const hold = useHeld(Vcs, active ? { session } : undefined, NOTHING);
	const review = hold.kind === "ready" ? hold.held.plain : undefined;
	const action = useAction();
	const [status] = usePageSlot(HeaderGit, session);
	const git = status && status.at.machine === machine && status.at.folder === folder ? status : undefined;
	const finished = git?.finished;
	const [repository, setRepository] = useState<WorkingCopy & { readonly at: string }>();
	const read = useEffectEvent((at: Location, signal: AbortSignal) =>
		action.overlap(async (context) => {
			const ctx = withAbortSignal(signal, context);
			const found = await review?.stack({ at }, ctx);
			if (review === undefined || found?.kind !== "repository") return undefined;
			const { branch, revisions } = found.stack;
			const working = revisions.find(({ kind }) => kind === "working")?.revision;
			const files =
				working === undefined ? [] : (await review.files({ at, range: { from: working, to: working } }, ctx)).files;
			let added = 0;
			let removed = 0;
			for (const file of files) {
				added += file.additions;
				removed += file.deletions;
			}
			return { at: `${at.machine}\n${at.folder}`, branch, added, removed, files };
		}),
	);
	const ready = review !== undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a run starting or ending is when the lines may differ.
	useEffect(() => {
		if (!ready || machine === undefined || folder === undefined) return;
		let pending: AbortController | undefined;
		const refresh = () => {
			pending?.abort();
			pending = new AbortController();
			const { signal } = pending;
			void read({ machine, folder }, signal).then((result) => {
				if (!signal.aborted && result.kind === "done") setRepository(result.value);
			});
		};
		refresh();
		window.addEventListener("focus", refresh);
		return () => {
			pending?.abort();
			window.removeEventListener("focus", refresh);
		};
	}, [ready, busy, machine, folder, finished]);
	// What was read of the folder a session has left says nothing of the one it is in.
	if (repository?.at !== `${machine}\n${folder}`) return undefined;
	const sync = git?.branch === repository.branch && repository.branch !== "" ? git : undefined;
	return { ...repository, ahead: sync?.ahead ?? 0, behind: sync?.behind ?? 0 };
}
