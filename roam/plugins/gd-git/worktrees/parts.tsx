// The icons and words of a worktree, shared by the start screen, the dialog and the session's card.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { messages } from "../messages.ts";
import type { CleanupResult, WorktreeInfo, WorktreeRecord } from "./contract.ts";
import styles from "./worktrees.module.css";

const icon = (path: string) =>
	function Icon() {
		return (
			<svg aria-hidden="true" fill="currentColor" height={16} viewBox="0 -960 960 960" width={16}>
				<path d={path} />
			</svg>
		);
	};

export const ForkRightIcon = icon(
	"M360-144v-534l-57 57-51-51 144-144 144 144-51 51-57-57v263q34-29 73-43.5t79-14.5q11 0 23 1.5t23 3.5l-57-57 51-51 144 144-144 144-51-51 57-57q-11-2-21.5-3.5T587-401q-54 0-96 30t-59 83v144h-72Z",
);
export const MergeIcon = icon(
	"m291-144-51-51 162-162q20-20 31-46t11-55v-220l-57 57-51-51 144-144 144 144-51 51-57-57v220q0 29 11 55t31 46l162 162-51 51-189-189-189 189Z",
);
export const BranchPointIcon = icon(
	"M480-288q-70.59 0-123.3-44.5Q304-377 290.64-444H96v-72h195q13-67 65.7-111.5Q409.41-672 480-672t123.3 44.5Q656-583 669.36-516H864v72H669q-13 67-65.7 111.5Q550.59-288 480-288Zm0-72q50 0 85-35t35-85q0-50-35-85t-85-35q-50 0-85 35t-35 85q0 50 35 85t85 35Z",
);

export function BranchChip({ branch }: { readonly branch: string }) {
	return (
		<span className={styles.chip} title={branch}>
			<span>{branch}</span>
		</span>
	);
}

/** How a worktree stands: unchecked, missing, or its changes and its pull request, then when it was last used. */
export function TreeFacts({
	record,
	info,
}: {
	readonly record: WorktreeRecord;
	readonly info: WorktreeInfo | undefined;
}) {
	const { t } = useMessages(messages);
	const pull = info?.pull?.merged ? info.pull : undefined;
	return (
		<span className={styles.facts}>
			{info === undefined ? null : info.unavailable !== null ? (
				<span className={styles.warm} title={info.unavailable}>
					{t("unavailable")}
				</span>
			) : !info.exists ? (
				<span className={styles.warm}>{t("missing")}</span>
			) : info.dirty ? (
				<span className={styles.warm}>{t("uncommitted", info.dirtyCount)}</span>
			) : pull === undefined ? (
				<span>{t("clean")}</span>
			) : null}
			{pull === undefined ? null : <span>{t("pullMerged", pull.number)}</span>}
			<TimeAgo at={record.lastActiveAt} />
		</span>
	);
}

/** What a cleanup did, in a line. */
export function CleanupWords({ result }: { readonly result: CleanupResult }) {
	const { t } = useMessages(messages);
	const { removed, skipped } = result;
	const names = (entries: CleanupResult["removed"]) => entries.map(({ branch }) => branch).join(", ");
	const kept = skipped.map(({ branch, reason }) => `${branch} (${reason})`).join(", ");
	return (
		<output className={styles.summary} data-git-cleanup-result="">
			{removed.length === 0 ? t("removedNone") : t("removedSome", removed.length, names(removed))}
			{skipped.length === 0 ? null : ` ${t("keptSome", skipped.length, kept)}`}
		</output>
	);
}
