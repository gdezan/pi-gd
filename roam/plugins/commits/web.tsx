import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, pageHold, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart, SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { CommitButton } from "./commit-button.tsx";
import { commonFacet } from "./common.tsx";
import { CommitsKind } from "./contract.ts";
import { CommitDialog } from "./dialog.tsx";
import { CommitsInSession, OpenCommit } from "./in-session.tsx";
import { messages } from "./messages.ts";
import { CommitIcon } from "./parts.tsx";
import { commitsPlugin } from "./plugin.ts";
import { CommitsSettings, SETTINGS_READ } from "./settings.tsx";

export default defineFacet((host, self) => {
	thingPage(self, CommitsKind, {
		title: messages.message("kindTitle"),
		icon: CommitIcon,
		views: [],
		configuration: true,
		settings: { component: CommitsSettings, read: SETTINGS_READ },
	});
	self.contribute(SessionParts, [{ slot: "header", part: commitsPlugin.id("button"), component: CommitButton }]);
	composerPart(self, { slot: "below", part: commitsPlugin.id("in-session"), component: CommitsInSession });
	command(self, OpenCommit);
	pageHold(self, CommitDialog);
	commonFacet(host, self);
	self.contribute(Translations, messages.translations);
});
