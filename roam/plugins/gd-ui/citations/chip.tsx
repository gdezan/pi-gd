import { Composer, IconButton, Popover } from "@earendil-works/elanor-react";
import { ChatBubbleIcon, CloseIcon, EditIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ChipProps, LookProps, MentionChip } from "@earendil-works/pi-roam/v1/web/mentions";
import { type MouseEvent, useState } from "react";
import type { Citation } from "./citation.ts";
import styles from "./citations.module.css";
import { replace } from "./draft.ts";
import { Editor } from "./editor.tsx";
import { messages } from "./messages.ts";

export function CitationChip(props: ChipProps<Citation>) {
	const { t } = useMessages(messages);
	if (props.place === "composer") return <DraftChip {...props} />;
	const clipped = props.outcome && props.outcome !== "expanded";
	return (
		<span className={styles.chip} data-cite-chip="transcript" title={clipped ? t("clipped") : props.subject.quote}>
			<ChatBubbleIcon />
			<span className={styles.label}>{props.label}</span>
			{clipped && <span className={styles.warning}>!</span>}
		</span>
	);
}

// A tap would focus the composer, which grows on a phone and moves the button away before its click.
const keepFocus = (event: MouseEvent) => event.preventDefault();

function DraftChip({ subject, label }: ChipProps<Citation>) {
	const actions = Composer.useActions<MentionChip>();
	const { t } = useMessages(messages);
	const [edit, setEdit] = useState<{ anchor: Element; id: string }>();
	function press(event: MouseEvent<HTMLButtonElement>, remove: boolean) {
		// Otherwise Elanor selects the chip after the click and takes focus back from the editor.
		event.stopPropagation();
		const button = event.currentTarget;
		// Pi passes the citation subject, not the editor ID. Copies share a subject, but have distinct chip hosts.
		const id = button.closest<HTMLElement>("[data-chip-id]")?.dataset.chipId;
		if (!id) return;
		if (remove) replace(actions, id);
		else setEdit({ anchor: button, id });
	}
	return (
		<>
			<span className={styles.chip} data-cite-chip="composer" onPointerDown={(event) => event.stopPropagation()}>
				<button
					type="button"
					data-cite-edit=""
					aria-label={`${t("edit")}: ${label}`}
					title={subject.quote}
					onMouseDown={keepFocus}
					onClick={(e) => press(e, false)}
				>
					<span className={styles.label}>{label}</span>
					<EditIcon />
				</button>
				<button
					type="button"
					data-cite-remove=""
					aria-label={`${t("remove")}: ${label}`}
					onMouseDown={keepFocus}
					onClick={(e) => press(e, true)}
				>
					<CloseIcon />
				</button>
			</span>
			{edit && <Editor {...edit} subject={subject} close={() => setEdit(undefined)} />}
		</>
	);
}

export function Preview({ origin, subject, ended }: LookProps<Citation>) {
	const { t } = useMessages(messages);
	return (
		<Popover.Root
			open
			onOpenChange={(open) => {
				if (!open) ended("closed");
			}}
		>
			<Popover.Portal>
				<Popover.Positioner anchor={origin} sideOffset={6} collisionPadding={10}>
					<Popover.Popup data-cite-preview="" className={styles.panel} aria-label={t("title")}>
						<div className={styles.preview}>
							<blockquote className={styles.quote}>{subject.quote}</blockquote>
							<IconButton
								hierarchy="tertiary"
								density="compact"
								aria-label={t("close")}
								onClick={() => ended("closed")}
							>
								<CloseIcon />
							</IconButton>
						</div>
						{subject.comment && <p className={styles.comment}>{subject.comment}</p>}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
