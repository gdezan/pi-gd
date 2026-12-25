// The person's way to a fresh Antigravity session: a command, offered where the conversation has one.
import { Marker } from "@earendil-works/elanor-react";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	BoltIcon,
	type Command,
	ErrorLine,
	type Held,
	useAction,
	useCommand,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { SessionAntigravity } from "./contract.ts";
import { messages } from "./messages.ts";
import { antigravityPlugin } from "./plugin.ts";

export const StartFresh: Command = {
	id: antigravityPlugin.id("start-fresh"),
	title: messages.message("startFresh"),
	icon: BoltIcon,
};

type Conversations = Held<typeof SessionAntigravity, readonly ["conversations"]>;

/** Draws nothing: the message box is where a page knows its conversation. */
export function FreshSession({ where: { session, conversation } }: ComposerButtonProps) {
	const hold = useHeld(SessionAntigravity, session && { session }, ["conversations"]);
	if (hold.kind !== "ready" || conversation === undefined || hold.held.can.send === undefined) return null;
	const own = hold.held.data.conversations[conversation];
	return own === undefined || own.id === "" || own.running ? null : (
		<Offered conversation={conversation} held={hold.held} />
	);
}

function Offered({ held, conversation }: { readonly held: Conversations; readonly conversation: ConversationKey }) {
	const action = useAction(held);
	useCommand(StartFresh, () => void action.run((ctx) => held.can.send!.startFresh({ conversation }, ctx)));
	return <ErrorLine text={action.error} />;
}

export function FreshMarker() {
	const { t } = useMessages(messages);
	return (
		<Marker.Root data-antigravity-fresh="" placement="center">
			<Marker.Label>
				<BoltIcon />
				{t("startedFresh")}
			</Marker.Label>
		</Marker.Root>
	);
}
