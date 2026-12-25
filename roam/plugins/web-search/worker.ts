// Web search on a session's worker: the direct tools `web_search` and `web_fetch`, given by the nearest tool switches
// thing while their switch is on, and the agents' tools of the switches and the settings. Each worker keeps its
// session's caches of both.
//
// The tools are given as the built-in coding tools are (`plugins/tools/worker.ts`), not with `switchedTools`, which
// reads a switch from after `__` in a tool's name and so takes no bare names.

import { type Context, contribute, defineFacet, forbidden, until, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	defineTool,
	type HarnessTool,
	type HeldThing,
	type InterfaceHeld,
	managedPart,
	switchesTools,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import {
	DEFAULT_SETTINGS,
	WEB_FETCH_TOOL,
	WEB_SEARCH_TOOL,
	WEB_TOOLS,
	WebSearchSettingsKind,
	type WebSearchToolsId,
	WebSearchToolsKind,
} from "./contract.ts";
import { executeWebFetch, FetchCache, WEB_FETCH_DESCRIPTION, WebFetchOutput, WebFetchParams } from "./fetch.ts";
import { webSearchPlugin } from "./plugin.ts";
import { executeWebSearch, SearchCache, WebSearchOutputSchema, WebSearchParams } from "./search.ts";
import { webSearchSettingsTools } from "./tools.ts";

type Held = HeldThing<typeof WebSearchToolsKind>;

const WEB_SEARCH_DESCRIPTION =
	"Searches the web with a model provider's own search. Give `query`, or up to 5 `queries` to run at once. `mode` " +
	"`search` lists pages with snippets (read them with web_fetch); `answer` writes an answer with [n] citations. " +
	"`allowed_domains`, `blocked_domains` and `recency` narrow it. Each search costs money: a repeated one comes from " +
	"this session's cache unless `fresh`.";

export default defineFacet((host, facet) => {
	const caches = { search: new SearchCache(), fetch: new FetchCache() };
	thingTools(facet, WebSearchSettingsKind, webSearchSettingsTools(caches));
	switchesTools(facet, WebSearchToolsKind, {
		description: "Web search tools: switches web_search and web_fetch on or off.",
		names: WEB_TOOLS,
		seed: "Web search tools",
	});

	contribute(host, webSearchPlugin.id("web-tools"), (self) => {
		const { host: worker, session } = self.registry(WorkerRuntime).value;
		const code = self.registry(ModelProviderCode);
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		let settings = () => DEFAULT_SETTINGS;

		const search = defineTool({
			name: WEB_SEARCH_TOOL,
			direct: true,
			description: WEB_SEARCH_DESCRIPTION,
			parameters: WebSearchParams,
			structuredOutputSchema: WebSearchOutputSchema,
			// Not `replay: "safe"`: a restart must never search, and pay, twice.
			execute: async (args, api, context) => {
				const { model, thinkingLevel } = await api.agent(context);
				const current =
					model === undefined
						? undefined
						: ({ provider: model.provider, model: model.modelId, thinking: thinkingLevel } as ModelChoice);
				const source = {
					host: worker,
					session,
					providers: () => providers,
					code: () => code.value,
					models: () => api.models,
					currentModel: () => current,
				};
				return executeWebSearch(
					args,
					{
						source,
						settings: settings(),
						cache: caches.search,
						onProgress: (details) => api.details(details, context),
					},
					context,
				);
			},
		});
		const fetch = defineTool({
			name: WEB_FETCH_TOOL,
			direct: true,
			description: WEB_FETCH_DESCRIPTION,
			parameters: WebFetchParams,
			structuredOutputSchema: WebFetchOutput,
			replay: "safe",
			execute: async (args, api, context) => {
				const { output, ...result } = await executeWebFetch(
					args,
					{
						settings: settings(),
						cache: caches.fetch,
						onProgress: (details) => api.details(details, context),
					},
					context,
				);
				return { output: [{ type: "text", text: output }], ...result };
			},
		});

		thingHarness(self, ModelProvider, (things) => {
			providers = things;
			return {};
		});
		thingHarness(self, WebSearchSettingsKind, (things) => {
			const held = things.at(-1);
			const reads = held === undefined ? undefined : withTicks(held.ref, "read");
			settings = () => reads?.settings.value ?? DEFAULT_SETTINGS;
			return {};
		});
		// The thing the part was last given as the nearest: a tool given from one before refuses its call.
		let nearestNow: WebSearchToolsId | undefined;
		const inEffect = (thing: WebSearchToolsId) => thing === nearestNow;
		thingHarness(self, WebSearchToolsKind, (things) => {
			const nearest = things.at(-1);
			nearestNow = nearest?.thing;
			const use = nearest === undefined ? undefined : withTicks(nearest.ref, "use");
			if (nearest === undefined || use === undefined) return {};
			const disabled = use.disabled.value;
			return {
				tools: [search, fetch]
					.filter((tool) => !disabled.some((name) => name === tool.name))
					.map((tool) => guarded(tool, nearest, inEffect)),
				...managedPart(disabled),
				again: againWhen([use.disabled], (off) => off.toSorted().join()),
			};
		});
	});
});

/** `tool`, refusing a call once `held` is not in effect, not usable by the agents, or has the tool switched off. */
function guarded(tool: HarnessTool, held: Held, inEffect: (thing: WebSearchToolsId) => boolean): HarnessTool {
	return {
		...tool,
		execute: async (args, api, context) => {
			if (held.ref.state.value.kind === "loading") await settled(held.ref.state, context);
			if (!inEffect(held.thing)) throw forbidden(`${tool.name} comes from tool switches no longer in effect`);
			const use = held.ref.state.value.kind === "live" ? withTicks(held.ref, "use") : undefined;
			if (use === undefined) throw forbidden(`${tool.name} is no longer given here`);
			if (use.disabled.value.some((name) => name === tool.name))
				throw forbidden(`${tool.name} is switched off here`);
			return tool.execute(args, api, context);
		},
	} as HarnessTool;
}

/** Waits until `state` leaves `loading`; rejects only with `context`'s abort reason. */
async function settled(state: Held["ref"]["state"], context: Context): Promise<void> {
	try {
		await until(state, (now) => now.kind !== "loading", context);
	} catch {
		context.abortSignal?.throwIfAborted();
	}
}
