import { needOf, PIECE_NAMES, type Piece } from "./pieces.ts";

/** What each piece is, by its switch's name in Settings and what turning it on does. */
export const PIECE_WORDS: Record<Piece, readonly [name: string, does: string]> = {
	sheets: ["Sheets on a ground", "Each view is a rounded sheet on a darker ground."],
	corners: ["Softer corners", "Rounder corners, and menus that stand off the page, in all of Pi Roam."],
	motion: ["Motion", "Views you open slide in, and steps unfold. Reduced motion still applies."],
	sidebar: ["Sidebar as a list", "Projects are labels with their sessions under them."],
	home: ["Home", "The Pi mark at the top, to Home."],
	search: ["Search", "The search button at the top. Ctrl+K works either way."],
	account: ["You", "Your name at the bottom, to your settings. Off, it goes back to the top right."],
	inbox: ["Inbox", "The Inbox button at the bottom."],
	usage: ["Provider usage", "A button beside Inbox with how much you have used of your providers' limits."],
	newMenu: ["More to make", "A ⋯ beside New session, for a project or a thing."],
	archive: ["Archive", "What you archived, at the bottom of the sidebar."],
	things: ["Things", "The layers button, and the things it lists under each place."],
	activity: [
		"Sessions by activity",
		"In each project, what needs you first and quiet sessions folded. Each row says its machine and time.",
	],
	header: ["Session name on its sheet", "The project and session name in place of the Chat tab."],
	changes: ["Changes", "Lines added and removed, opening the diff."],
	addView: ["Add a view", "The + for files, terminals and changes."],
	box: ["One message box", "The model and the figures are inside the box, not under it."],
	machine: [
		"Machine",
		"The machine a session runs on, beside the model. Press it to choose another. Shown with more than one machine.",
	],
	context: ["Context", "A ring for how full the context is, opening its figures."],
	cost: ["Cost", "The cost beside the ring, while you point at it."],
	provider: ["Provider", "The provider's name after the model's."],
	folder: ["Folder", "The computer icon, for where the session works. The project's name in the header has it too."],
	share: ["Share", "The share icon above the box. The session's menu has it too."],
	tour: ["Show me around", "The tour's button under a new session's box."],
	favorites: ["Favorite models", "The model picker lists your starred models until you search."],
	chat: ["Quieter conversation", "A narrower column, smaller text, softer bubbles and outlined code."],
	worked: ["Worked for…", "A finished run says how long it took; point at it for what it did."],
	steps: ["Steps in place", "A run's steps unfold under its line, not in a view of their own."],
	times: ["Message times", "The time in your own messages."],
	start: ["Start of conversation", "The line above the first message."],
	cite: ["Comment on a selection", "Select text in an agent's answer to quote it in your reply."],
	menu: ["Compact command menu", "What Ctrl+K opens: small rows, the commands in groups, and no animation."],
	recent: ["Recent sessions first", "The sessions you last worked in, at the top before you type."],
};

export const PIECES_FOR_AGENTS = `Each is true or false. ${PIECE_NAMES.map((piece) => {
	const need = needOf(piece);
	return `\`${piece}\`${need === undefined ? "" : ` (only with \`${need}\`)`}: ${PIECE_WORDS[piece][1]}`;
}).join(" ")}`;
