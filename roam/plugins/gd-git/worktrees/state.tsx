// The worktrees things as the page reads them: the one in effect at a place, every project's records, and the managed
// worktree a folder is.
import {
	type Context,
	fromHome,
	idOf,
	PI_WORKSPACE,
	type SessionId,
	sessionOf,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { type LocationChoice, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	inEffectOf,
	plugin,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useRolePlaces,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { ManagedWorktree } from "../../gd-ui/contract.web.ts";
import { messages } from "../messages.ts";
import {
	DEFAULT_PROJECT_WORKTREE_OVERRIDES,
	type WorktreeRecord,
	type WorktreeSettings,
	WorktreesKind,
	worktreeSettings,
} from "./contract.ts";
import { store } from "./store.ts";

export const page = plugin("gdezan.git");

const INFO = ["info"] as const;
const SETTINGS = ["settings"] as const;
const WORKTREES = ["worktrees"] as const;
const REVISION = ["revision"] as const;
const NOTHING = [] as const;

export type HeldWorktrees = Extract<
	ReturnType<typeof useThing<typeof WorktreesKind, typeof WORKTREES>>,
	{ kind: "ready" }
>["held"];

/** The worktrees thing in effect at `workspace` (its project's own, else Pi's), with the state a caller reads. */
function useInEffect<const Read extends readonly ("settings" | "worktrees" | "revision")[]>(
	workspace: WorkspaceId | undefined,
	read: Read,
) {
	const listed = useThings(workspace ?? PI_WORKSPACE, { kind: WorktreesKind });
	const row =
		workspace !== undefined && listed.kind === "ready" ? inEffectOf(listed.rows, WorktreesKind.name) : undefined;
	const hold = useThing(WorktreesKind, workspace ?? PI_WORKSPACE, row && idOf(WorktreesKind, row), read);
	return hold.kind === "ready" ? hold.held : undefined;
}

export const useWorktreesAt = (workspace: WorkspaceId | undefined): HeldWorktrees | undefined =>
	useInEffect(workspace, WORKTREES);

/** The thing in effect at `workspace` for what may be done with it, none of its state read. */
export const useWorktreesCan = (workspace: WorkspaceId | undefined) => useInEffect(workspace, NOTHING);

export type WorktreesCan = NonNullable<ReturnType<typeof useWorktreesCan>>;

/** What applies at `workspace`: its project's choices over Global's. */
export function useWorktreeSettings(workspace: WorkspaceId): WorktreeSettings {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const root = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: WorktreesKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const hold = useThing(
		WorktreesKind,
		root ?? PI_WORKSPACE,
		root === undefined || row === undefined ? undefined : idOf(WorktreesKind, row),
		SETTINGS,
	);
	const own = useInEffect(workspace, SETTINGS);
	return worktreeSettings(
		hold.kind === "ready" ? hold.held.data.settings : DEFAULT_PROJECT_WORKTREE_OVERRIDES,
		own?.data.settings,
	);
}

/** Every project's records, by project, for what only knows a folder or a session. */
export const records = store<Readonly<Record<string, readonly WorktreeRecord[]>>>({});
/** Whether `records` has every project's. */
const recordsRead = store(false);

export type Managed = { readonly project: WorkspaceId; readonly record: WorktreeRecord };

export function findManaged(
	records: Readonly<Record<string, readonly WorktreeRecord[]>>,
	location: Location | undefined,
): Managed | undefined {
	if (location === undefined) return undefined;
	for (const [project, list] of Object.entries(records)) {
		const record = list.find(({ machine, path }) => machine === location.machine && path === location.folder);
		if (record !== undefined) return { project: project as WorkspaceId, record };
	}
	return undefined;
}

export const useRecords = records.use;

export function useManaged(location: Location | undefined): Managed | undefined {
	return findManaged(useRecords(), location);
}

/** `null` while it isn't known yet. */
export function useManagedWorktree(location: Location | undefined): ManagedWorktree | null | undefined {
	const managed = useManaged(location);
	const read = recordsRead.use();
	const record = managed?.record;
	const project = managed?.project;
	const found = useMemo(
		() =>
			record === undefined || project === undefined
				? undefined
				: { id: record.id, branch: record.branch, repoRoot: record.repoRoot, project },
		[record, project],
	);
	return found ?? (location === undefined || read ? undefined : null);
}

/** Reads every project's records into `Records`, once for the page. */
export function RecordsFeed() {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const root = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	return root === undefined ? null : <Places root={root} />;
}

function Places({ root }: { readonly root: WorkspaceId }) {
	const places = useRolePlaces(root, { containers: true });
	const all = new Set([root, ...(places.kind === "ready" ? places.rows.map(({ workspace }) => workspace) : [])]);
	const known = useRecords();
	const read = places.kind !== "loading" && [...all].every((place) => known[place] !== undefined);
	useEffect(() => {
		if (read) recordsRead.set(true);
	}, [read]);
	return [...all].map((place) => <PlaceFeed key={place} place={place} />);
}

function PlaceFeed({ place }: { readonly place: WorkspaceId }) {
	const listed = useThings(place, { kind: WorktreesKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const hold = useThing(WorktreesKind, place, row && idOf(WorktreesKind, row), WORKTREES);
	const none = listed.kind !== "loading" && (row === undefined || hold.kind !== "loading");
	const list = hold.kind === "ready" ? hold.held.data.worktrees : none ? NONE : undefined;
	useEffect(() => {
		if (list !== undefined) records.set({ ...records.now(), [place]: list });
	}, [list, place]);
	return null;
}
const NONE: readonly WorktreeRecord[] = [];

type WorktreeRead = NonNullable<WorktreesCan["can"]["read"]>;

/** Read on open, when a worktree changes or after the server refused an outdated confirmation. */
function useWorktreeRead<T>(
	workspace: WorkspaceId | undefined,
	worktreeId: string | undefined,
	request: (read: WorktreeRead, ctx: Context) => Promise<T>,
) {
	const held = useInEffect(workspace, REVISION);
	const read = held?.can.read;
	const { overlap } = useAction(held);
	const [reply, setReply] = useState<{
		workspace: WorkspaceId;
		worktreeId: string | undefined;
		value?: T;
		error?: string;
	}>();
	const [turn, setTurn] = useState(0);
	const revision = held?.data.revision;
	const load = useEffectEvent(async (signal: AbortSignal) => {
		if (read === undefined || workspace === undefined) return;
		const result = await overlap((ctx) => request(read, withAbortSignal(signal, ctx)));
		if (signal.aborted) return;
		setReply(
			result.kind === "done"
				? { workspace, worktreeId, value: result.value }
				: { workspace, worktreeId, error: result.error },
		);
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: refetch when the requested record or its revision changes.
	useEffect(() => {
		if (!read) return;
		const abort = new AbortController();
		void load(abort.signal);
		return () => abort.abort();
	}, [read, workspace, worktreeId, revision, turn]);
	const current =
		read && reply && reply.workspace === workspace && reply.worktreeId === worktreeId ? reply : undefined;
	return { value: current?.value, error: current?.error, refresh: () => setTurn((now) => now + 1) };
}

export function useListing(workspace: WorkspaceId | undefined, worktreeId?: string) {
	const { value, ...rest } = useWorktreeRead(workspace, worktreeId, (read, ctx) =>
		read.list(worktreeId === undefined ? {} : { worktreeId }, ctx),
	);
	return { infos: value, ...rest };
}

export const useWorktreeStatus = (workspace: WorkspaceId, worktreeId: string) =>
	useWorktreeRead(workspace, worktreeId, (read, ctx) => read.status({ worktreeId }, ctx));

export const useWorktreePresent = (workspace: WorkspaceId, worktreeId: string) =>
	useWorktreeRead(workspace, worktreeId, (read, ctx) => read.present({ worktreeId }, ctx)).value;

export const folderChoice = ({ machine, folder }: Location): LocationChoice => ({
	kind: "folder",
	location: { machine, folder },
});

export const worktreeChoice = ({ machine, path }: WorktreeRecord): LocationChoice =>
	folderChoice({ machine, folder: path });

/** `~`-relative on `machine`, once its home is known. */
export function useShortPath(workspace: WorkspaceId, machine: MachineId | undefined): (folder: string) => string {
	const hold = useHeld(Files, machine === undefined ? undefined : { workspace, machine }, HOME);
	const home = hold.kind === "ready" && hold.held.data.home.kind === "found" ? hold.held.data.home.home : undefined;
	return (folder) => (home === undefined ? undefined : fromHome(folder, home)) ?? folder;
}
const HOME = ["home"] as const;

/** Makes a session of `project` in a worktree and opens it; `undefined` for a person who may not. */
export function useSessionInWorktree(
	project: WorkspaceId,
): ((worktreeId: string, at: LocationChoice) => Promise<void>) | undefined {
	const { t } = useMessages(messages);
	const held = useWorkspace(project, NOTHING);
	const make = held.kind === "ready" ? held.held.can.make : undefined;
	const use = useWorktreesCan(project)?.can.use;
	const links = useLinks();
	const action = useAction(make);
	if (make === undefined || use === undefined) return undefined;
	return async (worktreeId, location) => {
		await action.overlap(async (ctx) => {
			const made = await make.makeWorkspace(
				{ kind: SessionWorkspace.name, name: t("newSession"), input: { location, nameFromFirstMessage: true } },
				ctx,
			);
			const session: SessionId = sessionOf(made.workspace);
			links.open({ kind: "workspace", workspace: session });
			await use.attachSession({ worktreeId, session }, ctx);
		});
	};
}
