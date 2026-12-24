// The questions an agent asks and the answers a person gives, as one Pi Roam request.
import { arr, bool, described, invalid, obj, opt, participant, type Static, str } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { questionsPlugin } from "./plugin.ts";

export const ASK_TOOL = "ask_user_question";

export const CONTEXT_MAX = 4_000;
const TEXT_MAX = 4_000;
const DAY = 86_400_000;

const Option = obj({
	label: described(str({ min: 1, max: 200 }), "A short name for the choice, different from the question's others."),
	description: opt(described(str({ max: 600 }), "What choosing it means, and its trade-off, in one line.")),
	preview: opt(
		described(
			str({ max: 8_000 }),
			"What the choice looks like, as plain monospace text: a layout or architecture in ASCII, a mockup, a code " +
				"snippet, a config. Keep lines under 70 characters. Put code in a fence with its language to color it.",
		),
	),
	recommended: opt(described(bool(), "Marks the choice you recommend.")),
});
export type Option = Static<typeof Option>;

const Question = obj({
	question: described(str({ min: 1, max: 2_000 }), "The whole question, clear without anything written after it."),
	header: opt(described(str({ min: 1, max: 60 }), "Its topic in one to three words, shown above it.")),
	options: opt(described(arr(Option, { min: 2, max: 6 }), "Two to six choices. Leave out for a written answer only.")),
	multiSelect: opt(described(bool(), "Lets the person choose more than one.")),
});
export type Question = Static<typeof Question>;

export const Questions = arr(Question, { min: 1, max: 8 });
export const Asked = obj({ questions: Questions });
export type Asked = Static<typeof Asked>;

/** What the person chose and wrote for one question. */
const Reply = obj({ selected: arr(str({ min: 1, max: 200 }), { max: 6 }), text: opt(str({ min: 1, max: TEXT_MAX })) });
export type Reply = Static<typeof Reply>;

/** One reply per question, in order; or, with `inChat`, none: the person sent a message instead. */
export const Answered = obj({ replies: arr(Reply, { max: 8 }), inChat: opt(bool()) });
export type Answered = Static<typeof Answered>;

export const QuestionRequest = questionsPlugin.request("ask", {
	version: 1,
	input: Asked,
	answer: Answered,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	// The call that asked waits for the answer itself.
	notice: false,
	lasts: 30 * DAY,
	title: messages.message("requestTitle"),
	describe: ({ questions }) =>
		questions.length === 1
			? questions[0]!.question
			: `${questions.length} questions: ${questions.map(({ header, question }) => header ?? question).join(", ")}`,
	validateAnswer: ({ questions }, { replies, inChat }) => {
		if (inChat === true ? replies.length > 0 : replies.length !== questions.length)
			throw invalid("args", "questions: expected one reply per question");
		for (const [at, { selected, text }] of replies.entries()) {
			if (selected.length === 0 && text === undefined) throw invalid("args", "questions: a question has no answer");
			const { options = [], multiSelect } = questions[at]!;
			if (selected.length > (multiSelect === true ? options.length : 1) || new Set(selected).size < selected.length)
				throw invalid("args", "questions: too many choices");
			if (selected.some((label) => !options.some((option) => option.label === label)))
				throw invalid("args", "questions: no such choice");
		}
	},
});

/** Why `asked` can't be shown as it is, beyond its schema; `undefined`: it can. */
export function refusal({ questions }: Asked): string | undefined {
	for (const { question, options = [] } of questions)
		if (new Set(options.map(({ label }) => label)).size < options.length)
			return `Two options of "${question}" have the same label. Give each its own.`;
	return undefined;
}
