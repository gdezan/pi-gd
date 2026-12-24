// The question in the transcript: hidden while its card above the message box asks it, then what came of it.
import { Button } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, useMessages, usePageSlot, useRequest } from "@earendil-works/pi-roam/v1/web";
import { Answered, type Asked } from "./contract.ts";
import { ShownInDock } from "./draft.ts";
import { messages } from "./messages.ts";
import styles from "./questions.module.css";

type Props = RequestFormProps<Asked, Answered>;

export function Recap(props: Props) {
	const { t } = useMessages(messages);
	const { request, status, canAnswer, openSheet } = props;
	const [docked] = usePageSlot(ShownInDock, request);
	if (status !== "open") return <Settled {...props} status={status} />;
	if (docked) return <span data-question-docked="" hidden />;
	return canAnswer ? (
		<Button className={styles.open} data-gd-solid="" density="compact" onClick={openSheet}>
			{t("answer")}
		</Button>
	) : null;
}

/** Each question with its answer. The transcript's leaves out the frame and words Pi Roam puts around it. */
function Settled({
	request,
	input: { questions },
	status,
	mine,
	compact,
}: Props & { readonly status: Exclude<Props["status"], "open"> }) {
	const { t } = useMessages(messages);
	const { shown, settled } = useRequest(mine ? undefined : request);
	const result = shown?.outcome?.kind === "resolved" ? shown.outcome.result : undefined;
	const answered = mine ?? (checkValue(Answered, result) === undefined ? (result as Answered) : undefined);
	const by = settled?.kind === "resolved" ? settled.by?.name : undefined;
	const note =
		status !== "resolved"
			? t(status)
			: answered?.inChat === true
				? t("inChat")
				: by === undefined
					? undefined
					: t("answeredBy", by);
	return (
		<dl className={styles.recap} data-question-recap={compact ? "short" : ""}>
			{questions.map(({ question }, at) => {
				const { selected = [], text } = answered?.replies[at] ?? {};
				return (
					<div key={question}>
						{compact || questions.length > 1 ? <dt>{question}</dt> : null}
						{[...selected, ...(text === undefined ? [] : [text])].map((word) => (
							<dd key={word}>{word}</dd>
						))}
					</div>
				);
			})}
			{note === undefined ? null : <dd data-note="">{note}</dd>}
		</dl>
	);
}
