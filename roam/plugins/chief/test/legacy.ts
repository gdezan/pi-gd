// The schemas of the board as versions up to 25 stored it, made from today's.
import { arr, EpochMs, map, nul, obj, opt, type Schema, str, union } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { BaseTold } from "../../gd-git/contract.ts";
import { ShipRefusal } from "../../gd-git/worktrees/contract.ts";
import { BOARD, Shipped, StoredTicket, TicketQuestion } from "../contract.ts";

export const without = (
	{ properties, required, ...schema }: Schema,
	gone: readonly string[],
	added: Parameters<typeof obj>[0],
) => {
	const fields = obj(added);
	const needed = [
		...((required as string[] | undefined) ?? []).filter((name) => !gone.includes(name)),
		...((fields.required as string[] | undefined) ?? []),
	];
	return {
		...schema,
		properties: {
			...Object.fromEntries(Object.entries(properties as object).filter(([name]) => !gone.includes(name))),
			...(fields.properties as object),
		},
		...(needed.length === 0 ? {} : { required: needed }),
	} as unknown as Schema;
};

/** Until version 23: project-level decisions and linked docs lived on Chief's board. */
export const LegacyDecision = obj({
	id: str(),
	question: str(),
	choice: str(),
	about: opt(str()),
	reason: opt(str()),
	sourceTaskId: opt(str()),
	sourceTitle: opt(str()),
	by: str(),
	at: EpochMs,
	supersededBy: opt(str()),
});
const LegacyDocLink = obj({ thingId: str(), title: str(), note: opt(str()), addedAt: EpochMs });

const [merge, ...others] = (Shipped as unknown as { readonly anyOf: readonly [Schema, ...Schema[]] }).anyOf;
/** Until version 26: a merge said nothing of the ticket's worktree. */
const beforeLeaving = without(StoredTicket, ["shipped"], {
	shipped: opt(union([without(merge, ["worktree"], {}), ...others] as never)),
});
/** Until version 25: no question said that it was only technical. */
const beforeBlockers = without(beforeLeaving, ["questions"], {
	questions: arr(without(TicketQuestion, ["blocker"], {})),
});
/** Until version 24: a refused merge had only its reason. */
const beforeBlocked = without(beforeBlockers, ["shipProblem", "landsOn"], {
	shipProblem: opt(obj({ reason: ShipRefusal, said: str() })),
});
/** Until version 23: a ticket that was not kept in step with Tickets. */
const beforeTickets = without(
	beforeBlocked,
	["priority", "syncedTicketAt", "syncedToTrackerAt", "syncedTrackerStatus", "stoppedInTodo", "externallyOwned"],
	{},
);

const beforeDeploy = without(beforeTickets, ["deploy"], {});
export const unsyncedTicket = without(beforeDeploy, ["restsForRepair"], {});
const { failures: _failures, migratedToTickets: _migrated, externalDone: _done, ...kept } = BOARD;
/** The fields of a version 20 board, beside its tickets. */
export const BOARD_20 = { ...kept, decisions: arr(LegacyDecision), docs: arr(LegacyDocLink) };

const project = (ticket: Schema, board: Parameters<typeof obj>[0]) =>
	union([
		obj({
			...board,
			tasks: map(ticket),
			before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
			baseTold: opt(map(BaseTold)),
		}),
		nul(),
	]);

export const PROJECT_20 = project(unsyncedTicket, BOARD_20);
export const PROJECT_21 = project(beforeDeploy, { ...BOARD_20, failures: BOARD.failures });
export const PROJECT_22 = project(beforeTickets, { ...BOARD_20, failures: BOARD.failures });
export const PROJECT_23 = project(beforeBlocked, BOARD);
export const PROJECT_24 = project(beforeBlockers, BOARD);
export const PROJECT_25 = project(beforeLeaving, BOARD);
