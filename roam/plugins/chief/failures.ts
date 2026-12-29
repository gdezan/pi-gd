// The failures that several tickets hit, as every facet reads them: who repairs one, who waits for it, and what an agent
// is told of it. `repairs.ts` changes them.
import { agentTool } from "@earendil-works/pi-roam/v1";
import { stillFails } from "./checks.ts";
import { type Board, ChiefKind, type SharedFailure, type Ticket } from "./contract.ts";
import { short } from "./short.ts";

type Failures = Pick<Board, "failures" | "tasks">;

const tool = (verb: string) => `\`${agentTool(ChiefKind.name, verb)}\``;

/** A ticket's place in a failure. One of an earlier attempt is over: what that attempt had to show counts no more. */
export const memberOf = ({ members }: SharedFailure, { id, attempts }: Ticket) =>
	members.find(({ taskId, attemptId }) => taskId === id && attemptId === attempts.at(-1)?.id);

/** The open failures that a ticket's thread is to repair. */
export const ownedBy = ({ failures = [] }: Failures, { id }: Pick<Ticket, "id">): SharedFailure[] =>
	failures.filter(({ owner, fix }) => owner === id && fix === undefined);

/** The failure that another thread repairs for a ticket which has none to repair itself: once at rest, it waits for that. */
export function awaitedBy(board: Failures, ticket: Ticket): SharedFailure | undefined {
	if (ticket.workState !== "working") return undefined;
	if (ownedBy(board, ticket).length > 0) return undefined;
	return board.failures?.find(
		(failure) => failure.fix === undefined && failure.owner !== null && memberOf(failure, ticket) !== undefined,
	);
}

export const titleOf = ({ tasks }: Failures, id: string | null) =>
	id === null ? "nobody now" : `"${short(tasks[id]?.title ?? id, 100)}"`;

const noted = ({ note }: SharedFailure) => (note === undefined ? "" : `\nWhat is known so far:\n${note}`);

export const yoursText = (failure: SharedFailure) =>
	`The failure of "${failure.test}" (\`${failure.id}\`) is yours, and nobody else looks into it. Other tickets that hit it wait for you, so do it before the rest of your work.${noted(failure)}

1. Run only what fails on the base without your changes, at ${failure.base}, in a temporary worktree outside your folder. Repeat a failure that comes and goes until you can tell.
2. It passes there: your own change causes it. Call ${tool("settle-failure")} with \`own_change\`, and fix it in your work.
3. It fails there too: find the cause and repair it in a commit that holds the repair and nothing else, so that others can cherry-pick it. Check it, then call ${tool("settle-failure")} with \`repaired\`, that \`commit\`, and the cause in \`note\`.
4. You can't go on with it, or you will wait for something else: \`passed_on\`, with all you found in \`note\`.

Your own failed check stays open on your ticket until it passes there.`;

/** The commands of a ticket that still fail with it, in words. */
const commandsOf = (failure: SharedFailure, ticket: Ticket) =>
	(memberOf(failure, ticket)?.checks ?? []).map(({ command }) => `\`${command}\``).join(", ");

const repairerOf = (board: Failures, { owner }: SharedFailure) =>
	owner === null
		? "goes to the next thread that can repair it"
		: `is being repaired by the thread of ${titleOf(board, owner)}`;

export const coveredText = (board: Failures, failure: SharedFailure, ticket: Ticket) =>
	`The failure of "${failure.test}" (\`${failure.id}\`) ${repairerOf(board, failure)}. Leave its cause and its repair to that thread, and go on with all of your work that doesn't need it. What fails with it stays open on your ticket: ${commandsOf(failure, ticket)}. A message brings you the repair, and you then run each of these on your own work. If nothing else is left before that, end your turn without a report: Pi knows what you wait for.`;

export const repairedText = (board: Failures, failure: SharedFailure, ticket: Ticket) =>
	`The failure of "${failure.test}" (\`${failure.id}\`) was repaired by the thread of ${titleOf(board, failure.owner)}, in commit ${failure.fix!.commit}.${noted(failure)}

Nobody has checked it on your work, and each of these is open there until it passes: ${commandsOf(failure, ticket)}

1. Take the repair into your branch: \`git cherry-pick ${failure.fix!.commit}\`, or merge your base where that has it already. If git doesn't know the commit, it was made on another machine: go on with other work, and report \`blocked\` with that if nothing else is left.
2. Run each of them again on your own commit, and report what came of it under the same \`command\`.
3. It fails the same way with the repair in: call ${tool("claim-failure")} again with \`sameAs: "${failure.id}"\` and \`repairTried: "${failure.fix!.commit}"\`, also where you have it under another id. It fails in another way: that is a failure of its own, so claim it without \`sameAs\`.`;

/** What a thread has to know of its shared failures, also once its transcript is gone. */
export function failuresLine(board: Failures, ticket: Ticket): string {
	const lines = (board.failures ?? []).flatMap((failure) => {
		const member = memberOf(failure, ticket);
		if (member === undefined) return [];
		const named = `"${short(failure.test)}" (\`${failure.id}\`)`;
		if (failure.fix === undefined)
			return failure.owner === ticket.id
				? [
						`${named} is yours to repair, and others wait for it. End it with ${tool("settle-failure")}; \`done\` is refused before.`,
					]
				: [
						`${named} ${repairerOf(board, failure)}. It is not yours, also where you had it before. A message brings you the repair.`,
					];
		return member.checks.some(({ checkId }) => stillFails(ticket, checkId))
			? [
					`${named} was repaired in commit ${failure.fix.commit}. Take that into your branch and run each of these again, as they are open on your ticket until they pass there: ${commandsOf(failure, ticket)}.`,
				]
			: [];
	});
	return lines.length === 0 ? "" : `\n- **Shared failures you hit:**${lines.map((line) => `\n  - ${line}`).join("")}`;
}

/** The open ones, for Chief. */
export function failuresIndex(board: Failures): string {
	const rows = (board.failures ?? []).flatMap(({ id, test, owner, members, fix }) => {
		if (fix !== undefined) return [];
		const waiting = members.filter(({ taskId }) => taskId !== owner).map(({ taskId }) => titleOf(board, taskId));
		return [
			`- "${short(test)}" (\`${id}\`): repaired by ${titleOf(board, owner)}${owner === null ? "" : ` (ticket \`${owner}\`)`}. Waiting for it: ${waiting.join(", ") || "nobody else"}`,
		];
	});
	return rows.length === 0 ? "" : `\n\n## Shared failures in repair\n\n${rows.join("\n")}`;
}
