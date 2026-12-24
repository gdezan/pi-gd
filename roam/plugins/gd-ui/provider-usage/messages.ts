import { providerUsagePlugin } from "./plugin.ts";

export const messages = providerUsagePlugin.messages({
	en: {
		kindTitle: "Provider usage",
		tickRead: "Read",
		note: "How much you have used of your model providers' limits. Point at the usage button beside Inbox, or ask an agent. The button is turned on or off in Settings → gd-ui.",
		usage: "Usage",
		usageMost: (provider: string, limit: string, used: number) =>
			`Usage. Highest: ${provider}, ${limit}, ${used}% used`,
		used: (used: number) => `${used}%`,
		limitSpoken: (limit: string, used: number) => `${limit}: ${used}% used`,
		evenPace: "Even pace",
		evenPaceTip: "The line is where even spending would be now.",
		resetsNow: "now",
		days: (days: number, hours: number) => `${days}d ${hours}h`,
		hours: (hours: number, minutes: number) => `${hours}h ${minutes}m`,
		minutes: (minutes: number) => `${minutes}m`,
		resetsIn: (time: string) => `Resets in ${time}`,
		credits: (count: number) => (count === 1 ? "1 reset credit banked" : `${count} reset credits banked`),
		creditsExpire: (credits: string, time: string) => `${credits} · expires in ${time}`,
		viewUsage: "View usage",
		checking: "Checking…",
		checkedNow: "Checked just now",
		checkedAgo: (minutes: number) => `Checked ${minutes}m ago`,
		checkAgain: "Check again",
		noProviders: "No model provider with limits in this Pi.",
	},
});
