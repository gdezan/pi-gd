// The text generator's settings (one thing in Pi) and what a session's worker makes with it: the next prompt it
// suggests, and a new name for the session on request. Data only: every facet imports it.
import {
	bool,
	editor,
	int,
	method,
	nul,
	obj,
	opt,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { textGeneratorPlugin } from "./plugin.ts";

/** The longest naming instructions kept. */
export const INSTRUCTIONS_MAX = 2_000;

const FIELDS = {
	/** The model that writes; `null`: the first of `PREFERRED_MODELS` offered, else the session's own. */
	model: union([ModelChoice, nul()]),
	names: bool(),
	suggestions: bool(),
	nameInstructions: str({ max: INSTRUCTIONS_MAX }),
};

export const Settings = obj(FIELDS);
export type Settings = Static<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = { model: null, names: true, suggestions: true, nameInstructions: "" };

export const SettingsChange = obj({
	model: opt(FIELDS.model),
	names: opt(FIELDS.names),
	suggestions: opt(FIELDS.suggestions),
	nameInstructions: opt(FIELDS.nameInstructions),
});

export const TextGeneratorKind = textGeneratorPlugin.thing("settings", {
	version: 1,
	state: { settings: Settings },
	methods: { setFields: method(SettingsChange) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["settings"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "setFields"], atLeast: editor },
	},
	seed: { name: "Text generator", input: {} },
});

/** A suggested next prompt: the conversation it is for and the answer it follows. */
export const Suggestion = obj({ conversation: ConversationKey, answer: int(), text: str() });
export type Suggestion = Static<typeof Suggestion>;

/** What the text generator makes in one session, served by the session's worker. */
export const SessionText = textGeneratorPlugin.remote("session-text", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { suggestion: union([Suggestion, nul()]) },
	methods: { regenerateName: method(obj({}), nul()) },
	ticks: { send: { gives: ["suggestion"] }, configure: { gives: ["regenerateName"] } },
});
