// The text generator's settings on the server, and which providers its model picker leaves out.
import {
	allow,
	constant,
	defineFacet,
	type FacetHost,
	type PiRoamPrincipal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ConversationOnlyProviders, DEFAULT_SETTINGS, Settings, TextGeneratorKind } from "./contract.ts";
import { offeredConversationOnly } from "./conversation-only.ts";
import { textGeneratorPlugin } from "./plugin.ts";
import { readSuggestion, regenerateName } from "./session-text.ts";

const Stored = textGeneratorPlugin.thingValue(TextGeneratorKind, "chosen", {
	version: 1,
	schema: Settings,
	empty: DEFAULT_SETTINGS,
});

export default defineFacet((host) => {
	serveConversationOnly(host);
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

function serveConversationOnly(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		ConversationOnlyProviders,
		({ workspace }, _principal, _admitted, self) => {
			const params = { workspace, agents: "new" } as const;
			const offered = self.get(SessionModels, params);
			const listed = self.derive([offered.complete, offered.providers], ([complete, providers]) =>
				complete ? providers : null,
			);
			const { host: server } = self.registry(ServerRuntime).value;
			const found = self.writable<ProviderId[] | null>(null);
			self.on(listed, async ({ value }, context) => {
				if (value === null) return;
				// Only the server's own hold is given the definitions.
				const only = await server.root(async (ctx) => {
					const models = await ctx.get(SessionModels, params);
					const rows = await withTicks(models, "worker")!.list({}, ctx);
					return Promise.all(
						rows.map(async ({ provider, models: [first] }) =>
							// A provider's models share their API: the first one tells.
							first !== undefined &&
							(await offeredConversationOnly(models, { provider, model: first.model }, ctx))
								? [provider]
								: [],
						),
					);
				}, context);
				found.set(only.flat());
			});
			return { providers: self.derive([found], ([now]) => now) };
		},
		// The ids of providers, for any signed-in page.
		{ admit: () => constant(allow({})) },
	);
}
