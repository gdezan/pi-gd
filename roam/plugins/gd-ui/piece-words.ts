import { needOf, PIECE_NAMES, PIECES, type Piece } from "./pieces.ts";
import { AREAS, type Area, SIZES } from "./sizes.ts";

/** What each piece is, by its switch's name in Settings and what turning it on does. */
export const PIECE_WORDS: Record<Piece, readonly [name: string, does: string]> = {
	sheets: [
		"Sheets on a ground",
		"Each view is a rounded sheet on a darker ground; on a phone, one sheet under the bar.",
	],
	corners: ["Softer corners", "Rounder corners, and menus that stand off the page, in all of Pi Roam."],
	motion: [
		"Motion",
		"Steps unfold and rows slide to their place, and beside others a view you open slides in. Reduced motion still applies.",
	],
	settings: [
		"Settings in sections",
		"Settings has sections down the side, a search and a Common page. Off, it is Pi Roam's one list.",
	],
	sidebar: ["Sidebar as a list", "Projects are labels with their sessions under them."],
	home: ["Home", "The Pi mark at the top, to Home."],
	search: ["Search", "The search button at the top. Ctrl+K works either way, so a phone keeps the button."],
	account: ["You", "Your name at the bottom, to your settings. Off, it goes back to the top right."],
	inbox: ["Inbox", "The Inbox button at the bottom. A phone keeps it."],
	usage: ["Provider usage", "A button beside Inbox with how much you have used of your providers' limits."],
	newMenu: ["More to make", "A ⋯ beside New session, for a project or a thing."],
	archive: ["Archive", "What you archived, at the bottom of the sidebar."],
	things: ["Things", "The layers button, and the things it lists under each place."],
	activity: [
		"Sessions by activity",
		"In each project, what needs you first and quiet sessions folded. Each row says its machine and time.",
	],
	header: [
		"Session name on its sheet",
		"The project and session name in place of the Chat tab. On a phone one bar holds the name, the tools and the number of open views.",
	],
	changes: [
		"Changes",
		"In the session's card, the files changed with their lines, opening the diff; on its button, the lines added and removed.",
	],
	addView: ["Add a view", "The + for files, terminals and changes. On a phone these are in the list of open views."],
	box: ["One message box", "The model and the figures are inside the box, not under it."],
	machine: [
		"Machine",
		"The machine a session runs on, on the card's button at the end of the header; its card moves the session to another folder or machine. A new session takes the machine in use, named in the start screen's line with more than one machine. Off, Folders… goes too.",
	],
	context: ["Context", "A ring for how full the context is, opening its figures."],
	cost: [
		"Cost",
		"The cost beside the ring, while you point at it. A phone shows it all the time, a narrow one never.",
	],
	provider: ["Provider", "The provider's name after the model's."],
	folder: ["Folder", "The computer icon, for where the session works. The project's name in the header has it too."],
	share: ["Share", "The share icon above the box. The session's menu has it too."],
	tour: ["Show me around", "The tour's button under a new session's box."],
	favorites: ["Favorite models", "The model picker lists your starred models until you search."],
	chat: [
		"Quieter conversation",
		"Softer bubbles and outlined code, and on a computer a narrower column and smaller text.",
	],
	worked: ["Worked for…", "A finished run says how long it took; point at it or open it for what it did."],
	steps: ["Steps in place", "A run's steps unfold under its line, not in a view of their own."],
	times: ["Message times", "The time in your own messages."],
	start: ["Start of conversation", "The line above the first message."],
	cite: ["Comment on a selection", "Select text in an agent's answer to quote it in your reply."],
	menu: [
		"Compact command menu",
		"What Ctrl+K and Search open: the commands in groups, and on a computer small rows with no animation.",
	],
	recent: ["Recent sessions first", "The sessions you last worked in, at the top before you type."],
};

const offByDefault = PIECE_NAMES.filter((piece) => !PIECES[piece].on).map((piece) => `\`${piece}\``);

export const PIECES_FOR_AGENTS = `Each is true or false. By default all are on except ${offByDefault.join(", ")}; set a default to reset it. ${PIECE_NAMES.map(
	(piece) => {
		const need = needOf(piece);
		return `\`${piece}\`${need === undefined ? "" : ` (only with \`${need}\`)`}: ${PIECE_WORDS[piece][1]}`;
	},
).join(" ")}`;

/** What each text size covers, under its name in Settings. */
export const SIZE_WORDS: Record<Area, readonly [name: string, covers: string]> = {
	interface: ["Interface", "The sidebar or drawer, the headers and menus."],
	conversation: ["Conversation", "Messages and the message box."],
	code: ["Code", "Code blocks and inline code in the conversation. Inline code is never larger than its sentence."],
};

export const SIZES_FOR_AGENTS = `\`sizes\` holds the text sizes in px, each with a \`computer\` and a \`phone\` value (a screen under 48rem): ${AREAS.map(
	(area) => {
		const { computer, phone, min, max } = SIZES[area];
		return `\`${area}\` (${SIZE_WORDS[area][1]} ${min} to ${max}, default ${computer} and ${phone})`;
	},
).join("; ")}. Set a default to reset it. On an iPhone or iPad the message box's text stays at 16 px or more.`;
