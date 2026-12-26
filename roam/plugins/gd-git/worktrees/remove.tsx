// The question before a worktree is removed, in the Worktrees dialog and in a session's card.
import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "../messages.ts";
import type { WorktreeRecord } from "./contract.ts";
import { useListing, type WorktreesCan } from "./state.tsx";
import styles from "./worktrees.module.css";

export function RemoveConfirm({
	held,
	project,
	record,
	onClose,
}: {
	readonly held: WorktreesCan;
	readonly project: WorkspaceId;
	readonly record: WorktreeRecord;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const remove = held.can.edit?.remove;
	const [kept, setKept] = useState(false);
	// Its own read, made as it opens: what was read before may be stale.
	const listing = useListing(project);
	const info = listing.infos?.find((each) => each.record.id === record.id);
	const sessions = info === undefined ? 0 : info.activeSessions.length + info.archivedSessions.length;
	return (
		<div className={styles.confirm} data-git-remove="">
			<p>{t("removeAsk")}</p>
			{info === undefined ? null : info.unavailable !== null ? (
				<p className={styles.warm}>{t("cantCheck", info.unavailable)}</p>
			) : info.dirty ? (
				<p className={styles.warm}>{t("dirtyLost", info.dirtyCount)}</p>
			) : null}
			{sessions === 0 ? null : <p>{t("sharedBy", sessions)}</p>}
			<p className={styles.sub}>{t("branchStays", record.branch)}</p>
			{kept ? <p className={styles.warm}>{t("notRemoved")}</p> : null}
			<ErrorLine text={action.error ?? listing.error} />
			<div className={styles.confirmActs}>
				<Button className={styles.button} density="compact" hierarchy="tertiary" onClick={onClose}>
					{t("keep")}
				</Button>
				<Button
					className={styles.button}
					data-gd-solid=""
					data-git-remove-go=""
					density="compact"
					disabled={remove === undefined || info === undefined || info.unavailable !== null}
					onClick={() =>
						void action.run(async (ctx) => {
							// Only what is shown above is lost: the server refuses when there is more by now.
							const confirmed = { confirmedDirtyCount: info!.dirtyCount, confirmedAttachedCount: sessions };
							const { removed } = await remove!({ worktreeId: record.id, ...confirmed }, ctx).catch(
								(error: unknown) => {
									listing.refresh();
									throw error;
								},
							);
							if (removed) onClose();
							else setKept(true);
						})
					}
					pending={action.pending}
				>
					{t("removeWorktree")}
				</Button>
			</div>
		</div>
	);
}
