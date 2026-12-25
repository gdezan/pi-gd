import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BoltIcon, command, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart, entryRenderer, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { DockedRequests } from "../questions/contract.web.ts";
import { ApprovalForm } from "./approval-form.tsx";
import { recordCard } from "./card.tsx";
import { AntigravityKind, ApprovalRequest, RECORD_TOOL, StartedFresh } from "./contract.ts";
import { FreshMarker, FreshSession, StartFresh } from "./fresh.tsx";
import { messages } from "./messages.ts";
import { antigravityPlugin } from "./plugin.ts";
import { AntigravityMake, AntigravitySettings, AntigravityStatus, SETTINGS_READ } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, AntigravityKind, {
		title: messages.message("title"),
		icon: BoltIcon,
		views: [],
		configuration: true,
		make: { component: AntigravityMake },
		settings: { component: AntigravitySettings, read: SETTINGS_READ },
		status: { component: AntigravityStatus, read: ["cli", "stopped"] },
	});
	requestForm(self, ApprovalRequest, ApprovalForm, {
		icon: BoltIcon,
		title: messages.message("requestTitle"),
	});
	self.contribute(DockedRequests, ApprovalRequest.name);
	toolCard(self, RECORD_TOOL, recordCard);
	command(self, StartFresh);
	composerPart(self, { slot: "below", part: antigravityPlugin.id("fresh"), component: FreshSession });
	entryRenderer(self, StartedFresh, FreshMarker);
	self.contribute(Translations, messages.translations);
});
