// Web search's tool switches and settings on the server, and which providers its model pickers offer.
import {
	allow,
	constant,
	defineFacet,
	type FacetHost,
	type PiRoamPrincipal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import {
	DEFAULT_SETTINGS,
	SearchCapableProviders,
	Settings,
	searchCapableModels,
	WEB_TOOLS,
	WebSearchSettingsKind,
	WebSearchToolsKind,
} from "./contract.ts";
import { webSearchPlugin } from "./plugin.ts";

const StoredSwitches = webSearchPlugin.thingValue(WebSearchToolsKind, "switches", switchesValue(WEB_TOOLS));

const StoredSettings = webSearchPlugin.thingValue(WebSearchSettingsKind, "chosen", {
	version: 1,
	schema: Settings,
	empty: DEFAULT_SETTINGS,
});

export default defineFacet((host) => {
	serveToolSwitches(host, WebSearchToolsKind, WEB_TOOLS, StoredSwitches);
	serveSearchCapableProviders(host);
	thingServer(host, WebSearchSettingsKind, {
		values: [StoredSettings],
		implement: ({ thing, self }) => {
			const stored = StoredSettings.at(self, thing);
			return {
				settings: () => stored.value,
				setFields: (change, ctx) => stored.update((now) => ({ ...now, ...change }), ctx),
			};
		},
	});
});

function serveSearchCapableProviders(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		SearchCapableProviders,
		({ workspace }, _principal, _admitted, self) => {
			const params = { workspace, agents: "new" } as const;
			const offered = self.get(SessionModels, params);
			const listed = self.derive([offered.complete, offered.providers], ([complete, providers]) =>
				complete ? providers : null,
			);
			const { host: server } = self.registry(ServerRuntime).value;
			const found = self.writable<Awaited<ReturnType<typeof searchCapableModels>> | null>(null);
			self.on(listed, async ({ value }, context) => {
				if (value === null) return;
				// Only the server's own hold is given the definitions.
				found.set(
					await server.root(
						async (ctx) => searchCapableModels(withTicks(await ctx.get(SessionModels, params), "worker")!, ctx),
						context,
					),
				);
			});
			return { providers: self.derive([found], ([now]) => now) };
		},
		// The ids of providers, for any signed-in page.
		{ admit: () => constant(allow({})) },
	);
}
