// A project gets a board of its own when Chief is first used in it. Until then its sessions reach Pi's board, which hands
// what starts a Chief's work on to the project's.
import {
	forbidden,
	idOf,
	type SessionId,
	ThingPlace,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { type ChiefBoardData, ChiefKind } from "./contract.ts";
import { type BoardSide, type Call, type ChiefThingId, infoOf } from "./launch.ts";
import { chiefPlugin } from "./plugin.ts";
import { Reconciler } from "./reconcile.ts";

/**
 * The board of `session`'s project as the caller holds it, where the call reached Pi's instead; made when there is none
 * and `make`. `undefined`: the call stays here. What Pi's board kept of the session goes with it.
 */
export async function boardFor({ thing, board, host }: BoardSide, session: SessionId, make: boolean, ctx: Call) {
	if (!(await host.root((root) => isPis(thing, root), ctx))) return undefined;
	// As the caller, who may use Pi's board and yet not see the session.
	const { parent } = await infoOf(session, ctx);
	const found = await host.root(async (root) => {
		const project = await projectFrom(parent, root);
		if (project === undefined) return undefined;
		return make ? boardMadeIn(project, root) : ownBoard(project, root);
	}, ctx);
	if (found === undefined) return undefined;
	// Through the session: its agents are given nothing at the project itself.
	const home = withTicks(await ctx.get(ChiefKind.contract, { workspace: session, thing: found }), "use");
	if (home === undefined) throw forbidden("chief: you may not use this project's board");
	const kept = board.value.value.chiefs[session];
	if (kept !== undefined) {
		const { on, childLeadModel } = kept;
		if ((await until(home.board, () => true, ctx)).chiefs[session] === undefined)
			await home.setMode({ session, on, childLeadModel }, ctx);
		await board.change((draft) => {
			delete draft.chiefs[session];
			return null;
		}, ctx);
	}
	return home;
}

async function isPis(thing: ChiefThingId, root: Call): Promise<boolean> {
	const at = await until((await root.get(ThingPlace, { thing })).workspace, () => true, root);
	return (await infoOf(at, root)).parent === null;
}

/** Whether a board holds nothing that its removal would lose. What its sessions chose goes back to Pi's board. */
export const isEmptyBoard = (board: ChiefBoardData): boolean =>
	Object.values(board.chiefs).every(({ on }) => !on) &&
	Object.keys(board.tasks).length === 0 &&
	board.decisions.length === 0 &&
	board.memories.length === 0 &&
	board.docs.length === 0 &&
	board.childLeadModel === null &&
	board.autoPull !== false;

/** Removes a project's board that holds nothing, which would stand in the sidebar for no reason. Pi's own stays. */
export async function pruneBoard({ thing, board }: BoardSide, root: Call): Promise<void> {
	if (!isEmptyBoard(board.value.value) || (await isPis(thing, root))) return;
	const things = await root.get(Things, {});
	const pi = await things.pi({}, root);
	const listed = await root.get(ThingsList, { workspace: pi, kind: ChiefKind.name, from: "here" });
	const { rows } = await until(listed.list, (now) => now.rows.length > 0, root);
	const pis = await root.get(Reconciler, { thing: idOf(ChiefKind, rows[0]!)! });
	await pis.keep({ chiefs: board.value.value.chiefs }, root);
	// Read again in a transaction, which waits for every change under way.
	if (await board.change(isEmptyBoard, root)) await things.remove({ thing }, root);
}

async function projectFrom(from: WorkspaceId | null, root: Call): Promise<WorkspaceId | undefined> {
	for (let at = from; at !== null; ) {
		const { kind, parent } = await infoOf(at, root);
		if (kind === Project.name) return at;
		at = parent;
	}
	return undefined;
}

/** By project, so that calls side by side make one board. */
const making = new Map<WorkspaceId, Promise<ChiefThingId>>();

/** A new id each time: with a key, a board made again would have the removed one's, and what follows it could miss that. */
function boardMadeIn(project: WorkspaceId, root: Call): Promise<ChiefThingId> {
	const under = making.get(project);
	if (under !== undefined) return under;
	const made = (async () => {
		const own = await ownBoard(project, root);
		if (own !== undefined) return own;
		const by = { kind: "plugin", plugin: chiefPlugin.name } as const;
		const args = { workspace: project, name: "Chief", input: {}, by };
		return (await makeThing(await root.get(Things, {}), ChiefKind, args, root)).thing;
	})().finally(() => making.delete(project));
	making.set(project, made);
	return made;
}

async function ownBoard(project: WorkspaceId, root: Call) {
	const things = await root.get(ThingsList, { workspace: project, kind: ChiefKind.name, from: "here" });
	const { rows } = await until(things.list, () => true, root);
	const row = rows.find(({ from }) => from === null);
	return row === undefined ? undefined : idOf(ChiefKind, row);
}
