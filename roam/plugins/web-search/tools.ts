// The agents' tools of Web search's settings: what Settings → Web search shows and changes, and the session's caches.
import {
	arr,
	type Ctx,
	forbidden,
	int,
	invalid,
	obj,
	type PiRoamPrincipal,
	str,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	type KindToolsDeclaration,
	ROLE_FIX,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Settings, SettingsChange, searchCapableModels, WebSearchSettingsKind } from "./contract.ts";
import type { FetchCache } from "./fetch.ts";
import type { SearchCache } from "./search.ts";

type Here = SessionObjects["here"];

export type Caches = { readonly search: SearchCache; readonly fetch: FetchCache };

const FIELDS =
	"`defaultMode` (`search`: pages; `answer`: a cited answer), `preferCurrentModel` (search with the session's model " +
	"when its provider has web search), `pinnedModel` and `fallbackModel` (the models that search otherwise and when " +
	"that fails; `null`: automatic), `defaultDepth`, `maxResults` (per query), `searchCacheMinutes` and " +
	"`fetchCacheMinutes` (0: no cache), `browserFallback` (headless Chrome for pages a plain request cannot read), " +
	"`allowedHosts` (private hosts web_fetch may open), `httpTimeoutMs` and `browserTimeoutMs`";

const Config = obj({
	settings: Settings,
	searchModels: arr(obj({ provider: str(), model: str() })),
	cache: obj({ searchEntries: int(), fetchEntries: int() }),
});

const Cleared = obj({ clearedSearch: int(), clearedFetch: int() });

export function webSearchSettingsTools(caches: Caches): KindToolsDeclaration {
	return {
		description: "Web search: the settings of web_search and web_fetch, and this session's caches of both.",
		tools: ({ here }) => [config(here, caches), configure(here), clearCache(caches)],
	};
}

function config(here: Here, caches: Caches) {
	return defineTool({
		name: "config",
		description:
			`Reads web search's settings, one set for the whole Pi: ${FIELDS}. Also \`searchModels\`, the models that ` +
			"`pinnedModel` and `fallbackModel` may name, and how many results this session's caches hold.",
		parameters: obj({}),
		structuredOutputSchema: Config,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(
				await chord(
					async (ctx) => ({
						settings: (await settingsThing(here, "read", ctx)).settings.value,
						searchModels: await searchModels(here, ctx),
						cache: { searchEntries: caches.search.size, fetchEntries: caches.fetch.size },
					}),
					context,
				),
			),
	});
}

function configure(here: Here) {
	return defineTool({
		name: "configure",
		description:
			`Changes web search's settings for every session of the whole Pi (needs Admin there): the fields you give ` +
			`change, the others stay. ${FIELDS}. A model is \`{ provider, model, thinking: "off" }\`, from config's \`searchModels\`. Answers ` +
			"the settings as written.",
		parameters: SettingsChange,
		structuredOutputSchema: Settings,
		execute: async (change, _api, context) => {
			if (Object.keys(change).length === 0) throw invalid("args", "web-search: give at least one field to change");
			return answered(
				await chord(async (ctx) => {
					const edit = await settingsThing(here, "edit", ctx);
					await edit.setFields(change, ctx);
					return edit.settings.value;
				}, context),
			);
		},
	});
}

function clearCache(caches: Caches) {
	return defineTool({
		name: "clear-cache",
		description:
			"Forgets this session's kept searches and pages, so the next calls ask again. Answers how many it cleared.",
		parameters: obj({}),
		structuredOutputSchema: Cleared,
		replay: "safe",
		execute: async () => {
			const cleared = { clearedSearch: caches.search.size, clearedFetch: caches.fetch.size };
			caches.search.clear();
			caches.fetch.clear();
			return answered(cleared);
		},
	});
}

async function settingsThing<T extends "read" | "edit">(here: Here, tick: T, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, WebSearchSettingsKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined) throw forbidden(`web-search: you may not ${tick} its settings (${ROLE_FIX})`);
	return given;
}

/** What the Settings' model pickers offer: the session's models of the providers with web search. */
async function searchModels(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const session = await ctx.get(SessionModels, { workspace: here.info.value.workspace, agents: "own" });
	await until(session.complete, (complete) => complete, ctx);
	const found = await searchCapableModels(withTicks(session, "worker")!, ctx);
	return found.flatMap(({ provider, models }) => models.map((model) => ({ provider, model })));
}
