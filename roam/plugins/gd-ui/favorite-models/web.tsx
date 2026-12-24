import {
	contribute,
	type FacetHost,
	type FacetSelf,
	type PiRoamPrincipal,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { SmartToyIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { FavoriteModelsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { favoriteModelsPlugin } from "./plugin.ts";
import { FavoriteModelsSettings } from "./settings.tsx";

export function favoriteModelsWeb(host: FacetHost<PiRoamPrincipal>, self: FacetSelf) {
	thingPage(self, FavoriteModelsKind, {
		title: messages.message("kindTitle"),
		icon: SmartToyIcon,
		views: [],
		configuration: true,
		settings: { component: FavoriteModelsSettings, read: [] },
	});
	contribute(host, favoriteModelsPlugin.id("texts"), (part) => part.contribute(Translations, messages.translations));
}
