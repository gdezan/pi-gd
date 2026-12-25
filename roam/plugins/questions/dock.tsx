// The card's place above a conversation's message box. Pi Roam has no slot there, so a composer part, which knows its
// conversation, draws it into the dock that holds the composer (`data-main-foot`). Without that dock the question still
// shows in the transcript and the Inbox.
import { type RequestId, RequestInbox, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type Command,
	createPortal,
	HowToVoteIcon,
	useAction,
	useCommand,
	useHeld,
	usePageSlot,
	useRegistry,
	useRequest,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DockedRequests, ShownInDock } from "./contract.web.ts";
import { type Docked, DockedContext } from "./docked.ts";
import { messages } from "./messages.ts";
import { questionsPlugin } from "./plugin.ts";
import styles from "./questions.module.css";

export const AnswerQuestion: Command = {
	id: questionsPlugin.id("answer"),
	title: messages.message("command"),
	icon: HowToVoteIcon,
};

export function QuestionDock({ where: { session, conversation }, focus }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<InConversation conversation={conversation} focus={focus} session={session} />
	);
}

function InConversation(props: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly focus: () => void;
}) {
	const { session, conversation, focus } = props;
	const request = useWaiting(session, conversation);
	const probe = useRef<HTMLSpanElement>(null);
	const [place, setPlace] = useState<HTMLElement>();
	const waiting = request !== undefined;
	useLayoutEffect(() => {
		const dock = probe.current?.closest("[data-main-foot]");
		let composer = dock?.querySelector("[data-composer]");
		if (!waiting || !dock || !composer) return;
		while (composer.parentElement !== dock) composer = composer.parentElement as Element;
		const made = document.createElement("div");
		made.className = styles.dock ?? "";
		dock.insertBefore(made, composer);
		setPlace(made);
		return () => {
			made.remove();
			setPlace(undefined);
		};
	}, [waiting]);
	return (
		<>
			<span hidden ref={probe} />
			{place === undefined || request === undefined
				? null
				: createPortal(
						<Asking
							conversation={conversation}
							focus={focus}
							key={request}
							place={place}
							request={request}
							session={session}
						/>,
						place,
					)}
		</>
	);
}

function Asking({
	request,
	session,
	conversation,
	focus,
	place,
}: Pick<Docked, "session" | "conversation"> & {
	readonly request: RequestId;
	readonly focus: () => void;
	readonly place: HTMLElement;
}) {
	const state = useRequest(request);
	const [, setDocked] = usePageSlot(ShownInDock, request);
	useLayoutEffect(() => {
		setDocked(true);
		return () => setDocked(false);
	}, [setDocked]);
	const latest = useRef(focus);
	latest.current = focus;
	const reveal = useRef<() => void>(undefined);
	const docked = useMemo(
		() => ({ session, conversation, reveal, leave: () => latest.current() }),
		[session, conversation],
	);
	// Another plugin's card has no `reveal`.
	useCommand(AnswerQuestion, () => (reveal.current ?? (() => place.querySelector("button")?.focus()))());
	return <DockedContext value={docked}>{state.renderForm()}</DockedContext>;
}

/** The oldest question open (or other request that stands here) in `conversation` that the person may answer. */
function useWaiting(session: SessionId, conversation: ConversationKey): RequestId | undefined {
	const hold = useHeld(RequestInbox, {}, ["revision"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const docked = useRegistry(DockedRequests);
	const [waiting, setWaiting] = useState<RequestId>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `revision` says the Inbox changed, so it is read again.
	useEffect(() => {
		if (held === undefined) return;
		let current = true;
		void overlap((ctx) => held.plain.actionablePage({ limit: 100 }, ctx)).then((page) => {
			if (!current || page.kind !== "done") return;
			const here = page.value.rows.filter(
				({ type, conversation: asking }) =>
					docked?.has(type) === true && asking?.session === session && asking.key === conversation,
			);
			setWaiting(here.at(-1)?.request);
		});
		return () => {
			current = false;
		};
	}, [held?.plain, revision, session, conversation, overlap, docked]);
	return waiting;
}
