// The order in which queued tickets start, and what keeps one from starting. Pure over the board, for every facet.
import type { Board, Ticket } from "./contract.ts";

type Queueing = Pick<Ticket, "workState" | "queueOrder" | "createdAt" | "dependsOn">;
type Tasks<T extends Queueing = Queueing> = { readonly tasks: Readonly<Record<string, T>> };

const inOrder = (a: Queueing, b: Queueing) =>
	(a.queueOrder ?? Number.POSITIVE_INFINITY) - (b.queueOrder ?? Number.POSITIVE_INFINITY) || a.createdAt - b.createdAt;

/** The queued tickets, the first to start first. */
export const queuedIn = <T extends Queueing>({ tasks }: Tasks<T>): T[] =>
	Object.values(tasks)
		.filter(({ workState }) => workState === "queued")
		.sort(inOrder);

/** The open ticket a queued one waits on, by id. A cancelled one will never be resolved, so nothing waits on it. */
export function blockerOf({ tasks }: Tasks, { dependsOn }: Queueing): string | undefined {
	const state = dependsOn === undefined ? undefined : tasks[dependsOn]?.workState;
	return state === undefined || state === "resolved" || state === "cancelled" ? undefined : dependsOn;
}

/** Those that may start by themselves, the next one first. */
export const startableIn = <T extends Queueing & Pick<Ticket, "holdQueue">>(board: Tasks<T>): T[] =>
	queuedIn(board).filter((ticket) => ticket.holdQueue !== true && blockerOf(board, ticket) === undefined);

/** Whether a ticket's thread starts on the branch of one that went out as a pull request, which may not be merged yet. */
export const buildsOnPull = ({ tasks }: Pick<Board, "tasks">, { dependsOn, baseBranch }: Ticket): boolean =>
	dependsOn !== undefined && baseBranch === undefined && tasks[dependsOn]?.shipped?.how === "pull";

export function renumber(queue: readonly Ticket[]): void {
	for (const [at, ticket] of queue.entries()) ticket.queueOrder = at;
}

/** Whether `taskId` would wait on itself, at once or through others, if it waited on `dependsOn`. */
export function wouldCycle({ tasks }: Tasks, taskId: string, dependsOn: string): boolean {
	const seen = new Set<string>();
	for (let at: string | undefined = dependsOn; at !== undefined && !seen.has(at); at = tasks[at]?.dependsOn) {
		if (at === taskId) return true;
		seen.add(at);
	}
	return false;
}
