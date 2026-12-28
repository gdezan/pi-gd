import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { MemoryIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ResourcesKind } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, ResourcesKind, { title: messages.message("kindTitle"), icon: MemoryIcon, views: [] });
	self.contribute(Translations, messages.translations);
});
