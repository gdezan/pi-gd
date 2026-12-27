import type { Context, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import type { LocationChoice, LocationChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { plugin, type Target } from "@earendil-works/pi-roam/v1/web";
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

/** The page that leads a project, such as its Chief's, as the project's heading and its sessions' headers show it. */
export type ProjectLead = {
	readonly target: Target;
	readonly icon: ReactNode;
	/** What the lead itself is called, such as "Chief". */
	readonly name: string;
	/** What the heading says to a screen reader, such as "Chief in pi-gd: 1 needs you". */
	readonly label: string;
	/** Its page is open. */
	readonly selected: boolean;
	/** How many things there wait for the person. */
	readonly waiting: number;
	/** Something there works, which a phone's folded heading tells. */
	readonly working: boolean;
	/** Sessions that never have a row, nor count anywhere. */
	readonly hidden: ReadonlySet<SessionId>;
	/** Sessions shown as branches under the heading, each with its activity on hover. */
	readonly threads: ReadonlyMap<SessionId, ReactNode>;
	/** Opens the box for a quick note, which the phone's button does. */
	readonly openNote: () => void;
	/** What `openNote` does, in the menu of a phone's heading, such as "Tell Chief…". */
	readonly noteTitle: string;
	/**
	 * On a phone, what stands under the heading in place of `threads`: the way to the lead's page and its work. It is
	 * drawn while the project is unfolded, also in the closed list. An element with `data-gd-slides`, a name of its own in
	 * the list, moves with the list's rows. One with `data-gd-waits` is among the `waiting`: "2 need you" scrolls to it
	 * and presses it, or the first button or link in it. Without `Outline`, only the ordinary sessions show.
	 */
	readonly Outline: ComponentType<LeadOutlineProps> | undefined;
};

export type LeadOutlineProps = {
	readonly project: WorkspaceId;
	/** The badge of the machine a session runs on: a button, or nothing where all of the project's run on one. */
	readonly Machine: ComponentType<{ readonly session: SessionId }>;
	/** What a session of the project asks, else what it said last, on one line; `children` while neither is known. */
	readonly Words: ComponentType<{ readonly session: SessionId; readonly children: ReactNode }>;
	/** How long ago a session of the project last did something. */
	readonly Time: ComponentType<{ readonly session: SessionId }>;
};

export type ProjectLeadHook = {
	/**
	 * `undefined` where the project has none, `null` while that isn't known: until then none of its sessions show. Keep
	 * the answer the same object until something in it changes.
	 */
	readonly useLead: (project: WorkspaceId) => ProjectLead | null | undefined;
};

export type LeadHeadProps = { readonly project: WorkspaceId; readonly children: ReactNode };

type LeadHeadView = ComponentType<LeadHeadProps> | undefined;

/**
 * The head of a lead's page for a finger, with `children` at its end. On a phone it is the window's own bar. There is
 * none while gd-ui shows a mouse's layout: the page then draws its own.
 */
export const LeadHeads = gdUiPlugin.registry<LeadHeadView, LeadHeadView>("lead-head", { version: 1 });

/** Without one, projects look and work as they do without a lead. */
export const ProjectLeadHooks = gdUiPlugin.registry<ProjectLeadHook, ProjectLeadHook | undefined>("project-lead", {
	version: 1,
});
