// The agents' tools of the worktrees thing in effect where their session works.
import { arr, type Ctx, forbidden, obj, opt, type PiRoamPrincipal, withTicks } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	type KindToolsDeclaration,
	ROLE_FIX,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ProjectWorktreeOverrides, WorktreeInfo, WorktreesKind } from "./contract.ts";

type Here = SessionObjects["here"];

export const worktreesTools: KindToolsDeclaration = {
	description: "Git worktrees: the worktrees Pi made for the project your session is in, and their settings.",
	tools: ({ here }) => [list(here), config(here)],
};

function list(here: Here) {
	return defineTool({
		name: "list",
		description:
			"Lists the managed worktrees as they are now: each one's folder, branch, sessions, uncommitted changes and pull request. " +
			"With `machine`, only those on that machine.",
		parameters: obj({ machine: opt(MachineId) }),
		structuredOutputSchema: obj({ worktrees: arr(WorktreeInfo) }),
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => ({ worktrees: await (await read(here, ctx)).list(args, ctx) }), context)),
	});
}

function config(here: Here) {
	return defineTool({
		name: "config",
		description:
			"Reads the worktree settings in effect for your project: `defaultMode` (where a new session works; `null`: as Global says) " +
			"and the cleanup rules (`cleanupMode` `inherit`: Global's; `off`: none; `custom`: `cleanup`).",
		parameters: obj({}),
		structuredOutputSchema: ProjectWorktreeOverrides,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await read(here, ctx)).settings.value, context)),
	});
}

async function read(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, WorktreesKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, "read");
	if (given === undefined) throw forbidden(`git: you may not read its worktrees (${ROLE_FIX})`);
	return given;
}
