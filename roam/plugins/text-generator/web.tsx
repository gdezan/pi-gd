// The text generator on the page: its settings, the suggested prompt in the composer, and Regenerate session name.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, command, pageHold, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { commonFacet } from "./common.tsx";
import { TextGeneratorKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { NextPrompt } from "./next-prompt.tsx";
import { textGeneratorPlugin } from "./plugin.ts";
import { MenuHost, RegenerateInMenu, RegenerateName } from "./regenerate-name.tsx";
import { SETTINGS_READ, TextGeneratorSettings } from "./settings.tsx";

export default defineFacet((host, self) => {
	thingPage(self, TextGeneratorKind, {
		title: messages.message("kindTitle"),
		icon: AutoAwesomeIcon,
		views: [],
		configuration: true,
		settings: { component: TextGeneratorSettings, read: SETTINGS_READ },
	});
	composerPart(self, { slot: "below", part: textGeneratorPlugin.id("next-prompt"), component: NextPrompt });
	command(self, RegenerateName);
	pageHold(self, MenuHost);
	self.contribute(CodingRailActions, [RegenerateInMenu]);
	commonFacet(host, self);
	self.contribute(Translations, messages.translations);
});
