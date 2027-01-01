// It says it is a subscription to `type`, so the usage reader reads that provider's limits with `token`.
import { constant, defineFacet, invalid, obj, str } from "@earendil-works/pi-roam/v1";
import { THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions, ModelRows, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { LIMITED_MODELS, LimitedProvider, testLimitedPlugin } from "./contract.ts";

const Rows = testLimitedPlugin.local("model-rows", { version: 1, params: {}, members: { rows: ModelRows } });

const INFOS = LIMITED_MODELS.map(({ id, name, reasoning, contextWindow, cost }) => ({
	model: id,
	name,
	reasoning,
	thinkingLevels: [...THINKING_LEVELS],
	contextWindow,
	cost,
}));

const Login = testLimitedPlugin.thingValue(LimitedProvider, "login", {
	version: 1,
	schema: obj({ type: str(), token: str() }),
	empty: { type: "", token: "" },
});

export default defineFacet((host, self) => {
	host.serve(Rows, (_params, object) => ({ rows: modelRows(object, constant(INFOS)) }));
	thingServer(host, LimitedProvider, {
		values: [Login],
		implement: ({ thing, self: object }) => {
			const login = Login.at(object, thing);
			const refused = async () => {
				throw invalid("args", "test-limited: not in these tests");
			};
			return {
				info: object.derive(
					[login.value],
					([{ type }]): ModelProviderInfo => ({
						providerType: type as ProviderTypeId,
						providerName: type,
						method: "oauth",
						status: "signedIn",
						catalog: { kind: "listed" },
					}),
				),
				models: object.list("models", object.get(Rows, {}).rows).value,
				authorize: async () => ({ auth: { apiKey: login.value.value.token } }),
				signInAgain: refused,
				modelsRefreshedAt: constant<ModelsRefreshedAt>({ kind: "none" }),
				refreshModels: refused,
				promptCache: constant(DEFAULT_PROMPT_CACHE),
				setPromptCache: refused,
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Login.start(thing, input, ctx);
		},
	});
	self.contribute(ModelDefinitions, [
		{
			kind: LimitedProvider.name,
			definition: async (_thing, model) => LIMITED_MODELS.find(({ id }) => id === model),
			typed: async () => [],
		},
	]);
});
