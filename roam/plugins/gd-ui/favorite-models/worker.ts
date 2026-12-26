// The agents' tools on the favorite models: what the picker's stars do and what its list shows.
import {
	agentTool,
	arr,
	bool,
	type Ctx,
	type FacetSelf,
	forbidden,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	type Static,
	str,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelId, ModelProvider, ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { chord, section } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	ROLE_FIX,
	type SessionObjects,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { FavoriteModel, FavoriteModelsKind } from "./contract.ts";

type Here = SessionObjects["here"];

const MODEL_FROM = `\`provider\` and \`model\` from a row of ${agentTool(ModelProvider.name, "models")}`;

const subagentModels = section("favorite-models", ({ agent }) => {
	if (!agent.callable.some(({ name }) => name === "pi__subagents__tools__spawn")) return undefined;
	return (
		"Subagent models: honor an explicit choice. Keep defaults when no choice is needed. For a family or open choice, " +
		`prefer a matching favorite with \`offered: true\` from ${agentTool(FavoriteModelsKind.name, "list")}; otherwise match as usual.`
	);
});

export function favoriteModelsWorker(self: FacetSelf) {
	thingHarness(self, FavoriteModelsKind, () => ({ prompt: [subagentModels] }));
	thingTools(self, FavoriteModelsKind, {
		description: "Favorite models: the starred models the model picker lists before a search; list, add, remove.",
		tools: ({ here }) => [list(here), add(here), remove(here)],
	});
}

const Row = obj({
	provider: ProviderId,
	model: ModelId,
	name: opt(str()),
	providerName: opt(str()),
	offered: bool(),
});

function list(here: Here) {
	return defineTool({
		name: "list",
		description:
			"Lists the favorite models, as the model picker does before a search. `offered: false`: no model provider " +
			"here offers the model now, so the picker leaves it out and it has no names.",
		parameters: obj({}),
		structuredOutputSchema: arr(Row),
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const favorites = withTicks(await opened(here, ctx), "read");
					if (favorites === undefined) throw refused("read");
					const rows = await offered(here, ctx);
					return favorites.models.value.map(({ provider, model }): Static<typeof Row> => {
						const row = rows.find((each) => each.provider === provider);
						const info = row?.models.find((each) => each.model === model);
						return row === undefined || info === undefined
							? { provider, model, offered: false }
							: { provider, model, name: info.name, providerName: row.name, offered: true };
					});
				}, context),
			),
	});
}

function add(here: Here) {
	return defineTool({
		name: "add",
		description: `Stars a model a provider here offers (${MODEL_FROM}): the model picker then lists it. One starred already stays.`,
		parameters: FavoriteModel,
		structuredOutputSchema: obj({}),
		execute: async (added, _api, context) => {
			await chord(async (ctx) => {
				const favorites = await editable(here, ctx);
				const row = (await offered(here, ctx)).find(({ provider }) => provider === added.provider);
				if (!row?.models.some(({ model }) => model === added.model))
					throw invalid("args", `favorite-models: ${added.model} is not offered here (${MODEL_FROM})`);
				await favorites.add(added, ctx);
			}, context);
			return answered({});
		},
	});
}

function remove(here: Here) {
	return defineTool({
		name: "remove",
		description: `Removes a model's star (\`provider\` and \`model\` from a row of ${agentTool(FavoriteModelsKind.name, "list")}); a model without one stays as it is.`,
		parameters: FavoriteModel,
		structuredOutputSchema: obj({}),
		execute: async (removed, _api, context) => {
			await chord(async (ctx) => (await editable(here, ctx)).remove(removed, ctx), context);
			return answered({});
		},
	});
}

async function opened(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const favorites = await inEffectAt(here, undefined, FavoriteModelsKind, ctx);
	if (favorites === undefined) throw refused("read");
	return favorites;
}

async function editable(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const favorites = withTicks(await opened(here, ctx), "edit");
	if (favorites === undefined) throw refused("change");
	return favorites;
}

const refused = (what: string) => forbidden(`favorite-models: you may not ${what} the favorite models (${ROLE_FIX})`);

/** The models the session's agents may use, by provider. */
async function offered(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const models = await ctx.get(SessionModels, { workspace: here.info.value.workspace, agents: "own" });
	await until(models.complete, (complete) => complete, ctx);
	return withTicks(models, "worker")!.list({}, ctx);
}
