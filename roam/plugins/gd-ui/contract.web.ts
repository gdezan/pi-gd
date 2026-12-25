import type { SessionId } from "@earendil-works/pi-roam/v1";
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
