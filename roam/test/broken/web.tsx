import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingPage, WarningIcon } from "@earendil-works/pi-roam/v1/web";
import { Broken, messages } from "./contract.ts";

const failure = "broken on purpose";

export default defineFacet((_, self) => {
	thingPage(self, Broken, {
		title: messages.message("kindTitle"),
		icon: WarningIcon,
		views: [],
		configuration: true,
		settings: {
			component: () => {
				throw new Error(failure);
			},
			read: [],
		},
	});
});
