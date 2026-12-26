import { useSyncExternalStore } from "react";

/** A value of the page's that the facet reads and follows too, outside React. */
export function store<T>(initial: T) {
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
		watch,
		use: () => useSyncExternalStore(watch, now),
		set: (next: T) => {
			if (value === next) return;
			value = next;
			for (const changed of [...watchers]) changed();
		},
	};
}
