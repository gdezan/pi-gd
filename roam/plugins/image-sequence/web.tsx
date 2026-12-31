import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { AnswerFoot, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ImagesFoot } from "./answer.tsx";
import { SequenceCard } from "./card.tsx";
import { LIST_TOOL, SHOW_TOOL } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	toolCard(self, SHOW_TOOL, {
		describe: () => ({ kind: "tool", verb: messages.message("showed") }),
		running: () => ({ kind: "tool", verb: messages.message("showing") }),
		summary: (count, place) => ({ message: messages.message("showedTimes", count, place), count }),
		standalone: true,
		item: SequenceCard,
	});
	toolCard(self, LIST_TOOL, {
		describe: () => ({ kind: "tool", verb: messages.message("listed") }),
		running: () => ({ kind: "tool", verb: messages.message("listing") }),
		summary: (count, place) => ({ message: messages.message("listedTimes", count, place), count }),
	});
	self.contribute(Components, [componentOf(AnswerFoot, ImagesFoot, { replaces: true })]);
	self.contribute(Translations, messages.translations);
});
