// The presets every Pi has, and finding one. A provider's id is this Pi's own: on another Pi, choose the models in
// Settings and save them as a preset.
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type Preset, SLOTS, type SlotModels } from "./contract.ts";

const OPENAI = "01a2a5d9-bde0-706c-bd2e-a18e71ab11a4";
const ANTHROPIC = "01a2a5e4-ed26-706c-bd2e-a4b130f2a238";
const OPENCODE_GO = "01a2a614-4b2b-706c-bd2e-a7936f689a0f";

const DEEPSEEK = { provider: OPENCODE_GO, model: "deepseek-v4.1-flash", thinking: "high" };

// Plain ids, checked against the thing's schema where they are stored.
const TIERED = {
	name: "Tiered",
	models: {
		lead: { provider: ANTHROPIC, model: "claude-sonnet-5-6", thinking: "high" },
		worker: DEEPSEEK,
		reviewer: { provider: OPENAI, model: "gpt-6.3-astra", thinking: "medium" },
	},
} as Preset;
const UNIFORM = { name: "DeepSeek", models: { lead: DEEPSEEK, worker: DEEPSEEK, reviewer: DEEPSEEK } } as Preset;

export const BUILT_IN: readonly Preset[] = [TIERED, UNIFORM];
export const STARTING_MODELS: SlotModels = TIERED.models;

export const isBuiltIn = (name: string) => BUILT_IN.some((preset) => isNamed(preset, name));
export const isNamed = (preset: Preset, name: string) => preset.name.toLowerCase() === name.trim().toLowerCase();

const isSame = (a: ModelChoice, b: ModelChoice) =>
	a.provider === b.provider && a.model === b.model && a.thinking === b.thinking;
/** The preset whose models are exactly `models`. */
export const presetOf = (presets: readonly Preset[], models: SlotModels): Preset | undefined =>
	presets.find((preset) => SLOTS.every((slot) => isSame(preset.models[slot], models[slot])));
