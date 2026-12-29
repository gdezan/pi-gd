// The schemas of the board as versions up to 22 stored it, made from today's.
import { arr, EpochMs, map, nul, obj, opt, type Schema, str, union } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { BaseTold } from "../../gd-git/contract.ts";
import { BOARD, StoredTicket } from "../contract.ts";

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

/** Until version 23: a ticket that was not kept in step with Tickets. */
const beforeTickets = without(
	StoredTicket,
	["priority", "syncedTicketAt", "syncedToTrackerAt", "syncedTrackerStatus", "stoppedInTodo", "externallyOwned"],
	{},
);

const beforeDeploy = without(beforeTickets, ["deploy"], {});
export const unsyncedTicket = without(beforeDeploy, ["restsForRepair"], {});
const { failures: _failures, migratedToTickets: _migrated, externalDone: _done, ...kept } = BOARD;
/** The fields of a version 20 board, beside its tickets. */
export const BOARD_20 = { ...kept, decisions: arr(LegacyDecision), docs: arr(LegacyDocLink) };

const project = (ticket: Schema, shared: boolean) =>
	union([
		obj({
			...BOARD_20,
			...(shared ? { failures: BOARD.failures } : {}),
			tasks: map(ticket),
			before: opt(obj({ levels: opt(map(ModelChoice)), helpers: opt(map(ModelChoice)) })),
			baseTold: opt(map(BaseTold)),
		}),
		nul(),
	]);

export const PROJECT_20 = project(unsyncedTicket, false);
export const PROJECT_21 = project(beforeDeploy, true);
export const PROJECT_22 = project(beforeTickets, true);
