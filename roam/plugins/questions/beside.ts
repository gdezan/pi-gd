import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";

/** What the message that made `call` also says for the person to read, `""` for nothing; `undefined`: it is not among `newest`. */
export function textBeside(newest: readonly EntryRecord[], call: string): string | undefined {
	for (const { model } of newest)
		for (const message of model ?? []) {
			if (message.role !== "assistant") continue;
			if (!message.content.some((part) => part.type === "toolCall" && part.id === call)) continue;
			return message.content
				.flatMap((part) => (part.type === "text" ? [part.text.trim()] : []))
				.filter(Boolean)
				.join("\n\n");
		}
	return undefined;
}
