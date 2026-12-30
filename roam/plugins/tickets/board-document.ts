// Keep the same keyed document and { value } wrapper written by the version 1 thing value.
import {
	ChordError,
	type Ctx,
	type FacetHost,
	keyed,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	type Self,
	ThingId,
	union,
} from "@earendil-works/pi-roam/v1";
import { TrackerBoard } from "./contract.ts";
import { ticketsPlugin } from "./plugin.ts";

const VERSION = 2;
const Stored = obj({ value: union([TrackerBoard, nul()]) });
const Boards = ticketsPlugin.document("board", {
	version: VERSION,
	schema: Stored,
	keyed: true,
	persist: true,
	initial: () => ({ value: null }),
	migrate: ({ value }) => ({ value: value as TrackerBoard | null }),
	checkpointWhen: (_board, _change, { deltasSinceBase }) => deltasSinceBase >= 256,
});

export const BoardStore = ticketsPlugin.local("board", {
	version: VERSION,
	params: {},
	members: {
		boards: keyed(Stored),
		clear: method(obj({ thing: ThingId })),
	},
});

type Edit = (board: TrackerBoard | null) => TrackerBoard;
type Write = (thing: ThingId, edit: Edit, ctx: Ctx<PiRoamPrincipal>) => Promise<null>;
// A method cannot carry a function. Only the server's tracker objects reach this writer.
const BoardWriter = ticketsPlugin.registry<Write, Write | undefined>("board-writer", { version: VERSION });

export function serveBoards(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(BoardWriter, { compose: ([writer]) => writer?.value });
	host.serve(BoardStore, (_params, self) => {
		const boards = self.document(Boards);
		self.contribute(BoardWriter, (thing, edit, ctx) =>
			self.tx(async (tx) => {
				const stored = await tx.draft(boards, thing);
				const board = edit(stored.value);
				// Replacing even the same draft writes the entire board to the backup outbox.
				if (stored.value === null) stored.value = board;
				return null;
			}, ctx),
		);
		return {
			boards,
			clear: async ({ thing }, ctx) => {
				await boards.retire(thing, ctx);
				return null;
			},
		};
	});
}

export function storedBoard(self: Self<PiRoamPrincipal>, thing: ThingId) {
	const pinned = self.get(BoardStore, {}).boards.at(thing);
	const writer = self.registry(BoardWriter);
	return {
		value: self.derive([pinned], ([{ value }]) => value),
		update: async (edit: Edit, ctx: Ctx<PiRoamPrincipal>) => {
			if (writer.value === undefined)
				throw new ChordError({ code: "released", message: "tickets: its board is being replaced" });
			return writer.value(thing, edit, ctx);
		},
	};
}
