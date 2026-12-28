// How agents work: the three models everywhere, the presets that set them in one step, and what each person chose for
// their next session (one thing in Pi). In one session: its mode and the models chosen for it alone. Data only: every
// facet imports it.
import {
	arr,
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

/** `lead`: normal work, team leads, open questions and design. `worker`: simple and settled work. */
export const SLOTS = ["lead", "worker", "reviewer"] as const;
export type Slot = (typeof SLOTS)[number];

export const SlotModels = obj({ lead: ModelChoice, worker: ModelChoice, reviewer: ModelChoice });
export type SlotModels = Static<typeof SlotModels>;

export const SlotModelsChange = obj({ lead: opt(ModelChoice), worker: opt(ModelChoice), reviewer: opt(ModelChoice) });
export type SlotModelsChange = Static<typeof SlotModelsChange>;

/** `solo`: one agent. `team`: independent parts at the same time. `relay`: short legs one after another, each fresh. */
export const MODES = ["solo", "team", "relay"] as const;
export const Mode = oneOf(...MODES);
export type Mode = Static<typeof Mode>;

/** What a subagent may be, as its name begins: the model it gets, and whether it can only read. */
export const ROLES = {
	specialist: { slot: "lead", readOnly: true },
	designer: { slot: "lead", readOnly: false },
	researcher: { slot: "worker", readOnly: true },
	worker: { slot: "worker", readOnly: false },
	reviewer: { slot: "reviewer", readOnly: true },
} as const satisfies Readonly<Record<string, { readonly slot: Slot; readonly readOnly: boolean }>>;
export type Role = keyof typeof ROLES;
/** How the name of a designer that makes a prototype begins: in every mode it is told how, and gets its role's model. */
export const PROTOTYPER = "designer-prototyping";
/** How many directions one prototype can have. */
export const DIRECTIONS = { min: 2, max: 5 };

export const PRESET_NAME_MAX = 40;
export const Preset = obj({ name: str({ min: 1, max: PRESET_NAME_MAX }), models: SlotModels });
export type Preset = Static<typeof Preset>;

/** What one session chose; a model left out follows the default. */
const CHOSEN = { mode: Mode, models: SlotModelsChange };
export const Chosen = obj(CHOSEN);
export type Chosen = Static<typeof Chosen>;
export const NOTHING_CHOSEN: Chosen = { mode: "solo", models: {} };

/** The four roles' models from before the three slots, kept as they were. */
export const Before = opt(map(ModelChoice));
/** What each person chose on the start screen for the session they start next, by person. */
export const NextSession = obj({ ...CHOSEN, before: Before });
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

export const OrchestrationKind = orchestratePlugin.thing("mode", {
	version: 2,
	state: {
		models: SlotModels,
		/** The saved ones, without those of `presets.ts`. */
		presets: arr(Preset),
		next: NextSessions,
	},
	methods: {
		setModels: method(SlotModelsChange),
		/** Refused when there is one of that name, in any case: every session and project has the same ones. */
		savePreset: method(Preset),
		removePreset: method(obj({ name: str() })),
		/** For the caller's own next session. */
		setNext: method(Chosen),
		/** What `person` chose for the session they just started; it is no other session's then. */
		takeNext: method(obj({ person: PersonId }), union([NextSession, nul()])),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["models", "presets"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read", "takeNext"], atLeast: viewer },
		start: {
			label: messages.message("tickStart"),
			for: "people",
			gives: ["read", "next", "setNext"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setModels", "savePreset", "removePreset"],
			// A session's agents are Participants of what lives in Pi.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Orchestrate", input: {} },
});

/** A session's mode and models, served by its worker. */
export const SessionOrchestration = orchestratePlugin.remote("session", {
	version: 3,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	/** `null` until the worker has read it. */
	state: { chosen: union([Chosen, nul()]), paused: arr(Paused) },
	methods: {
		/** What is given changes. `models: null`: all of them follow the defaults again. */
		choose: method(obj({ mode: opt(Mode), models: opt(union([SlotModelsChange, nul()])) })),
	},
	ticks: { read: { gives: ["chosen", "paused"] }, send: { gives: ["read", "choose"] } },
});
