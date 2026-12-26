// "Delete session and worktree…" in the ⋯ menu of a session that has a managed worktree to itself. Pi Roam's own
// Delete… takes no other plugin's choice, and leaves a worktree with uncommitted changes.
import { type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ConfirmSheet, DeleteIcon, useLinks, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { messages } from "../messages.ts";
import { gitPlugin } from "../plugin.ts";
import { type Managed, records, useListing, useWorktreesCan } from "./state.tsx";
import { store } from "./store.ts";
import styles from "./worktrees.module.css";

const INFO = ["info"] as const;
const NOTHING = [] as const;

function ownWorktree(session: SessionId): Managed | undefined {
	for (const [project, list] of Object.entries(records.now())) {
		const record = list.find(({ sessions }) => sessions.length === 1 && sessions[0] === session);
		if (record !== undefined) return { project: project as WorkspaceId, record };
	}
	return undefined;
}

type Target = Managed & { readonly workspace: WorkspaceId; readonly name: string };

const target = store<Target | undefined>(undefined);

export const deleteWithWorktreeAction: RailAction = {
	id: gitPlugin.id("delete-with-worktree"),
	title: messages.message("deleteWithTreeItem"),
	icon: DeleteIcon,
	order: 90,
	appliesTo: (row) =>
		row.kind === "workspace" &&
		row.workspaceKind === SessionWorkspace.name &&
		ownWorktree(sessionOf(row.workspace)) !== undefined,
	run: async (row) => {
		if (row.kind !== "workspace") return;
		const own = ownWorktree(sessionOf(row.workspace));
		if (own !== undefined) target.set({ ...own, workspace: row.workspace, name: row.name });
	},
};

export function DeleteWithWorktree() {
	const asked = target.use();
	return asked === undefined ? null : <Ask key={asked.workspace} {...asked} />;
}

function Ask({ workspace, name, project, record }: Target) {
	const { t } = useMessages(messages);
	const held = useWorktreesCan(project);
	const listing = useListing(project);
	const here = useWorkspace(workspace, INFO);
	const parent = here.kind === "ready" ? here.held.data.info.parent : null;
	const above = useWorkspace(parent ?? undefined, NOTHING);
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	const remove = held?.can.edit?.remove;
	const links = useLinks();
	const route = useRoute();
	const info = listing.infos?.find((each) => each.record.id === record.id);
	const unchecked = info?.unavailable ?? listing.error;
	// Asked only once what would be lost is known, or can't be.
	if (listing.infos === undefined && listing.error === undefined) return null;
	return (
		<ConfirmSheet
			act={t("deleteWithTreeAct")}
			data={{ "data-git-delete-session": "" }}
			onClose={() => target.set(undefined)}
			onConfirm={async (ctx) => {
				if (remove === undefined || move === undefined || parent === null) throw new Error(t("notRemoved"));
				if (info === undefined || info.unavailable !== null) throw new Error(t("changesUnknown"));
				// The worktree first: were the session gone first, a failure would leave a worktree no session leads to.
				const soleSession = sessionOf(workspace);
				const args = { worktreeId: record.id, soleSession, confirmedDirtyCount: info.dirtyCount };
				const { removed } = await remove(args, ctx).catch((error: unknown) => {
					listing.refresh();
					throw error;
				});
				if (!removed) throw new Error(t("notRemoved"));
				await move.removeWorkspace({ workspace }, ctx);
				if (route.kind === "target" && route.target.workspace === workspace)
					links.open({ kind: "workspace", workspace: parent });
			}}
			text={t("deleteWithTreeText")}
			title={t("deleteWithTreeTitle", name)}
		>
			<div className={styles.lost}>
				{unchecked !== undefined ? (
					<p className={styles.lostWarm}>{t("cantCheck", unchecked)}</p>
				) : info?.dirty ? (
					<p className={styles.lostWarm}>{t("dirtyLost", info.dirtyCount)}</p>
				) : null}
				<p>{t("branchStays", record.branch)}</p>
			</div>
		</ConfirmSheet>
	);
}
