// Why a worker is or isn't going on, and how that follows from what is known. Pure, for every facet.
import {
	arr,
	bool,
	EpochMs,
	lit,
	nul,
	obj,
	oneOf,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { RunState } from "@earendil-works/pi-roam/v1/sessions";
import type { Paused } from "./contract.ts";
import { orchestratePlugin } from "./plugin.ts";
import type { Reservation } from "./resources-contract.ts";
import type { ArmedResume } from "./usage-contract.ts";

const Host = obj({ id: MachineId, name: str() });

/** Each kind names what it waits for. How long something takes is never a reason: a long command is `active`. */
export const Condition = union([
	obj({ kind: lit("active") }),
	/** `since`: when it asked. */
	obj({ kind: lit("queued"), for: lit("resource"), resources: arr(str()), machine: Host, since: EpochMs }),
	/** For a free place among the threads or subagents at work. */
	obj({ kind: lit("queued"), for: lit("place") }),
	/** For a usage limit to reset. */
	obj({ kind: lit("waiting"), on: lit("provider"), name: str(), until: EpochMs }),
	/** `cancelled`: one of them was cancelled, which only a change of the ticket settles. */
	obj({
		kind: lit("waiting"),
		on: lit("tickets"),
		tickets: arr(obj({ id: str(), title: str() })),
		cancelled: bool(),
	}),
	/** A deployment, for one of another project to the same target. */
	obj({ kind: lit("waiting"), on: lit("target"), name: str() }),
	/** `start`: it starts only by hand, or is on hold. */
	obj({ kind: lit("waiting"), on: oneOf("person", "chief", "start") }),
	/** Pi tried to connect, and could not. */
	obj({ kind: lit("offline"), machine: Host }),
	/** `silent`: it stopped without a report, also after a reminder. */
	obj({ kind: lit("stalled"), why: oneOf("silent", "failed", "stopped", "archived") }),
	/**
	 * `worker`: its session can't be read. `queue`: the reservations can't. `limits`: the usage limits can't. `report`: all
	 * of them can, it rests, and it has not said why.
	 */
	obj({ kind: lit("unknown"), of: oneOf("worker", "queue", "limits", "report") }),
]);
export type Condition = Static<typeof Condition>;

export const WorkerCondition = obj({ conversation: ConversationKey, name: str(), condition: Condition });
export type WorkerCondition = Static<typeof WorkerCondition>;

export const SessionNow = obj({
	/** `null`: at rest, and nothing says that it waits. */
	main: union([Condition, nul()]),
	/** The subagents that are not done. */
	workers: arr(WorkerCondition),
});
export type SessionNow = Static<typeof SessionNow>;

/** A session's main agent and subagents, read on the server, so that looking starts no worker. */
export const SessionConditions = orchestratePlugin.remote("conditions", {
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	/** `null`: not known, or not any more. */
	state: { now: union([SessionNow, nul()]) },
});

type Row = {
	readonly conversation: ConversationKey;
	readonly name: string;
	readonly run: RunState;
	readonly location: { readonly machine: MachineId } | null;
};
export type Evidence = {
	readonly session: SessionId;
	/** `null`: they can't be read. */
	readonly reservations: readonly Reservation[] | null;
	/** `null`: they can't be read. */
	readonly armed: Readonly<Record<string, ArmedResume>> | null;
	readonly providerNames: Readonly<Record<string, string>>;
	readonly paused: readonly Paused[];
	/** The conversations that ask a person. */
	readonly asking: ReadonlySet<ConversationKey>;
	readonly isOffline: (machine: MachineId) => boolean;
	readonly machineName: (machine: MachineId) => string;
};

/** `undefined`: at rest, and nothing says that it waits. */
function conditionOf({ conversation, name, run, location }: Row, isMain: boolean, seen: Evidence) {
	const busy = run.kind === "busy";
	const reservation = seen.reservations?.find(
		(each) =>
			each.session === seen.session &&
			each.conversation === conversation &&
			(each.state === "waiting" || each.state === "checking"),
	);
	const offline = (machine: MachineId): Condition => ({
		kind: "offline",
		machine: { id: machine, name: seen.machineName(machine) },
	});
	if (seen.asking.has(conversation)) return { kind: "waiting", on: "person" } satisfies Condition;
	// A subagent that is done needs its machine no more.
	if (location !== null && (isMain || busy || reservation !== undefined) && seen.isOffline(location.machine))
		return offline(location.machine);
	if (busy) {
		const pause = isMain ? undefined : seen.paused.find((each) => each.name === name);
		if (pause === undefined) return { kind: "active" } satisfies Condition;
		return pause.resetAt === null
			? ({ kind: "queued", for: "place" } satisfies Condition)
			: ({ kind: "waiting", on: "provider", name: pause.providerName, until: pause.resetAt } satisfies Condition);
	}
	if (reservation !== undefined) {
		const { machine, machineName, resources, askedAt } = reservation;
		if (seen.isOffline(machine)) return offline(machine);
		return {
			kind: "queued",
			for: "resource",
			resources: [...resources],
			machine: { id: machine, name: machineName },
			since: askedAt,
		} satisfies Condition;
	}
	const armed = seen.armed?.[`${seen.session}:${conversation}`];
	if (run.kind === "failed" && armed !== undefined && armed.blocked !== true) {
		const provider = armed.provider ?? "";
		return {
			kind: "waiting",
			on: "provider",
			name: seen.providerNames[provider] ?? provider,
			until: armed.resetAt,
		} satisfies Condition;
	}
	if (isMain && seen.reservations === null) return { kind: "unknown", of: "queue" } satisfies Condition;
	if (isMain && run.kind === "failed" && seen.armed === null)
		return { kind: "unknown", of: "limits" } satisfies Condition;
	return undefined;
}

export function sessionNow(main: Row, subagents: readonly Row[], seen: Evidence): SessionNow {
	return {
		main: conditionOf(main, true, seen) ?? null,
		workers: subagents.flatMap((row) => {
			const condition = conditionOf(row, false, seen);
			return condition === undefined ? [] : [{ conversation: row.conversation, name: row.name, condition }];
		}),
	};
}

const FIRST: readonly Condition["kind"][] = ["offline", "waiting", "queued", "stalled", "unknown"];

/** The condition of a session as a whole: at work while any part of it is, unless its own machine is out of reach. */
export function wholeOf({ main, workers }: SessionNow): Condition | undefined {
	if (main?.kind === "offline") return main;
	const all = [...(main === null ? [] : [main]), ...workers.map(({ condition }) => condition)];
	return (
		all.find(({ kind }) => kind === "active") ?? all.sort((a, b) => FIRST.indexOf(a.kind) - FIRST.indexOf(b.kind))[0]
	);
}

/** What agents are told of the kinds, wherever a tool gives one. */
export const CONDITION_SAYS =
	"`active`: at work, also in a long command. `queued`: for a `resource` on a `machine`, or for a free `place`. " +
	"`waiting`: on a `provider`'s usage limit, on `tickets`, for another project's deployment to the same `target`, on the `person`, on `chief`, or on a `start` by hand. " +
	"`offline`: Pi could not connect to its `machine`. `stalled`: it stopped, `why` says how. `unknown`: the evidence is " +
	"missing: its `worker`, the `queue` or the usage `limits` can't be read, or it rests without a `report`. Take that for no stall";

export const NO_CONDITION: Condition = { kind: "unknown", of: "worker" };
