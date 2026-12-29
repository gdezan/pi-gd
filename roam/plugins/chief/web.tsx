import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, pageHold, thingPage } from "@earendil-works/pi-roam/v1/web";
import { entryRenderer, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ALL_WELL, ChiefKind, CITE } from "./contract.ts";
import { ChiefCheckpoint, ChiefDigest, ChiefDispatch, ChiefSwitched } from "./entry.ts";
import { CITE_CARD } from "./history.tsx";
import { ChiefIcon } from "./icon.tsx";
import { ConversationRedirect, ProjectLeadHooks, useProjectLead } from "./lead.tsx";
import { messages } from "./messages.ts";
import { QuickNote, QuickNoteHold } from "./note.tsx";
import { ChiefPage } from "./page.tsx";
import { READ, RememberLast } from "./page-state.ts";
import { chiefPlugin } from "./plugin.ts";
import { ChiefSettings } from "./settings.tsx";
import { ChiefTicketOverlay, TicketRunOverlays } from "./tickets-overlay.tsx";
import {
	ChiefCheckpointRenderer,
	ChiefDigestRenderer,
	ChiefDispatchRenderer,
	ChiefSwitchedRenderer,
	Well,
} from "./transcript.tsx";

export default defineFacet((_host, self) => {
	// The project's Chief: its page, its rules in Settings, and the way back from it.
	thingPage(self, ChiefKind, {
		title: messages.message("kindTitle"),
		icon: ChiefIcon,
		views: [
			{
				id: chiefPlugin.view("page"),
				title: messages.message("chief"),
				area: "main",
				component: ChiefPage,
				read: READ,
			},
		],
		configuration: true,
		settings: { component: ChiefSettings },
	});
	pageHold(self, RememberLast);

	// The sidebar, the project's heading and the quick note.
	self.contribute(ProjectLeadHooks, { useLead: useProjectLead });
	self.contribute(TicketRunOverlays, [ChiefTicketOverlay]);
	pageHold(self, ConversationRedirect);
	pageHold(self, QuickNoteHold);
	command(self, QuickNote);

	// The conversation.
	entryRenderer(self, ChiefSwitched, ChiefSwitchedRenderer);
	entryRenderer(self, ChiefDispatch, ChiefDispatchRenderer);
	entryRenderer(self, ChiefDigest, ChiefDigestRenderer);
	entryRenderer(self, ChiefCheckpoint, ChiefCheckpointRenderer);
	// A row of its own, never shown: it tells the page that the turn before it ended well.
	toolCard(self, ALL_WELL, { standalone: true, item: Well });

	toolCard(self, CITE, CITE_CARD);

	self.contribute(Translations, messages.translations);
});
