import { citationsPlugin } from "./plugin.ts";

// Only a namespace for the tool. The conversation already stores sent citations.
export const SentKind = citationsPlugin.thing("sent", { version: 1, ticks: {} });
