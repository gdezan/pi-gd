// A project's folders on the page: its folders thing, the project's own folder, those its sessions work in, the copies
// found on each machine, and what each folder has checked out now.
import { idOf, type SessionId, type Static, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	useAction,
	useLinks,
	useMessages,
	useSelection,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useEffect, useEffectEvent } from "react";
import { cell, put } from "../cell.ts";
import { RecentSessions } from "../contract.ts";
import { messages } from "../messages.ts";
import { keyOf, LocationFeed, locations, useMachineList } from "../session-feeds.tsx";
import { TellManaged, useStartHooks } from "../start-hooks.tsx";
import { type Clone, type Folder, FoldersKind, type Looked } from "./contract.ts";

const STATE = ["folders", "removed", "clones"] as const;
export type LookedAt = Static<typeof Looked>;

type HeldFolders = Extract<ReturnType<typeof useThing<typeof FoldersKind, typeof STATE>>, { kind: "ready" }>["held"];
/** `add`, `remove`, `find`, `look`, `check`, `plan`, `ignored`, `clone`, `cancel`, `rerun`, `dismiss`. */
export type FolderCalls = NonNullable<HeldFolders["can"]["edit"]>;

export type ProjectFolder = Location & {
	readonly isDefault: boolean;
	/** As the list last saw it; "" for one it never saw. */
	readonly branch: string;
	readonly repository: string;
};

export type ProjectFolders = {
	readonly place: WorkspaceId;
	/** The project's name. */
	readonly name: string;
	/** The project's own folder, from its session defaults: where new sessions start. */
	readonly own: Location | undefined;
	/** The list itself. */
	readonly saved: readonly Folder[];
	/** The default, then the saved ones, then those its sessions work in. */
	readonly all: readonly ProjectFolder[];
	/** Sessions of this project, not those of its children. */
	readonly sessions: readonly SessionId[];
	/** Taken off the list, the default never among them. */
	readonly removed: readonly Location[];
	readonly clones: readonly Clone[];
	/** `undefined` until they are here, and for a person who may not change them. */
	readonly calls: FolderCalls | undefined;
	/** Draw it once: it follows where the project's sessions work. */
	readonly feeds: ReactNode;
};

/** Whether each folder sessions work in is a plugin's worktree, by `keyOf` it: no folder of the project's. */
const worktrees = cell<ReadonlyMap<string, boolean>>(new Map());

/** Follows where `session` works, and whether that is a worktree. */
function SessionFolder({ session }: { readonly session: SessionId }) {
	const at = locations.use().get(session);
	return (
		<>
			<LocationFeed session={session} />
			{at === undefined ? null : <TellManaged at={at} onKnown={(is) => put(worktrees, keyOf(at), is)} />}
		</>
	);
}

const NOTHING = [] as const;
const INFO = ["info"] as const;

/**
 * What a project's folders come from: its folders thing, read for `read`, and its own folder, the default of its
 * sessions.
 */
