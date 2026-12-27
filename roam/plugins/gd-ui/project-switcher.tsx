// For a finger, the way from a chat, or from the page of a project's lead, to the rest of its project: the menu of its name.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	AddIcon,
	homePath,
	KeyboardArrowDownIcon,
	Menu,
	useLinkHref,
	useLinks,
	useLocate,
	useMessages,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarTitle } from "@earendil-works/pi-roam/v1/web/chrome";
import { RecentSessions } from "./contract.ts";
import type { ProjectLead } from "./contract.web.ts";
import { useTouch } from "./layout.ts";
import { messages } from "./messages.ts";
import styles from "./project-lead.module.css";
import { useLead } from "./project-lead.tsx";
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
				<Menu.LinkItem closeOnClick data-gd-to-lead="" href={links.href(lead.target)} icon={lead.icon}>
					{lead.label}
				</Menu.LinkItem>
			) : null}
			{sessions.map(({ row, standing }) => (
				<Menu.LinkItem
					closeOnClick
					data-gd-to-session={row.workspace}
					href={links.href({ kind: "workspace", workspace: row.workspace })}
					icon={<StandingSign row={row} standing={standing} />}
					key={row.workspace}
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

/** The window's title over the page of a project's lead: the project's name. */
export function LeadTitle({ lead, place }: { readonly lead: ProjectLead; readonly place: WorkspaceId }) {
	const { t } = useMessages(messages);
	const touch = useTouch();
	const located = useLocate({ kind: "workspace", workspace: place });
	const name = located.kind === "ready" ? located.row.name : "";
	const words = <span data-gd-lead-title="">{name}</span>;
	return (
		<TitleBarTitle
			icon={<span className={styles.titleIcon}>{lead.icon}</span>}
			title={
				touch ? (
					<Menu.Root>
						<Menu.Trigger
							render={
								<button aria-label={t("othersIn", name)} className={styles.title} type="button">
									{words}
									<KeyboardArrowDownIcon />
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
				) : (
					words
				)
			}
		/>
	);
}
