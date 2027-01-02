import { defineFacet, idOf, PI_WORKSPACE, plugin, Translations } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ErrorLine,
	SmartToyIcon,
	thingPage,
	useAction,
	useHeld,
	useMe,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ThinkingMode as Registry, ThinkingModeProps } from "../gd-ui/contract.web.ts";
import { CardSections, CodexSection } from "./card-section.tsx";
import { imageCard, soundCard, videoCard } from "./cards.tsx";
import {
	ASTRA,
	CodexKind,
	CodexToolsKind,
	ConversationCodex,
	codex,
	keyOf,
	MEDIA_TOOLS,
	matches,
	messages,
	supported,
} from "./contract.ts";
import { CodexSettings, READ, useOpenAI } from "./settings.tsx";

const ThinkingMode: typeof Registry = plugin("gdezan.gd-ui").registry("thinking-mode", { version: 1 });

const INFO = ["info"] as const;
const CHOSEN = ["config"] as const;
const NEXT = ["next"] as const;
export default defineFacet((_host, self) => {
	thingPage(self, CodexKind, {
		title: messages.message("title"),
		icon: SmartToyIcon,
		views: [],
		configuration: true,
		settings: { component: CodexSettings, read: READ },
	});
	switchesPage(self, CodexToolsKind, {
		makeRow: CheckRow,
		title: messages.message("tools"),
		icon: SmartToyIcon,
		switches: MEDIA_TOOLS,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("hidden"),
		labels: {
			codex_image: { label: messages.message("image"), line: messages.message("imageLine") },
			codex_sound: { label: messages.message("sound"), line: messages.message("soundLine") },
			codex_video: { label: messages.message("video"), line: messages.message("videoLine") },
		},
	});
	self.contribute(CardSections, [{ id: codex.id("controls"), group: "work", component: CodexSection }]);
	toolCard(self, "codex_image", imageCard);
	toolCard(self, "codex_sound", soundCard);
	toolCard(self, "codex_video", videoCard);
	self.contribute(Translations, messages.translations);
	self.contribute(ThinkingMode, Picker);
});
function Picker(props: ThinkingModeProps) {
	if (props.value.model !== ASTRA) return props.children();
	return props.where.session && props.where.conversation ? <InSession {...props} /> : <Start {...props} />;
}
function InSession(props: ThinkingModeProps) {
	const { where, value, children } = props;
	const signedIn = supported(useOpenAI(props.where.workspace, value.provider));
	const hold = useHeld(
		ConversationCodex,
		signedIn ? { session: where.session!, conversation: where.conversation! } : undefined,
		CHOSEN,
	);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const chosen = held?.data.config.persistent;
	const edit = held?.can.configure;
	const { run, error } = useAction(held);
	if (!edit) return children();
	const change = async (on: boolean) => (await run((ctx) => edit.change({ persistent: on }, ctx))).kind === "done";
	return (
		<>
			{children({ on: matches(chosen, value), change })}
			{error ? <ErrorLine text={error} /> : null}
		</>
	);
}
function Start(props: ThinkingModeProps) {
	const {
		where: { workspace },
		value,
		children,
	} = props;
	const signedIn = supported(useOpenAI(props.where.workspace, value.provider));
	const me = useMe();
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const rows = useThings(PI_WORKSPACE, { kind: CodexKind, from: "here" });
	const row = rows.kind === "ready" ? rows.rows[0] : undefined;
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const hold = useThing(CodexKind, at ?? PI_WORKSPACE, signedIn && at && row ? idOf(CodexKind, row) : undefined, NEXT);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const next = held?.data.next;
	const start = held?.can.start;
	const { run, error } = useAction(held);
	if (!next || !start || me?.kind !== "person") return children();
	const change = async (on: boolean) =>
		(await run((ctx) => start.pending({ workspace, choice: on ? value : null }, ctx))).kind === "done";
	return (
		<>
			{children({ on: matches(next[keyOf(me.person, workspace)], value), change })}
			{error ? <ErrorLine text={error} /> : null}
		</>
	);
}
