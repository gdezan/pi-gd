import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CompressIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CompactionKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { CompactionSettings, SETTINGS_READ } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, CompactionKind, {
		title: messages.message("kindTitle"),
		icon: CompressIcon,
		views: [],
		configuration: true,
		settings: { component: CompactionSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});
