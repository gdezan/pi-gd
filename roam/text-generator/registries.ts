// What the plugin's writer on a session's worker shares with the object pages reach (`SessionText`).
import type { Context } from "@earendil-works/pi-roam/v1";
import type { Suggestion } from "./contract.ts";
import { textGeneratorPlugin } from "./plugin.ts";

export type NameWriter = { readonly regenerate: (context: Context) => Promise<void> };

export const SuggestionNow = textGeneratorPlugin.registry<Suggestion | null, Suggestion | null>("suggestion-now", {
	version: 1,
});

export const SessionNames = textGeneratorPlugin.registry<NameWriter, NameWriter | undefined>("session-names", {
	version: 1,
});
