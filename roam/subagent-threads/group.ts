// How many lines one script's subagents take, as T3 Code limits them (INLINE_AGENT_LIMIT in its
// MessagesTimeline.logic.ts): the working ones first, then the others, and "Show more" for the rest. One that failed or
// waits for a person always shows. Each line is a row of Pi Roam's own, so they agree through this store.
import { useLayoutEffect, useSyncExternalStore } from "react";
import type { Line } from "./contract.ts";

const LIMIT = 3;

type Member = { readonly at: number; readonly state: Line["state"] };
type Group = { readonly members: Map<string, Member>; open: boolean; seen: Shown };
type Shown = { readonly hidden: ReadonlySet<string>; readonly last: string | undefined; readonly open: boolean };

const ALONE: Shown = { hidden: new Set(), last: undefined, open: false };
const groups = new Map<string, Group>();
const watchers = new Set<() => void>();

const watch = (changed: () => void) => {
	watchers.add(changed);
	return () => {
		watchers.delete(changed);
	};
};

function tell(group: Group): void {
	group.seen = shownOf(group);
	for (const changed of watchers) changed();
}

function shownOf({ members, open }: Group): Shown {
	const all = [...members].sort(([, a], [, b]) => a.at - b.at);
	const quiet = all.filter(([, { state }]) => state !== "failed" && state !== "asks");
	const ranked = [
		...quiet.filter(([, { state }]) => state === "working"),
		...quiet.filter(([, { state }]) => state !== "working"),
	];
	const rest = ranked.slice(LIMIT).map(([call]) => call);
	if (rest.length === 0) return ALONE;
	const hidden = new Set(open ? [] : rest);
	return { hidden, last: all.findLast(([call]) => !hidden.has(call))?.[0], open };
}

/** Whether `call`, a script's, has its line shown, and the "Show more" it carries as the last one shown. */
export function useGroup(call: string | undefined, state: Line["state"]) {
	const at = call?.lastIndexOf("/") ?? -1;
	const key = at < 0 ? "" : call!.slice(0, at);
	const place = at < 0 ? 0 : Number.parseInt(call!.slice(at + 2), 10) || 0;
	useLayoutEffect(() => {
		if (key === "") return;
		const group = groups.get(key) ?? { members: new Map(), open: false, seen: ALONE };
		groups.set(key, group);
		group.members.set(call!, { at: place, state });
		tell(group);
		return () => {
			group.members.delete(call!);
			if (group.members.size === 0) groups.delete(key);
			tell(group);
		};
	}, [key, call, place, state]);
	const shown = useSyncExternalStore(watch, () => groups.get(key)?.seen ?? ALONE);
	const group = groups.get(key);
	return {
		hidden: call !== undefined && shown.hidden.has(call),
		more:
			group === undefined || shown.last !== call
				? undefined
				: {
						open: shown.open,
						count: shown.open ? 0 : shown.hidden.size,
						turn: () => {
							group.open = !group.open;
							tell(group);
						},
					},
	};
}
