import {
	contribute,
	type FacetHost,
	type FacetSelf,
	type PiRoamPrincipal,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { ChatBubbleIcon } from "@earendil-works/pi-roam/v1/web";
import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { CitationChip, Preview } from "./chip.tsx";
import { CitationMention } from "./citation.ts";
import { messages } from "./messages.ts";
import { citationsPlugin } from "./plugin.ts";
import { SelectionAction } from "./selection.tsx";

export function citationsWeb(host: FacetHost<PiRoamPrincipal>, self: FacetSelf) {
	contribute(host, citationsPlugin.id("texts"), (part) => part.contribute(Translations, messages.translations));
	mentionType(self, CitationMention, {
		title: messages.message("title"),
		icon: ChatBubbleIcon,
		chip: CitationChip,
		look: { shows: () => true, component: Preview },
		dragText: ({ quote, comment }) => `${quote.replace(/^/gm, "> ")}\n\n${comment}`.trimEnd(),
	});
	composerPart(self, { slot: "below", part: citationsPlugin.id("selection"), component: SelectionAction });
}
