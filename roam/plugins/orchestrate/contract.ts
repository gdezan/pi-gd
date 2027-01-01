// How orchestration works: binary on/off per session, and three optional model overrides (worker, reader, reviewer)
// that default to the session's own model. Data only: every facet imports it.
import {
	arr,
	bool,
	EpochMs,
	editor,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { orchestratePlugin } from "./plugin.ts";

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export const Thinking = oneOf(...THINKING_LEVELS);
export type Thinking = Static<typeof Thinking>;

/** Reader override: a specific model, a thinking level on the session's model, or `null` (same as session). */
export const ReaderThinking = obj({ thinking: Thinking });
export type ReaderThinking = Static<typeof ReaderThinking>;
export const ReaderChoice = union([ModelChoice, ReaderThinking, nul()]);
export type ReaderChoice = Static<typeof ReaderChoice>;

/** True when a ReaderChoice lowers thinking effort on the session's model rather than picking another model. */
export const isReaderThinking = (choice: ReaderChoice): choice is ReaderThinking =>
	choice !== null && !("provider" in choice);

/** Worker override: a specific model for build/edit subagents, or `null` (same as session). */
export const WorkerChoice = union([ModelChoice, nul()]);
export type WorkerChoice = Static<typeof WorkerChoice>;

/** Reviewer override: a specific model, or `null` (same as session). */
export const ReviewerChoice = union([ModelChoice, nul()]);
export type ReviewerChoice = Static<typeof ReviewerChoice>;

export const Overrides = obj({ worker: WorkerChoice, reader: ReaderChoice, reviewer: ReviewerChoice });
export type Overrides = Static<typeof Overrides>;

export const OverridesChange = obj({
	worker: opt(WorkerChoice),
	reader: opt(ReaderChoice),
	reviewer: opt(ReviewerChoice),
});
export type OverridesChange = Static<typeof OverridesChange>;

export const DEFAULT_OVERRIDES: Overrides = { worker: null, reader: null, reviewer: null };

/** How many directions one prototype can have. */
export const DIRECTIONS = { min: 2, max: 5 };

/** What one session chose; an omitted override follows the default. */
const CHOSEN = { on: bool(), overrides: OverridesChange };
export const Chosen = obj(CHOSEN);
export type Chosen = Static<typeof Chosen>;
export const NOTHING_CHOSEN: Chosen = { on: false, overrides: {} };

/** What each person chose on the start screen for the session they start next, by person. */
export const NextSession = obj(CHOSEN);
export type NextSession = Static<typeof NextSession>;
export const NextSessions = map(NextSession);

/** A subagent that waits for its provider's usage limit; `resetAt: null`: the limit reset, and it waits for a place. */
export const Paused = obj({
	name: str(),
	provider: ProviderId,
	providerName: str(),
	resetAt: union([EpochMs, nul()]),
});
export type Paused = Static<typeof Paused>;

/** Active timeout, loop, silence or runtime alert emitted by the session's guardrails. */
export const GuardAlert = obj({
	conversation: str(),
	name: str(),
	kind: oneOf("timeout", "loop-warn", "loop-block", "silent", "runtime"),
	at: EpochMs,
	summary: str(),
});
export type GuardAlert = Static<typeof GuardAlert>;

export const OrchestrationKind = orchestratePlugin.thing("mode", {
	version: 4,
	state: {
		overrides: Overrides,
		next: NextSessions,
	},
	methods: {
		setOverrides: method(OverridesChange),
		/** For the caller's own next session. */
		setNext: method(Chosen),
		/** What `person` chose for the session they just started; it is no other session's then. */
		takeNext: method(obj({ person: PersonId }), union([NextSession, nul()])),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["overrides"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read", "takeNext"], atLeast: viewer },
		start: {
			label: messages.message("tickStart"),
			for: "people",
			gives: ["read", "next", "setNext"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setOverrides"],
			// A session's agents are Participants of what lives in Pi.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Orchestrate", input: {} },
});

/** A session's orchestration state, served by its worker. */
export const SessionOrchestration = orchestratePlugin.remote("session", {
	version: 5,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	/** `null` until the worker has read it. */
	state: {
		chosen: union([Chosen, nul()]),
		paused: arr(Paused),
		alerts: arr(GuardAlert),
		experiment: union([str(), nul()]),
	},
	methods: {
		/** What is given changes. `overrides: null`: all overrides follow the defaults again. */
		choose: method(obj({ on: opt(bool()), overrides: opt(union([OverridesChange, nul()])) })),
	},
	ticks: {
		read: { gives: ["chosen", "paused", "alerts", "experiment"] },
		send: { gives: ["read", "choose"] },
	},
});
