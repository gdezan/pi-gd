// Tells a ticket's thread when something landed on its base in files the ticket changes too. The board keeps what each
// thread was told of, so the same change is told once, also after a restart; a thread it doesn't touch hears nothing.
import type { BaseNews } from "../gd-git/contract.ts";
import { isParked } from "./claims.ts";
import { BOARD_NAME, type Board, type Ticket } from "./contract.ts";
import { isReached } from "./machines.ts";
import { worktreesAt } from "./places.ts";
import { type BoardSide, type Call, log, projectOf } from "./project-board.ts";
import { tell } from "./questions.ts";
import { lacksDesign } from "./standing.ts";

/** Whether a thread goes on with work that the base can touch. One that rests on a person or a review is left alone. */
export const hearsOfBase = (board: Pick<Board, "tasks">, ticket: Ticket) =>
	ticket.workState === "working" &&
	ticket.worktreeId !== null &&
	(ticket.execution === "busy" || ticket.execution === "subagents_working" || ticket.execution === "idle") &&
	// One that rests for a claim or for room is told once it goes on, of all that landed until then.
	ticket.resumes === undefined &&
	!isParked(board, ticket) &&
	!lacksDesign(ticket);

/** Changes when a look is due before its time: a thread went to work, or the project itself moved a base. */
export const baseKey = (board: Pick<Board, "tasks">): string =>
	Object.values(board.tasks)
		.flatMap((ticket) => {
			const { id, attempts, shipped } = ticket;
			if (hearsOfBase(board, ticket)) return [`${id}:${attempts.length}`];
			return shipped?.how === "merge" ? [shipped.takenBack?.commit ?? shipped.commit] : [];
		})
		.join();

export async function tellOfBase(side: BoardSide, root: Call): Promise<void> {
	const { board } = side;
	const worktrees = await worktreesAt(await projectOf(side, root), root);
	if (worktrees === undefined) return;
	const hearing = Object.values(board.value.value.tasks).filter((ticket) => hearsOfBase(board.value.value, ticket));
	// The threads of a machine that is out hear of the base once it is back.
	const reached = await Promise.all(hearing.map((ticket) => isReached(side, ticket, root)));
	const asked = hearing.filter((_ticket, at) => reached[at]);
	if (asked.length === 0) return;
	const told = board.baseTold.value;
	const news = await worktrees.baseNews(
		{
			asked: asked.map(({ id, worktreeId, baseBranch }) => ({
				worktreeId: worktreeId!,
				...(baseBranch === undefined ? {} : { base: baseBranch }),
				...(told[id] === undefined ? {} : { told: told[id] }),
			})),
		},
		root,
	);
	if (news.length === 0) return;
	await board.change((draft) => {
		for (const each of news) {
			const { id } = asked.find(({ worktreeId }) => worktreeId === each.worktreeId)!;
			const ticket = draft.tasks[id];
			// Told otherwise meanwhile, as of a conflict.
			if (ticket === undefined || !hearsOfBase(draft, ticket) || draft.baseTold?.[id]?.commit !== told[id]?.commit)
				continue;
			draft.baseTold = { ...draft.baseTold, [id]: { commit: each.commit, files: each.files } };
			tell(ticket, newsText(each));
			const at = `${each.base} moved to ${each.commit.slice(0, 7)}`;
			log(ticket, "told", `${at} and changed files it works on: ${each.fresh.join(", ")}`, BOARD_NAME);
		}
		return null;
	}, root);
}

const FILES_MAX = 20;

function newsText({ base, commit, fresh, commits }: BaseNews): string {
	const more = fresh.length - FILES_MAX;
	const files = `${fresh.slice(0, FILES_MAX).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
	return `The base of your ticket moved: \`${base}\` is now at ${commit}. What landed changes files that you change too: ${files}.

Landed there, the newest first:
${commits.map((each) => `- ${each}`).join("\n")}

Go on with your work, and look at this when it suits you, before your last checks: \`git fetch\`, then \`git diff HEAD...${commit}\` on those files.

- **It changes neither the lines you edit nor behavior your work relies on:** leave your branch as it is. Pi puts your commit on the newest base when it ships, and your checks still count.
- **It does:** bring that commit into your ticket's branch once, with \`git merge ${commit}\` in your worktree and without a rebase, and run again only the checks that cover those files or that behavior. Don't run whole suites again for it. Name each required check of an earlier report that it doesn't touch in \`stillApplies\`. One that passed but that you didn't report yet goes into \`checks\`, with the commit it ran on and why it still holds as \`detail\`.

Never merge your branch into \`${base}\` or push it: Pi ships your work after Chief's review. You are told of each change once.`;
}
