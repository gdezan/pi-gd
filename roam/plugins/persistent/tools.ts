import { bool, forbidden, invalid, obj, opt, sessionOf, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { chord, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, inEffectAt, type KindToolsDeclaration } from "@earendil-works/pi-roam/v1/worker/harness";
import { Choice, ConversationMode, Mode, Status } from "./contract.ts";
export const tools: KindToolsDeclaration = {
	description:
		"Persistent reasoning for GPT-6.3 Astra on a ChatGPT subscription, for this conversation or the next session.",
	tools: ({ here }) => [
		defineTool({
			name: "status",
			description:
				"Reads whether Persistent reasoning is available and selected in this conversation, and the underlying model and regular thinking level. lastRequest is the latest Astra request prepared on this worker, before dispatch. A deadline and effort disabled indicate Persistent.",
			parameters: obj({}),
			structuredOutputSchema: Status,
			replay: "safe",
			execute: async (_, api, context) =>
				answered(
					await chord(async (ctx) => {
						const ref = await ctx.get(ConversationMode, {
							session: sessionOf(here.info.value.workspace),
							conversation: conversationKey(api.conversationId),
						});
						const read = withTicks(ref, "read");
						if (!read) throw forbidden("You cannot read this conversation.");
						return read.status({}, ctx);
					}, context),
				),
		}),
		defineTool({
			name: "configure",
			description:
				"Choose Persistent reasoning (on: true) or restore ordinary thinking (on: false) for this conversation only, from the next request. Only when the user asks. Requires GPT-6.3 Astra with OpenAI ChatGPT sign-in. May use more quota. Returns status.",
			parameters: obj({ on: bool() }),
			structuredOutputSchema: Status,
			execute: async ({ on }, api, context) =>
				answered(
					await chord(async (ctx) => {
						const ref = await ctx.get(ConversationMode, {
							session: sessionOf(here.info.value.workspace),
							conversation: conversationKey(api.conversationId),
						});
						const edit = withTicks(ref, "configure");
						if (!edit) throw forbidden("You cannot configure this conversation.");
						return edit.change({ on }, ctx);
					}, context),
				),
		}),
		defineTool({
			name: "next",
			description:
				"Read the start screen choice of the person who started this turn, in this session's parent workspace. Only when asked: on:true selects Persistent for their next session matching this conversation's Astra provider and thinking level; on:false clears it. Does not change this conversation.",
			parameters: obj({ on: opt(bool()) }),
			structuredOutputSchema: obj({ choice: Choice }),
			execute: async ({ on }, api, context) => {
				const workspace = here.info.value.parent;
				const first = (await api.snapshot(LiveDoc, api.conversationId, context))?.run?.first;
				const author =
					first === undefined ? undefined : inputAuthor(await api.commit((tx) => tx.entry(first), context));
				if (author?.kind !== "person" || !workspace)
					throw forbidden("Only a turn started by a person can access the start screen.");
				return answered(
					await chord(async (ctx) => {
						const mode = await inEffectAt(here, undefined, Mode, ctx);
						const use = mode && withTicks(mode, "use");
						if (!use) throw forbidden("You cannot access the start screen choice.");
						const target = { workspace, person: author.person };
						if (!on)
							return { choice: await use.pending(on === false ? { ...target, choice: null } : target, ctx) };
						const ref = await ctx.get(ConversationMode, {
							session: sessionOf(here.info.value.workspace),
							conversation: conversationKey(api.conversationId),
						});
						const status = await withTicks(ref, "read")?.status({}, ctx);
						if (!status?.available || !status.model)
							throw invalid("args", "Choose GPT-6.3 Astra with ChatGPT sign-in first.");
						return { choice: await use.pending({ ...target, choice: status.model }, ctx) };
					}, context),
				);
			},
		}),
	],
};
