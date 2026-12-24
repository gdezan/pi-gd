import { useSyncExternalStore } from "react";

/** One value of the page's, outside React, that components follow. */
export type Cell<T> = {
	readonly now: () => T;
	readonly set: (next: T) => void;
	readonly use: () => T;
	/** Calls `changed` at each change, until the answer is called. */
	readonly watch: (changed: () => void) => () => void;
};

export function cell<T>(initial: T): Cell<T> {
	let value = initial;
	const watchers = new Set<() => void>();
	const now = () => value;
	const watch = (changed: () => void) => {
		watchers.add(changed);
		return () => {
			watchers.delete(changed);
		};
	};
	return {
		now,
		set: (next) => {
			if (Object.is(next, value)) return;
			value = next;
			for (const changed of [...watchers]) changed();
		},
		use: () => useSyncExternalStore(watch, now),
		watch,
	};
}

/** `cell` of a map with `key` as `value`; without `value`, with no `key`. */
export function put<K, V>(at: Cell<ReadonlyMap<K, V>>, key: K, value: V | undefined): void {
	if (Object.is(at.now().get(key), value)) return;
	const next = new Map(at.now());
	if (value === undefined) next.delete(key);
	else next.set(key, value);
	at.set(next);
}
