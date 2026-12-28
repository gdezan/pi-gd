// Who uses what on which machine: every session's reservations in the order they were asked for, and each machine's limits.
import {
	arr,
	bool,
	EpochMs,
	editor,
	int,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { resourcesPlugin } from "./plugin.ts";

export const RESOURCES = ["build", "browser", "gpu", "emulator"] as const;
export const Resource = oneOf(...RESOURCES);
export type Resource = Static<typeof Resource>;

const Limit = int({ min: 1, max: 32 });
export const Limits = obj({ build: Limit, browser: Limit, gpu: Limit, emulator: Limit });
export type Limits = Static<typeof Limits>;
export const LIMITS_CHANGE = { build: opt(Limit), browser: opt(Limit), gpu: opt(Limit), emulator: opt(Limit) };
export const LimitsChange = obj(LIMITS_CHANGE);
export type LimitsChange = Static<typeof LimitsChange>;
export const STARTING_LIMITS: Limits = { build: 1, browser: 3, gpu: 1, emulator: 1 };

/** How long a reservation may be asked for at once. */
export const Minutes = int({ min: 1, max: 120 });

export const Reservation = obj({
	id: str(),
	machine: MachineId,
	machineName: str(),
	resources: arr(Resource),
	session: SessionId,
	conversation: ConversationKey,
	why: str({ max: 200 }),
	minutes: Minutes,
	/** It takes the slot that the machine's `heavy` command manages, which others can hold without Pi. */
	heavy: bool(),
	/**
	 * `checking`: held before Pi restarted or lost sight of the machine, until `heavy` says that its slot is still this
	 * one's. `ended`: kept only until `releasing` and `notice` are done.
	 */
	state: oneOf("waiting", "checking", "held", "ended"),
	askedAt: EpochMs,
	heldAt: union([EpochMs, nul()]),
	until: union([EpochMs, nul()]),
	/** The holder is still to be told that its turn came, or what the check of its slot found. */
	tell: bool(),
	/** The holder was told that its minutes are over. */
	warned: bool(),
	endedAt: union([EpochMs, nul()]),
	/** `heavy`'s slot is still to be given back; until then nobody else here may ask for it. */
	releasing: bool(),
	/**
	 * Why it ended, while its agent is still to be told: someone else has the slot, it may not work there, or its minutes
	 * were over before it heard what it was to be told.
	 */
	notice: union([oneOf("lost", "refused", "expired"), nul()]),
});
export type Reservation = Static<typeof Reservation>;

const Mine = { conversation: ConversationKey };

export const ResourcesKind = resourcesPlugin.thing("machines", {
	version: 1,
	state: {
		/** In the order they were asked for. */
		reservations: arr(Reservation),
		/** What was changed from the starting limits, by machine. */
		limits: map(LimitsChange),
	},
	methods: {
		reserve: method(
			obj({ ...Mine, machine: MachineId, resources: arr(Resource), minutes: Minutes, why: str({ max: 200 }) }),
			Reservation,
		),
		renew: method(obj({ ...Mine, minutes: Minutes }), Reservation),
		/** Ends a reservation or leaves the queue. Answers whether there was one. */
		giveBack: method(obj(Mine), bool()),
		setLimits: method(obj({ machine: MachineId, change: LimitsChange })),
		/** What the machine's `heavy` says of its slot; `null`: it has none. */
		heavyStatus: method(obj({ machine: MachineId }), union([str(), nul()])),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["reservations", "limits"], atLeast: viewer },
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["read", "reserve", "renew", "giveBack", "heavyStatus"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setLimits"],
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Machine resources", input: {} },
});
