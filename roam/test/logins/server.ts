import { constant, defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelProviderInfo,
	type ProviderTypeId,
	SignInMethod,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelRows, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { TestLogin, testLoginsPlugin } from "./contract.ts";

const Login = testLoginsPlugin.thingValue(TestLogin, "signed-in", {
	version: 1,
	schema: obj({ type: str(), method: SignInMethod, token: str() }),
	empty: { type: "", method: "oauth", token: "" },
});
const NoModels = testLoginsPlugin.local("no-models", { version: 1, params: {}, members: { rows: ModelRows } });

export default defineFacet((host) => {
	host.serve(NoModels, (_params, self) => ({ rows: modelRows(self, constant([])) }));
	thingServer(host, TestLogin, {
		values: [Login],
		implement: ({ thing, self }) => {
			const login = Login.at(self, thing);
			const refused = async () => {
				throw new Error("test-logins: not in these tests");
			};
			return {
				info: self.derive(
					[login.value],
					([{ type, method }]): ModelProviderInfo => ({
						providerType: type as ProviderTypeId,
						providerName: type,
						method: method as SignInMethod,
						status: "signedIn",
						catalog: { kind: "listed" },
					}),
				),
				models: self.list("models", self.get(NoModels, {}).rows).value,
				authorize: async () => ({ auth: { apiKey: login.value.value.token } }),
				signInAgain: refused,
				modelsRefreshedAt: constant({ kind: "none" as const }),
				refreshModels: refused,
				promptCache: constant(DEFAULT_PROMPT_CACHE),
				setPromptCache: refused,
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Login.start(thing, input, ctx);
		},
	});
});
