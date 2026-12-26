// The order in which queued tasks start, and what keeps one from starting. Pure over the board, for every facet.
import type { ChiefBoardData, ChiefTask, TaskPriority } from "./contract.ts";

const RANK: Readonly<Record<TaskPriority, number>> = { high: 0, normal: 1, low: 2 };
const rankOf = ({ priority = "normal" }: Pick<ChiefTask, "priority">) => RANK[priority];

const inOrder = (a: ChiefTask, b: ChiefTask) =>
	(a.queueOrder ?? Number.POSITIVE_INFINITY) - (b.queueOrder ?? Number.POSITIVE_INFINITY) || a.createdAt - b.createdAt;

/** The queued tasks, the first to start first. */
export const queuedIn = ({ tasks }: ChiefBoardData): ChiefTask[] =>
	Object.values(tasks)
		.filter(({ workState }) => workState === "queued")
		.sort(inOrder);

/** The unresolved task a queued one waits on, by id. */
export const blockerOf = ({ tasks }: ChiefBoardData, { dependsOn }: ChiefTask): string | undefined =>
	dependsOn !== undefined && tasks[dependsOn]?.workState !== "resolved" ? dependsOn : undefined;

/** How many threads auto-pull lets work at once. A Chief or a person may start more by hand. */
export const AT_ONCE = 3;

export const autoPulls = ({ autoPull }: ChiefBoardData) => autoPull !== false;

/** Those auto-pull may start once there is room, the next one first; none while it is off. */
export const pullableIn = (board: ChiefBoardData): ChiefTask[] =>
	autoPulls(board)
		? queuedIn(board).filter((task) => task.holdQueue !== true && blockerOf(board, task) === undefined)
		: [];

export function renumber(queue: readonly ChiefTask[]): void {
	for (const [at, task] of queue.entries()) task.queueOrder = at;
}

/** Puts a queued task behind the last one of its priority or a higher one. */
export function placeInQueue(board: ChiefBoardData, task: ChiefTask): void {
	const others = queuedIn(board).filter(({ id }) => id !== task.id);
	const at = others.findLastIndex((each) => rankOf(each) <= rankOf(task)) + 1;
	renumber([...others.slice(0, at), task, ...others.slice(at)]);
}

/** Whether `taskId` would wait on itself, at once or through others, if it waited on `dependsOn`. */
export function wouldCycle({ tasks }: ChiefBoardData, taskId: string, dependsOn: string): boolean {
	const seen = new Set<string>();
	for (let at: string | undefined = dependsOn; at !== undefined && !seen.has(at); at = tasks[at]?.dependsOn) {
		if (at === taskId) return true;
		seen.add(at);
	}
	return false;
}
