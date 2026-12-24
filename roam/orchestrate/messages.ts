import { orchestratePlugin } from "./plugin.ts";

export const messages = orchestratePlugin.messages({
	en: {
		kindTitle: "Orchestrate",
		tickRead: "See the roles' models",
		tickUse: "Orchestrate subagents",
		tickStart: "Choose what your next session starts with",
		tickEdit: "Choose the roles' models",
		settingsNote:
			"The model each role starts with, in every session. Orchestration itself is switched on in the menu of a session's message box, which can also choose other models for that session.",
		orchestrate: "Orchestrate",
		title: "Orchestration",
		on: "Orchestration on",
		off: "Orchestration off",
		onWith: (count: number) => `Orchestration on, ${count === 1 ? "1 subagent" : `${count} subagents`} working`,
		specialist: "Specialist",
		specialistDoes: "Research and proposals",
		designer: "Designer",
		designerDoes: "Screens and flows",
		worker: "Worker",
		workerDoes: "Builds a settled plan",
		reviewer: "Reviewer",
		reviewerDoes: "Reviews the changes",
		saveDefault: "Save as default",
		reset: "Reset",
		openAgent: (name: string) => `Open ${name}`,
	},
});
