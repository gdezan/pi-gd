import { resourcesPlugin } from "./plugin.ts";

export const messages = resourcesPlugin.messages({
	en: {
		kindTitle: "Machine resources",
		tickRead: "Read",
		tickUse: "Reserve",
		tickEdit: "Change limits",
	},
});
