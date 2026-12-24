import { questionsPlugin } from "./plugin.ts";

const questions = (count: number) => (count === 1 ? "a question" : `${count} questions`);

export const messages = questionsPlugin.messages({
	en: {
		requestTitle: "Question",
		needsYou: "Needs you",
		waiting: (count: number) => `${count === 1 ? "1 question" : `${count} questions`} waiting`,
		later: "Later",
		show: "Show",
		dismiss: "Dismiss",
		dismissHint: "Close every question without an answer",
		dismissed: "Questions dismissed",
		previous: "Previous question",
		next: "Next question",
		position: (at: number, of: number) => `${at} of ${of}`,
		recommended: "Recommended",
		chooseSeveral: "Choose one or more",
		somethingElse: "Something else…",
		ownWords: "Your own words",
		yourAnswer: "Your answer…",
		send: "Send",
		sendAnswers: "Send answers",
		continue: "Next",
		failed: "Your answer was not sent. Try again.",
		sent: "Answer sent",
		answer: "Answer",
		inChat: "Answered in the chat instead",
		answeredBy: (name: string) => `Answered by ${name}`,
		declined: "Dismissed",
		expired: "Not answered in time",
		closed: "Withdrawn",
		preview: (option: string) => `Preview of ${option}`,
		command: "Answer the agent's question",
		cardAsked: (count: number) => `Asked ${questions(count)}`,
		cardAsking: (count: number) => `Asking ${questions(count)}`,
		cardAskedTimes: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Asked" : "asked"} you ${count === 1 ? "for a decision" : `for ${count} decisions`}`,
	},
});
