// Antigravity as one of Pi's model providers: one thing in Pi with its settings, and the approval it asks a person for.
// Data only: every facet imports it.
import {
	admin,
	arr,
	bool,
	EpochMs,
	int,
	lit,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { antigravityPlugin } from "./plugin.ts";

export const PROVIDER_TYPE = "antigravity";
export const MODEL_API = "antigravity-acp";
/** Pi's record of what Antigravity does by itself. It runs nothing. */
export const RECORD_TOOL = "antigravity";

/** `ask`: a person allows each command and edit; `edits`: edits need no question; `all`: nothing does. */
export const Approvals = oneOf("ask", "edits", "all");
export type Approvals = Static<typeof Approvals>;

const SETTINGS = { approvals: Approvals, claude: bool() };
export const Settings = obj(SETTINGS);
export type Settings = Static<typeof Settings>;
export const SettingsChange = obj({ approvals: opt(Approvals), claude: opt(bool()) });
export const STARTING_SETTINGS: Settings = { approvals: "ask", claude: false };

/** `shared`: someone else is in this Pi too. */
export const Cli = oneOf("checking", "ready", "unavailable", "shared");
export type Cli = Static<typeof Cli>;

/** Google refused a request for a reason that waiting does not mend. */
export const Stopped = obj({ reason: str({ max: 500 }), at: EpochMs });
export type Stopped = Static<typeof Stopped>;

export const AntigravityKind = antigravityPlugin.thing("models", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: admin, for: "people" },
	/** Making one is accepting the notice of the form that makes it. */
	input: obj({ accepted: lit(true) }),
	state: { cli: Cli, settings: Settings, stopped: union([Stopped, nul()]) },
	methods: {
		configure: method(SettingsChange),
		/** Asks agy for its models again. */
		refresh: method(),
		/** Told by a session whose request Google refused. */
		stop: method(obj({ reason: str({ min: 1, max: 500 }) })),
		clearStop: method(),
	},
	ticks: {
		check: { label: messages.message("tickRefresh"), gives: ["refresh"], atLeast: viewer },
		run: { label: messages.message("tickRun"), for: "agents", gives: ["stop"], atLeast: viewer },
		// What an agent of a session may do without asking is a person's decision, so its agents need Admin here.
		edit: { label: messages.message("tickSettings"), gives: ["configure"], atLeast: admin },
		again: { label: messages.message("tickResume"), for: "people", gives: ["clearStop"], atLeast: admin },
	},
});

export const Action = oneOf("command", "edit", "read", "search", "pi", "tool", "subagent", "question");
export type Action = Static<typeof Action>;

/** One file's change as a unified diff's hunks. */
export const Change = obj({ path: str(), patch: str() });
export type Change = Static<typeof Change>;

const DAY = 86_400_000;
/** More than this is not shown whole, so a person can't allow it. */
export const ASKED_MAX = 20_000;
export const ASKED_CHANGES_MAX = 200;
export const ASKED_PATCHES_MAX = 400_000;
export const ApprovalInput = obj({
	action: Action,
	/** The whole command, the file, or the tool's name. */
	text: str({ max: ASKED_MAX }),
	/** The arguments, where `text` and `changes` don't say all of it. */
	given: str({ max: ASKED_MAX }),
	changes: arr(Change, { max: ASKED_CHANGES_MAX }),
	/** This is not all of it, so it can only be refused. */
	cut: bool(),
	/** The Pi subagent whose Antigravity asks; empty: the main agent's. */
	asker: str({ max: 200 }),
	/** One of Antigravity's own subagents wants it. */
	subagent: bool(),
	/** Where it happens, when that is not the session's folder. */
	folder: opt(str({ max: 4_000 })),
});
export type ApprovalInput = Static<typeof ApprovalInput>;
export const ApprovalAnswer = obj({ allow: bool() });
export type ApprovalAnswer = Static<typeof ApprovalAnswer>;

export const ApprovalRequest = antigravityPlugin.request("approval", {
	version: 1,
	input: ApprovalInput,
	answer: ApprovalAnswer,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	// The turn that asked waits for the answer itself.
	notice: false,
	lasts: DAY,
	title: messages.message("requestTitle"),
	describe: ({ action, text, given, changes }) =>
		action === "edit"
			? `Antigravity wants to change ${
					changes.length > 3
						? `${changes[0]!.path} and ${changes.length - 1} more files`
						: changes.map(({ path }) => path).join(", ") || text
				}`
			: action === "command"
				? `Antigravity wants to run ${text}`
				: `Antigravity wants to use ${text}: ${given}`,
});

/** One conversation's Antigravity session. */
export const AgySession = obj({
	/** agy's own id for it; empty when the next message starts a fresh one. */
	id: str(),
	folder: str(),
	/** The last entry of the conversation that was sent to it. */
	sent: int(),
	/** Whether a turn runs now. */
	running: bool(),
});
export type AgySession = Static<typeof AgySession>;

/** A session's Antigravity conversations, served by its worker. */
export const SessionAntigravity = antigravityPlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { conversations: map(AgySession) },
	methods: {
		/** The conversation's next message starts a new agy session, which reads what it needs of the old one in Pi. */
		startFresh: method(obj({ conversation: ConversationKey })),
	},
	ticks: { read: { gives: ["conversations"] }, send: { gives: ["read", "startFresh"] } },
});

/** Where Antigravity started afresh, as the transcript shows it. */
export const StartedFresh = antigravityPlugin.entry<Record<string, never>>("started-fresh");
