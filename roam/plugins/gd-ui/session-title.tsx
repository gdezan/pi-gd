import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	CallSplitIcon,
	EditIcon,
	FolderIcon,
	KeyboardArrowDownIcon,
	Menu,
	PersonAddIcon,
	Popover,
	RowSheet,
	SettingsIcon,
	Share,
	SheetFrame,
	useLinks,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useOpenCommandMenu } from "@earendil-works/pi-roam/v1/web/commands";
import { PlacePage, SessionLocation, usePlaceActs } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useId, useState } from "react";
import { ContinueOn } from "./continue-on.tsx";
import { useTouch } from "./layout.ts";
import { messages } from "./messages.ts";
import phoneStyles from "./phone.module.css";
import { ProjectTile } from "./project-icon.tsx";
import leadStyles from "./project-lead.module.css";
import { LeadCrumb, useLead } from "./project-lead.tsx";
import { ProjectItems } from "./project-switcher.tsx";
import { useSessionName, useSessionPlace } from "./session-name.tsx";
import styles from "./view-tabs.module.css";

const SHARE = "share";

type PlaceProps = { readonly session: SessionId; readonly branch: string | undefined };

/**
 * The session's project, opening its lead's page or else where it works, and its name, opening what can be done with it.
 * For a finger the two are one button of two lines.
 */
export function SessionTitle({ session, branch, fallback }: PlaceProps & { readonly fallback: string }) {
	const { place } = useSessionName(session);
	const lead = useLead(useSessionPlace(session));
	if (useTouch()) return <SessionMenu branch={branch} fallback={fallback} lines session={session} withPlace />;
	return (
		<>
			{place === undefined ? null : (
				<>
					{lead ? <LeadCrumb lead={lead} name={place} /> : <SessionPlace branch={branch} session={session} />}
					<span aria-hidden="true" className={styles.slash}>
						/
					</span>
				</>
			)}
			<SessionMenu fallback={fallback} session={session} />
		</>
	);
}

/** The session's project, or for one at Global the words for it, opening where it works and its branch. */
export function SessionPlace({ session, branch }: PlaceProps) {
	const { t } = useMessages(messages);
	const { place } = useSessionName(session);
	return (
		<Popover.Root>
			<Popover.Trigger
				render={
					<button className={`${styles.crumb} ${styles.place}`} data-gd-place="" type="button">
						{place ?? t("where")}
					</button>
				}
			/>
			<Popover.Portal>
				<Popover.Positioner align="start" sideOffset={6}>
					<Popover.Popup>
						<PlaceFacts branch={branch} session={session}>
							<Popover.Title render={<span className={styles.factsTitle} />}>{t("where")}</Popover.Title>
						</PlaceFacts>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function PlaceFacts({ session, branch, children }: PlaceProps & { readonly children?: ReactNode }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.facts}>
			{children}
			<SessionLocation session={session} />
			<ContinueOn session={session} />
			{branch === undefined || branch === "" ? null : (
				<span className={styles.branch} title={t("branch")}>
					<CallSplitIcon />
					{branch}
				</span>
			)}
		</div>
	);
}

/**
 * The session's name, opening what can be done with it, after the rest of its project for a finger. `view` is said before
 * it; `withPlace` adds the session's project, which opens where it works. With `lines` the view or else the name is the
 * first line, after `mark`, and the name or else the project the second.
 */
export function SessionMenu({
	session,
	fallback,
	view,
	branch,
	mark,
	lines = false,
	withPlace = false,
}: {
	readonly session: SessionId;
	readonly fallback: string;
	readonly view?: string | undefined;
	readonly branch?: string | undefined;
	readonly mark?: ReactNode;
	readonly lines?: boolean;
	readonly withPlace?: boolean;
}) {
	const { t } = useMessages(messages);
	const { name = fallback, place } = useSessionName(session);
	const project = useSessionPlace(session);
	const touch = useTouch();
	const [placed, setPlaced] = useState(false);
	const acts = usePlaceActs(session);
	const menu = useOpenCommandMenu();
	const links = useLinks();
	const sheet = useSheet();
	const marked = useId();
	const title = (
		<span className={styles.title} data-pane-title="">
			{name}
		</span>
	);
	const act = (action: "rename" | "archive", title: string) =>
		menu?.({ title, page: <PlacePage action={action} place={session} /> });
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					render={
						<button
							aria-describedby={mark ? marked : undefined}
							aria-label={`${view === undefined ? "" : `${view}, `}${name}: ${t("sessionActions")}`}
							className={lines ? phoneStyles.lines : styles.crumb}
							data-gd-title-lines={lines ? "" : undefined}
							type="button"
						>
							{lines ? (
								<>
									<span className={phoneStyles.first}>
										<span className={phoneStyles.mark} id={marked}>
											{mark}
										</span>
										{view === undefined ? title : <span data-gd-view-shown="">{view}</span>}
									</span>
									<span className={phoneStyles.second}>
										{view === undefined ? (
											<>
												{project === undefined || place === undefined ? null : (
													<ProjectTile name={place} place={project} />
												)}
												<span>{place ?? t("where")}</span>
											</>
										) : (
											title
										)}
										<KeyboardArrowDownIcon />
									</span>
								</>
							) : (
								<>
									{title}
									<KeyboardArrowDownIcon />
								</>
							)}
						</button>
					}
				/>
				<Menu.Portal>
					<Menu.Positioner align="start" sideOffset={6}>
						<Menu.Popup className={leadStyles.menu} data-gd-session-menu="">
							{touch && project !== undefined && place !== undefined ? (
								<>
									<ProjectItems name={place} place={project} shown={session} />
									<Menu.Separator />
								</>
							) : null}
							{withPlace ? (
								<>
									<Menu.Item data-gd-place="" icon={<FolderIcon />} onClick={() => setPlaced(true)}>
										{place ?? t("where")}
										{branch ? <span className={styles.menuBranch}> · {branch}</span> : null}
									</Menu.Item>
									<Menu.Separator />
								</>
							) : null}
							{acts?.rename && menu ? (
								<Menu.Item icon={<EditIcon />} onClick={() => act("rename", t("rename"))}>
									{t("rename")}
								</Menu.Item>
							) : null}
							<Menu.Item icon={<PersonAddIcon />} onClick={() => sheet.open(SHARE)}>
								{t("share")}
							</Menu.Item>
							<Menu.Item
								icon={<SettingsIcon />}
								onClick={() => links.open({ kind: "workspace", workspace: session }, { kind: "settings" })}
							>
								{t("settings")}
							</Menu.Item>
							{acts?.move && menu ? (
								<Menu.Item icon={<ArchiveIcon />} onClick={() => act("archive", t("archiveIt"))}>
									{t("archiveIt")}
								</Menu.Item>
							) : null}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{placed ? (
				<RowSheet
					data={{ "data-gd-place-sheet": "" }}
					Icon={FolderIcon}
					line={place === undefined ? null : t("where")}
					onClose={() => setPlaced(false)}
					title={place ?? t("where")}
				>
					{() => <PlaceFacts branch={branch} session={session} />}
				</RowSheet>
			) : null}
			{sheet.isOpen(SHARE) ? (
				<SheetFrame onClose={sheet.close} title={t("share").replace("…", "")}>
					<Share inSheet workspace={session} />
				</SheetFrame>
			) : null}
		</>
	);
}
