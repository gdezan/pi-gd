import { defineFacet, idOf, PI_WORKSPACE, plugin, Translations } from "@earendil-works/pi-roam/v1";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import {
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
import type { ThinkingMode as Registry, ThinkingModeProps } from "../gd-ui/contract.web.ts";
import { ASTRA, ConversationMode, keyOf, Mode, matches, messages, supported } from "./contract.ts";

const ThinkingMode: typeof Registry = plugin("gdezan.gd-ui").registry("thinking-mode", { version: 1 });
const OpenAI = builtInKindOf("openai")!;
const INFO = ["info"] as const;
const CHOSEN = ["chosen"] as const;
const NEXT = ["next"] as const;
export default defineFacet((_host, self) => {
	thingPage(self, Mode, { title: messages.message("title"), icon: SmartToyIcon, views: [], configuration: true });
	self.contribute(Translations, messages.translations);
	self.contribute(ThinkingMode, Picker);
});
function Picker(props: ThinkingModeProps) {
	if (props.value.model !== ASTRA) return props.children();
	return props.where.session && props.where.conversation ? <InSession {...props} /> : <Start {...props} />;
}
function useSignedIn({ where, value }: ThinkingModeProps) {
	const listed = useThings(where.workspace, { kind: OpenAI });
	const row = listed.kind === "ready" ? listed.rows.find((r) => r.thing === value.provider) : undefined;
	const login = useThing(OpenAI, where.workspace, row && idOf(OpenAI, row), INFO);
	return login.kind === "ready" && supported(login.held.data.info);
}
function InSession(props: ThinkingModeProps) {
	const { where, value, children } = props;
	const signedIn = useSignedIn(props);
	const hold = useHeld(
		ConversationMode,
		signedIn ? { session: where.session!, conversation: where.conversation! } : undefined,
		CHOSEN,
	);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const chosen = held?.data.chosen;
	const edit = held?.can.configure;
	const { run, error } = useAction(held);
	if (!edit) return children();
	const change = async (on: boolean) => (await run((ctx) => edit.change({ on }, ctx))).kind === "done";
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
	const signedIn = useSignedIn(props);
	const me = useMe();
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const rows = useThings(PI_WORKSPACE, { kind: Mode, from: "here" });
	const row = rows.kind === "ready" ? rows.rows[0] : undefined;
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const hold = useThing(Mode, at ?? PI_WORKSPACE, signedIn && at && row ? idOf(Mode, row) : undefined, NEXT);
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
