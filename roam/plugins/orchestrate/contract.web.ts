import type { Command } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentType } from "react";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { orchestratePlugin } from "./plugin.ts";

export type ModeHost = {
	readonly button: ComponentType<ComposerButtonProps>;
	readonly panel: ComponentType<ComposerButtonProps>;
};

/**
 * Another plugin's mode button and menu, which Orchestrate draws in the place of its own. They take no parts of the
 * message box themselves: a phone counts a part there also when it draws nothing, and would offer an empty ⋯.
 */
export const OrchestrateModeHost = orchestratePlugin.registry<ModeHost, ModeHost | undefined>("mode-host", {
	version: 2,
});

/** Opens the menu, whichever plugin draws it. */
export const OpenOrchestration: Command = {
	id: orchestratePlugin.id("open"),
	title: messages.message("orchestrate"),
	icon: OrchestrateIcon,
};

export { useOpenByCommand } from "./open-by-command.ts";
export { OrchestrateIcon };
/** With each role's name and what it does. */
export { messages as orchestrateMessages };
