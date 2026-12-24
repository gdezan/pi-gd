// The text generator's settings on the server.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { DEFAULT_SETTINGS, Settings, TextGeneratorKind } from "./contract.ts";
import { textGeneratorPlugin } from "./plugin.ts";

const Stored = textGeneratorPlugin.thingValue(TextGeneratorKind, "chosen", {
	version: 1,
	schema: Settings,
	empty: DEFAULT_SETTINGS,
});

export default defineFacet((host) => {
	thingServer(host, TextGeneratorKind, {
		values: [Stored],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			return {
				settings: () => stored.value,
				setFields: (change, ctx) => stored.update((now) => ({ ...now, ...change }), ctx),
			};
		},
	});
});
