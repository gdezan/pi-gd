import { plugin } from "@earendil-works/pi-roam/v1/web";
import { questionsPlugin } from "./plugin.ts";

/**
 * The request types whose form stands above the message box while a conversation waits for it, by their names. Such a form
 * fills the panel it stands in. The transcript's own card says nothing meanwhile (`ShownInDock`).
 */
export const DockedRequests = questionsPlugin.registry<string, ReadonlySet<string>>("docked-requests", { version: 1 });

/** Whether a card above a message box asks request `part` now, so the transcript's need not. */
export const ShownInDock = plugin("gdezan.questions").pageSlot<boolean>("docked", { initial: false });
