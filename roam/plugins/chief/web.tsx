import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, plugin, thingPage } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
	SessionParts,
	sidePart,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import type { ViewShortcuts as GdUiViewShortcuts } from "../gd-ui/contract.web.ts";
import { OrchestrateModeHost } from "../orchestrate/contract.web.ts";
import { AddToQueue, BoardButton, BoardCommands, BoardHint, BoardSide, OpenChiefBoard } from "./board.tsx";
import { ChiefButton, ChiefPanel, OpenChief } from "./composer.tsx";
import { ALL_WELL, ChiefKind } from "./contract.ts";
import { ChiefCheckpoint, ChiefDigest, ChiefDispatch, ChiefSwitched } from "./entry.ts";
import { ChiefIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { OpenChiefOverview, OverviewButton, OverviewCommands, OverviewHint, OverviewSide } from "./overview.tsx";
import { BoardPane, OverviewPane } from "./page-state.ts";
import { chiefPlugin } from "./plugin.ts";
import { ChiefSettings, SETTINGS_READ } from "./settings.tsx";
import { ChildBreadcrumb, chiefTreeHook, SessionTreeHooks } from "./sidebar.tsx";
import {
	ChiefCheckpointRenderer,
	ChiefDigestRenderer,
	ChiefDispatchRenderer,
	ChiefSwitchedRenderer,
	Well,
} from "./transcript.tsx";

/** gd-ui's, by its name, as `SessionTreeHooks` is. */
const ViewShortcuts: typeof GdUiViewShortcuts = plugin("gdezan.gd-ui").registry("view-shortcuts", { version: 1 });

export default defineFacet((_host, self) => {
	self.contribute(OrchestrateModeHost, true);
	thingPage(self, ChiefKind, {
		title: messages.message("kindTitle"),
		icon: ChiefIcon,
		views: [],
		configuration: true,
		settings: { component: ChiefSettings, read: SETTINGS_READ },
	});
	composerPart(self, { slot: "controls", part: chiefPlugin.id("button"), component: ChiefButton });
	composerPart(self, { slot: "below", part: chiefPlugin.id("panel"), component: ChiefPanel });
	self.contribute(SessionParts, [
		{ slot: "header", part: chiefPlugin.id("back"), component: ChildBreadcrumb },
		{ slot: "header", part: chiefPlugin.id("overview-button"), component: OverviewButton },
		{ slot: "header", part: chiefPlugin.id("board-button"), component: BoardButton },
		sidePart({
			token: OverviewPane,
			title: messages.message("chiefOverview"),
			icon: ChiefIcon,
			component: OverviewSide,
			commands: OverviewCommands,
		}),
		sidePart({
			token: BoardPane,
			title: messages.message("board"),
			icon: ChiefIcon,
			component: BoardSide,
			commands: BoardCommands,
		}),
	]);
	self.contribute(SessionTreeHooks, [chiefTreeHook]);
	self.contribute(ViewShortcuts, [
		{ button: chiefPlugin.id("overview-button"), part: OverviewPane.part, hint: OverviewHint },
		{ button: chiefPlugin.id("board-button"), part: BoardPane.part, hint: BoardHint },
	]);
	entryRenderer(self, ChiefSwitched, ChiefSwitchedRenderer);
	entryRenderer(self, ChiefDispatch, ChiefDispatchRenderer);
	entryRenderer(self, ChiefDigest, ChiefDigestRenderer);
	entryRenderer(self, ChiefCheckpoint, ChiefCheckpointRenderer);
	// A row of its own, never shown: it tells the page that the turn before it ended well.
	toolCard(self, ALL_WELL, { standalone: true, item: Well });
	// Orchestrate declares its own command, which opens Chief's menu too (composer.tsx).
	command(self, OpenChief);
	command(self, OpenChiefOverview);
	command(self, OpenChiefBoard);
	command(self, AddToQueue);
	self.contribute(Translations, messages.translations);
});
