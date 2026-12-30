// Part of the server facet in the copy of Chief that `board-world.ts` tests: it stores a board as the plugin before one
// Chief per project did, which nothing else can write any more.
import { arr, type FacetHost, method, nul, obj, type PiRoamPrincipal, str } from "@earendil-works/pi-roam/v1";
import { storedBoard } from "../board-document.ts";
import { OldValue } from "../board-store.ts";
import type { OldBoard } from "../migrate.ts";
import { chiefPlugin } from "../plugin.ts";
import type { ChiefThingId } from "../project-board.ts";

export const OldBoardStore = chiefPlugin.local("test-old-board", {
	version: 1,
	params: { thing: str<ChiefThingId>() },
	members: {
		put: method(obj({ board: str() }), nul()),
		/** Stores `board` as the project's, in the schema the server runs. */
		putProject: method(obj({ board: str() }), nul()),
		/** The ids of the tickets in the board that is stored now. */
		tickets: method(obj({}), arr(str())),
	},
});

export const serveOldBoards = (host: FacetHost<PiRoamPrincipal>) =>
	host.serve(OldBoardStore, ({ thing }, self) => {
		const old = OldValue.at(self, thing);
		const now = storedBoard(self, thing);
		return {
			put: async ({ board }, ctx) => {
				await old.update(() => ({ board: JSON.parse(board) as OldBoard }), ctx);
				await now.update(() => null, ctx);
				return null;
			},
			putProject: async ({ board }, ctx) => {
				await now.update(() => JSON.parse(board), ctx);
				return null;
			},
			tickets: async () => Object.keys(now.value.value?.tasks ?? {}),
		};
	});
