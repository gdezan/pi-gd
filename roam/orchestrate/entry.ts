import { orchestratePlugin } from "./plugin.ts";

/** Where orchestration was switched, as the transcript shows it. */
export const Switched = orchestratePlugin.entry<{ readonly on: boolean }>("switched");
