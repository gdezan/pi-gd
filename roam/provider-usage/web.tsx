import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, MonitoringIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ProviderUsageKind } from "./contract.ts";
import { UsageButton } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { ProviderUsageSettings } from "./settings.tsx";
import { UsageButtonView } from "./usage-button.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ProviderUsageKind, {
		title: messages.message("kindTitle"),
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		settings: { component: ProviderUsageSettings, read: [] },
	});
	self.contribute(Components, [componentOf(UsageButton, UsageButtonView)]);
	self.contribute(Translations, messages.translations);
});
