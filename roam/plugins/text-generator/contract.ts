// The text generator's settings (one thing in Pi) and what a session's worker makes: the next prompt it suggests,
// and a new name for the session on request. Data only: every facet imports it.
import {
	arr,
	bool,
	editor,
	int,
	method,
	nul,
	obj,
	opt,
	participant,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";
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
export type SettingsChange = Static<typeof SettingsChange>;

const InSession = obj({ session: SessionId });
export const SessionName = obj({ name: str() });
export const SuggestedText = obj({ text: union([str(), nul()]) });

export const TextGeneratorKind = textGeneratorPlugin.thing("settings", {
	version: 1,
	state: { settings: Settings },
	methods: {
		setFields: method(SettingsChange),
		// Read gives these two: the caller's own access to the session named decides each call.
		regenerateName: method(InSession, SessionName),
		readSuggestion: method(InSession, SuggestedText),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["settings", "regenerateName", "readSuggestion"],
			atLeast: viewer,
		},
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setFields"],
			// A session's agents are Participants of what lives in Pi.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Text generator", input: {} },
});

/**
 * The providers a new session in `workspace` may use whose models never write (`conversation-only.ts`), for the model
 * picker; `null` until they are known.
 */
export const ConversationOnlyProviders = textGeneratorPlugin.remote("conversation-only", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { providers: union([arr(ProviderId), nul()]) },
});

/** A suggested next prompt: the conversation it is for and the answer it follows. */
export const Suggestion = obj({ conversation: ConversationKey, answer: int(), text: str() });
export type Suggestion = Static<typeof Suggestion>;

/** What the text generator makes in one session, served by the session's worker. */
export const SessionText = textGeneratorPlugin.remote("session-text", {
	version: 2,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { suggestion: union([Suggestion, nul()]) },
	methods: {
		/** `suggestion`, read by a caller that may have just started the worker. */
		current: method(obj({}), union([Suggestion, nul()])),
		regenerateName: method(obj({}), nul()),
	},
	ticks: { send: { gives: ["suggestion", "current"] }, configure: { gives: ["regenerateName"] } },
});
