// The schemas of the board as versions up to 27 stored it, made from today's.
import { arr, EpochMs, int, map, nul, obj, oneOf, opt, type Schema, str, union } from "@earendil-works/pi-roam/v1";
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

/** Until version 28: a ticket with a model slot and one of three modes, and rules with a model for each slot. */
const slotted = without(StoredTicket, ["orchestrate"], {
	slot: oneOf("lead", "worker"),
	slotWhy: opt(str()),
	mode: oneOf("solo", "team", "relay"),
});
const SlotModels = obj({ lead: opt(ModelChoice), worker: opt(ModelChoice), reviewer: opt(ModelChoice) });
export const SLOTTED_BOARD = {
	...BOARD,
	rules: without(BOARD.rules, ["defaultModel", "worker", "reader", "reviewer"], { models: opt(SlotModels) }) as never,
};
/** Until version 29: rules had no `worker` override. */
export const BOARD_28 = {
	...BOARD,
	rules: without(BOARD.rules, ["worker"], {}) as never,
};

/** Until version 27: a ticket with what its thread did last, and a board that counted its changes. */
const counted = without(slotted, [], { subagentCount: int(), activityLine: opt(str()) });
const COUNTED_BOARD = { ...SLOTTED_BOARD, revision: int() };
/** `board` as such a version kept it. */
export const asCounted = <T extends { readonly tasks: Readonly<Record<string, object>> }>({ tasks, ...board }: T) => ({
	...board,
	revision: 10,
	tasks: Object.fromEntries(
		Object.entries(tasks).map(([id, ticket]) => [id, { ...ticket, subagentCount: 2, activityLine: "Using bash" }]),
	),
});

const [merge, ...others] = (Shipped as unknown as { readonly anyOf: readonly [Schema, ...Schema[]] }).anyOf;
/** Until version 26: a merge said nothing of the ticket's worktree. */
const beforeLeaving = without(counted, ["shipped"], {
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
const { failures: _failures, migratedToTickets: _migrated, externalDone: _done, ...kept } = COUNTED_BOARD;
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
export const PROJECT_23 = project(beforeBlocked, COUNTED_BOARD);
export const PROJECT_24 = project(beforeBlockers, COUNTED_BOARD);
export const PROJECT_25 = project(beforeLeaving, COUNTED_BOARD);
export const PROJECT_26 = project(counted, COUNTED_BOARD);
export const PROJECT_27 = project(slotted, SLOTTED_BOARD);
export const PROJECT_28 = project(StoredTicket, BOARD_28);
