// Changes to the copy of Chief a test world runs.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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
