// Changes to the copy of Chief a test world runs.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

/** Has code work pass without its thread's independent review, where a test is about what comes after. */
export const withoutReviews = (plugin: string): void =>
	changeCopy(plugin, "checks.ts", "useWorktree !== false && deploy === undefined", "false");

/**
 * The Chief of an earlier commit in a folder of its own, for `world`, or `plugin` of that commit; `undefined` where a
 * shallow clone lacks it. An earlier Chief runs on the Orchestrate of its commit.
 */
export function earlierChief(commit: string, plugin = "chief"): (() => string) | undefined {
	const git = (...args: string[]) =>
		execFileSync("git", args, {
			cwd: join(import.meta.dirname, "..", "..", plugin),
			maxBuffer: 2 ** 28,
			stdio: ["ignore", "pipe", "ignore"],
		});
	try {
		git("cat-file", "-e", commit);
	} catch {
		return undefined;
	}
	return () => {
		const folder = realpathSync(mkdtempSync(join(tmpdir(), "last-chief-")));
		execFileSync("tar", ["-x", "-C", folder], { input: git("archive", commit) });
		return folder;
	};
}

/** A ticket as the board keeps it: without what is worked out for each reader. */
export const asKept = ({ condition: _now, activityLine: _line, subagentCount: _count, ...ticket }: Ticket): Ticket =>
	ticket;
export const boardAsKept = (board: Board): Board => ({
	...board,
	tasks: Object.fromEntries(Object.entries(board.tasks).map(([id, ticket]) => [id, asKept(ticket)])),
});
