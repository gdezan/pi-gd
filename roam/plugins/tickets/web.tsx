// Tickets web facet: thingPage (Kanban + grouped list + detail drawer), in-session side pane, linked-ticket composer
// banner, runner overlay registry, and optional gd-ui project quick-link contribution.
import { defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin, thingPage, useMessages, ViewColumn2Icon } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { composerPart, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ProjectQuickLinks as GdUiProjectQuickLinks, ProjectQuickLink } from "../gd-ui/contract.web.ts";
import { TrackerKind } from "./contract.ts";
import { TicketRunOverlays, TicketsSidePaneToken } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { ticketsPlugin } from "./plugin.ts";
import { LISTING_READ, useTrackerSummaryAt } from "./ui-state.tsx";
import { LinkedTicketComposer, TicketsPage, TicketsSidePane } from "./views.tsx";

/** gd-ui's optional quick-links registry (bound by name so Tickets works with or without gd-ui). */
const ProjectQuickLinks: typeof GdUiProjectQuickLinks = plugin("gdezan.gd-ui").registry("project-quick-links", {
	version: 1,
});

function useTicketsQuickLink(project: WorkspaceId): ProjectQuickLink | undefined {
	const { t } = useMessages(messages);
	const tracker = useTrackerSummaryAt(project);
	const route = useRoute();
	if (!tracker) return undefined;
	const { thing, held } = tracker;
	const { open } = held.data.summary;
	const selected =
		route.kind === "target" &&
		route.target.kind === "thing" &&
		route.target.workspace === project &&
		route.target.thing === thing;
	return {
		id: ticketsPlugin.id("quick-link"),
		target: { kind: "thing", workspace: project, thing },
		icon: <ViewColumn2Icon />,
		title: t("kindTitle"),
		count: open,
		selected,
	};
}

export default defineFacet((host, self) => {
	host.serve(TicketRunOverlays, { compose: (table) => table.flatMap(({ value }) => value) });

	thingPage(self, TrackerKind, {
		title: messages.message("kindTitle"),
		icon: ViewColumn2Icon,
		views: [
			{
				id: ticketsPlugin.view("board"),
				title: messages.message("viewTitle"),
				area: "main",
				component: TicketsPage,
				read: LISTING_READ,
			},
		],
	});

	self.contribute(SessionParts, [
		sidePart({
			token: TicketsSidePaneToken,
			title: messages.message("sideTitle"),
			icon: ViewColumn2Icon,
			component: TicketsSidePane,
		}),
	]);

	composerPart(self, {
		slot: "below",
		part: ticketsPlugin.id("linked-banner"),
		component: LinkedTicketComposer,
	});

	self.contribute(ProjectQuickLinks, [{ id: ticketsPlugin.id("link"), useLink: useTicketsQuickLink }]);
	self.contribute(Translations, messages.translations);
});
