// Leads the projects that a test sets as `window.lead`, before a `lead` event or the page's load.
import { defineFacet, idOf, plugin, type SessionId } from "@earendil-works/pi-roam/v1";
import { ForumIcon, thingPage, useLinks, useThings } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useMemo, useSyncExternalStore } from "react";
import type {
	ProjectLeadHooks as GdUiLeadHooks,
	LeadOutlineProps,
	ProjectLead,
} from "../../plugins/gd-ui/contract.web.ts";
import { Lead, leadPlugin, messages } from "./contract.ts";

/** By project; `null` where the lead isn't known yet. */
export type Leads = Readonly<
	Record<
		string,
		| (Pick<ProjectLead, "label" | "waiting"> & {
				readonly working?: boolean;
				/** False where the lead has nothing to show under a phone's heading. */
				readonly outline?: boolean;
				readonly hidden?: readonly string[];
				readonly threads?: Readonly<Record<string, string>>;
		  })
		| null
	>
>;

const ProjectLeadHooks: typeof GdUiLeadHooks = plugin("gdezan.gd-ui").registry("project-lead", { version: 1 });

const page = window as { lead?: Leads; notes?: number };
const watch = (changed: () => void) => {
	addEventListener("lead", changed);
	return () => removeEventListener("lead", changed);
};
const openNote = () => {
	page.notes = (page.notes ?? 0) + 1;
};

function Outline({ project, Machine, Words }: LeadOutlineProps) {
	const links = useLinks();
	const things = useThings(project, { kind: Lead });
	const thing = things.kind === "ready" && things.rows[0] ? idOf(Lead, things.rows[0]) : undefined;
	return (
		<div data-lead-outline="">
			{thing === undefined ? null : <a href={links.href({ kind: "thing", workspace: project, thing })}>Lead</a>}
			{Object.entries(page.lead?.[project]?.threads ?? {}).map(([session, line]) => (
				<p data-gd-slides={session} data-lead-thread={session} key={session}>
					<Words session={session as SessionId}>{line}</Words> <Machine session={session as SessionId} />
				</p>
			))}
		</div>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, Lead, {
		title: messages.message("kindTitle"),
		icon: ForumIcon,
		views: [
			{
				id: leadPlugin.view("page"),
				title: messages.message("page"),
				component: () => <p data-lead-page="">The lead's page</p>,
				read: [],
				area: "main",
			},
		],
	});
	self.contribute(ProjectLeadHooks, {
		useLead: (project) => {
			const set = useSyncExternalStore(watch, () => page.lead?.[project]);
			const things = useThings(project, { kind: Lead });
			const thing = things.kind === "ready" && things.rows[0] ? idOf(Lead, things.rows[0]) : undefined;
			const route = useRoute();
			const selected =
				route.kind === "target" &&
				route.target.kind === "thing" &&
				route.target.workspace === project &&
				route.target.thing === thing;
			return useMemo(() => {
				if (!set) return set;
				if (thing === undefined) return null;
				const { hidden = [], threads = {}, working = false, outline = true, ...lead } = set;
				return {
					...lead,
					target: { kind: "thing", workspace: project, thing },
					icon: <ForumIcon />,
					name: "Lead",
					selected,
					hidden: new Set(hidden as readonly SessionId[]),
					threads: new Map(Object.entries(threads) as [SessionId, string][]),
					openNote,
					noteTitle: "Tell the lead…",
					working,
					Outline: outline ? Outline : undefined,
				};
			}, [set, project, thing, selected]);
		},
	});
});
