import { Button, Composer, Popover, TextArea } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { appleDevice } from "@earendil-works/pi-roam/v1/web/kit";
import type { MentionChip } from "@earendil-works/pi-roam/v1/web/mentions";
import { useId, useState } from "react";
import type { Citation } from "./citation.ts";
import styles from "./citations.module.css";
import { chip, replace, warning } from "./draft.ts";
import { messages } from "./messages.ts";

export type Anchor = Element | { contextElement: Element; getBoundingClientRect: () => DOMRect };

export function Editor({
	anchor,
	subject,
	id,
	close,
}: {
	anchor: Anchor;
	subject: Citation;
	id?: string;
	close: () => void;
}) {
	const { t } = useMessages(messages);
	const actions = Composer.useActions<MentionChip>();
	const hint = useId();
	const [comment, setComment] = useState(subject.comment);
	const [failed, setFailed] = useState(false);
	const citation = { quote: subject.quote, comment: comment.trim() };
	const issue = warning(actions.getValue(), citation, id);
	const save = (send: boolean) => {
		if (issue) return;
		const changed = id ? replace(actions, id, citation) : actions.insert(chip(citation), { at: "end", space: true });
		if (!changed) {
			setFailed(true);
			return;
		}
		close();
		if (send) actions.submit();
	};
	return (
		<Popover.Root
			open
			modal
			onOpenChange={(open, event) => {
				if (open) return;
				if (event.reason === "escape-key" || comment === subject.comment) close();
				else event.cancel();
			}}
		>
			<Popover.Portal>
				<Popover.Positioner
					anchor={anchor}
					align="start"
					side={id ? "top" : "bottom"}
					sideOffset={7}
					collisionPadding={10}
					// The keyboard can scroll the anchor off the screen while the field has the focus.
					sticky
				>
					<Popover.Popup
						data-cite-editor=""
						className={styles.panel}
						aria-label={t(id ? "edit" : "comment")}
						initialFocus={true}
						finalFocus={() => {
							if (anchor instanceof HTMLElement && anchor.checkVisibility()) return anchor;
							actions.focus({ at: "caret" });
							return false;
						}}
					>
						<blockquote className={styles.quote}>{subject.quote}</blockquote>
						<TextArea
							aria-label={t("comment")}
							aria-describedby={hint}
							autoFocus
							rows={2}
							placeholder={t("placeholder")}
							value={comment}
							onValueChange={setComment}
							onKeyDown={(e) => {
								if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
								e.preventDefault();
								e.stopPropagation();
								if (!e.repeat) save(e.ctrlKey || e.metaKey);
							}}
						/>
						{issue || failed ? (
							<p role="alert" className={styles.warning}>
								{t(issue ?? "failed")}
							</p>
						) : null}
						<div className={styles.actions} data-cite-actions="">
							<span className={styles.hint} id={hint}>
								{t("send", appleDevice())}
							</span>
							<Button data-cite-cancel="" density="compact" hierarchy="tertiary" onClick={close}>
								{t("cancel")}
							</Button>
							<Button
								data-cite-save=""
								data-gd-solid=""
								density="compact"
								disabled={!!issue}
								onClick={() => save(false)}
							>
								{t(id ? "save" : "add")}
							</Button>
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
