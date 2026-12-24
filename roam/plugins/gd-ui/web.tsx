import { contribute, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, LayersIcon, pageHold, thingPage } from "@earendil-works/pi-roam/v1/web";
import { TitleBarView } from "@earendil-works/pi-roam/v1/web/chrome";
import {
	type CodingRailSection,
	CodingRailSections,
	CodingScreenTitle,
	RailFootView,
} from "@earendil-works/pi-roam/v1/web/coding";
import { PaneTab, PaneTabBar } from "@earendil-works/pi-roam/v1/web/layout";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { ComposerFooterView, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { citationsWeb } from "./citations/web.tsx";
import { CommandMenuHold } from "./command-menu.tsx";
import "./composer.module.css";
import { ComposerFooter, ComposerTray } from "./composer-row.tsx";
import { GdUiKind } from "./contract.ts";
import { PressWatch } from "./entrance.ts";
import { ModelPickerView } from "./favorite-models/model-picker.tsx";
import { favoriteModelsWeb } from "./favorite-models/web.tsx";
import "./ground.module.css";
import { FollowLook, lookNow, watchLook } from "./look.tsx";
import { messages } from "./messages.ts";
import type { Look } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";
import { providerUsageWeb } from "./provider-usage/web.tsx";
import "./rail.module.css";
import { RailFoot } from "./rail-foot.tsx";
import { RailTop } from "./rail-top.tsx";
import { NeedYou, SessionList } from "./session-list.tsx";
import { GdUiSettings, SETTINGS_READ } from "./settings.tsx";
import { ScreenTitle, TitleBar } from "./title-bar.tsx";
import "./transcript.module.css";
import { ViewTab, ViewTabs } from "./view-tabs.tsx";

export default defineFacet((host, self) => {
	thingPage(self, GdUiKind, {
		title: messages.message("kindTitle"),
		icon: LayersIcon,
		views: [],
		configuration: true,
		settings: { component: GdUiSettings, read: SETTINGS_READ },
	});
	composerPart(self, { slot: "controls", part: gdUiPlugin.id("tray"), component: ComposerTray });
	pageHold(self, PressWatch);
	pageHold(self, FollowLook);
	pageHold(self, CommandMenuHold);
	self.contribute(Translations, messages.translations);
	favoriteModelsWeb(host, self);
	providerUsageWeb(host, self);
	citationsWeb(host, self);

	// A part whose piece is off isn't contributed, so Pi Roam draws its own.
	contribute(host, gdUiPlugin.id("parts"), (parts) => {
		const replaced = parts.writable(replacements(lookNow()));
		const sections = parts.writable(railSections(lookNow()));
		parts.open(
			async () =>
				watchLook(() => {
					replaced.set(replacements(lookNow()));
					sections.set(railSections(lookNow()));
				}),
			(stop) => stop(),
		);
		parts.contribute(Components, replaced);
		parts.contribute(CodingRailSections, sections);
	});
});

const replacements = (look: Look) => [
	...(look.sidebar
		? [
				componentOf(TitleBarView, TitleBar, { replaces: true }),
				componentOf(RailFootView, RailFoot, { replaces: true }),
			]
		: []),
	...(look.header
		? [
				componentOf(CodingScreenTitle, ScreenTitle, { replaces: true }),
				componentOf(PaneTabBar, ViewTabs, { replaces: true }),
				componentOf(PaneTab, ViewTab, { replaces: true }),
			]
		: []),
	...(look.box ? [componentOf(ComposerFooterView, ComposerFooter, { replaces: true })] : []),
	...(look.favorites ? [componentOf(ModelPicker, ModelPickerView, { replaces: true })] : []),
];

const railSections = (look: Look): readonly CodingRailSection[] =>
	look.sidebar
		? [
				{ slot: "header", part: gdUiPlugin.id("top"), order: 0, component: RailTop },
				// In place of Pi Roam's own Pinned (10) and the tree of its Places (50), whose Archive stays.
				...(look.activity
					? ([
							{ slot: "body", part: gdUiPlugin.id("need-you"), order: 5, component: NeedYou },
							{ slot: "body", part: gdUiPlugin.id("sessions"), order: 49, component: SessionList },
						] as const)
					: []),
			]
		: [];
