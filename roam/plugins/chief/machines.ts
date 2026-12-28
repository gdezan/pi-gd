// Whether the machines that the project's work needs can be reached. One place asks for every board together, so a host
// that is down is tried once in a while and not by each thread, and every ticket on it waits for the same answer.
import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	bool,
	callerKeyOf,
	EpochMs,
	epochNow,
	type FacetHost,
	int,
	map,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	query,
	reportError,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import type { ShipWays } from "../gd-git/contract.ts";
import { machineOf, worktreesAt } from "./places.ts";
import { chiefPlugin } from "./plugin.ts";
import { type BoardSide, type Call, projectOf, refused } from "./project-board.ts";
import { within } from "./thread.ts";

/** How long a machine that did not answer is left alone. */
export const RETRY_MS = 30_000;
/** How long an answer counts. */
export const FRESH_MS = 60_000;
/** A first connection starts Pi's program on the machine. */
const PROBE_MS = 20_000;

const Out = obj({ name: str(), since: EpochMs, nextAt: EpochMs, said: str() });
type Out = Static<typeof Out>;

/** Server code of this plugin only: it checks no caller. */
export const MachineHealth = chiefPlugin.local("machine-health", {
	version: 1,
	params: {},
	members: {
		/** The machines that did not answer when they were last asked. */
		out: map(Out),
		/**
		 * Whether `machine` can be reached, from an answer that still counts; whoever asks meanwhile waits for the same
		 * one. `after`: a yes from before then does not count, for whoever just failed there. A no counts until `nextAt`
		 * all the same.
		 */
		check: method(obj({ workspace: WorkspaceId, machine: MachineId, after: opt(EpochMs) }), bool()),
	},
});

/** The machines that did not answer, so that a new server neither asks sooner nor takes it for another outage. */
const Outs = chiefPlugin.table("machines-out", {
	version: 1,
	columns: { machine: str<MachineId>(), name: str(), since: int<EpochMs>(), nextAt: int<EpochMs>(), said: str() },
	key: ["machine"],
});

const Probed = union([obj({ name: str(), said: str() }), nul()]);
/** Apart from `MachineHealth`, so that a board is there also while Pi Roam's own part for machines is not. */
const MachineProbe = chiefPlugin.local("machine-probe", {
	version: 1,
	params: {},
	/** The machine's name and why it can't be used now; `null`: it can. */
	members: { probe: method(obj({ workspace: WorkspaceId, machine: MachineId }), Probed) },
});

export function serveMachines(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(MachineProbe, (_params, self) => {
		const things = self.get(Things, {});
		const keep = self.registry(MachineConnections);
		return {
			probe: async ({ workspace, machine }, ctx) => {
				const said = await problemOf(things, keep.value, workspace, machine);
				return said === undefined
					? null
					: { name: (await things.nameOf({ thing: machine }, ctx)) ?? machine, said };
			},
		};
	});
	host.serve(MachineHealth, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const out = self.writable<Record<string, Out>>({});
		const outs = self.table(Outs);
		const answeredAt = new Map<MachineId, number>();
		let loading: Promise<void> | undefined;
		const load = () =>
			self.tx(async (tx) => {
				const known: Record<string, Out> = {};
				const now = Date.now();
				// Never longer than the interval, also where the clock was set back.
				for await (const { machine, nextAt, ...row } of tx.rows(outs, query(Outs)))
					known[machine] = { ...row, nextAt: Math.min(nextAt, now + RETRY_MS) as EpochMs };
				return known;
			}, BACKGROUND_CONTEXT);
		const loaded = () => {
			loading ??= load().then(
				(known) => out.set(known),
				(error: unknown) => {
					loading = undefined;
					throw error;
				},
			);
			return loading;
		};
		const keep = (machine: MachineId, known: Out | undefined) =>
			self.tx(async (tx) => {
				if (known === undefined) tx.delete(outs, { machine });
				else tx.put(outs, { machine, ...known });
				return null;
			}, BACKGROUND_CONTEXT);
		const asking = new Map<MachineId, Promise<void>>();

		const ask = async (workspace: WorkspaceId, machine: MachineId) => {
			const at = epochNow();
			const last = out.value[machine];
			// Kept before the try, so that a server that stops during it leaves its time behind.
			if (last !== undefined) await keep(machine, { ...last, nextAt: (at + RETRY_MS) as EpochMs });
			const found = await runtime.value.host.root(
				async (root) => (await root.get(MachineProbe, {})).probe({ workspace, machine }, root),
				BACKGROUND_CONTEXT,
			);
			const known =
				found === null
					? undefined
					: { ...found, since: last?.since ?? at, nextAt: (epochNow() + RETRY_MS) as EpochMs };
			if (known !== undefined || last !== undefined) await keep(machine, known);
			const { [machine]: _last, ...others } = out.value;
			if (known !== undefined) return out.set({ ...others, [machine]: known });
			answeredAt.set(machine, at);
			if (last !== undefined) out.set(others);
		};

		return {
			out: self.derive([out], ([now]) => now),
			check: async ({ workspace, machine, after = 0 as EpochMs }, ctx) => {
				await awaitWithContext(loaded(), ctx);
				for (;;) {
					const now = Date.now();
					const known = out.value[machine];
					if (known !== undefined && known.nextAt > now) return false;
					if (known === undefined && (answeredAt.get(machine) ?? 0) >= Math.max(after, now - FRESH_MS))
						return true;
					let answer = asking.get(machine);
					if (answer === undefined) {
						// For everyone who waits, so no caller that leaves ends it.
						answer = ask(workspace, machine).finally(() => asking.delete(machine));
						asking.set(machine, answer);
					}
					await awaitWithContext(answer, ctx);
				}
			},
		};
	});
}

