// Pi Roam sets compaction by the room it keeps free at the end of a model's window, so a limit in tokens becomes a
// larger reserve for each model.
import type { ModelInfo, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import type { RunSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Settings } from "./contract.ts";

/** Durable's `DEFAULT_COMPACTION_POLICY`, which Pi Roam's API doesn't give plugins. */
const RESERVE = 16_384;
const BACKGROUND = 32_768;

export function overridesFor(
	settings: Settings,
	offered: ReadonlyMap<ProviderId, readonly ModelInfo[]>,
): NonNullable<NonNullable<RunSettings["compaction"]>["modelOverrides"]> {
	if (!settings.on) return {};
	return Object.fromEntries(
		[...offered].flatMap(([provider, models]) =>
			models
				.map(({ model, contextWindow }) => ({ model, reserve: contextWindow - settings.limit - BACKGROUND }))
				.filter(({ reserve }) => reserve > RESERVE)
				.map(({ model, reserve }) => [
					`${provider}/${model}`,
					{ reserveTokens: reserve, backgroundTokens: BACKGROUND },
				]),
		),
	);
}
