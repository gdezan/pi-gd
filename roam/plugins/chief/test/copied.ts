// Changes to the copy of Chief a test world runs.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Board, Ticket } from "../contract.ts";

/** Replaces the first `from` in `file` of the copy in `plugin`, and throws where there is none. */
export function changeCopy(plugin: string, file: string, from: string, to: string): void {
	const path = join(plugin, file);
	const text = readFileSync(path, "utf8");
	if (!text.includes(from)) throw new Error(`${file} has no ${from}`);
	writeFileSync(path, text.replace(from, to));
}

/** Has the copy serve `OldBoardStore`. */
export function addOldBoards(plugin: string): void {
	mkdirSync(join(plugin, "test"));
	cpSync(join(import.meta.dirname, "old-board.ts"), join(plugin, "test/old-board.ts"));
	changeCopy(plugin, "server.ts", "keepBoards(host);", "keepBoards(host);\n\tserveOldBoards(host);");
	changeCopy(plugin, "server.ts", "import ", 'import { serveOldBoards } from "./test/old-board.ts";\nimport ');
}

/** A ticket as the board keeps it: without what is worked out for each reader. */
export const asKept = ({ condition: _now, activityLine: _line, subagentCount: _count, ...ticket }: Ticket): Ticket =>
	ticket;
export const boardAsKept = (board: Board): Board => ({
	...board,
	tasks: Object.fromEntries(Object.entries(board.tasks).map(([id, ticket]) => [id, asKept(ticket)])),
});
