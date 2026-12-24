import { PIECE_WORDS } from "./piece-words.ts";
import type { Piece } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";

const name = Object.fromEntries(Object.entries(PIECE_WORDS).map(([piece, [words]]) => [`${piece}Name`, words])) as {
	[P in Piece as `${P}Name`]: string;
};
const line = Object.fromEntries(Object.entries(PIECE_WORDS).map(([piece, [, words]]) => [`${piece}Line`, words])) as {
	[P in Piece as `${P}Line`]: string;
};

export const messages = gdUiPlugin.messages({
	en: {
		...name,
		...line,
		kindTitle: "gd-ui",
		tickRead: "Read",
		tickEdit: "Edit",
		note: "How Coding looks, piece by piece. A piece you turn off goes back to Pi Roam's own.",
		lookGroup: "Look",
		sidebarGroup: "Sidebar",
		headerGroup: "Session header",
		boxGroup: "Message box",
		chatGroup: "Conversation",
		menuGroup: "Command menu",
		menuPlaceholder: "Search sessions and commands…",
		menuSearch: "Search",
		menuNothing: "Nothing found",
		menuSearching: "Searching…",
		menuRecent: "Recent sessions",
		menuMake: "New",
		menuSession: "This session",
		menuOpen: "Go to",
		menuView: "View",
		menuSettings: "Settings",
		menuMore: "More",
		newSession: "New session",
		workedFor: "Worked for",
		where: "Where it works",
		branch: "Branch",
		sessionActions: "Session actions",
		rename: "Rename…",
		share: "Share…",
		archiveIt: "Archive…",
		home: "Home",
		collapse: "Collapse sidebar",
		expand: "Expand sidebar",
		settings: "Settings",
		account: (name: string) => `${name}, your settings`,
		showContent: "Show content",
		showAllThings: "Show all things",
		hideThings: "Hide things",
		changes: "Changes",
		changesLines: (added: number, removed: number) => `Changes: ${added} lines added, ${removed} removed`,
		views: "Views",
		newView: "New",
		close: (name: string) => `Close ${name}`,
		closeTab: "Close",
		closeOthers: "Close others",
		closeRight: "Close to the right",
		closeAll: "Close all",
	},
});
