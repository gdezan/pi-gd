// A read-only copy of gdezan.resources' kind declaration, as usage-contract.ts is of Provider usage's. It is never served
// here: it lets the server read who waits for what where that plugin is installed, without a file from its folder.
import {
	arr,
	bool,
	EpochMs,
	editor,
	int,
	type MessageData,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	plugin,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

const Resource = oneOf("build", "browser", "gpu", "emulator");

const Limit = int({ min: 1, max: 32 });
const LimitsChange = obj({ build: opt(Limit), browser: opt(Limit), gpu: opt(Limit), emulator: opt(Limit) });
const Minutes = int({ min: 1, max: 120 });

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

const label = (key: string): MessageData => ({ namespace: "gdezan.resources", key, params: [] });

const Mine = { conversation: ConversationKey };

export const ResourcesKind = plugin("gdezan.resources").thing("machines", {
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
		read: { label: label("tickRead"), gives: ["reservations", "limits"], atLeast: viewer },
		use: {
			label: label("tickUse"),
			for: "agents",
			gives: ["read", "reserve", "renew", "giveBack", "heavyStatus"],
			atLeast: viewer,
		},
		edit: {
			label: label("tickEdit"),
			gives: ["read", "setLimits"],
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Machine resources", input: {} },
});
