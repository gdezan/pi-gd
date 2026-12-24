// The favorites a person starts with. A provider's id is this Pi's own: on another Pi they match no model.
import type { FavoriteModel } from "./contract.ts";

const MODELS: Readonly<Record<string, readonly string[]>> = {
	// OpenAI
	"01a2a5d9-bde0-706c-bd2e-a18e71ab11a4": ["gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra"],
	// Anthropic
	"01a2a5e4-ed26-706c-bd2e-a4b130f2a238": ["claude-sonnet-5-6", "claude-opus-5-6", "claude-fable-5-2"],
	// OpenCode Go
	"01a2a614-4b2b-706c-bd2e-a7936f689a0f": ["deepseek-v4.1-flash"],
};

// Plain ids, checked against the preference's schema where it is declared.
export const STARTING_FAVORITES = Object.entries(MODELS).flatMap(([provider, models]) =>
	models.map((model) => ({ provider, model })),
) as FavoriteModel[];
