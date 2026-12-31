import { orchestratePlugin } from "./plugin.ts";

/** Where Orchestrate toggled on or off, as the transcript shows it. Older entries may still carry `mode`. */
export const Switched = orchestratePlugin.entry<{ readonly on: boolean; readonly mode?: string }>("switched");
