// What the session's work has changed: the Changes view it opens in, the lines read for it, and the card's section.
import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { CallSplitIcon, useAction, useHeld, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs";
import { useEffect, useEffectEvent, useState } from "react";
import styles from "./card.module.css";
import { useCard } from "./card-section.tsx";
import type { CardSection } from "./contract.web.ts";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";

const { part } = ChangesPaneToken;
export const CHANGES = `side:${part}` as PaneId;
const NOTHING = [] as const;
const CONVERSATIONS = ["conversations"] as const;

type File = { readonly path: string; readonly additions: number; readonly deletions: number };
export type Repository = {
	readonly branch: string;
	readonly added: number;
	readonly removed: number;
	readonly files: readonly File[];
};

/** Whether the session's area offers the Changes view, and whether it is open: neither without a version control plugin. */
export function useChangesView() {
	const tabs = useSessionTabs();
	const open = tabs?.views.some((view) => view.pane === CHANGES) === true;
	return { open, offered: open || tabs?.entries.some((entry) => entry.part === part) === true };
}

export function Counts({ added, removed }: { readonly added: number; readonly removed: number }) {
	return (
		<span className={styles.counts}>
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

/**
 * The branch, and what the Changes view shows first (uncommitted, else the branch's), read as the session opens and each
 * time its agent starts or stops working; `undefined` until read, and outside a repository.
 */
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
	const [repository, setRepository] = useState<Repository & { readonly at: string }>();
	const read = useEffectEvent((at: Location, signal: AbortSignal) =>
		action.overlap(async (context) => {
			const ctx = withAbortSignal(signal, context);
			const found = await review?.stack({ at }, ctx);
			if (found?.kind !== "repository") return undefined;
			const { branch, revisions } = found.stack;
			const newest = revisions[0];
			const oldest = newest?.kind === "working" ? newest : revisions.at(-1);
			const range = newest && oldest && { from: oldest.revision, to: newest.revision };
			const files =
				range === undefined || review === undefined ? [] : (await review.files({ at, range }, ctx)).files;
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
		const aborted = new AbortController();
		void read({ machine, folder }, aborted.signal).then((result) => {
			if (!aborted.signal.aborted && result.kind === "done") setRepository(result.value);
		});
		return () => aborted.abort();
	}, [ready, busy, machine, folder]);
	// What was read of the folder a session has left says nothing of the one it is in.
	return repository?.at === `${machine}\n${folder}` ? repository : undefined;
}
