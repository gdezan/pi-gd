/** The command menu's groups in their order, each with its commands in theirs. */
const GROUPS = {
	menuMake: ["pi.coding.new-session", "pi.coding.new-project", "pi.terminals.new", "pi.coding.new-thing"],
	menuSession: [
		"pi.transcript.stop",
		"pi.sessions.rename",
		"pi.providers.change-model",
		"pi.providers.thinking-level",
		"pi.sessions.change-location",
		"pi.sessions.make-default",
		"pi.coding.pin-session",
		"pi.coding.unpin-session",
		"pi.sessions.move",
		"pi.things.share",
		"pi.things.copy-link",
		"pi.things.invite-link",
		"gdezan.text-generator.regenerate-name",
		"pi.transcript.compact",
		"pi.sessions.archive",
		"pi.sessions.delete",
	],
	menuOpen: [
		"pi.sessions.switch",
		"pi.search.messages",
		"pi.files.browse",
		"pi.terminals.open",
		"pi.coding.open-inbox",
		"pi.chrome.home",
		"pi.chrome.switch-app",
		"pi.sessions.restore",
		"pi.coding.restore-project",
	],
	menuView: [
		"pi.coding.show-sidebar",
		"pi.coding.hide-sidebar",
		"pi.coding.close-side-panel",
		"pi.layout.",
		"pi.transcript.detail",
		"pi.coding.show-content",
		"pi.coding.show-all-things",
		"pi.coding.hide-things",
		"pi.chrome.text-bigger",
		"pi.chrome.text-smaller",
		"pi.chrome.text-reset",
		"pi.chrome.theme",
	],
	menuMore: [],
	menuSettings: [
		"pi.chrome.me",
		"pi.sessions.default-",
		"pi.chrome.language",
		"pi.chrome.plugins",
		"pi.chrome.apply-plugins",
		"pi.commands.log-keys",
		"pi.chrome.restart-server",
		"pi.chrome.sign-out",
	],
} as const;

export type MenuGroup = keyof typeof GROUPS;

const PLACES = Object.entries(GROUPS).flatMap(([group, ids]) => ids.map((id) => ({ group: group as MenuGroup, id })));

/** Where a command stands: its group and its place in all of them. One no group names is under More, in its own order. */
function placeOf(command: string): { readonly group: MenuGroup; readonly at: number } {
	const at = PLACES.findIndex(({ id }) => (/[.-]$/.test(id) ? command.startsWith(id) : command === id));
	const place = PLACES[at];
	return place === undefined ? { group: "menuMore", at: PLACES.length } : { group: place.group, at };
}

/** `commands` in the menu's groups, the empty ones left out. */
export function grouped<C extends { readonly id: string }>(
	commands: readonly C[],
): readonly { readonly group: MenuGroup; readonly commands: readonly C[] }[] {
	const placed = commands.map((command) => ({ command, ...placeOf(command.id) })).sort((a, b) => a.at - b.at);
	return (Object.keys(GROUPS) as MenuGroup[]).flatMap((group) => {
		const own = placed.filter((each) => each.group === group).map(({ command }) => command);
		return own.length === 0 ? [] : [{ group, commands: own }];
	});
}
