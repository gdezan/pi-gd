import { compactionPlugin } from "./plugin.ts";

export const messages = compactionPlugin.messages({
	en: {
		kindTitle: "Compaction",
		tickRead: "Read",
		tickUse: "Use",
		tickEdit: "Edit",
		note: "Models with a large context window otherwise summarize a conversation only when that window is almost full. Applies to every session and model provider.",
		early: "Compact large models early",
		earlyLine: (tokens: string) => `Starts to summarize in the background at about ${tokens} tokens.`,
		offLine: "Off: each model compacts when its own window is almost full.",
		limit: "Start at (tokens)",
		limitHint: (min: string, max: string) => `A whole number from ${min} to ${max}.`,
	},
});
