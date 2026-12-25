import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, HowToVoteIcon, requestForm } from "@earendil-works/pi-roam/v1/web";
import { type CardArgs, composerPart, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ASK_TOOL, QuestionRequest } from "./contract.ts";
import { DockedRequests } from "./contract.web.ts";
import { AnswerQuestion, QuestionDock } from "./dock.tsx";
import { messages } from "./messages.ts";
import { questionsPlugin } from "./plugin.ts";
import { QuestionForm } from "./question-form.tsx";

export default defineFacet((host, self) => {
	host.serve(DockedRequests, { compose: (table) => new Set(table.map(({ value }) => value)) });
	self.contribute(DockedRequests, QuestionRequest.name);
	requestForm(self, QuestionRequest, QuestionForm, {
		icon: HowToVoteIcon,
		title: messages.message("requestTitle"),
		keepDraft: true,
	});
	composerPart(self, { slot: "below", part: questionsPlugin.id("dock"), component: QuestionDock });
	toolCard(self, ASK_TOOL, {
		describe: ({ args }) => ({ kind: "tool", verb: messages.message("cardAsked", countOf(args)) }),
		running: ({ args }) => ({ kind: "tool", verb: messages.message("cardAsking", countOf(args)) }),
		summary: (count, place) => ({ message: messages.message("cardAskedTimes", count, place), count }),
	});
	command(self, AnswerQuestion);
	self.contribute(Translations, messages.translations);
});

/** How many questions a call asks; the arguments are the model's. */
const countOf = (args: CardArgs) =>
	args.kind === "object" && Array.isArray(args.value.questions) ? args.value.questions.length : 1;
