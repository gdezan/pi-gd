import type { Mode } from "./contract.ts";
import { orchestratePlugin } from "./plugin.ts";

/** Where the mode changed, as the transcript shows it. One from before the modes has no `mode`. */
export const Switched = orchestratePlugin.entry<{ readonly on: boolean; readonly mode?: Mode }>("switched");
