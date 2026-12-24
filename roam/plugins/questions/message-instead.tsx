// A message sent while a question waits would wait behind it unread: it settles the question, and the agent reads it.

import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type ConversationView, type RequestFormProps, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useContext, useEffect } from "react";
import type { Answered, Asked } from "./contract.ts";
import { DockedContext } from "./docked.ts";

type Queue = {
	readonly items?: readonly {
		readonly mode: string;
		readonly entry?: { readonly kind: string; readonly data?: unknown };
	}[];
};

export function MessageInstead({ answer, canAnswer }: Pick<RequestFormProps<Asked, Answered>, "answer" | "canAnswer">) {
	const docked = useContext(DockedContext);
	const me = useMe();
	const hold = useHeld(AgentConversation, docked && { session: docked.session, conversation: docked.conversation }, [
		"view",
	]);
	const view = hold.kind === "ready" ? (hold.held.data.view as ConversationView | null) : null;
	const { items = [] } = (view?.docs["pi.inbox"] ?? {}) as Queue;
	const written = items.some(({ mode, entry }) => {
		const author = mode === "steer" ? inputAuthor(entry) : undefined;
		return author?.kind === "person" && me?.kind === "person" && author.person === me.person;
	});
	useEffect(() => {
		if (written && canAnswer) void answer({ replies: [], inChat: true });
	}, [written, canAnswer, answer]);
	return null;
}
