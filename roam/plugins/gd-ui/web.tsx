import { contribute, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, LayersIcon, pageHold, Settings, thingPage } from "@earendil-works/pi-roam/v1/web";
import { TitleBarView } from "@earendil-works/pi-roam/v1/web/chrome";
import {
	CodingRailActions,
	CodingRailRows,
	type CodingRailSection,
	CodingRailSections,
	CodingScreenTitle,
	RailFootView,
	SessionStripView,
} from "@earendil-works/pi-roam/v1/web/coding";
import { Commands } from "@earendil-works/pi-roam/v1/web/kit";
import { PaneTab, PaneTabBar } from "@earendil-works/pi-roam/v1/web/layout";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { LocationCommand } from "@earendil-works/pi-roam/v1/web/sessions";
import { ThingSettingsPane, WorkspaceSettingsPane } from "@earendil-works/pi-roam/v1/web/things";
import {
	Composer,
	ComposerFooterView,
	type ComposerPart,
	ComposerParts,
	composerPart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { citationsWeb } from "./citations/web.tsx";
import { CommandMenuHold } from "./command-menu.tsx";
import "./composer.module.css";
import { ComposerFooter, ComposerHold, ComposerTray } from "./composer-row.tsx";
import { GdUiKind } from "./contract.ts";
import {
	CardSections,
	LeadHeads,
	ProjectLeadHooks,
	ProjectQuickLinks,
	StartWorkspaceHooks,
	ThinkingMode,
	ViewShortcuts,
} from "./contract.web.ts";
import { PressWatch } from "./entrance.ts";
import { ModelPickerView } from "./favorite-models/model-picker.tsx";
import { favoriteModelsWeb } from "./favorite-models/web.tsx";
import { FolderDialogs } from "./folders/dialogs.tsx";
import { FoldersCommandHold, foldersAction, foldersCommand, shownProject } from "./folders/entries.tsx";
import "./dark.module.css";
import "./ground.module.css";
import "./text.module.css";
import { FollowLayout, touchNow, watchScreen } from "./layout.ts";
import { FollowLook, lookNow, watchLook } from "./look.tsx";
import { HeldComposer, KeepComposer, OpenSessionHold, ownComposer, thinkingMode } from "./machine-in-use.tsx";
import { messages } from "./messages.ts";
import { OpeningHold } from "./opening.tsx";
import { PhoneHead } from "./phone-head.tsx";
import { type Look, shows } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";
import { ProjectIconDialog, projectRow } from "./project-icon.tsx";
import { ProjectLeadsHold } from "./project-lead.tsx";
import "./rail.module.css";
import { CloneCards } from "./folders/clone-card.tsx";
import { LeadHead } from "./project-switcher.tsx";
import { RailFoot } from "./rail-foot.tsx";
import { RailTop } from "./rail-top.tsx";
import { KeepLocationCommand, ownLocationCommand, StartLocationCommand } from "./run-on.tsx";
import { NeedYou, SessionList } from "./session-list.tsx";
import { GdUiSettings, SETTINGS_READ } from "./settings.tsx";
import { EntryPane, PlacePane, SettingsScreen } from "./settings-screen/screen.tsx";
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
	composerPart(self, { slot: "below", part: gdUiPlugin.id("composer"), component: ComposerHold });
	pageHold(self, PressWatch);
	pageHold(self, FollowLook);
	pageHold(self, FollowLayout);
	pageHold(self, CommandMenuHold);
	pageHold(self, KeepLocationCommand);
	pageHold(self, KeepComposer);
	pageHold(self, OpenSessionHold);
	pageHold(self, CloneCards);
	pageHold(self, FolderDialogs);
	pageHold(self, ProjectIconDialog);
	pageHold(self, FoldersCommandHold);
	pageHold(self, ProjectLeadsHold);
	pageHold(self, OpeningHold);
	self.contribute(Translations, messages.translations);
	host.serve(CardSections, { compose: (table) => table.flatMap(({ value }) => value) });
	host.serve(ViewShortcuts, { compose: (table) => table.flatMap(({ value }) => value) });
	host.serve(StartWorkspaceHooks, { compose: (table) => table.flatMap(({ value }) => value) });
	host.serve(ThinkingMode, { compose: (table) => table[0]?.value });
	host.serve(ProjectLeadHooks, { compose: (table) => table[0]?.value });
	host.serve(ProjectQuickLinks, { compose: (table) => table.flatMap(({ value }) => value) });
	host.serve(LeadHeads, { compose: (table) => table[0]?.value });
	favoriteModelsWeb(host, self);
	citationsWeb(host, self);

	// A part whose piece is off isn't contributed, so Pi Roam draws its own.
	contribute(host, gdUiPlugin.id("parts"), (parts) => {
		const replaced = parts.writable(replacements(lookNow()));
		const sections = parts.writable(railSections(lookNow()));
		const rows = parts.writable(lookNow().sidebar ? [projectRow] : []);
		const tray = parts.writable(trayParts(lookNow()));
		const commands = parts.writable(projectCommands());
		const leadHead = parts.writable(touchNow() ? LeadHead : undefined);
		parts.open(
			async () => {
				const follow = () => {
					replaced.set(replacements(lookNow()));
					sections.set(railSections(lookNow()));
					rows.set(lookNow().sidebar ? [projectRow] : []);
					tray.set(trayParts(lookNow()));
					commands.set(projectCommands());
				};
				const stops = [
					watchLook(follow),
					watchScreen(() => leadHead.set(touchNow() ? LeadHead : undefined)),
					ownLocationCommand.watch(follow),
					ownComposer.watch(follow),
					thinkingMode.watch(follow),
					shownProject.watch(follow),
				];
				return () => {
					for (const stop of stops) stop();
				};
			},
			(stop) => stop(),
		);
		parts.contribute(Components, replaced);
		parts.contribute(CodingRailSections, sections);
		parts.contribute(CodingRailRows, rows);
		parts.contribute(ComposerParts, tray);
		parts.contribute(CodingRailActions, [foldersAction]);
		parts.contribute(Commands, commands);
		parts.contribute(LeadHeads, leadHead);
	});
});

const replacements = (look: Look) => [
	...(look.settings
		? [
				componentOf(Settings, SettingsScreen, { replaces: true }),
				componentOf(WorkspaceSettingsPane, PlacePane, { replaces: true }),
				componentOf(ThingSettingsPane, EntryPane, { replaces: true }),
			]
		: []),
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
				componentOf(SessionStripView, PhoneHead, { replaces: true }),
			]
		: []),
	...(look.box ? [componentOf(ComposerFooterView, ComposerFooter, { replaces: true })] : []),
	...composerReplacements(look),
];

function composerReplacements(look: Look) {
	const machine = shows(look, "machine") && ownLocationCommand.now() !== undefined;
	const mode = thinkingMode.now() !== undefined;
	return [
		...(machine ? [componentOf(LocationCommand, StartLocationCommand, { replaces: true })] : []),
		...(ownComposer.now() !== undefined && (machine || mode || look.box)
			? [componentOf(Composer, HeldComposer, { replaces: true })]
			: []),
		...(look.favorites || mode ? [componentOf(ModelPicker, ModelPickerView, { replaces: true })] : []),
	];
}

const trayParts = (look: Look): readonly ComposerPart[] =>
	look.box ? [{ slot: "controls", part: gdUiPlugin.id("tray"), component: ComposerTray }] : [];

// The command says the project's name, so it is declared anew for each.
const projectCommands = () => {
	const project = shownProject.now();
	return project === undefined ? [] : [foldersCommand(project)];
};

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
