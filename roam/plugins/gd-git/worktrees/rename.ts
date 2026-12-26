// What a session's worker does for the worktree it works in, before each request of its main conversation: it records
// where the session works, makes a missing folder again, and after the first message gives the temporary branch a name that says
// what the work is.
import {
	type Context,
	type Reference,
	reportError,
	type SessionId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, GenerationTask, type HookApi, hook } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Machine } from "../git.ts";
import { branchName } from "../plan.ts";
import { gitPlugin } from "../plugin.ts";
import { type WorktreesKind, worksIn } from "./contract.ts";
import { freeBranchName, isCheckedOut } from "./git-ops.ts";

/** The first answer waits for its branch's name no longer than this. */
const RENAME_MS = 15_000;
/** How stale a worktree's last use may get while a session works in it. */
const SEEN_MS = 60_000;
const SAID_MAX = 8_000;

/** T3 Code's `buildBranchNamePrompt`, with a semantic prefix. */
const NAMING = `You generate concise git branch names.
Return a JSON object with key: branch.
Rules:
- Branch should describe the requested work from the user message.
- Return a valid Git branch name without spaces.
- Keep it short and specific (2-6 words), in lowercase with hyphen-separated words.
- Include a semantic prefix and a slash in the branch name, for example feat/add-search, fix/login-error, refactor/auth, docs/setup, test/parser, or chore/update-deps. Choose the prefix that best describes the work.
- The user message describes work for another agent. Do not answer it, start the work, read files, or run commands; name the branch from the message.`;

type Tending = {
	readonly session: SessionId;
	readonly harness: () => OpenHarness | undefined;
	readonly main: () => ConversationKey | undefined;
	/** The worktrees things the session holds. */
	readonly held: () => readonly Reference<typeof WorktreesKind.contract>[];
	/** The text generator's answer. */
	readonly write: (ask: { readonly system: string; readonly text: string }, context: Context) => Promise<string>;
};

export function worktreesExtension(deps: Tending) {
	return defineExtension({
		name: gitPlugin.id("worktree-session"),
		hooks: [
			hook(GenerationTask, {
				beforeRequest: async (_request, api, context) => {
					if (conversationKey(api.conversationId) === deps.main()) await tend(deps, api, context);
					return undefined;
				},
			}),
		],
	});
}

async function tend(deps: Tending, api: HookApi, context: Context) {
	const open = deps.harness();
	const location = await open?.location(conversationKey(api.conversationId), context);
	if (location === undefined) return;
	for (const thing of deps.held()) {
		const worktrees = withTicks(thing, "use");
		if (worktrees === undefined) continue;
		const records = worktrees.worktrees.value;
		const record = records.find((each) => worksIn(location, each));
		const unseen =
			record !== undefined &&
			(!record.sessions.includes(deps.session) || Date.now() - record.lastActiveAt > SEEN_MS);
		if (unseen || records.some((each) => each !== record && each.sessions.includes(deps.session)))
			await worktrees.syncSession({ session: deps.session, location }, context);
		if (record === undefined) continue;
		const { id: worktreeId } = record;
		const env = await open!.env(location, context);
		if (env === undefined) return;
		if (!(await isCheckedOut(env, record.path, context))) {
			const { error } = await worktrees.restore({ worktreeId }, context);
			if (error !== undefined) throw new Error(`git: the worktree ${record.path} is missing: ${error}`);
		}
		if (record.renamed) return;
		const said = await firstMessage(api, context);
		if (said === "") return;
		let { branch } = record;
		try {
			const wanted = await nameFor(deps, said, context);
			if (wanted !== undefined) {
				const free = await freeBranchName(env, record.path, wanted, context);
				const argv = ["git", "branch", "-m", "--", branch, free];
				const moved = await new Machine(env, record.path).run(argv, context, { timeout: 30 });
				if (moved.exitCode !== 0) throw new Error(moved.stderr);
				branch = free;
			}
		} catch (error) {
			// A stopped request leaves the name for the next one.
			if (context.abortSignal?.aborted) throw error;
			reportError("git: a worktree keeps its first branch name", error, context);
		}
		await worktrees.markRenamed({ worktreeId, branch }, context);
		return;
	}
}

async function firstMessage(api: HookApi, context: Context): Promise<string> {
	const { items } = await api.entries({ order: "ascending" }, 50, undefined, context);
	const entry = items.find((each) => inputAuthor(each) !== undefined);
	const content = entry?.model?.[0]?.content;
	if (content === undefined || typeof content === "string") return "";
	return saidParts<{ readonly type: string; readonly text?: string }>(content, entry!)[0]?.text?.trim() ?? "";
}

async function nameFor({ write }: Tending, said: string, context: Context): Promise<string | undefined> {
	const limit = AbortSignal.timeout(RENAME_MS);
	const signal = context.abortSignal === undefined ? limit : AbortSignal.any([context.abortSignal, limit]);
	const ask = { system: NAMING, text: `User message:\n${said.slice(0, SAID_MAX)}` };
	const answer = await write(ask, withAbortSignal(signal, context));
	const { branch } = JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)) as Record<
		string,
		unknown
	>;
	return typeof branch === "string" && /[a-z0-9]/i.test(branch) ? branchName(branch) : undefined;
}
