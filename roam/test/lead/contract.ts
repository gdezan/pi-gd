import { obj, plugin, viewer } from "@earendil-works/pi-roam/v1";

export const leadPlugin = plugin("gdezan.lead");
export const messages = leadPlugin.messages({ en: { kindTitle: "Lead", page: "Page", tickRead: "Read" } });
export const Lead = leadPlugin.thing("lead", {
	version: 1,
	input: obj({}),
	ticks: { read: { label: messages.message("tickRead"), gives: [], atLeast: viewer } },
	seed: { name: "Lead", input: {} },
});
