// The models the roles start with. A provider's id is this Pi's own: on another Pi, choose them in Settings.
import type { RoleModels } from "./contract.ts";

const OPENAI = "01a2a5d9-bde0-706c-bd2e-a18e71ab11a4";
const ANTHROPIC = "01a2a5e4-ed26-706c-bd2e-a4b130f2a238";
const OPENCODE_GO = "01a2a614-4b2b-706c-bd2e-a7936f689a0f";

// Plain ids, checked against the thing's schema where it is stored.
export const STARTING_ROLES = {
	specialist: { provider: OPENAI, model: "gpt-6.3-astra", thinking: "medium" },
	designer: { provider: ANTHROPIC, model: "claude-opus-5-6", thinking: "high" },
	worker: { provider: OPENCODE_GO, model: "deepseek-v4.1-flash", thinking: "high" },
	reviewer: { provider: ANTHROPIC, model: "claude-opus-5-6", thinking: "high" },
} as RoleModels;
