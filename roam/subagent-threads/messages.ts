import { threadsPlugin } from "./plugin.ts";

export const messages = threadsPlugin.messages({
	en: {
		started: (name: string) => `Started ${name}`,
		starting: (name: string) => `Starting ${name}`,
		messaged: (name: string) => `Messaged ${name}`,
		messaging: (name: string) => `Messaging ${name}`,
		startedSome: "Started a subagent",
		messagedSome: "Messaged a subagent",
		startedTimes: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Started" : "started"} ${count === 1 ? "a subagent" : `${count} subagents`}`,
		messagedTimes: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Messaged" : "messaged"} ${count === 1 ? "a subagent" : `subagents ${count} times`}`,
		beginning: "Starting",
		thinking: "Thinking",
		compacting: "Making room in its context",
		using: (tool: string) => `Using ${tool}`,
		asks: (question: string) => `asks: ${question}`,
		done: "Done",
		stopped: "Stopped",
		checksAt: (time: string) => `Pi checks on it at ${time}`,
		failed: "Failed",
		fromMain: (text: string) => `Pi: ${text}`,
		from: (name: string, text: string) => `${name}: ${text}`,
		open: (name: string) => `Open ${name}`,
		more: (name: string) => `Show what ${name} said`,
		less: (name: string) => `Hide what ${name} said`,
		showMore: (count: number) => `Show ${count} more`,
		showLess: "Show less",
		nothing: "It left no message.",
		reportFailed: "The report could not be read. Open the subagent to see it.",
		anAgent: "Agent",
		someone: "Someone",
	},
});
