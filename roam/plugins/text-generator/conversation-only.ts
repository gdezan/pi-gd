// The models that only hold conversations. Google's terms allow `agy` as an agent a person talks to, never as the
// backend of a background request, so these never write a name, a suggestion or a commit's words.
import { type Ctx, type PiRoamPrincipal, type Reference, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { SessionModels } from "@earendil-works/pi-roam/v1/providers";

export const conversationOnly = ({ api }: { readonly api: string }) => api === "antigravity-acp";

/** The same of a model `models` offers, by its definition: its rows don't say its API. */
export async function offeredConversationOnly(
	models: Reference<typeof SessionModels>,
	{ provider, model }: Pick<ModelChoice, "provider" | "model">,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const definition = await withTicks(models, "worker")!.definition({ provider, model }, ctx);
	return conversationOnly(definition as { api: string });
}
