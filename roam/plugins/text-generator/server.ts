// The text generator's settings on the server.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { DEFAULT_SETTINGS, Settings, TextGeneratorKind } from "./contract.ts";
import { textGeneratorPlugin } from "./plugin.ts";
import { readSuggestion, regenerateName } from "./session-text.ts";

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
			const { host: server } = self.registry(ServerRuntime).value;
			return {
				settings: () => stored.value,
				setFields: (change, ctx) => stored.update((now) => ({ ...now, ...change }), ctx),
				regenerateName: ({ session }, ctx) => regenerateName(server, session, ctx),
				readSuggestion: ({ session }, ctx) => readSuggestion(server, session, ctx),
			};
		},
	});
});
