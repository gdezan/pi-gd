// The text of the pages an agent read. Its transcript keeps only their names, so each request gets the text anew, as far
// as the agent may read it then, and nothing stores it.
import type { Context, Static } from "@earendil-works/pi-roam/v1";
import { GenerationTask, hook, type Message } from "@earendil-works/pi-roam/v1/worker";
import type { PageRead } from "./history-contract.ts";

const NAMED = /chief-page-[0-9a-f]{20}(?![0-9a-f/])/g;
type Read = (page: string, known: boolean, context: Context) => Promise<Static<typeof PageRead>>;

export function pageHook(read: Read) {
	/** What a message says never changes, so only the right to read it is asked for again. */
	const known = new Map<string, string>();
	const textOf = async (page: string, context: Context): Promise<string> => {
		const had = known.get(page);
		try {
			const answer = await read(page, had !== undefined, context);
			if (answer.reach !== "open") {
				known.delete(page);
				return answer.reach === "archived"
					? "its conversation is archived; restore it to read it"
					: "not available to you";
			}
			const text = had ?? JSON.stringify(answer.page);
			known.set(page, text);
			return text;
		} catch {
			context.abortSignal?.throwIfAborted();
			return "could not be read now";
		}
	};
	return hook(GenerationTask, {
		beforeRequest: async ({ messages }, _api, context) => {
			const seen = new Set<string>();
			const added = messages.map((message) => {
				if (message.role !== "toolResult") return [];
				const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
				return [...new Set(text.match(NAMED))].filter((page) => {
					const isNew = !seen.has(page);
					seen.add(page);
					return isNew;
				});
			});
			if (seen.size === 0) return undefined;
			const texts = new Map(
				await Promise.all([...seen].map(async (page) => [page, await textOf(page, context)] as const)),
			);
			return {
				messages: messages.map(
					(message, at): Message =>
						message.role !== "toolResult" || added[at]!.length === 0
							? message
							: {
									...message,
									content: [
										...message.content,
										...added[at]!.map((page) => ({
											type: "text" as const,
											text: `${page}: ${texts.get(page)}`,
										})),
									],
								},
				),
			};
		},
	});
}
