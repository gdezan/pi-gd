import { Button } from "@earendil-works/elanor-react";
import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { CallSplitIcon, useAction, useHeld, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs";
import { useEffect, useEffectEvent, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./view-tabs.module.css";

const { part } = ChangesPaneToken;
export const CHANGES = `side:${part}` as PaneId;
const NOTHING = [] as const;
const CONVERSATIONS = ["conversations"] as const;

export type Repository = { readonly branch: string; readonly added: number; readonly removed: number };

/** Whether the session's area offers the Changes view, and whether it is open: neither without a version control plugin. */
export function useChangesView() {
	const tabs = useSessionTabs();
	const open = tabs?.views.some((view) => view.pane === CHANGES) === true;
	return { open, offered: open || tabs?.entries.some((entry) => entry.part === part) === true };
}

/** Opens and closes the Changes view, with the lines it would show. */
export function ChangesButton({ repository }: { readonly repository: Repository }) {
	const { t } = useMessages(messages);
	const tabs = useSessionTabs();
	const { open } = useChangesView();
	const narrow = useNarrowViewport();
	if (tabs === undefined) return null;
	const { added, removed } = repository;
	const touched = added + removed > 0;
	const press = () => {
		if (!open) return tabs.open({ kind: "part", part });
		// A group's body names the view it shows: behind another tab, a press brings the changes forward first.
		const inSight =
			tabs.shown === CHANGES || tabs.area.current?.querySelector(`[data-pane="${CSS.escape(CHANGES)}"]`) != null;
		return inSight ? tabs.close([CHANGES]) : tabs.show(CHANGES);
	};
	return (
		<Button
			aria-label={t("changesLines", added, removed)}
			aria-pressed={narrow ? tabs.shown === CHANGES : open}
			className={styles.changes}
			data-gd-changes=""
			density="compact"
			hierarchy="tertiary"
			iconStart={narrow ? undefined : <CallSplitIcon />}
			onClick={press}
		>
			{narrow ? (
				<span className={styles.changesIcon}>
					<CallSplitIcon />
				</span>
			) : (
				<span className={styles.changesWord}>{t("changes")}</span>
			)}
			{!touched ? null : (
				<span className={styles.counts}>
					{added === 0 ? null : <span className={styles.added}>+{added}</span>}
					{removed === 0 ? null : <span className={styles.removed}>−{removed}</span>}
				</span>
			)}
		</Button>
	);
}

/**
 * The branch, and the lines the Changes view shows first (uncommitted, else the branch's), read as the session opens and each time its
 * agent starts or stops working; `undefined` until read, and outside a repository.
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
	const [repository, setRepository] = useState<Repository>();
	const read = useEffectEvent((at: Location, signal: AbortSignal) =>
		action.overlap(async (context) => {
			const ctx = withAbortSignal(signal, context);
			const found = await review?.stack({ at }, ctx);
			if (found?.kind !== "repository") return undefined;
			const { branch, revisions } = found.stack;
			const newest = revisions[0];
			const oldest = newest?.kind === "working" ? newest : revisions.at(-1);
			if (review === undefined || newest === undefined || oldest === undefined)
				return { branch, added: 0, removed: 0 };
			const range = { from: oldest.revision, to: newest.revision };
			const { files } = await review.files({ at, range }, ctx);
			let added = 0;
			let removed = 0;
			for (const file of files) {
				added += file.additions;
				removed += file.deletions;
			}
			return { branch, added, removed };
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
	return repository;
}
