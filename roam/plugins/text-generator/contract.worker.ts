// The text generator for other plugins' worker facets: one short text from the model chosen in its settings.
import { int, method, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { textGeneratorPlugin } from "./plugin.ts";

export const TextWriter = textGeneratorPlugin.local("text-writer", {
	version: 1,
	params: {},
	members: {
		/** Rejects when no model answers. `tokens` bounds the answer of a model that doesn't think. */
		write: method(obj({ system: str(), text: str(), tokens: opt(int({ min: 1 })) }), str()),
	},
});
