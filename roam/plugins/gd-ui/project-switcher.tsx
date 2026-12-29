// For a finger, the way from a chat, or from the page of a project's lead, to the rest of its project: the menu of its name.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	AddIcon,
	createPortal,
	homePath,
	KeyboardArrowDownIcon,
	Menu,
	useLinkHref,
	useLinks,
	useLocate,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	usePreHold,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem, TitleBarTitle } from "@earendil-works/pi-roam/v1/web/chrome";
import { cell } from "./cell.ts";
import { RecentSessions } from "./contract.ts";
import { Destination, type LeadHeadProps, type ProjectLead } from "./contract.web.ts";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import phoneStyles from "./phone.module.css";
import { gdUiPlugin } from "./plugin.ts";
import { ProjectTile } from "./project-icon.tsx";
import styles from "./project-lead.module.css";
import { ProjectQuickMenuItems, pressLead, useLead } from "./project-lead.tsx";
import { START } from "./session-acts.ts";
import { rowOf, useStandingOf } from "./session-list.tsx";
import { StandingSign } from "./session-row.tsx";
import { RANK } from "./standing.ts";

type Props = { readonly place: WorkspaceId; readonly name: string };

/** The lead of `place` and its sessions but `shown` and the quiet ones, what needs you first, then a new one there. */
export function ProjectItems({ place, name, shown }: Props & { readonly shown?: SessionId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const href = useLinkHref();
	const lead = useLead(place);
	const preHold = usePreHold();
	const [, setDestination] = usePageSlot(Destination);
	const standing = useStandingOf();
	const recent = useSelection(RecentSessions, { workspace: place });
	const sessions = (recent.kind === "ready" && lead !== null ? recent.rows : [])
		.filter(({ row, parent }) => parent === place && row !== shown && !lead?.hidden.has(row as SessionId))
		.map((each) => ({ row: rowOf(each), standing: standing(each.row, each) }))
		.filter((each) => RANK[each.standing] < RANK.quiet)
		.sort((a, b) => RANK[a.standing] - RANK[b.standing]);
	return (
		<>
			{lead && !lead.selected ? (
				<Menu.LinkItem
					closeOnClick
					data-gd-to-lead=""
					href={links.href(lead.target)}
					icon={lead.icon}
					onClick={() => pressLead(lead, preHold)}
				>
					{lead.label}
				</Menu.LinkItem>
			) : null}
			<ProjectQuickMenuItems place={place} />
			{sessions.map(({ row, standing }) => (
				<Menu.LinkItem
					closeOnClick
					data-gd-to-session={row.workspace}
					href={links.href({ kind: "workspace", workspace: row.workspace })}
					icon={<StandingSign row={row} standing={standing} />}
					key={row.workspace}
					onClick={() => setDestination({ session: row.workspace as SessionId, name: row.name, project: place })}
				>
					{row.name}
				</Menu.LinkItem>
			))}
			<Menu.LinkItem
				closeOnClick
				data-gd-start-session=""
				href={href(homePath([START, place], CodingApp))}
				icon={<AddIcon />}
			>
				{t("newSessionIn", name)}
			</Menu.LinkItem>
		</>
	);
}

type LeadProps = { readonly lead: ProjectLead; readonly place: WorkspaceId };

/** The end of the phone's bar over a lead's page, which holds what the page puts there (`LeadHead`). */
const tools = cell<HTMLElement | null>(null);

const usePlaceName = (place: WorkspaceId): string => {
	const located = useLocate({ kind: "workspace", workspace: place });
	return located.kind === "ready" ? located.row.name : "";
};

/** A lead's page named as a finger's chat is: one button of two lines, which opens the rest of its project. */
function LeadLines({ lead, place }: LeadProps) {
	const { t } = useMessages(messages);
	const name = usePlaceName(place);
	return (
		<h1 className={phoneStyles.name} data-gd-phone-title="">
			<Menu.Root>
				<Menu.Trigger
					render={
						<button
							aria-label={`${lead.name}, ${t("othersIn", name)}`}
							className={phoneStyles.lines}
							type="button"
						>
							<span className={phoneStyles.first}>
								<span className={phoneStyles.mark}>{lead.icon}</span>
								<span>{lead.name}</span>
							</span>
							<span className={phoneStyles.second}>
								<ProjectTile name={name} place={place} />
								<span data-gd-lead-title="">{name}</span>
								<KeyboardArrowDownIcon />
							</span>
						</button>
					}
				/>
				<Menu.Portal>
					<Menu.Positioner align="start" sideOffset={6}>
						<Menu.Popup className={styles.menu} data-gd-project-menu="">
							<ProjectItems name={name} place={place} />
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
		</h1>
	);
}

/** The page of a project's lead in the window's bar. */
export function LeadTitle({ lead, place }: LeadProps) {
	const phone = useNarrowViewport();
	const name = usePlaceName(place);
	return phone ? (
		<TitleBarItem id={gdUiPlugin.id("lead")}>
			<div className={phoneStyles.head} data-gd-phone-head="">
				<LeadLines lead={lead} place={place} />
				<span className={phoneStyles.tools} ref={tools.set} />
			</div>
		</TitleBarItem>
	) : (
		<TitleBarTitle
			icon={<span className={styles.titleIcon}>{lead.icon}</span>}
			title={<span data-gd-lead-title="">{name}</span>}
		/>
	);
}

/** `LeadHeads`: the page itself can't put anything in the window's bar, as Coding hosts it. */
export function LeadHead({ project, children }: LeadHeadProps) {
	const lead = useLead(project);
	const header = useShows("header");
	const phone = useNarrowViewport();
	const end = tools.use();
	if (header && phone) return end === null ? null : createPortal(children, end);
	return (
		<header className={phoneStyles.leadHead} data-gd-lead-head="">
			{lead ? <LeadLines lead={lead} place={project} /> : <span className={phoneStyles.name} />}
			{children}
		</header>
	);
}
