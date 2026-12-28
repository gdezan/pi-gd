// The order in which queued tickets start, and what keeps one from starting. Pure over the board, for every facet.
import type { Board, Outage, Ticket } from "./contract.ts";

type Queueing = Pick<Ticket, "workState" | "queueOrder" | "createdAt" | "dependsOn">;
type Tasks<T extends Queueing = Queueing> = { readonly tasks: Readonly<Record<string, T>> };

const inOrder = (a: Queueing, b: Queueing) =>
	(a.queueOrder ?? Number.POSITIVE_INFINITY) - (b.queueOrder ?? Number.POSITIVE_INFINITY) || a.createdAt - b.createdAt;

/** No thread has it yet, so everything about it can change. */
export const isNotStarted = ({ workState, childSession }: Pick<Ticket, "workState" | "childSession">) =>
	workState === "queued" || (workState === "failed" && childSession === null);

/** Its thread or a subagent of it runs now. */
export const isAtWork = ({ execution }: Pick<Ticket, "execution">) =>
	execution === "busy" || execution === "subagents_working";

/** The queued tickets, the first to start first. */
export const queuedIn = <T extends Queueing>({ tasks }: Tasks<T>): T[] =>
	Object.values(tasks)
		.filter(({ workState }) => workState === "queued")
		.sort(inOrder);

/**
 * Those a queued ticket still waits on, by id. A cancelled one brings no result, so what needs it stays blocked until
 * its `dependsOn` changes.
 */
export const blockersOf = ({ tasks }: Tasks, { dependsOn = [] }: Queueing): string[] =>
	dependsOn.filter((id) => tasks[id]?.workState !== "resolved");

/** Those that may start by themselves, the next one first. */
export const startableIn = <T extends Queueing & Pick<Ticket, "holdQueue">>(board: Tasks<T>): T[] =>
	queuedIn(board).filter((ticket) => ticket.holdQueue !== true && blockersOf(board, ticket).length === 0);

/** Those a ticket waited on that went out as pull requests, which may not be merged yet: its thread starts on such a branch. */
export const pullsBefore = ({ tasks }: Pick<Board, "tasks">, { dependsOn = [], baseBranch }: Ticket): Ticket[] =>
	baseBranch !== undefined ? [] : dependsOn.flatMap((id) => (tasks[id]?.shipped?.how === "pull" ? [tasks[id]] : []));
export const buildsOnPull = (board: Pick<Board, "tasks">, ticket: Ticket): boolean =>
	pullsBefore(board, ticket).length > 0;

/** The machine that a ticket's next step waits for, while that is out. */
export const outageOf = ({ outages = {} }: Pick<Board, "outages">, id: string): Outage | undefined =>
	Object.values(outages).find(({ waiting }) => waiting.includes(id));

export function renumber(queue: readonly Ticket[]): void {
	for (const [at, ticket] of queue.entries()) ticket.queueOrder = at;
}

/** Whether `taskId` would wait on itself, at once or through others, if it waited on `dependsOn`. */
export function wouldCycle({ tasks }: Tasks, taskId: string, dependsOn: string): boolean {
	const seen = new Set([dependsOn]);
	// What is added while it runs is gone through too.
	for (const at of seen) for (const next of tasks[at]?.dependsOn ?? []) seen.add(next);
	return seen.has(taskId);
}
