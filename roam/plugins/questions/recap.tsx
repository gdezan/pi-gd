// The question in the transcript: what the agent said it rests on, then what came of it. The card above the message box
// asks it meanwhile.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, useMessages, usePageSlot, useRequest } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { Answered, type Asked } from "./contract.ts";
import { ShownInDock } from "./contract.web.ts";
import { messages } from "./messages.ts";
import styles from "./questions.module.css";

type Props = RequestFormProps<Asked, Answered>;

export function Recap(props: Props) {
	const { t } = useMessages(messages);
	const { request, status, why, compact, canAnswer, openSheet } = props;
	const [docked] = usePageSlot(ShownInDock, request);
	// Outside the transcript, Pi Roam shows `why` itself.
	const context =
		compact && why !== "" ? (
			<div className={styles.context} data-question-context="">
				<Markdown text={why} />
			</div>
		) : null;
	if (status !== "open") return <Settled {...props} context={context} status={status} />;
	if (docked)
		return context === null ? (
			<span data-question-docked="" hidden />
		) : (
			<div data-question-recap="short">{context}</div>
		);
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
	context,
}: Props & { readonly status: Exclude<Props["status"], "open">; readonly context: ReactNode }) {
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
		<div className={styles.recap} data-question-recap={compact ? "short" : ""}>
			{context}
			<dl>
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
		</div>
	);
}
