// The agents' tools: what the Commit dialog shows and does, for the repository the calling conversation works in, and
// the plugin's settings.
import {
	arr,
	type Ctx,
	forbidden,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	sessionOf,
	str,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	type KindToolsDeclaration,
	ROLE_FIX,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	ChangesAndRun,
	CommitsKind,
	Draft,
	PlannedCommit,
	PullText,
	Run,
	SessionCommits,
	Settings,
	SettingsChange,
	Split,
	TITLE_MAX,
	UpTo,
} from "./contract.ts";

type Here = SessionObjects["here"];

const FIELDS =
	"`upTo` (what the dialog's main button does: `commit`, `push` also, or `pull` to open a pull request too) and " +
	"`instructions` (what the drafting model is told about how to write commits)";

export const commitsTools: KindToolsDeclaration = {
	description:
		"Commits: draft commit messages, a split into several commits and pull request text with a small model; commit, push and open the pull request.",
	instructions:
		"Read `changes`, ask for a `draft` of that snapshot, or for a `split` when the changes are about different things, then `commit` with the draft's `one` or the commits of `split`, edited or left out as you like. Everything acts on the repository your conversation works in. A commit takes the snapshot's contents, so edits made after `changes` stay uncommitted.",
	tools: ({ here }) => [changes(here), draft(here), split(here), commit(here), config(here), configure(here)],
};

function changes(here: Here) {
	return defineTool({
		name: "changes",
		description:
			"Reads your repository's state (branch, remote, unpushed commits, open pull request, how the last run went) and its uncommitted changes, " +
			"with a `snapshot` of their contents for draft, split and commit. `null` fields say there is none.",
		parameters: obj({}),
		structuredOutputSchema: ChangesAndRun,
		replay: "safe",
		execute: async (_args, api, context) =>
			answered(
				await chord(async (ctx) => {
					const session = await commits(here, ctx);
					const found = await session.changes({ conversation: conversationKey(api.conversationId) }, ctx);
					if (found.kind === "none")
						throw invalid("args", "commits: your conversation works in no git repository");
					return { ...found.changes, run: session.run.value };
				}, context),
			),
	});
}

const ASKED = "`snapshot` is from changes; `instead` lists titles to word differently.";

function draft(here: Here) {
	return defineTool({
		name: "draft",
		description:
			"Has the text generator write the message for a snapshot as one commit (`one`), a pull request's text and a branch name. " +
			`Changes nothing. ${ASKED}`,
		parameters: obj({ snapshot: str(), instead: opt(arr(str({ max: TITLE_MAX }))) }),
		structuredOutputSchema: Draft,
		replay: "safe",
		execute: async (asked, api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await commits(here, ctx)).draft(
							{ ...asked, conversation: conversationKey(api.conversationId) },
							ctx,
						),
					context,
				),
			),
	});
}

function split(here: Here) {
	return defineTool({
		name: "split",
		description:
			"Has the text generator sort a snapshot's changes into the commits it would split them into (`split`, empty when one fits: `why`). " +
			`Changes nothing, and takes longer than draft. ${ASKED}`,
		parameters: obj({ snapshot: str(), instead: opt(arr(str({ max: TITLE_MAX }))) }),
		structuredOutputSchema: Split,
		replay: "safe",
		execute: async (asked, api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await commits(here, ctx)).split(
							{ ...asked, conversation: conversationKey(api.conversationId) },
							ctx,
						),
					context,
				),
			),
	});
}

function commit(here: Here) {
	return defineTool({
		name: "commit",
		description:
			"Makes `commits` from a snapshot (from changes) in order, then goes as far as `upTo`: `commit`, `push`, or `pull` to open a pull request " +
			"(needs `pull`; on the base branch it starts a new branch first, named `branch`). No commits: only pushes what is committed. A change you name in no commit stays uncommitted. " +
			"Repository hooks run. Waits until it is over and answers the run: when its `state` is `failed`, `problem` is what git said, and the steps done stay done.",
		parameters: obj({
			snapshot: str(),
			commits: arr(PlannedCommit),
			upTo: UpTo,
			pull: opt(PullText),
			branch: opt(str({ max: 200 })),
		}),
		structuredOutputSchema: Run,
		execute: async (input, api, context) =>
			answered(
				await chord(async (ctx) => {
					const session = await commits(here, ctx);
					const { run } = await session.start(
						{ ...input, conversation: conversationKey(api.conversationId) },
						ctx,
					);
					return (await until(session.run, (now) => now?.id !== run || now.state !== "running", ctx))!;
				}, context),
			),
	});
}

function config(here: Here) {
	return defineTool({
		name: "config",
		description: `Reads the commit settings, one set for the whole Pi: ${FIELDS}.`,
		parameters: obj({}),
		structuredOutputSchema: Settings,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await settings(here, "read", ctx)).settings.value, context)),
	});
}

function configure(here: Here) {
	return defineTool({
		name: "configure",
		description: `Changes the commit settings for the whole Pi: the fields you give change, the others stay. ${FIELDS}. Answers the settings as written.`,
		parameters: SettingsChange,
		structuredOutputSchema: Settings,
		execute: async (change, _api, context) => {
			if (Object.keys(change).length === 0) throw invalid("args", "commits: give at least one field to change");
			return answered(
				await chord(async (ctx) => {
					const edit = await settings(here, "edit", ctx);
					await edit.setFields(change, ctx);
					return edit.settings.value;
				}, context),
			);
		},
	});
}

async function commits(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const session = await ctx.get(SessionCommits, { session: sessionOf(here.info.value.workspace) });
	return withTicks(session, "read", "send")!;
}

async function settings<T extends "read" | "edit">(here: Here, tick: T, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, CommitsKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined) throw forbidden(`commits: you may not ${tick} its settings (${ROLE_FIX})`);
	return given;
}
