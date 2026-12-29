// Launching a normal Pi session directly from a ticket: project main folder by default, optional git worktree via
// the `worktree-creator` server registry (contributed by gdezan.git when installed).
import {
	isChordError,
	reportError,
	type SessionId,
	sessionOf,
	sleep,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type Ticket, ticketKey } from "./contract.ts";
import { ticketsPlugin } from "./plugin.ts";
import { type Call, projectOf, refused, type TrackerSide } from "./store.ts";

const NAME_MAX = 200;

export type WorktreeLaunch = (
	args: { readonly project: WorkspaceId; readonly location: Location; readonly branch: string },
	ctx: Call,
) => Promise<{
	readonly location: Location;
	readonly attach: (session: SessionId, ctx: Call) => Promise<void>;
	/** Removes the worktree again, for a launch that failed. */
	readonly discard: (ctx: Call) => Promise<void>;
}>;

/** Optional seam for git plugins (such as `gdezan.git`) to create and attach a worktree when starting a ticket session. */
export const WorktreeCreators = ticketsPlugin.registry<WorktreeLaunch, WorktreeLaunch | undefined>("worktree-creator", {
	version: 1,
});

function slugOf(key: string, title: string): string {
	const base = `${key}-${title}`
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48);
	return `ticket/${base || "work"}`;
}

/** Creates a normal session for `ticket` in the project's main folder or a new git worktree. */
export async function launchTicketSession(
	side: TrackerSide,
	ticket: Ticket,
	prefix: string | undefined,
	useWorktree: boolean,
	createWorktree: WorktreeLaunch | undefined,
	ctx: Call,
): Promise<SessionId> {
	const key = ticketKey(ticket.number, prefix);
	const by =
		ctx.principal?.kind === "person"
			? ({ kind: "person", person: ctx.principal.person } as const)
			: ({ kind: "plugin", plugin: ticketsPlugin.name } as const);

	return side.host.root(async (root) => {
		const project = await projectOf(side, root);
		const defaults = await nearestDefaults(project, root);
		let location: Location | undefined =
			defaults.location?.kind === "folder" ? defaults.location.location : undefined;
		let worktree: Awaited<ReturnType<WorktreeLaunch>> | undefined;

		if (useWorktree) {
			if (location === undefined) throw refused("project has no folder configured", "errorNoLocation");
			if (createWorktree === undefined) throw refused("git worktrees plugin is unavailable", "errorNoWorktrees");
			worktree = await createWorktree({ project, location, branch: slugOf(key, ticket.title) }, root);
			location = worktree.location;
		}

		const name = `${key} ${ticket.title}`.slice(0, NAME_MAX);
		let session: SessionId | undefined;
		try {
			const { workspace } = await makeWorkspace(
				await root.get(Things, {}),
				SessionWorkspace,
				{
					workspace: project,
					name,
					input: {
						shared: true,
						...(defaults.model === null ? {} : { model: defaults.model }),
						...(location === undefined ? {} : { location: { kind: "folder", location } as const }),
					},
					by,
				},
				root,
			);
			session = sessionOf(workspace);
			await worktree?.attach(session, root);
			return session;
		} catch (error) {
			// The launch failure is what the caller needs; a failed removal leaves a worktree the Git plugin still lists.
			// The host refuses to archive a session still being made and has nothing to wait on, so ask again for 10 s.
			for (let tries = 1; session !== undefined; tries++)
				try {
					const above = withTicks(await root.get(Workspace, { workspace: project }), "move")!;
					await above.archiveWorkspace({ workspace: session, archived: true }, root);
					break;
				} catch (refusal) {
					const message = isChordError(refusal, "invalid")
						? (refusal.details as { message?: { key?: string } } | undefined)?.message
						: undefined;
					if (message?.key !== "stillMaking" || tries === 100) {
						reportError(`tickets: archiving session ${session} of a failed launch`, refusal, root);
						break;
					}
					await sleep(100, root).catch(() => {});
				}
			await worktree?.discard(root).catch(() => {});
			throw error;
		}
	}, ctx);
}
