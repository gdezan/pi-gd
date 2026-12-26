// A session in a managed worktree: its line in gd-ui's card, and the notice while the worktree's folder is gone.
import { Button } from "@earendil-works/elanor-react";
import { lastName, type SessionId } from "@earendil-works/pi-roam/v1";
import { AddIcon, DeleteIcon, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, useState } from "react";
import type { CardSection } from "../../gd-ui/contract.web.ts";
import { messages } from "../messages.ts";
import { ForkRightIcon } from "./parts.tsx";
import { RemoveConfirm } from "./remove.tsx";
import {
	type Managed,
	useListing,
	useManaged,
	useSessionInWorktree,
	useShortPath,
	useWorktreesCan,
	worktreeChoice,
} from "./state.tsx";
import styles from "./worktrees.module.css";

const NOTHING = [] as const;

function useHere(session: SessionId) {
	const where = useConversationLocation(session, undefined);
	const at = where.kind === "ready" ? (where.chosen ?? undefined) : undefined;
	return { key: where.kind === "ready" ? where.key : undefined, managed: useManaged(at) };
}

/** A managed worktree as its project's thing has it now. */
function useWorktree(managed: Managed | undefined) {
	const held = useWorktreesCan(managed?.project);
	const listing = useListing(managed?.project);
	const info = listing.infos?.find((each) => each.record.id === managed?.record.id);
	return { held, info };
}

export const WorktreeSection: CardSection["component"] = ({ session, Section }) => {
	const { managed } = useHere(session);
	return managed === undefined ? null : <InWorktree Section={Section} managed={managed} />;
};

function InWorktree({
	managed,
	Section,
}: {
	readonly managed: Managed;
	readonly Section: ComponentProps<CardSection["component"]>["Section"];
}) {
	const { t } = useMessages(messages);
	const { record, project } = managed;
	const { held, info } = useWorktree(managed);
	const short = useShortPath(project, record.machine);
	const start = useSessionInWorktree(project);
	const [asking, setAsking] = useState(false);
	const facts = [
		t("baseFact", record.baseBranch),
		`…/${lastName(record.path)}`,
		...(info === undefined
			? []
			: info.unavailable !== null
				? [t("unavailable")]
				: [!info.exists ? t("missing") : info.dirty ? t("uncommitted", info.dirtyCount) : t("clean")]),
	].join(" · ");
	return (
		<Section facts={facts} icon={<ForkRightIcon />} lead={record.branch}>
			<div className={styles.cardBody} data-git-worktree-card="">
				<span className={styles.cardPath} title={record.path}>
					{short(record.path)}
				</span>
				{start === undefined ? null : (
					<button
						className={styles.cardItem}
						data-git-worktree-session=""
						onClick={() => void start(record.id, worktreeChoice(record))}
						type="button"
					>
						<AddIcon />
						{t("sessionHere")}
					</button>
				)}
				{held?.can.edit === undefined || info?.exists === false ? null : asking ? (
					<div className={styles.cardConfirm}>
						<RemoveConfirm held={held} onClose={() => setAsking(false)} project={project} record={record} />
					</div>
				) : (
					<button
						className={styles.cardItem}
						data-git-worktree-remove=""
						onClick={() => setAsking(true)}
						type="button"
					>
						<DeleteIcon />
						{t("removeWorktree")}
					</button>
				)}
			</div>
		</Section>
	);
}

/** Over the message box of a session whose worktree's folder is gone. */
export function MissingWorktree({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : <Missing session={where.session} />;
}

function Missing({ session }: { readonly session: SessionId }) {
	const { key, managed } = useHere(session);
	return managed === undefined || key === undefined ? null : <Gone at={key} managed={managed} session={session} />;
}

function Gone({
	managed,
	session,
	at,
}: {
	readonly managed: Managed;
	readonly session: SessionId;
	readonly at: NonNullable<ReturnType<typeof useHere>["key"]>;
}) {
	const { t } = useMessages(messages);
	const { record } = managed;
	const { held, info } = useWorktree(managed);
	const agent = useSessionAgent(session, NOTHING);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const restoring = useAction(held);
	const moving = useAction(configure);
	const [failed, setFailed] = useState<string>();
	if (info === undefined || info.exists) return null;
	const restore = held?.can.use?.restore;
	return (
		<output className={styles.notice} data-git-missing="">
			<span>{t("goneFromDisk", record.branch)}</span>
			{restore === undefined ? null : (
				<Button
					className={styles.button}
					data-gd-solid=""
					data-git-missing-recreate=""
					density="compact"
					onClick={() =>
						void restoring.run(async (ctx) => {
							const { restored, error } = await restore({ worktreeId: record.id }, ctx);
							setFailed(restored ? undefined : error);
						})
					}
					pending={restoring.pending}
				>
					{t("recreate")}
				</Button>
			)}
			{configure === undefined ? null : (
				<Button
					className={styles.button}
					data-git-missing-move=""
					density="compact"
					hierarchy="secondary"
					onClick={() =>
						void moving.run((ctx) =>
							configure.moveLocation(
								{
									conversation: at,
									location: { machine: record.machine, folder: record.repoRoot },
								},
								ctx,
							),
						)
					}
					pending={moving.pending}
				>
					{t("moveToMain")}
				</Button>
			)}
			<ErrorLine text={failed ?? restoring.error ?? moving.error} />
		</output>
	);
}
