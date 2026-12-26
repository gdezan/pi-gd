import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { OrchestrateButton, OrchestratePanel } from "./button.tsx";
import { OrchestrationKind } from "./contract.ts";
import { OpenOrchestration, OrchestrateModeHost } from "./contract.web.ts";
import { Switched } from "./entry.ts";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { orchestratePlugin } from "./plugin.ts";
import { OrchestrationSettings, SETTINGS_READ } from "./settings.tsx";
import { SwitchedMarker } from "./switched.tsx";

export default defineFacet((host, self) => {
	host.serve(OrchestrateModeHost, { compose: (table) => table.length > 0 });
	thingPage(self, OrchestrationKind, {
		title: messages.message("kindTitle"),
		icon: OrchestrateIcon,
		views: [],
		configuration: true,
		settings: { component: OrchestrationSettings, read: SETTINGS_READ },
	});
	composerPart(self, { slot: "controls", part: orchestratePlugin.id("button"), component: OrchestrateButton });
	composerPart(self, { slot: "below", part: orchestratePlugin.id("panel"), component: OrchestratePanel });
	entryRenderer(self, Switched, SwitchedMarker);
	command(self, OpenOrchestration);
	self.contribute(Translations, messages.translations);
});
