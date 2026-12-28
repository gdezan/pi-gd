// The agents' tools of the worktrees thing in effect where their session works: what a person does with worktrees and
// their settings.
import {
	agentTool,
	arr,
	bool,
	type Ctx,
	EpochMs,
	forbidden,
	idOf,
	invalid,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	ThingsList,
	union,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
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
	CleanupResult,
	CreatedWorktree,
	CreateWorktree,
	ProjectWorktreeOverrides,
	RepoBranches,
	WorktreeInfo,
	WorktreeSettings,
	WorktreeSettingsAsked,
	WorktreesKind,
	worktreeSettings,
} from "./contract.ts";

type Here = SessionObjects["here"];

const LIST = agentTool(WorktreesKind.name, "list");
const ID = `\`worktreeId\` is the \`record.id\` of a row of ${LIST}.`;
const PLACE =
	"`location` is a machine and a folder of the repository on it " +
	`(your own: the \`location\` of ${agentTool(SessionWorkspace.name, "config")}).`;

export const worktreesTools: KindToolsDeclaration = {
	description: "Git worktrees: the worktrees Pi made for the project your session is in, and their settings.",
	tools: ({ here }) => [
		list(here),
		branches(here),
		create(here),
		restore(here),
		remove(here),
		cleanup(here),
		config(here),
		configure(here),
	],
};

function list(here: Here) {
	return defineTool({
		name: "list",
		description:
			"Lists the managed worktrees as they are now: each one's folder, branch, sessions, uncommitted changes and pull request. " +
			"`unavailable` says why one couldn't be checked, so that its changes are unknown. With `machine`, only those on that machine.",
		parameters: obj({ machine: opt(MachineId) }),
		structuredOutputSchema: obj({ worktrees: arr(WorktreeInfo) }),
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(
				await chord(
					async (ctx) => ({ worktrees: await (await opened(here, "read", ctx)).list(args, ctx) }),
					context,
				),
			),
	});
}

function branches(here: Here) {
	return defineTool({
		name: "branches",
		description:
			"Reads the repository of a folder and the branches a new worktree can start from, with what each is ahead of or " +
			`behind its remote one. \`hasLocal\` false: only on origin. \`isGitRepo\` is false outside a repository. ${PLACE}`,
		parameters: obj({ location: Location }),
		structuredOutputSchema: RepoBranches,
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await opened(here, "read", ctx)).branches(args, ctx), context)),
	});
}

function create(here: Here) {
	return defineTool({
		name: "create",
		description:
			"Makes a managed worktree on a new branch, `branch` or one with a temporary name, with the main checkout's " +
			"ignored .env files linked into it. " +
			`It starts from \`baseBranch\` (the default branch when left out), freshly fetched unless \`startFromOrigin\` is false. ${PLACE} ` +
			"`setUp` also runs the project's own setup, the script of its `t3.json` with `runOnWorktreeCreate`, and answers its " +
			"command as `setup`. It runs only where the worktree starts from a commit of origin's default branch: with `setup.ran` false, " +
			"read what the command runs there before you run it yourself. When it fails, no worktree is made and the error has its output. " +
			"Your session keeps working where it is: the worktree's folder is `worktree.path`.",
		parameters: CreateWorktree,
		structuredOutputSchema: CreatedWorktree,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await opened(here, "use", ctx)).create(args, ctx), context)),
	});
}

function restore(here: Here) {
	return defineTool({
		name: "restore",
		description: `Makes a managed worktree whose folder is missing again, at its path and on its branch. ${ID}`,
		parameters: obj({ worktreeId: str() }),
		structuredOutputSchema: obj({ restored: bool(), error: opt(str()) }),
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await opened(here, "use", ctx)).restore(args, ctx), context)),
	});
}

function remove(here: Here) {
	return defineTool({
		name: "remove",
		description:
			`Removes a managed worktree's folder; its branch stays. ${ID} One with uncommitted changes, or with sessions ` +
			"attached, is refused without `force`, which loses those changes. While a session is attached the worktree stays " +
			"listed, and that session's next request makes the folder again.",
		parameters: obj({ worktreeId: str(), force: opt(bool()) }),
		structuredOutputSchema: obj({ removed: bool(), branch: str() }),
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await opened(here, "edit", ctx)).remove(args, ctx), context)),
	});
}

