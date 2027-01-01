// Where the server keeps each project's board. A change is stored alone and the whole board only now and then: a large one
// is hundreds of kilobytes, and the store's outbox keeps every write until a backup took it.
import {
	ChordError,
	type Ctx,
	type FacetHost,
	keyed,
	map,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	type Self,
	type Static,
	ThingId,
	union,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { BaseTold } from "../gd-git/contract.ts";
import { BOARD, type Board, StoredTicket } from "./contract.ts";
import {
	type AnsweredBoard,
	fromLevels,
	type LeveledBoard,
	withComparisons,
	withDesigns,
	withoutActivity,
	withoutSlots,
	withQuestions,
	withResults,
	withSeveralWaits,
} from "./migrate.ts";
import { chiefPlugin } from "./plugin.ts";

const Models = opt(map(ModelChoice));
export const ProjectValue = union([
	obj({
		...BOARD,
		tasks: map(StoredTicket),
		/** The models of the levels and helper roles from before the three slots, kept as they were. */
		before: opt(obj({ levels: Models, helpers: Models })),
		/** What each ticket's thread was told of its base last, by the ticket's id. Only the server needs it. */
		baseTold: opt(map(BaseTold)),
	}),
	nul(),
]);

export type StoredBoard = NonNullable<Static<typeof ProjectValue>>;

const VERSION = 29;
const Stored = obj({ value: ProjectValue });
/** The changes stored after a whole board before the next whole one. A load reads and applies them all. */
const CHANGES_MAX = 256;

/**
 * By the board's id; `null` until its first change, and `fromOld` of `OldValue` then. Until version 27 it was a thing
 * value, which stores the whole board at each change. Its name, its owner's and its shape are still that value's, so what
 * that stored is read here.
 */
const Boards = chiefPlugin.document("project", {
	schema: Stored,
	version: VERSION,
	keyed: true,
	persist: true,
	initial: () => ({ value: null }),
	checkpointWhen: (_board, _change, { deltasSinceBase }) => deltasSinceBase >= CHANGES_MAX,
	// Version 1 lacks only a report's optional `briefing` and `visuals`, version 3 a ticket's optional `design`, and
	// version 4 a report's optional `prototype`, and version 5 a ticket's optional `history` and `untold`, and `sending`.
	// Until version 7 a ticket had one question, in its report, and until version 8 it did not keep its design's choice.
	// Version 8 lacks only a ticket's optional `answers`: the ones it has stay among the project's decisions, since
	// nothing tells which of them were meant to last. Until version 10 a check only passed or failed.
	// Version 10 lacks only a ticket's optional `designWishes`, version 11 its optional `designRounds`, version 12 the
	// optional `revision` of a report and `reportRevision` of its ticket, and version 13 the optional design rules, of a
	// place and of a ticket, and a design's optional `major`. Version 14 lacks only the optional `design` of a visual,
	// `designs` of a review, `change` of a question, and `agreed`, `change` and `withdrawn` of an answer. Until version 15 work passed review without
	// a word on its design. Version 15 lacks only the optional `baseTold`, and
	// version 16 a ticket's optional `mergeCheck`. Until version 18 a ticket waited on one other at most. Version 18 lacks
	// only the optional `outages`, and a ticket's optional `making`, version 19 a ticket's optional `claims` and `resumes`,
	// version 20 the optional `failures` and a ticket's optional `restsForRepair`, and version 21 its optional `deploy`.
	// Until version 23 the board kept the project's `decisions` and `docs`, which are dropped. Version 22 lacks only the
	// optional fields of the sync with Tickets: `migratedToTickets`, `externalDone` and a ticket's `priority`,
	// `syncedTicketAt`, `syncedToTrackerAt`, `syncedTrackerStatus`, `stoppedInTodo` and `externallyOwned`.
	// Version 23 lacks only a ticket's optional `landsOn`, and `blockedBy`, `sessions` and `decision` of its `shipProblem`.
	// Version 24 lacks only the optional `blocker` of a question: nothing tells which of them were only technical.
	// Version 25 lacks only the optional `worktree` of a merge, so what merged before keeps its worktree.
	// Until version 27 the board kept its `revision`, and a ticket the `activityLine` and `subagentCount` of its thread.
	// Until version 28 a ticket had a model slot and one of three modes, and the rules a model for each slot.
	// Version 28 lacks only the optional `worker` rule.
	migrate: ({ value }, from) => ({ value: value === null ? null : migrated(value, from) }),
});

function migrated(old: unknown, from: number): StoredBoard {
	if (from >= 18) return withoutSlots(withoutActivity(old as Board));
	const now =
		from >= 10
			? (old as Board)
			: withResults(
					from >= 8
						? (old as Board)
						: withDesigns(
								from >= 7
									? (old as Board)
									: withQuestions(from >= 3 ? (old as AnsweredBoard) : fromLevels(old as LeveledBoard)),
							),
				);
	return withoutSlots(withoutActivity(withSeveralWaits(from >= 15 ? now : withComparisons(now))));
}

/** Server code of this plugin only: it checks no caller. */
export const BoardStore = chiefPlugin.local("project", {
	version: VERSION,
	params: {},
	members: {
		boards: keyed(Stored),
		/** The board's thing is gone. */
		clear: method(obj({ thing: ThingId })),
	},
});

type Edit = (board: StoredBoard | null) => StoredBoard | null;
type Write = (thing: ThingId, edit: Edit, ctx: Ctx<PiRoamPrincipal>) => Promise<null>;
/** A method can't take a function. Of the board's version, so that no edit written for another one meets this one's board. */
const BoardWriter = chiefPlugin.registry<Write, Write | undefined>("board-writer", { version: VERSION });

export function serveBoards(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(BoardWriter, { compose: ([writer]) => writer?.value });
	host.serve(BoardStore, (_params, self) => {
		const boards = self.document(Boards);
		self.contribute(BoardWriter, (thing, edit, ctx) =>
			self.tx(async (tx) => {
				const stored = await tx.draft(boards, thing);
				const edited = edit(stored.value);
				// Setting a value to itself stores all of it again.
				if (edited !== stored.value) stored.value = edited;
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

/** In an object factory only: board `thing` as it is stored. */
export function storedBoard(self: Self<PiRoamPrincipal>, thing: ThingId) {
	const pinned = self.get(BoardStore, {}).boards.at(thing);
	const writer = self.registry(BoardWriter);
	return {
		value: self.derive([pinned], ([{ value }]) => value) as Watchable<StoredBoard | null>,
		/** Edits it in one transaction, after those before it. An edit that leaves it as it was stores nothing. */
		update: async (edit: Edit, ctx: Ctx<PiRoamPrincipal>): Promise<null> => {
			// Missing only while a reload replaces it.
			if (writer.value === undefined)
				throw new ChordError({ code: "released", message: "chief: its board is being replaced" });
			return writer.value(thing, edit, ctx);
		},
	};
}
