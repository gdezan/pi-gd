// Orchestration: the roles' models everywhere and what each person chose for their next session (one thing in Pi), and
// in one session whether it is on and the models chosen for that session alone. Data only: every facet imports it.
import {
	bool,
	editor,
	map,
	method,
	nul,
	obj,
	opt,
	PersonId,
	participant,
	Session,
	SessionId,
	type Static,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { orchestratePlugin } from "./plugin.ts";

export const ROLES = ["specialist", "designer", "worker", "reviewer"] as const;
export type Role = (typeof ROLES)[number];

export const RoleModels = obj({
	specialist: ModelChoice,
	designer: ModelChoice,
	worker: ModelChoice,
	reviewer: ModelChoice,
});
export type RoleModels = Static<typeof RoleModels>;

const CHANGE = {
	specialist: opt(ModelChoice),
	designer: opt(ModelChoice),
	worker: opt(ModelChoice),
	reviewer: opt(ModelChoice),
};
export const RoleModelsChange = obj(CHANGE);
export type RoleModelsChange = Static<typeof RoleModelsChange>;

/** What one session chose; a role left out follows the default. */
export const Chosen = obj({ on: bool(), roles: RoleModelsChange });
export type Chosen = Static<typeof Chosen>;
export const NOTHING_CHOSEN: Chosen = { on: false, roles: {} };
export const hasRoles = (roles: RoleModelsChange) => Object.keys(roles).length > 0;

/** What each person chose on the start screen for the session they start next, by person. */
export const NextSessions = map(Chosen);

export const OrchestrationKind = orchestratePlugin.thing("mode", {
	version: 1,
	state: { roles: RoleModels, next: NextSessions },
	methods: {
		setRoles: method(RoleModelsChange),
		/** For the caller's own next session. */
		setNext: method(Chosen),
		/** What `person` chose for the session they just started; it is no other session's then. */
		takeNext: method(obj({ person: PersonId }), union([Chosen, nul()])),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["roles"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read", "takeNext"], atLeast: viewer },
		start: {
			label: messages.message("tickStart"),
			for: "people",
			gives: ["read", "next", "setNext"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setRoles"],
			// A session's agents are Participants of what lives in Pi.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Orchestrate", input: {} },
});

/** A session's orchestration, served by its worker. */
export const SessionOrchestration = orchestratePlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	/** `null` until the worker has read it. */
	state: { chosen: union([Chosen, nul()]) },
	methods: {
		switch: method(obj({ on: bool() })),
		setRoles: method(RoleModelsChange),
		/** Every role follows the defaults again. */
		resetRoles: method(obj({})),
	},
	ticks: { read: { gives: ["chosen"] }, send: { gives: ["read", "switch", "setRoles", "resetRoles"] } },
});
