import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { LIMIT_WORDS, LIMITED_PROVIDER, LimitedProvider, requests, type Step } from "./contract.ts";

const MARK = /\[\[limited:([^\]]*)\]\]/;

const failing = (errorMessage: string) => fauxAssistantMessage([], { stopReason: "error", errorMessage });

/** The answer to a conversation, from what it has said alone, so a restart or another session changes nothing. */
function answer(messages: readonly { readonly role: string; readonly content?: unknown }[]) {
	const heard = messages.filter(({ role }) => role === "user" || role === "toolResult");
	if (!heard.some(({ content }) => MARK.test(JSON.stringify(content)))) return failing(LIMIT_WORDS);
	const last = heard.at(-1)!;
	if (last.role === "toolResult") return fauxAssistantMessage("Done.");
	const mark = MARK.exec(JSON.stringify(last.content))?.[1];
	if (mark === undefined) return fauxAssistantMessage("Noted.");
	const step = JSON.parse(decodeURIComponent(mark)) as Step;
	if ("code" in step)
		return fauxAssistantMessage([fauxToolCall("codemode", { code: step.code })], { stopReason: "toolUse" });
	if ("fail" in step) return failing(step.fail);
	const resets_at = new Date(Date.now() + step.resetsIn).toISOString();
	return failing(JSON.stringify({ error: { type: "usage_limit_reached", resets_at } }));
}

function limited(): Provider {
	const faux = fauxProvider({ provider: LIMITED_PROVIDER });
	return {
		...faux.provider,
		streamSimple: (model, context, options) => {
			requests().push({ at: Date.now(), model: model.id, said: JSON.stringify(context.messages) });
			faux.setResponses([answer(context.messages)]);
			return faux.provider.streamSimple(model, context, options);
		},
	};
}

export default defineFacet((_host, self) => {
	thingHarness(self, LimitedProvider);
	self.contribute(ModelProviderCode, [{ kind: LimitedProvider.name, load: async () => limited() }]);
});
