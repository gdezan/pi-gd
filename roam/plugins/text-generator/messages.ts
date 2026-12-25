// The plugin's texts people read.
import { textGeneratorPlugin } from "./plugin.ts";

export const messages = textGeneratorPlugin.messages({
	en: {
		kindTitle: "Text generator",
		tickRead: "Read",
		tickUse: "Use",
		tickEdit: "Edit",
		note: "A small, fast model that writes session names and other short texts in the background.",
		automatic:
			"With no model chosen, it uses Claude Haiku 5.5 or GPT-6 Luna when you have one of them, else the session's own model. A provider with custom connection settings works only while the session itself runs on the chosen model. Antigravity's models never write: Google allows them only for conversations.",
		names: "Name new sessions",
		namesLine: "Writes a short name from your first message. A name you typed is never replaced.",
		suggestions: "Suggest the next prompt",
		suggestionsLine:
			"Shows a likely next message in the empty message box. After each answer, asks the session's own model with the whole conversation. For an Antigravity session, asks the model above with the latest messages.",
		nameInstructions: "Naming instructions",
		suggestionsShort: "Shows a likely next message in the empty message box.",
		model: "Text generator model",
		reset: "Reset",
		resetNamed: (name: string) => `Reset ${name}`,
		nameInstructionsHint: "For example: start with the ticket number",
		useSuggestion: "Use suggestion",
		tab: "Tab",
		use: "Use",
		suggested: (text: string) => `Suggestion: ${text}. Press Tab to use it, Escape to dismiss it.`,
		regenerate: "Regenerate session name",
		regenerateShort: "Regenerate name",
		notAllowed: "You need to be an Editor of this session to rename it.",
		sessionNotAllowed: "You need to be an Editor of that session to rename it, and a Viewer to read its suggestion.",
		notReady: "The session is still loading. Try again in a moment.",
		nothingToName: "There is nothing to name this session after yet.",
		noText: "The text generator gave no answer. Check its model in Settings.",
		noWriter:
			"No model may write this: Antigravity's models only hold conversations. Add another model provider, or write it yourself.",
	},
});
