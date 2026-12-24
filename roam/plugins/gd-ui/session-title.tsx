import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	CallSplitIcon,
	EditIcon,
	KeyboardArrowDownIcon,
	Menu,
	PersonAddIcon,
	Popover,
	SettingsIcon,
	Share,
	SheetFrame,
	useLinks,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useOpenCommandMenu } from "@earendil-works/pi-roam/v1/web/commands";
import { PlacePage, SessionLocation, usePlaceActs } from "@earendil-works/pi-roam/v1/web/sessions";
import { ContinueOn } from "./continue-on.tsx";
import { messages } from "./messages.ts";
import { useSessionName } from "./session-name.tsx";
import styles from "./view-tabs.module.css";

const SHARE = "share";

type PlaceProps = { readonly session: SessionId; readonly branch: string | undefined };

/** The session's project, opening where it works, and its name, opening what can be done with it. */
export function SessionTitle({ session, branch, fallback }: PlaceProps & { readonly fallback: string }) {
	const { place } = useSessionName(session);
	return (
		<>
			{place === undefined ? null : (
				<>
					<SessionPlace branch={branch} session={session} />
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
						<div className={styles.facts}>
							<Popover.Title render={<span className={styles.factsTitle} />}>{t("where")}</Popover.Title>
							<SessionLocation session={session} />
							<ContinueOn session={session} />
							{branch === undefined || branch === "" ? null : (
								<span className={styles.branch} title={t("branch")}>
									<CallSplitIcon />
									{branch}
								</span>
							)}
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** The session's name, opening what can be done with it. */
export function SessionMenu({ session, fallback }: { readonly session: SessionId; readonly fallback: string }) {
	const { t } = useMessages(messages);
	const { name = fallback } = useSessionName(session);
	const acts = usePlaceActs(session);
	const menu = useOpenCommandMenu();
	const links = useLinks();
	const sheet = useSheet();
	const act = (action: "rename" | "archive", title: string) =>
		menu?.({ title, page: <PlacePage action={action} place={session} /> });
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					render={
						<button aria-label={`${name}: ${t("sessionActions")}`} className={styles.crumb} type="button">
							<span className={styles.title} data-pane-title="">
								{name}
							</span>
							<KeyboardArrowDownIcon />
						</button>
					}
				/>
				<Menu.Portal>
					<Menu.Positioner align="start" sideOffset={6}>
						<Menu.Popup data-gd-session-menu="">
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
			{sheet.isOpen(SHARE) ? (
				<SheetFrame onClose={sheet.close} title={t("share").replace("…", "")}>
					<Share inSheet workspace={session} />
				</SheetFrame>
			) : null}
		</>
	);
}
