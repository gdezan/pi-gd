// Orchestration: the roles' models everywhere (one thing in Pi), and in one session whether it is on and the models
// chosen for that session alone. Data only: every facet imports it.
import {
	bool,
	editor,
	method,
	nul,
	obj,
	opt,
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

export const OrchestrationKind = orchestratePlugin.thing("mode", {
	version: 1,
	state: { roles: RoleModels },
	methods: { setRoles: method(RoleModelsChange) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["roles"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setRoles"],
			// A session's agents are Participants of what lives in Pi.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Orchestrate", input: {} },
});

/** What one session chose; a role left out follows the default. */
export const Chosen = obj({ on: bool(), roles: RoleModelsChange });
export type Chosen = Static<typeof Chosen>;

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
