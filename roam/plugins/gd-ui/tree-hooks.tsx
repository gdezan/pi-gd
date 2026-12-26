// What other plugins say of the sessions of a place that belong under another one (`SessionTreeHooks`), and the order
// they stand in there.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useMemo } from "react";
import { type PlaceSessionTree, type SessionTreeHook, SessionTreeHooks, type TreeChild } from "./contract.web.ts";
import type { Session } from "./session-row.tsx";

const NONE: readonly SessionTreeHook[] = [];
const NO_TREE: PlaceSessionTree = { parents: new Map(), children: new Map() };

type PlaceTreeProps = { readonly place: WorkspaceId; readonly children: (tree: PlaceSessionTree) => ReactNode };

/** Draws `children` with what every hook says of `place`; of two that name the same session, the first one counts. */
export function PlaceTree(props: PlaceTreeProps) {
	return <Ask {...props} hooks={useRegistry(SessionTreeHooks) ?? NONE} known={NO_TREE} />;
}

type AskProps = PlaceTreeProps & { readonly hooks: readonly SessionTreeHook[]; readonly known: PlaceSessionTree };

/** One component for each hook: a hook comes and goes without changing the order of the others' React hooks. */
function Ask({ hooks, known, ...props }: AskProps) {
	const [hook, ...rest] = hooks;
	return hook === undefined ? (
		props.children(known)
	) : (
		<Asked {...props} hook={hook} key={hook.id} known={known} rest={rest} />
	);
}

function Asked({
	hook,
	rest,
	known,
	...props
}: PlaceTreeProps & {
	readonly hook: SessionTreeHook;
	readonly rest: readonly SessionTreeHook[];
	readonly known: PlaceSessionTree;
}) {
	const found = hook.usePlaceTree(props.place);
	const tree = useMemo(
		() =>
			found === undefined
				? known
				: {
						parents: new Map([...found.parents, ...known.parents]),
						children: new Map([...found.children, ...known.children]),
					},
		[found, known],
	);
	return <Ask {...props} hooks={rest} known={tree} />;
}

const STATE_RANK: Record<TreeChild["state"], number> = { needs: 0, ready: 1, working: 2, resolved: 3 };

/** The sessions under one parent: those in sight, and those its last line folds away. */
export type Kin = {
	readonly live: readonly Session[];
	readonly resolved: readonly Session[];
	readonly snoozed: readonly Session[];
};

type Parts = {
	readonly busy: readonly Session[];
	readonly quiet: readonly Session[];
	readonly snoozed: readonly Session[];
};

/**
 * `parts` with each child taken out and under its parent, one level deep: a child whose parent isn't drawn here, or is
 * itself a child, stays an ordinary row. Parents come first, the one whose child needs most before the others; one with
 * open children is never quiet.
 */
export function withTree({ busy, quiet, snoozed }: Parts, { parents, children }: PlaceSessionTree) {
	const all = [...busy, ...quiet, ...snoozed];
	const drawn = new Set<string>(all.map(({ id }) => id));
	const childOf = ({ id }: { readonly id: string }) => {
		const child = children.get(id as SessionId);
		return child !== undefined && drawn.has(child.parent) ? child : undefined;
	};
	const nested = (session: Session) => {
		const child = childOf(session);
		return child !== undefined && childOf({ id: child.parent }) === undefined ? child : undefined;
	};
	const kin = new Map<string, Kin>();
	const best = new Map<string, number>();
	for (const [parent, own] of Map.groupBy(
		all.flatMap((session) => {
			const child = nested(session);
			return child === undefined ? [] : [{ session, child }];
		}),
		({ child }) => child.parent,
	)) {
		const sorted = own.toSorted((a, b) => STATE_RANK[a.child.state] - STATE_RANK[b.child.state]);
		const put = { live: [] as Session[], resolved: [] as Session[], snoozed: [] as Session[] };
		for (const { session, child } of sorted) {
			const asleep = session.standing === "snoozed" && child.noSnooze !== true;
			put[child.state === "resolved" ? "resolved" : asleep ? "snoozed" : "live"].push(session);
		}
		kin.set(parent, put);
		if (put.live.length > 0) best.set(parent, STATE_RANK[children.get(put.live[0]!.id as SessionId)!.state]);
	}
	const isTop = (session: Session) => nested(session) === undefined;
	const leads = (session: Session) => {
		const parent = parents.get(session.id as SessionId);
		if (parent === undefined && !kin.has(session.id)) return false;
		if (session.standing === "snoozed") return parent?.noSnooze === true;
		return session.standing !== "quiet" || best.has(session.id);
	};
	const rank = ({ id }: Session) => best.get(id) ?? STATE_RANK.resolved;
	const rest = (session: Session) => isTop(session) && !leads(session);
	return {
		kin,
		busy: [
			...all.filter((session) => isTop(session) && leads(session)).sort((a, b) => rank(a) - rank(b)),
			...busy.filter(rest),
		],
		quiet: quiet.filter(rest),
		snoozed: snoozed.filter(rest),
	};
}
