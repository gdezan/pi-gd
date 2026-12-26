// A project's managed worktrees: what stands in each, a session in one, removing one, and the cleanup rules run now.
// Its panel is the Commit dialog's.
import { Button, Modal } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CloseIcon, ErrorLine, useAction, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { CommandScopeProvider, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useRef, useState } from "react";
import commits from "../commits.module.css";
import { messages } from "../messages.ts";
import { Spinner, Tool } from "../parts.tsx";
import type { CleanupResult, WorktreeInfo, WorktreeRecord } from "./contract.ts";
import { dialogPlace } from "./entries.tsx";
import { BranchChip, CleanupWords, TreeFacts } from "./parts.tsx";
import { RemoveConfirm } from "./remove.tsx";
import {
	folderChoice,
	type HeldWorktrees,
	useListing,
	useSessionInWorktree,
	useShortPath,
	useWorktreesAt,
	worktreeChoice,
} from "./state.tsx";
import styles from "./worktrees.module.css";

const INFO = ["info"] as const;

/** The page's one dialog, for whichever project asked for it. */
export function WorktreesDialog() {
	const place = dialogPlace.use();
	// Only while open: its command scope is modal.
	return place === "" ? null : <Open key={place} onClosed={() => dialogPlace.set("")} place={place} />;
}

function Open({ place, onClosed }: { readonly place: WorkspaceId; readonly onClosed: () => void }) {
	const { t } = useMessages(messages);
	const scope = useOverlayCommandScope();
	const [open, setOpen] = useState(true);
	const close = () => setOpen(false);
	const start = useRef<HTMLDivElement>(null);
	const info = useWorkspace(place, INFO);
	const name = info.kind === "ready" ? info.held.data.info.name : "";
	return (
		<Modal.Root
			onOpenChange={setOpen}
			onOpenChangeComplete={(now) => {
				if (!now) onClosed();
			}}
			open={open}
		>
			<Modal.Portal>
				<Modal.Backdrop className={commits.backdrop} />
				<Modal.Viewport className={`${commits.viewport} ${styles.sheet}`}>
					<Modal.Popup
						className={`${commits.dialog} ${styles.panel}`}
						data-git-worktrees=""
						initialFocus={start}
						ref={scope.ref}
					>
						<CommandScopeProvider scope={scope}>
							<div className={commits.start} ref={start} tabIndex={-1}>
								<header className={commits.head}>
									<Modal.Title className={commits.title}>{t("worktreesCommand", name)}</Modal.Title>
									<Tool label={t("close")} onClick={close}>
										<CloseIcon />
									</Tool>
								</header>
								<Worktrees onClose={close} place={place} />
							</div>
						</CommandScopeProvider>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

function Worktrees({ place, onClose }: { readonly place: WorkspaceId; readonly onClose: () => void }) {
	const held = useWorktreesAt(place);
	const listing = useListing(place);
	return held === undefined ? (
		<div className={commits.body}>
			<Spinner />
		</div>
	) : (
		<>
			<List held={held} infos={listing.infos} onClose={onClose} place={place} />
			<ErrorLine text={listing.error} />
			<Footer held={held} onClose={onClose} place={place} />
		</>
	);
}

function List({
	held,
	infos,
	place,
	onClose,
}: {
	readonly held: HeldWorktrees;
	readonly infos: readonly WorktreeInfo[] | undefined;
	readonly place: WorkspaceId;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const records = [...held.data.worktrees].sort((a, b) => b.lastActiveAt - a.lastActiveAt);
	return (
		<div className={commits.body}>
			{records.length === 0 ? (
				<div className={styles.empty} data-git-worktrees-empty="">
					<p>{t("noWorktrees")}</p>
					<p className={styles.sub}>{t("noWorktreesHint")}</p>
				</div>
			) : (
				<ul className={styles.rows}>
					{records.map((record) => (
						<Row
							held={held}
							info={infos?.find((each) => each.record.id === record.id)}
							key={record.id}
							onClose={onClose}
							place={place}
							record={record}
						/>
					))}
				</ul>
			)}
		</div>
	);
}

function Row({
	held,
	record,
	info,
	place,
	onClose,
}: {
	readonly held: HeldWorktrees;
	readonly record: WorktreeRecord;
	readonly info: WorktreeInfo | undefined;
	readonly place: WorkspaceId;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const short = useShortPath(place, record.machine);
	const start = useSessionInWorktree(place);
	const [asking, setAsking] = useState(false);
	return (
		<li className={styles.row} data-git-worktree={record.branch}>
			<span className={styles.words}>
				<span className={styles.facts}>
					<BranchChip branch={record.branch} />
					<TreeFacts info={info} record={record} />
				</span>
				<span className={styles.path} title={record.path}>
					<bdi>{short(record.path)}</bdi>
				</span>
				<span className={styles.sub}>
					{t("baseFact", record.baseBranch)}
					{info === undefined
						? null
						: ` · ${t("sessionCounts", info.activeSessions.length, info.archivedSessions.length)}`}
				</span>
			</span>
			<span className={styles.acts}>
				{start === undefined || info?.exists === false ? null : (
					<Button
						aria-label={t("newSessionIn", record.branch)}
						className={styles.button}
						data-git-worktree-session=""
						density="compact"
						hierarchy="secondary"
						// Closed only once it is made: a dialog gone takes its call with it.
						onClick={() => void start(record.id, worktreeChoice(record)).then(onClose)}
					>
						{t("newSession")}
					</Button>
				)}
				{held.can.edit === undefined || (info?.exists === false && record.sessions.length > 0) ? null : (
					<Button
						aria-expanded={asking}
						aria-label={t("removeNamed", record.branch)}
						className={styles.button}
						data-git-worktree-remove=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => setAsking((now) => !now)}
					>
						{t("remove")}
					</Button>
				)}
			</span>
			{asking ? (
				<RemoveConfirm held={held} onClose={() => setAsking(false)} project={place} record={record} />
			) : null}
		</li>
	);
}

/** A new worktree of the project's folder with a session in it, and the cleanup rules run now. */
function Footer({
	held,
	place,
	onClose,
}: {
	readonly held: HeldWorktrees;
	readonly place: WorkspaceId;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const nearest = useNearestDefaults(place);
	const at = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
	const start = useSessionInWorktree(place);
	const creating = useAction(held);
	const cleaning = useAction(held);
	const [result, setResult] = useState<CleanupResult>();
	const create = held.can.use?.create;
	const cleanup = held.can.edit?.cleanup;
	return (
		<footer className={`${commits.foot} ${styles.footer}`}>
			{create === undefined || start === undefined || at?.kind !== "folder" ? null : (
				<Button
					className={styles.button}
					data-git-worktrees-new=""
					density="compact"
					hierarchy="secondary"
					onClick={() =>
						void creating.run(async (ctx) => {
							const { worktree } = await create({ location: at.location }, ctx);
							await start(worktree.id, folderChoice({ machine: worktree.machine, folder: worktree.path }));
							onClose();
						})
					}
					pending={creating.pending}
				>
					{t("newWorktree")}
				</Button>
			)}
			{cleanup === undefined ? null : (
				<Button
					className={`${styles.button} ${styles.spaced}`}
					data-git-worktrees-clean=""
					density="compact"
					hierarchy="secondary"
					onClick={() => void cleaning.run(async (ctx) => setResult(await cleanup({ dryRun: false }, ctx)))}
					pending={cleaning.pending}
				>
					{t("cleanNow")}
				</Button>
			)}
			{result === undefined ? null : <CleanupWords result={result} />}
			<ErrorLine text={creating.error ?? cleaning.error} />
		</footer>
	);
}
