import { CodeText, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import type { Option } from "./contract.ts";
import { messages } from "./messages.ts";
import { codeOf } from "./preview.ts";
import styles from "./questions.module.css";

/** An option's preview; an option without one keeps the place empty, so nothing moves from option to option. */
export function Preview({ option: { label, preview = "" } }: { readonly option: Pick<Option, "label" | "preview"> }) {
	const { t } = useMessages(messages);
	const { code, language } = useMemo(() => codeOf(preview), [preview]);
	return (
		<pre className={styles.preview} data-question-preview="" title={t("preview", label)}>
			<CodeText code={code} language={language} />
		</pre>
	);
}
