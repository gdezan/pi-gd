// The text generator for other plugins' worker facets: one short text from the model chosen in its settings.
import { int, method, obj, opt, PluginError, str } from "@earendil-works/pi-roam/v1";
import { textGeneratorPlugin } from "./plugin.ts";

export const TextWriter = textGeneratorPlugin.local("text-writer", {
	version: 1,
	params: {},
	members: {
		/**
		 * Rejects when no model answers; with `NO_WRITER` when the only ones left only hold conversations. `tokens`
		 * bounds the answer of a model that doesn't think.
		 */
		write: method(obj({ system: str(), text: str(), tokens: opt(int({ min: 1 })) }), str()),
	},
});

export const NO_WRITER = textGeneratorPlugin.id("no-writer");

/** Its error says in the reader's words that no model may write here: show that, not a failed request. */
export const noWriter = (error: unknown): boolean => error instanceof PluginError && error.code === NO_WRITER;
