import { contribute, defineFacet, plugin, Translations } from "@earendil-works/pi-roam/v1";
import { command, pageHold, thingPage } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
import { Commands } from "@earendil-works/pi-roam/v1/web/kit";
import { composerPart, SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import type { StartWorkspaceHooks as GdUiStartHooks } from "../gd-ui/contract.web.ts";
import { BranchSection, CardSections } from "./branch-section.tsx";
import { CommitButton } from "./commit-button.tsx";
import { commonFacet } from "./common.tsx";
import { CommitsKind } from "./contract.ts";
import { CommitDialog } from "./dialog.tsx";
import { CommitsInSession, OpenCommit } from "./in-session.tsx";
import { messages } from "./messages.ts";
import { CommitIcon } from "./parts.tsx";
import { gitPlugin } from "./plugin.ts";
import { CommitsSettings, SETTINGS_READ } from "./settings.tsx";
import { WorktreesKind } from "./worktrees/contract.ts";
import { DeleteWithWorktree, deleteWithWorktreeAction } from "./worktrees/delete-session.tsx";
import { shownProject, WorktreesCommandHold, worktreesAction, worktreesCommand } from "./worktrees/entries.tsx";
import { ForkRightIcon } from "./worktrees/parts.tsx";
import { WORKTREE_SETTINGS_READ, WorktreeSettingsView } from "./worktrees/settings.tsx";
import { startWorkspaceHook } from "./worktrees/start-phrase.tsx";
import { RecordsFeed } from "./worktrees/state.tsx";
import { MissingWorktree, WorktreeSection } from "./worktrees/worktree-section.tsx";
import { WorktreesDialog } from "./worktrees/worktrees-dialog.tsx";

// gd-ui's, named like `CardSections`.
const StartWorkspaceHooks: typeof GdUiStartHooks = plugin("gdezan.gd-ui").registry("start-workspace-hooks", {
	version: 1,
});
export default defineFacet((host, self) => {
	thingPage(self, CommitsKind, {
		title: messages.message("kindTitle"),
		icon: CommitIcon,
		views: [],
		configuration: true,
		settings: { component: CommitsSettings, read: SETTINGS_READ },
	});
	self.contribute(SessionParts, [{ slot: "header", part: gitPlugin.id("button"), component: CommitButton }]);
	// gd-ui's card of a session, where it is there to read this.
	self.contribute(CardSections, [
		{ id: gitPlugin.id("branch"), group: "work", component: BranchSection },
		{ id: gitPlugin.id("worktree"), group: "work", component: WorktreeSection },
	]);
	self.contribute(StartWorkspaceHooks, [startWorkspaceHook(gitPlugin.id("worktrees"))]);
	composerPart(self, { slot: "below", part: gitPlugin.id("in-session"), component: CommitsInSession });
	command(self, OpenCommit);
	pageHold(self, CommitDialog);
	commonFacet(host, self);
	thingPage(self, WorktreesKind, {
		title: messages.message("worktrees"),
		icon: ForkRightIcon,
		views: [],
		configuration: true,
		settings: { component: WorktreeSettingsView, read: WORKTREE_SETTINGS_READ },
	});
	composerPart(self, { slot: "below", part: gitPlugin.id("missing-worktree"), component: MissingWorktree });
	pageHold(self, RecordsFeed);
	pageHold(self, WorktreesDialog);
	pageHold(self, DeleteWithWorktree);
	pageHold(self, WorktreesCommandHold);
	// The command says the project's name, so it is declared anew for each.
	contribute(host, gitPlugin.id("worktree-entries"), (parts) => {
		const commandsNow = () => (shownProject.now() === "" ? [] : [worktreesCommand(shownProject.now())]);
		const commands = parts.writable(commandsNow());
		parts.open(
			async () => shownProject.watch(() => commands.set(commandsNow())),
			(stop) => stop(),
		);
		parts.contribute(CodingRailActions, [worktreesAction, deleteWithWorktreeAction]);
		parts.contribute(Commands, commands);
	});
	self.contribute(Translations, messages.translations);
});
