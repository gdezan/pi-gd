import { arr, EpochMs, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ChiefKind } from "./contract.ts";
import { EMPTY_OLD_BOARD, OldBoard, type OldTask } from "./migrate.ts";
import { chiefPlugin } from "./plugin.ts";

// Only the server keeps these fields. A proposal in a report may have been edited or dismissed on the board.
const note = { topic: str(), text: str() };
const Proposals = arr(obj(note));
const Legacy = obj({
	memories: arr(
		obj({
			...note,
			id: str(),
			status: oneOf("curated", "proposed"),
			sourceTaskId: opt(str()),
			sourceTitle: opt(str()),
			at: EpochMs,
		}),
	),
	reports: arr(obj({ taskId: str(), attemptId: str(), at: EpochMs, proposedLearnings: Proposals })),
});
type Legacy = Static<typeof Legacy>;
type OldReport = NonNullable<OldTask["latestReport"]> & { proposedLearnings?: Static<typeof Proposals> };
export const StoredBoard = obj({ board: OldBoard, legacy: opt(Legacy) });

export const OldValue = chiefPlugin.thingValue(ChiefKind, "board-data", {
	version: 4,
	schema: StoredBoard,
	empty: { board: EMPTY_OLD_BOARD },
	// Versions 1 and 2 lack only optional queue and checkpoint fields of version 3.
	migrate: (old): Static<typeof StoredBoard> => {
		const { memories, ...board } = old as OldBoard & Pick<Legacy, "memories">;
		const reports: Legacy["reports"] = [];
		board.tasks = { ...board.tasks };
		for (const [taskId, task] of Object.entries(board.tasks)) {
			if (task.latestReport === null) continue;
			const { proposedLearnings, ...latestReport } = task.latestReport as OldReport;
			if (proposedLearnings === undefined) continue;
			const { attemptId, at } = latestReport;
			reports.push({ taskId, attemptId, at, proposedLearnings });
			board.tasks[taskId] = { ...task, latestReport };
		}
		return memories.length || reports.length ? { board, legacy: { memories, reports } } : { board };
	},
});
