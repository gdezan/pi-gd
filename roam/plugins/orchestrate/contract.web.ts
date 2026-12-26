import type { Command } from "@earendil-works/pi-roam/v1/web";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { orchestratePlugin } from "./plugin.ts";

/**
 * A plugin that draws the message box's mode button and menu itself contributes `true`; Orchestrate then draws neither.
 */
export const OrchestrateModeHost = orchestratePlugin.registry<true, boolean>("mode-host", { version: 1 });

/** Opens the menu, whichever plugin draws it. */
export const OpenOrchestration: Command = {
	id: orchestratePlugin.id("open"),
	title: messages.message("orchestrate"),
	icon: OrchestrateIcon,
};

export { OrchestrateIcon };
/** With each role's name and what it does. */
export { messages as orchestrateMessages };