/** Why a machine can't be used now. One that isn't there any more is no outage: what needs it says so itself. */
async function problemOf(
	things: Parameters<typeof reachMachine>[0],
	keep: MachineKeep,
	workspace: WorkspaceId,
	machine: MachineId,
): Promise<string | undefined> {
	const context = within(PROBE_MS, BACKGROUND_CONTEXT);
	const asked = (async () => {
		const callerKey = callerKeyOf({ kind: "server" });
		if ((await things.answerOf({ workspace, thing: machine, callerKey }, context)) === null) return undefined;
		const host = await reachMachine(things, keep, workspace, machine, context);
		// A kept connection answers only once it is used.
		const home = await host?.env.exists(host.home, context);
		return home === undefined || home.ok ? undefined : home.error.message;
	})();
	try {
		return await awaitWithContext(asked, context);
	} catch (error) {
		if (context.abortSignal?.aborted) return `It did not answer within ${PROBE_MS / 1000} seconds.`;
		return error instanceof Error ? error.message : String(error);
	}
}

/** Whether the machine that a ticket's next step needs, or the project's, can be reached. */
export async function isReached(
	side: BoardSide,
	ticket: Parameters<typeof machineOf>[1],
	root: Call,
	after?: EpochMs,
): Promise<boolean> {
	const machine = await machineOf(side, ticket, root);
	if (machine === undefined) return true;
	const workspace = await projectOf(side, root);
	const health = await root.get(MachineHealth, {});
	return health.check({ workspace, machine, ...(after === undefined ? {} : { after }) }, root);
}

/** Refuses at once what would wait for a machine that is out. */
export async function needsMachine(
	side: BoardSide,
	ticket: Parameters<typeof machineOf>[1],
	root: Call,
): Promise<void> {
	if (!(await isReached(side, ticket, root)))
		throw refused("the machine this needs can't be reached now; nothing was changed", "errorMachineOut");
}

/** How long whoever reads the rules waits for a machine to say which ways to ship it has. */
const WAYS_MS = 8_000;

/**
 * Which ways to ship can't work where new threads of `workspace` start. `null`: the machine is out or did not answer in
 * time, which says nothing about the ways.
 */
export async function shipWaysAt(host: BoardSide["host"], workspace: WorkspaceId, ctx: Call): Promise<ShipWays | null> {
	const none = { merge: "failed", pull: "failed" } as const;
	try {
		return await host.root(
			async (root) => {
				const [{ location: place }, worktrees] = await Promise.all([
					nearestDefaults(workspace, root),
					worktreesAt(workspace, root),
				]);
				if (worktrees === undefined || place?.kind !== "folder") return none;
				const { location } = place;
				const health = await root.get(MachineHealth, {});
				if (!(await health.check({ workspace, machine: location.machine }, root))) return null;
				return worktrees.canShip({ location }, root);
			},
			within(WAYS_MS, ctx),
		);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		reportError("chief: looking up the ways to ship", error, ctx);
		return null;
	}
}
