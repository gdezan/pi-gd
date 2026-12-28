// Who else may take an agent's questions than the person, on a session's worker.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { Asked } from "./contract.ts";
import { questionsPlugin } from "./plugin.ts";

/** The call that asks, however often it asks how it stands. */
export type Asker = { readonly conversation: ConversationKey; readonly call: string };
/**
 * Takes the questions of a call that waits here for as long as `context` lives, or answers `undefined` at once: they are
 * the person's. The answers reach the conversation by a way of the taker's own. The call then gets only the words this
 * resolves to, which are no answer, so an agent's never reads as the person's.
 */
export type TakeQuestions = (asked: Asked, asker: Asker, context: Context) => Promise<string> | undefined;

/** Read by a plugin that asks with a tool of its own, before it shows the person a card. */
export const QuestionTakers = questionsPlugin.registry<TakeQuestions, readonly TakeQuestions[]>("takers", {
	version: 1,
});
