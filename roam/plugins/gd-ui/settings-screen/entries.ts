// What Settings lists at a place: its things as entries, by category, with what is set above apart.
import {
	compareNames,
	idOf,
	type KindName,
	type ManagedRow,
	type PathRow,
	type ThingId,
	ThingKindsView,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	overrideStateOf,
	useHeld,
	useLocate,
	useManagedThings,
	useNames,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { type Category, categoryOf } from "./categories.ts";

export type Entry = {
	readonly row: ManagedRow;
	readonly title: string;
	/** The kind's title, where another entry has the same title. */
	readonly aside: string | undefined;
	readonly category: Category;
	readonly words: string;
	/** One of an override kind that lives here and doesn't apply. */
	readonly idle: boolean;
};

export type Place = {
	readonly workspace: WorkspaceId;
	/** `undefined` while the place loads. */
	readonly name: string | undefined;
	readonly global: boolean | undefined;
	readonly session: boolean;
	/** From Global down to here. */
	readonly path: readonly PathRow[];
};

const INFO = ["info"] as const;
const KINDS = ["kinds"] as const;
const NONE: readonly ManagedRow[] = [];
const NO_MAKES: readonly KindName[] = [];
const NO_ACTIONS = { move: false, hide: false };

export function useNeedsSignIn(workspace: WorkspaceId, entry: Entry): boolean {
	const hold = useHeld(ModelProvider.contract, { workspace, thing: idOf(ModelProvider, entry.row)! }, INFO);
	return hold.kind === "ready" && hold.held.data.info.status === "signInAgain";
}

export function usePlace(workspace: WorkspaceId): Place {
	const names = useNames();
	const held = useWorkspace(workspace, INFO);
	const info = held.kind === "ready" ? held.held.data.info : undefined;
	const located = useLocate({ kind: "workspace", workspace });
	const path = located.kind === "ready" ? located.path : undefined;
	const present = info?.present === true ? info : undefined;
	const name = present && names.place(present.kind, present.name);
	const global = present && present.parent === null;
	const session = present?.kind === "pi.sessions.session";
	return useMemo(
		() => ({ workspace, name, global, session, path: path ?? [] }),
		[workspace, name, global, session, path],
	);
}

export type Entries = {
	/** `undefined` while the listing loads. */
	readonly here: readonly Entry[] | undefined;
	/** Those from above; in Global, every entry. */
	readonly above: readonly Entry[] | undefined;
	/** Things from above turned off here. */
	readonly hidden: readonly ManagedRow[];
	readonly error: string | undefined;
};

export function useEntries(place: Place, omitKinds?: ReadonlySet<KindName>): Entries {
	const names = useNames();
	const managed = useManagedThings(place.workspace);
	const kindsHold = useHeld(ThingKindsView, {}, KINDS);
	const kinds = kindsHold.kind === "ready" ? kindsHold.held.data.kinds : undefined;
	const rows = managed.kind === "ready" ? managed.rows : undefined;
	const global = place.global;
	const listed = useMemo(() => {
		if (rows === undefined || kinds === undefined || global === undefined)
			return { here: undefined, above: undefined, hidden: NONE };
		const wanted = omitKinds === undefined ? rows : rows.filter((row) => !omitKinds.has(row.kind));
		const shown = wanted.filter((row) => row.from === null || !row.hidden);
		const kept = new Set<ThingId>();
		const idle = new Set<ThingId>();
		for (const kind of new Set(shown.filter((row) => kinds[row.kind]?.override).map((row) => row.kind))) {
			const { inEffect, mine } = overrideStateOf(wanted, kind, NO_MAKES, NO_ACTIONS);
			if (inEffect) kept.add(inEffect.thing);
			if (mine && mine !== inEffect) {
				kept.add(mine.thing);
				idle.add(mine.thing);
			}
		}
		const applying = shown.filter((row) => !kinds[row.kind]?.override || kept.has(row.thing));
		const titled = applying.map((row) => ({ row, title: names.thing(row.kind, row.name) }));
		const taken = new Map<string, number>();
		for (const { title } of titled) {
			const key = title.toLocaleLowerCase();
			taken.set(key, (taken.get(key) ?? 0) + 1);
		}
		const entries = titled
			.map(({ row, title }): Entry => {
				const [category, words = ""] = categoryOf(row.kind, row.implements);
				const kind = names.kind(row.kind);
				const shared = (taken.get(title.toLocaleLowerCase()) ?? 0) > 1 && kind !== title;
				return { row, title, aside: shared ? kind : undefined, category, words, idle: idle.has(row.thing) };
			})
			.sort((a, b) => compareNames({ ...a.row, name: a.title }, { ...b.row, name: b.title }));
		return {
			here: global ? [] : entries.filter((entry) => entry.row.from === null),
			above: global ? entries : entries.filter((entry) => entry.row.from !== null),
			hidden: wanted.filter((row) => row.from !== null && row.hidden),
		};
	}, [rows, kinds, global, omitKinds, names]);
	const error = managed.kind === "failed" ? managed.error : kindsHold.kind === "failed" ? kindsHold.error : undefined;
	return { ...listed, error };
}
