import { obj, plugin, viewer } from "@earendil-works/pi-roam/v1";

export const brokenPlugin = plugin("gdezan.broken");
export const messages = brokenPlugin.messages({ en: { kindTitle: "Broken", tickRead: "Read" } });
export const Broken = brokenPlugin.thing("broken", {
	version: 1,
	input: obj({}),
	ticks: { read: { label: messages.message("tickRead"), gives: [], atLeast: viewer } },
	seed: { name: "Broken", input: {} },
});
