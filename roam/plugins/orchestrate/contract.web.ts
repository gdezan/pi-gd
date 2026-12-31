// How orchestration is shown to people, for the pages of other plugins.
import type { EpochMs, MessageData } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";

/**
 * When the provider's limit of each paused subagent resets, by its name; `null`: it did, and the subagent waits for a
 * place. One part for each session.
 */
export type PausedSubagents = { readonly [name: string]: EpochMs | null };
export const PausedSlot = plugin("gdezan.orchestrate").pageSlot<PausedSubagents>("paused", { initial: {} });

/** What holds up each subagent besides a pause, by its name. It goes before a pause. One part for each session. */
export type HeldUpSubagents = { readonly [name: string]: MessageData };
export const HeldUpSlot = plugin("gdezan.orchestrate").pageSlot<HeldUpSubagents>("held-up", { initial: {} });

export { conditionWords } from "./condition-words.ts";
export { messages as orchestrateMessages } from "./messages.ts";
export { useDefaults } from "./page-state.ts";
export { OverrideRows } from "./slot-rows.tsx";
