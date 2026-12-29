import {
	defineFacet,
	idOf,
	invalid,
	plugin,
	type SessionId,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import type { WorktreeLaunch } from "../tickets/sessions.ts";
import { CommitsKind, DEFAULT_SETTINGS, Settings, WorktreesKind } from "./contract.ts";
import { gitPlugin } from "./plugin.ts";
import { worktreesServer } from "./worktrees/server.ts";

const TicketWorktreeCreators = plugin("gdezan.tickets").registry<WorktreeLaunch, WorktreeLaunch | undefined>(
	"worktree-creator",
	{ version: 1 },
);

const Stored = gitPlugin.thingValue(CommitsKind, "chosen", {
	version: 1,
	schema: Settings,
	empty: DEFAULT_SETTINGS,
});

export default defineFacet((host, self) => {
	worktreesServer(host);
	self.contribute(TicketWorktreeCreators, async ({ project, location, branch }, ctx) => {
		const things = await ctx.get(ThingsList, { workspace: project, kind: WorktreesKind.name, from: "" });
		const { rows } = await until(things.list, () => true, ctx);
		const nearest = rows.findLast(({ hidden, available }) => available && !hidden);
		if (nearest === undefined) throw invalid("args", "git: worktrees not available in this project");
		const worktrees = await ctx.get(WorktreesKind.contract, {
			workspace: project,
			thing: idOf(WorktreesKind, nearest)!,
		});
		const held = withTicks(worktrees, "use");
		if (held === undefined) throw invalid("args", "git: cannot create worktree in this project");
		const repo = await held.branches({ location }, ctx);
		if (!repo.isGitRepo) throw invalid("args", "git: project folder is not a git repository");
		const taken = new Set([
			...repo.branches.map(({ name }) => name),
			...(await held.list({}, ctx)).map(({ record }) => record.branch),
		]);
		let free = branch;
		for (let next = 2; taken.has(free); next += 1) free = `${branch}-${next}`;
		const { worktree } = await held.create({ location, branch: free, setUp: true, startFromOrigin: false }, ctx);
		return {
			location: { machine: worktree.machine, folder: worktree.path } as Location,
			attach: async (session: SessionId, attachCtx) => {
				await held.attachSession({ worktreeId: worktree.id, session }, attachCtx);
			},
			discard: async (discardCtx) => {
				await withTicks(worktrees, "edit")?.remove({ worktreeId: worktree.id, force: true }, discardCtx);
			},
		};
	});
	thingServer(host, CommitsKind, {
		values: [Stored],
		implement: ({ thing, self: thingSelf }) => {
			const stored = Stored.at(thingSelf, thing);
			return {
				settings: () => stored.value,
				setFields: (change, ctx) => stored.update((now) => ({ ...now, ...change }), ctx),
			};
		},
	});
});
