// What the plugin's writer on a session's worker shares with the object pages reach (`SessionText`).
import type { Context } from "@earendil-works/pi-roam/v1";
import type { Suggestion } from "./contract.ts";
import { textGeneratorPlugin } from "./plugin.ts";
import type { Ask } from "./prompts.ts";

export type SessionCalls = {
	readonly regenerateName: (context: Context) => Promise<void>;
	/** The suggestion now, once a worker just started has read the stored one. */
	readonly currentSuggestion: (context: Context) => Promise<Suggestion | null>;
};
export type Writer = (ask: Ask, context: Context) => Promise<string>;

export const SuggestionNow = textGeneratorPlugin.registry<Suggestion | null, Suggestion | null>("suggestion-now", {
	version: 1,
});

export const Calls = textGeneratorPlugin.registry<SessionCalls, SessionCalls | undefined>("session-calls", {
	version: 1,
});

export const AnyWriter = textGeneratorPlugin.registry<Writer, Writer | undefined>("any-writer", { version: 1 });
