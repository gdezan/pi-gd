import type { Context, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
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
	/** The managed worktree at `location`; `undefined` for any other folder. */
	readonly useManagedWorktree: (location: Location | undefined) => ManagedWorktree | undefined;
};

/** What other plugins add to where a new session works. */
export const StartWorkspaceHooks = gdUiPlugin.registry<readonly StartWorkspaceHook[], readonly StartWorkspaceHook[]>(
	"start-workspace-hooks",
	{ version: 1 },
);

export type SessionDeleteHook = {
	readonly id: string;
	/** Drawn in the confirmation of a session's Delete, or nothing; `state` is what `usePrepare` started it at. */
	readonly Control: ComponentType<{
		readonly session: SessionId;
		readonly state: unknown;
		readonly onChange: (state: unknown) => void;
	}>;
	/** `undefined` where the Delete has nothing to do beside the session. `afterDelete` runs once it is deleted. */
	readonly usePrepare: (session: SessionId) =>
		| {
				readonly initial: unknown;
				readonly afterDelete: (state: unknown, context: Context) => Promise<void>;
		  }
		| undefined;
};

/** What other plugins add to the Delete of a session. */
export const SessionDeleteHooks = gdUiPlugin.registry<readonly SessionDeleteHook[], readonly SessionDeleteHook[]>(
	"session-delete-hooks",
	{ version: 1 },
);
