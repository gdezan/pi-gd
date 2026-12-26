import type { Context, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import type { LocationChoice, LocationChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType, ReactNode } from "react";
import { gdUiPlugin } from "./plugin.ts";

export type SectionProps = {
	readonly icon: ReactNode;
	readonly lead: ReactNode;
	readonly facts?: ReactNode;
	/** At most one. Pressing it closes the card. */
	readonly action?:
		| ({ readonly label: string } & ({ readonly onPress: () => void } | { readonly href: string }))
		| undefined;
	/** Said on the closed button too, with a warning sign. */
	readonly attention?: string | undefined;
	/** What it unfolds to; none, no chevron. */
	readonly children?: ReactNode;
};

export type CardSection = {
	readonly id: string;
	readonly group: "work" | "runs";
	/**
	 * Draws one `Section`, or nothing while there is nothing to say. It stays mounted while the card is closed, where
	 * `Section` draws nothing and only tells the closed button its `attention`.
	 */
	readonly component: ComponentType<{ readonly session: SessionId; readonly Section: ComponentType<SectionProps> }>;
};

/** What other plugins add to the card of a session's header, in plugin order within a group. */
export const CardSections = gdUiPlugin.registry<readonly CardSection[], readonly CardSection[]>("card-sections", {
	version: 1,
});

/** A header button that opens a side view. On phones its hint goes on that view's row instead. */
export type ViewShortcut = {
	readonly button: string;
	readonly part: string;
	readonly hint: ComponentType<{ readonly session: SessionId }>;
};
export const ViewShortcuts = gdUiPlugin.registry<readonly ViewShortcut[], readonly ViewShortcut[]>("view-shortcuts", {
	version: 1,
});

/** The Git section's figures for the session header. A finished run can leave only some files committed. */
export type GitStatus = {
	readonly at: Location;
	readonly branch: string;
	readonly ahead: number;
	readonly behind: number;
	readonly finished: string | undefined;
};
export const HeaderGit = plugin("gdezan.gd-ui").pageSlot<GitStatus | undefined>("header-git", { initial: undefined });

export type ThinkingModeProps = {
	readonly where: MentionWhere;
	readonly value: ModelChoice;
	readonly children: (mode?: {
		readonly on: boolean;
		readonly change: (on: boolean) => Promise<boolean>;
	}) => ReactNode;
};

/** The composer's Persistent option. A contributor calls children() for a model that doesn't offer it. */
export const ThinkingMode = gdUiPlugin.registry<
	ComponentType<ThinkingModeProps>,
	ComponentType<ThinkingModeProps> | undefined
>("thinking-mode", { version: 1 });

/** Whether gd-ui's sidebar foot is active on the screen (so provider-usage does not duplicate its button in the title bar). */
export const RailFootShown = plugin("gdezan.gd-ui").pageSlot<boolean>("rail-foot-shown", { initial: false });

/** How the start screen's first send stands while a hook prepares where the session works. */
export type StartWorkspacePhase =
	| { readonly kind: "idle" }
	| { readonly kind: "creating"; readonly step: string }
	| { readonly kind: "error"; readonly message: string; readonly detail?: string };

export type BeforeSend = (args: {
	readonly location: LocationChoiceOrNull;
	readonly context: Context;
	readonly onLocationChange: (next: LocationChoice) => void;
	readonly onPhase: (phase: StartWorkspacePhase) => void;
}) => Promise<{ readonly location: LocationChoice; readonly worktreeId?: string } | undefined>;

/** A worktree a plugin made, which works as a folder of its project. */
export type ManagedWorktree = {
	readonly id: string;
	readonly branch: string;
	/** The checkout it was made from. */
	readonly repoRoot: Location["folder"];
	readonly project: WorkspaceId;
};

export type StartWorkspaceHook = {
	readonly id: string;
	/** Drawn in the start screen's line: where the new session works, and how preparing it goes. */
	readonly InlineControl: ComponentType<{
		readonly workspace: WorkspaceId;
		readonly location: LocationChoiceOrNull;
		readonly onLocationChange: (next: LocationChoice) => void;
		readonly phase: StartWorkspacePhase;
		readonly onCancel?: () => void;
		readonly onRetry?: () => void;
		readonly onWorkLocally?: () => void;
		readonly onDismissError?: () => void;
	}>;
	/** `undefined` where the send of a new session in `workspace` goes as it is. */
	readonly useBeforeSend: (workspace: WorkspaceId) => BeforeSend | undefined;
	/** The managed worktree at `location`; `undefined` for any other folder, `null` while that isn't known. */
	readonly useManagedWorktree: (location: Location | undefined) => ManagedWorktree | null | undefined;
};

/** What other plugins add to where a new session works. */
export const StartWorkspaceHooks = gdUiPlugin.registry<readonly StartWorkspaceHook[], readonly StartWorkspaceHook[]>(
	"start-workspace-hooks",
	{ version: 1 },
);

export type TreeParent = {
	/** Shown in place of the ordinary status sign, before the session's name. */
	readonly icon: ReactNode;
	/** The line below its name, such as "4 open threads". */
	readonly subtitle?: ReactNode;
	/** A child waits for the person: tints `foldedFact`. */
	readonly warm?: boolean;
	/** In place of `subtitle` while its children are folded, such as "1 needs you". */
	readonly foldedFact?: ReactNode;
	/** The row offers no Snooze. */
	readonly noSnooze?: boolean;
	/** Why the row can't be archived now, such as "4 threads still open". */
	readonly blockArchive?: string;
};

export type TreeChild = {
	readonly parent: SessionId;
	/** Its order below its parent, as listed here; the resolved ones fold into one line. */
	readonly state: "needs" | "ready" | "working" | "resolved";
	/** In place of the ordinary status sign. */
	readonly icon?: ReactNode;
	/** The line below its name, such as "2 subagents at work" or its question. */
	readonly detail?: ReactNode;
	/** Tints `detail`. */
	readonly warm?: boolean;
	/** The row offers no Snooze. */
	readonly noSnooze?: boolean;
};

export type PlaceSessionTree = {
	readonly parents: ReadonlyMap<SessionId, TreeParent>;
	readonly children: ReadonlyMap<SessionId, TreeChild>;
};

export type SessionTreeHook = {
	readonly id: string;
	/** The sessions of `place` that stand under others. Keep the answer the same object until something in it changes. */
	readonly usePlaceTree: (place: WorkspaceId) => PlaceSessionTree | undefined;
};

/** Which sessions the sidebar nests under another one of their project. */
export const SessionTreeHooks = gdUiPlugin.registry<readonly SessionTreeHook[], readonly SessionTreeHook[]>(
	"session-tree-hooks",
	{ version: 1 },
);
