// The models and presets as an agent of the session reads them, and the rules for helpers and shell commands, for the
// workers of other plugins. Also the providers' usage limits, which Chief reads too.
import type { Reference } from "@earendil-works/pi-roam/v1";
import { orchestratePlugin } from "./plugin.ts";
import type { ProviderUsageKind } from "./usage-contract.ts";

export {
	asHelper,
	asUpdate,
	heldToRole,
	READS,
	refusePolling,
	roleOf as subagentRole,
	SPAWN,
	UPDATE,
} from "./helpers.ts";
export { presetOf } from "./presets.ts";
export { inPrototypeFolder, isPrototyper, prototypeFolder } from "./prototype.ts";
export { checkOffered, defaultsOf, presetNamed, presetsOf, setDefaults } from "./tools.ts";

export type UsageReference = Reference<typeof ProviderUsageKind.contract>;
/**
 * The Provider usage thing this worker holds; `undefined`: none. A worker takes one `thingHarness` for a kind and drops
 * every other plugin's, so only Orchestrate registers that one, and other plugins read it here.
 */
export const ProviderUsageNow = orchestratePlugin.registry<UsageReference | undefined, UsageReference | undefined>(
	"provider-usage-now",
	{ version: 1 },
);