function cleanup(here: Here) {
	return defineTool({
		name: "cleanup",
		description:
			"Runs the cleanup rules in effect on the managed worktrees now, as Pi does every hour. Never removes one with " +
			"changes, at work, shared by sessions or that can't be checked. `dryRun`: only say what would be removed and " +
			"why. `worktreeIds`: of those only (`id` in a dry run's `removed`). `global`: the worktrees of no project.",
		parameters: obj({ dryRun: opt(bool()), global: opt(bool()), worktreeIds: opt(arr(str())) }),
		structuredOutputSchema: CleanupResult,
		execute: async ({ global, ...args }, _api, context) =>
			answered(await chord(async (ctx) => (await opened(here, "edit", ctx, global)).cleanup(args, ctx), context)),
	});
}

const LastSweep = union([EpochMs, nul()]);
const Settings = obj({
	project: ProjectWorktreeOverrides,
	global: ProjectWorktreeOverrides,
	effective: WorktreeSettings,
	lastSweepAt: obj({ project: LastSweep, global: LastSweep }),
});

const RULES =
	"`defaultMode` is where a new session works (`local`: the folder it is given; `worktree`: a worktree of its own; " +
	"`null`: as Global says). `cleanupMode` `inherit`: Global's rules; `off`: none; `custom`: `cleanup`: " +
	"`onPrMerged`, `inactiveDays` (`null`: off) and `onNoActiveSessions`.";

function config(here: Here) {
	return defineTool({
		name: "config",
		description:
			"Reads the worktree settings: your project's own (`project`), Pi's defaults (`global`), what applies " +
			"(`effective`) and when cleanup last ran on each (`lastSweepAt`, `null`: never). " +
			`In no project, \`project\` is Global's too. ${RULES}`,
		parameters: obj({}),
		structuredOutputSchema: Settings,
		replay: "safe",
		execute: async (_args, _api, context) => answered(await chord((ctx) => settings(here, ctx), context)),
	});
}

function configure(here: Here) {
	return defineTool({
		name: "configure",
		description:
			"Changes your project's worktree settings, or with `global` the defaults for all of Pi: the fields you give " +
			`change, the others stay. ${RULES} A project's \`cleanup\` applies only with \`cleanupMode\` \`custom\`. Answers as config.`,
		parameters: WorktreeSettingsAsked,
		structuredOutputSchema: Settings,
		execute: async ({ global, ...change }, _api, context) => {
			if (Object.keys(change).length === 0) throw invalid("args", "git: give at least one field to change");
			return answered(
				await chord(async (ctx) => {
					await (await opened(here, "edit", ctx, global)).setSettings(change, ctx);
					return settings(here, ctx);
				}, context),
			);
		},
	});
}

async function settings(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const [own, pi] = await Promise.all([opened(here, "read", ctx), opened(here, "read", ctx, true)]);
	const project = own.settings.value;
	const global = pi.settings.value;
	const lastSweepAt = { project: own.lastSweepAt.value, global: pi.lastSweepAt.value };
	return { project, global, effective: worktreeSettings(global, project), lastSweepAt };
}

/** `global`: Pi's own, the farthest of those listed; else the one in effect where the session works. */
async function opened<T extends "read" | "use" | "edit">(
	here: Here,
	tick: T,
	ctx: Ctx<PiRoamPrincipal>,
	global = false,
) {
	const thing = global ? await pisOwn(here, ctx) : await inEffectAt(here, undefined, WorktreesKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined) throw forbidden(`git: you may not ${tick} these worktrees (${ROLE_FIX})`);
	return given;
}

async function pisOwn(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const { workspace } = here.info.value;
	const things = await ctx.get(ThingsList, { workspace, kind: WorktreesKind.name, from: "" });
	const listed = await things.list.watch(ctx);
	const farthest = listed.value.rows[0];
	await listed.stop();
	const thing = farthest === undefined ? undefined : idOf(WorktreesKind, farthest);
	return thing === undefined ? undefined : ctx.get(WorktreesKind.contract, { workspace, thing });
}
