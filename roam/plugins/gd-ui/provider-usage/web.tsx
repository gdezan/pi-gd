import {
	contribute,
	type FacetHost,
	type FacetSelf,
	type PiRoamPrincipal,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { MonitoringIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ProviderUsageKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { providerUsagePlugin } from "./plugin.ts";
import { ProviderUsageSettings } from "./settings.tsx";

export function providerUsageWeb(host: FacetHost<PiRoamPrincipal>, self: FacetSelf) {
	thingPage(self, ProviderUsageKind, {
		title: messages.message("kindTitle"),
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		settings: { component: ProviderUsageSettings, read: [] },
	});
	contribute(host, providerUsagePlugin.id("texts"), (part) => part.contribute(Translations, messages.translations));
}
