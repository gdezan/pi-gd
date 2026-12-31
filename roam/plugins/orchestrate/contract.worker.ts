// Shared worker helpers for other plugins (Chief), plus the Provider usage registry that Chief reads too.
import type { Reference } from "@earendil-works/pi-roam/v1";
import { orchestratePlugin } from "./plugin.ts";
import type { ProviderUsageKind } from "./usage-contract.ts";

export {
	asHelper,
	asUpdate,
	heldToKind,
	isReaderThinking,
	isReadOnlyKind,
	kindOf as subagentKind,
	READS,
	refusePolling,
	resolveModel,
	SPAWN,
	type SubagentKind,
	UPDATE,
} from "./helpers.ts";
export { inPrototypeFolder, prototypeFolder, prototypeFolderName } from "./prototype.ts";
export { checkOfferedModels, checkOfferedOverrides, defaultsOf, setDefaults } from "./tools.ts";

export type UsageReference = Reference<typeof ProviderUsageKind.contract>;
/**
 * The Provider usage thing this worker holds; `undefined`: none. A worker takes one `thingHarness` for a kind and drops
 * every other plugin's, so only Orchestrate registers that one, and other plugins read it here.
 */
export const ProviderUsageNow = orchestratePlugin.registry<UsageReference | undefined, UsageReference | undefined>(
	"provider-usage-now",
	{ version: 1 },
);
