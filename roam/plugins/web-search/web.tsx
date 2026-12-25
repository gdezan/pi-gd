// Web search on the page: its Settings, its tool switches and the two tools' transcript cards.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, PublicIcon, SearchIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { webFetchCard, webSearchCard } from "./cards.tsx";
import { WEB_FETCH_TOOL, WEB_SEARCH_TOOL, WEB_TOOLS, WebSearchSettingsKind, WebSearchToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { SETTINGS_READ, WebSearchSettings } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, WebSearchSettingsKind, {
		title: messages.message("kindTitle"),
		icon: PublicIcon,
		views: [],
		configuration: true,
		settings: { component: WebSearchSettings, read: SETTINGS_READ },
	});
	switchesPage(self, WebSearchToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsKindTitle"),
		icon: SearchIcon,
		switches: WEB_TOOLS,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			[WEB_SEARCH_TOOL]: { label: messages.message("toolSearch"), line: messages.message("toolSearchDesc") },
			[WEB_FETCH_TOOL]: { label: messages.message("toolFetch"), line: messages.message("toolFetchDesc") },
		},
	});
	toolCard(self, WEB_SEARCH_TOOL, webSearchCard);
	toolCard(self, WEB_FETCH_TOOL, webFetchCard);
	self.contribute(Translations, messages.translations);
});
