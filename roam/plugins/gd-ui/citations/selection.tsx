import { Button, Composer, Popover } from "@earendil-works/elanor-react";
import { ChatBubbleIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { useShows } from "../look.tsx";
import styles from "./citations.module.css";
import { warning } from "./draft.ts";
import { Editor } from "./editor.tsx";
import { messages } from "./messages.ts";

const zone = "[data-attach-drop]";
const answer = '[data-transcript-answer="final"] [data-transcript-markdown]';

function selected(conversation: Element) {
	const selection = conversation.ownerDocument.getSelection();
	if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
	const range = selection.getRangeAt(0);
	const node = range.commonAncestorContainer;
	const body = (node instanceof Element ? node : node.parentElement)?.closest(answer);
	if (!body || body.closest(zone) !== conversation) return;
	const quote = selection.toString();
	if (!quote.trim()) return;
	const copy = range.cloneRange();
	const backward = selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset;
	const anchor = {
		contextElement: body,
		getBoundingClientRect: () => {
			const lines = copy.getClientRects();
			return lines[backward ? 0 : lines.length - 1] ?? copy.getBoundingClientRect();
		},
	};
	return { range: copy, anchor, quote };
}

export function SelectionAction({ where: { session, conversation } }: ComposerButtonProps) {
	return session && conversation !== undefined ? <InConversation key={`${session}:${conversation}`} /> : null;
}

function InConversation() {
	const { t } = useMessages(messages);
	const probe = useRef<HTMLSpanElement>(null);
	const [passage, setPassage] = useState<ReturnType<typeof selected>>();
	const [editing, setEditing] = useState(false);
	const issue = Composer.useValue(warning);
	const offered = useShows("cite");
	useEffect(() => {
		const conversation = probe.current?.closest(zone);
		if (!conversation || editing) return;
		const page = conversation.ownerDocument;
		const update = () => setPassage(selected(conversation));
		page.addEventListener("selectionchange", update);
		return () => page.removeEventListener("selectionchange", update);
	}, [editing]);
	useEffect(() => {
		if (!editing || !passage || !CSS.highlights) return;
		const mark = new Highlight(passage.range);
		CSS.highlights.set("gd-citation", mark);
		return () => {
			if (CSS.highlights.get("gd-citation") === mark) CSS.highlights.delete("gd-citation");
		};
	}, [editing, passage]);
	const close = () => {
		setPassage(undefined);
		setEditing(false);
	};
	return (
		<>
			<span hidden ref={probe} />
			{issue && (
				<span role="alert" className={styles.warning}>
					{t(issue)}
				</span>
			)}
			{passage &&
				(editing || offered) &&
				(editing ? (
					<Editor anchor={passage.anchor} subject={{ quote: passage.quote, comment: "" }} close={close} />
				) : (
					<Popover.Root
						open
						onOpenChange={(open) => {
							if (!open) close();
						}}
					>
						<Popover.Portal>
							<Popover.Positioner
								className={styles.position}
								anchor={passage.anchor}
								side="top"
								sideOffset={5}
								collisionPadding={8}
							>
								<Popover.Popup
									data-cite-action=""
									aria-label={t("comment")}
									className={styles.action}
									initialFocus={false}
									finalFocus={false}
								>
									<Button
										density="compact"
										hierarchy="tertiary"
										onMouseDown={(e) => e.preventDefault()}
										onClick={() => {
											setEditing(true);
											document.getSelection()?.removeAllRanges();
										}}
									>
										<ChatBubbleIcon />
										{t("comment")}
									</Button>
								</Popover.Popup>
							</Popover.Positioner>
						</Popover.Portal>
					</Popover.Root>
				))}
		</>
	);
}
