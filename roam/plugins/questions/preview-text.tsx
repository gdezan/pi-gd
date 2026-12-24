import { CodeText, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import type { Option } from "./contract.ts";
import { messages } from "./messages.ts";
import { codeOf } from "./preview.ts";
import styles from "./questions.module.css";

/** An option's preview; `waiting`: it keeps its room unseen, so the card is as tall for every option. */
export function Preview({
	option: { label, preview = "" },
	waiting = false,
}: {
	readonly option: Pick<Option, "label" | "preview">;
	readonly waiting?: boolean;
}) {
	const { t } = useMessages(messages);
	const { code, language } = useMemo(() => codeOf(preview), [preview]);
	return (
		<pre
			className={styles.preview}
			data-question-preview=""
			data-waiting={waiting ? "" : undefined}
			title={t("preview", label)}
		>
			<CodeText code={code} language={language} />
		</pre>
	);
}
