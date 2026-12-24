import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, SmartToyIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { FavoriteModelsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { ModelPickerView } from "./model-picker.tsx";
import { FavoriteModelsSettings } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, FavoriteModelsKind, {
		title: messages.message("kindTitle"),
		icon: SmartToyIcon,
		views: [],
		configuration: true,
		settings: { component: FavoriteModelsSettings, read: [] },
	});
	self.contribute(Components, [componentOf(ModelPicker, ModelPickerView, { replaces: true })]);
	self.contribute(Translations, messages.translations);
});