export function useFolderReads<const R extends readonly (typeof STATE)[number][]>(place: WorkspaceId, read: R) {
	const listed = useThings(place, { kind: FoldersKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const hold = useThing(FoldersKind, place, row === undefined ? undefined : idOf(FoldersKind, row), read);
	const nearest = useNearestDefaults(place);
	const chosen = nearest.kind === "ready" && nearest.home === place ? nearest.defaults?.location : undefined;
	return {
		/** A read is under way; none is for a project without the thing. */
		loading:
			listed.kind === "loading" || (row !== undefined && hold.kind === "loading") || nearest.kind === "loading",
		held: hold.kind === "ready" ? hold.held : undefined,
		nearest,
		own: chosen?.kind === "folder" ? chosen.location : undefined,
	};
}

/** The project's folders; `undefined` until its thing and defaults are here. */
export function useFolders(place: WorkspaceId): ProjectFolders | undefined {
	const { held, nearest, own } = useFolderReads(place, STATE);
	const info = useWorkspace(place, INFO);
	const recent = useSelection(RecentSessions, { workspace: place });
	// Its own sessions: a project inside it has folders of its own.
	const rows = recent.kind === "ready" ? recent.rows.filter(({ parent }) => parent === place) : NOTHING;
	const where = locations.use();
	const managed = worktrees.use();
	const hooked = useStartHooks().length > 0;
	// Read before the early return: a reader that leaves meanwhile must have used what it asked for.
	const name = info.kind === "ready" ? info.held.data.info.name : "";
	if (held === undefined || nearest.kind !== "ready") return undefined;

	const { folders, removed, clones } = held.data;
	const all = new Map<string, ProjectFolder>();
	const have = (at: Location, saved: Folder | undefined) => {
		const key = keyOf(at);
		if (all.has(key)) return;
		all.set(key, {
			machine: at.machine,
			folder: at.folder,
			isDefault: own !== undefined && key === keyOf(own),
			branch: saved?.branch ?? "",
			repository: saved?.repository ?? "",
		});
	};
	if (own !== undefined)
		have(
			own,
			folders.find((each) => keyOf(each) === keyOf(own)),
		);
	for (const folder of folders) have(folder, folder);
	const off = new Set(removed.map(keyOf));
	for (const { row: session } of rows) {
		const at = where.get(session);
		// With hooks, one not yet known to be no worktree is left out, so none shows for a moment.
		if (at !== undefined && !off.has(keyOf(at)) && !(hooked && managed.get(keyOf(at)) !== false)) have(at, undefined);
	}
	return {
		place,
		name,
		own,
		saved: folders,
		all: [...all.values()],
		sessions: rows.map(({ row }) => row as SessionId),
		removed: own === undefined ? removed : removed.filter((each) => keyOf(each) !== keyOf(own)),
		clones,
		calls: held.can.edit,
		feeds: rows.map(({ row: session }) => <SessionFolder key={session} session={session as SessionId} />),
	};
}

/** Whether the clone's folder can't be worked in yet: a run for the files that failed leaves it in use. */
export const pending = (clone: Clone) => clone.state !== "done" && clone.saved === null;

type Search = {
	/** What the list held when this was asked; `undefined` once it is to be asked again. */
	readonly asked: string | undefined;
	readonly looking: boolean;
	/** The last answer, kept while it is asked again. */
	readonly answer?: { readonly found: readonly Folder[]; readonly remote: boolean } | undefined;
};

const searched = cell<ReadonlyMap<string, Search>>(new Map());

/**
 * The copies of the project's repository that its folders don't include, searched on each machine the first time the
 * project is shown, once for all who ask, and again as its list or default changes or the machine comes back.
 */
export function useFound(folders: ProjectFolders | undefined): {
	readonly found: readonly Folder[];
	readonly looking: ReadonlySet<MachineId>;
	/** Whether the project has a repository to clone or to find copies of; `undefined` until it is known. */
	readonly remote: boolean | undefined;
} {
	const place = folders?.place;
	const calls = folders?.calls;
	const machines = useMachineList((place ?? "") as WorkspaceId) ?? NOTHING;
	const { overlap } = useAction(calls);
	const all = searched.use();
	const list = [
		folders?.own === undefined ? "" : keyOf(folders.own),
		...(folders?.saved ?? []).map((each) => `${keyOf(each)}\n${each.repository}`),
	].join("\n\n");
	const search = useEffectEvent((machine: MachineId) => {
		const key = `${place}\n${machine}`;
		const before = searched.now().get(key);
		if (before?.asked === list) return;
		put(searched, key, { asked: list, looking: true, answer: before?.answer });
		void overlap((ctx) => calls!.find({ machine }, ctx)).then((result) => {
			if (searched.now().get(key)?.asked !== list) return;
			// A search that failed is made again the next time.
			const done = result.kind === "done";
			const answer = done ? result.value : before?.answer;
			put(searched, key, { asked: done ? list : undefined, looking: false, answer });
		});
	});
	const forget = useEffectEvent(() => {
		for (const { id, off } of machines) {
			const key = `${place}\n${id}`;
			const before = searched.now().get(key);
			if (off && before?.asked !== undefined) put(searched, key, { ...before, asked: undefined, looking: false });
		}
	});
	const usable = machines.filter((each) => each.usable && !each.off).map((each) => each.id);
	const reachable = usable.join("\n");
	const ready = place !== undefined && calls !== undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `reachable` and `list` say when to search.
	useEffect(() => {
		if (!ready) return;
		forget();
		for (const machine of usable) search(machine);
	}, [ready, place, reachable, list]);
	const listed = new Set([...(folders?.all ?? []), ...(folders?.removed ?? [])].map(keyOf));
	for (const clone of folders?.clones ?? []) if (pending(clone)) listed.add(keyOf(clone));
	const found: Folder[] = [];
	const looking = new Set<MachineId>();
	let remote: boolean | undefined;
	for (const machine of usable) {
		const entry = all.get(`${place}\n${machine}`);
		if (entry?.answer === undefined) {
			if (entry?.looking) looking.add(machine);
			continue;
		}
		remote ||= entry.answer.remote;
		for (const each of entry.answer.found) if (!listed.has(keyOf(each))) found.push(each);
	}
	return { found, looking, remote };
}

/** What each folder had checked out when last looked at, by `keyOf` it. Only places whose machine answered. */
const looked = cell<ReadonlyMap<string, LookedAt>>(new Map());
const LOOK_MAX = 100;

/** Looks at `places` as it is first drawn and as they change. `exists: false` is a missing folder. */
export function useLook(
	folders: ProjectFolders | undefined,
	places: readonly Location[],
): ReadonlyMap<string, LookedAt> {
	const calls = folders?.calls;
	const { overlap } = useAction(calls);
	const key = places.map(keyOf).join("\n\n");
	const ready = calls !== undefined;
	const look = useEffectEvent(() => {
		if (calls === undefined || places.length === 0) return;
		const asked = places.slice(0, LOOK_MAX).map(({ machine, folder }) => ({ machine, folder }));
		void overlap((ctx) => calls.look({ places: asked }, ctx)).then((result) => {
			if (result.kind !== "done") return;
			for (const each of result.value) if (each.reached) put(looked, keyOf(each), each);
		});
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` says when the places differ.
	useEffect(() => look(), [ready, key]);
	return looked.use();
}

/**
 * Lists a folder chosen for a session when it has the project's repository, or the project has none. For the machines'
 * rows and the folder page.
 */
export function useKeep(folders: ProjectFolders | undefined): (at: Location) => void {
	const calls = folders?.calls;
	const { overlap } = useAction(calls);
	return ({ machine, folder }) => {
		if (calls !== undefined) void overlap((ctx) => calls.add({ machine, folder, ifSame: true }, ctx));
	};
}

/** Makes a session of the project in a folder and opens it; `undefined` for a person who may not make one. */
export function useNewSession(place: WorkspaceId): ((at: Location) => void) | undefined {
	const { t } = useMessages(messages);
	const held = useWorkspace(place, NOTHING);
	const make = held.kind === "ready" ? held.held.can.make : undefined;
	const links = useLinks();
	const { overlap } = useAction(make);
	if (make === undefined) return undefined;
	return ({ machine, folder }) =>
		void overlap(async (ctx) => {
			const location = { kind: "folder", location: { machine, folder } } as const;
			const made = await make.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: t("newSession"),
					input: { location, nameFromFirstMessage: true },
				},
				ctx,
			);
			links.open({ kind: "workspace", workspace: made.workspace });
		});
}
