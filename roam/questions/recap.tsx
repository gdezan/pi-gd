// The question in the transcript: hidden while its card above the message box asks it, then what was answered.
import { Button } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, useMessages, usePageSlot, useRequest } from "@earendil-works/pi-roam/v1/web";
import { Answered, type Asked } from "./contract.ts";
import { ShownInDock } from "./draft.ts";
import { messages } from "./messages.ts";
import styles from "./questions.module.css";

export function Recap({ request, input, status, mine, canAnswer, openSheet }: RequestFormProps<Asked, Answered>) {
	const { t } = useMessages(messages);
	const [docked] = usePageSlot(ShownInDock, request);
	const { shown } = useRequest(status === "resolved" && !mine ? request : undefined);
	if (status === "open") {
		if (docked) return <span data-question-docked="" hidden />;
		return canAnswer ? (
			<Button className={styles.open} density="compact" onClick={openSheet}>
				{t("answer")}
			</Button>
		) : null;
	}
	const result = shown?.outcome?.kind === "resolved" ? shown.outcome.result : undefined;
	const answered = mine ?? (checkValue(Answered, result) === undefined ? (result as Answered) : undefined);
	if (status !== "resolved" || answered === undefined) return null;
	if (answered.inChat === true) return <p className={styles.recapNote}>{t("inChat")}</p>;
	return (
		<dl className={styles.recap} data-question-recap="">
			{input.questions.map(({ question }, at) => {
				const { selected, text } = answered.replies[at]!;
				const words = [...selected, ...(text === undefined ? [] : [text])];
				return (
					<div key={question}>
						{input.questions.length > 1 ? <dt>{question}</dt> : null}
						{words.length === 0 ? (
							<dd data-skipped="">{t("skipped")}</dd>
						) : (
							words.map((word) => <dd key={word}>{word}</dd>)
						)}
					</div>
				);
			})}
		</dl>
	);
}
