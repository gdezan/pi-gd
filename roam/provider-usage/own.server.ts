import { method, obj } from "@earendil-works/pi-roam/v1";
import { Usage } from "./contract.ts";
import { providerUsagePlugin } from "./plugin.ts";

/** The Pi's one reading, shared by every page and agent that holds the thing. */
export const UsageReadings = providerUsagePlugin.local("readings", {
	version: 1,
	params: {},
	members: { usage: Usage, refresh: method(obj({})) },
});
