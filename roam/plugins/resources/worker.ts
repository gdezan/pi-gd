import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionHarness, thingHarness, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { ResourcesKind } from "./contract.ts";
import { resourcesPlugin } from "./plugin.ts";
import { resourcesTools } from "./tools.ts";
import { PROMPT } from "./words.ts";

export default defineFacet((host) => {
	contribute(host, resourcesPlugin.id("agent"), (self) => {
		const harness = self.registry(SessionHarness);
		thingTools(
			self,
			ResourcesKind,
			resourcesTools(async (conversation, context) =>
				harness.value?.location(conversationKey(conversation), context),
			),
		);
		thingHarness(self, ResourcesKind, (things) =>
			things.at(-1)?.granted.has("use") === true
				? { prompt: [{ key: "machine-resources", render: () => PROMPT }] }
				: {},
		);
	});
});
