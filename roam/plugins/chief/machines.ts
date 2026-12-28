// What a board asks of the machines that its work needs. Orchestrate's server part tries them, once for everyone.
import { type EpochMs, reportError, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import type { ShipWays } from "../gd-git/contract.ts";
import { MachineHealth } from "../orchestrate/machines.server.ts";
import { machineOf, worktreesAt } from "./places.ts";
import { type BoardSide, type Call, projectOf, refused } from "./project-board.ts";
import { within } from "./thread.ts";

export { FRESH_MS, MachineHealth, RETRY_MS } from "../orchestrate/machines.server.ts";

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
