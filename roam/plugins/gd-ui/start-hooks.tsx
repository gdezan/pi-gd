// What other plugins add to where a new session works (`StartWorkspaceHooks`): how a start screen's first send stands
// with them, and which folders are worktrees they made.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useLayoutEffect } from "react";
import { cell } from "./cell.ts";
import {
	type ManagedWorktree,
	type StartWorkspaceHook,
	StartWorkspaceHooks,
	type StartWorkspacePhase,
} from "./contract.web.ts";

export type StartRun = { readonly phase: StartWorkspacePhase; readonly cancel: () => void };

/** The first send of each place's start screen, while a hook has something to show of it. */
export const startRuns = cell<ReadonlyMap<WorkspaceId, StartRun>>(new Map());

const NONE: readonly StartWorkspaceHook[] = [];

export const useStartHooks = () => useRegistry(StartWorkspaceHooks) ?? NONE;

type Answer = ManagedWorktree | null | undefined;
type ManagedAtProps = {
	readonly at: Location;
	/** `undefined`: no plugin's worktree; `null`: not known yet. */
	readonly children: (managed: Answer) => ReactNode;
};

/** Draws `children` with the managed worktree at `at`, as the hooks say. */
export function ManagedAt(props: ManagedAtProps) {
	return <Ask {...props} hooks={useStartHooks()} known={undefined} />;
}

type AskProps = ManagedAtProps & { readonly hooks: readonly StartWorkspaceHook[]; readonly known: Answer };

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
}: ManagedAtProps & {
	readonly hook: StartWorkspaceHook;
	readonly rest: readonly StartWorkspaceHook[];
	readonly known: Answer;
}) {
	const found = hook.useManagedWorktree(props.at);
	if (found) return props.children(found);
	return <Ask {...props} hooks={rest} known={found === null ? null : known} />;
}

/** Calls `onKnown` with whether `at` is a managed worktree, once that is known and as it changes. */
export function TellManaged({ at, onKnown }: { readonly at: Location; readonly onKnown: (managed: boolean) => void }) {
	return (
		<ManagedAt at={at}>
			{(managed) => (managed === null ? null : <Tell is={!!managed} onKnown={onKnown} />)}
		</ManagedAt>
	);
}

function Tell({ is, onKnown }: { readonly is: boolean; readonly onKnown: (managed: boolean) => void }) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: told when the answer changes.
	useLayoutEffect(() => onKnown(is), [is]);
	return null;
}
