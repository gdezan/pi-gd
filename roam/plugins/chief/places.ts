// Where a project's work happens, and on which machine each ticket's does.
import { idOf, ThingsList, until, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { WorktreesKind } from "../gd-git/contract.ts";
import type { Ticket } from "./contract.ts";
import { type BoardSide, type Call, projectOf } from "./project-board.ts";
import { locationOf } from "./thread.ts";

/** Where the project's work happens: with its Chief, which a person may have moved, else where new sessions start. */
export async function locationIn(side: BoardSide, project: WorkspaceId, root: Call): Promise<Location | undefined> {
	const { session } = side.board.value.value.chief;
	const chiefs = session === null ? undefined : await locationOf(session, root);
	if (chiefs !== undefined) return chiefs;
	const { location } = await nearestDefaults(project, root);
	return location?.kind === "folder" ? location.location : undefined;
}

/** The project's managed worktrees; `undefined` without the plugin `gdezan.git`. */
export async function worktreesAt(project: WorkspaceId, root: Call) {
	const things = await root.get(ThingsList, { workspace: project, kind: WorktreesKind.name, from: "" });
	const { rows } = await until(things.list, () => true, root);
	const nearest = rows.findLast(({ hidden, available }) => available && !hidden);
	if (nearest === undefined) return undefined;
	const held = await root.get(WorktreesKind.contract, { workspace: project, thing: idOf(WorktreesKind, nearest)! });
	return withTicks(held, "edit");
}

/** The machine that a ticket's next step needs: its worktree's, else its thread's, else the project's. */
export async function machineOf(
	side: BoardSide,
	ticket: Pick<Ticket, "worktreeId" | "childSession" | "making"> | undefined,
	root: Call,
): Promise<MachineId | undefined> {
	const project = await projectOf(side, root);
	if (ticket !== undefined && ticket.worktreeId !== null) {
		const worktrees = await worktreesAt(project, root);
		const records = worktrees === undefined ? [] : await until(worktrees.worktrees, () => true, root);
		const own = records.find(({ id }) => id === ticket.worktreeId);
		if (own !== undefined) return own.machine;
	}
	if (ticket?.making !== undefined) return ticket.making.location.machine;
	const threads = ticket?.childSession ? await locationOf(ticket.childSession, root) : undefined;
	return (threads ?? (await locationIn(side, project, root)))?.machine;
}
