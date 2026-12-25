import { Field, Input } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type CompactionKind, LIMIT_MAX, LIMIT_MIN, type SettingsChange } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./settings.module.css";

export const SETTINGS_READ = ["settings"] as const;

const inWords = (tokens: number) => tokens.toLocaleString("en-US");

export function CompactionSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof CompactionKind, typeof SETTINGS_READ>) {
	const { settings } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	const limit = draft === undefined ? settings.limit : limitIn(draft);
	const set = (change: SettingsChange) => action.overlap((ctx) => edit!.setFields(change, ctx));
	const save = async () => {
		if (draft === undefined || limit === undefined) return;
		const result = limit === settings.limit ? undefined : await set({ limit });
		if (result === undefined || result.kind === "done") setDraft((now) => (now === draft ? undefined : now));
	};
	return (
		<>
			<RowNote>{t("note")}</RowNote>
			<RowList>
				<SwitchRow
					checked={settings.on}
					description={settings.on ? t("earlyLine", inWords(settings.limit)) : t("offLine")}
					label={t("early")}
					onChange={edit === undefined ? undefined : (on) => void set({ on })}
				/>
			</RowList>
			<Field.Root className={styles.limit} invalid={limit === undefined}>
				<Field.Label>{t("limit")}</Field.Label>
				<Input
					data-compaction-limit
					disabled={edit === undefined || !settings.on}
					inputMode="numeric"
					onBlur={() => void save()}
					onKeyDown={(event) => {
						if (event.key === "Enter") void save();
					}}
					onValueChange={setDraft}
					value={draft ?? inWords(settings.limit)}
				/>
				{limit === undefined ? (
					<Field.Error match>{t("limitHint", inWords(LIMIT_MIN), inWords(LIMIT_MAX))}</Field.Error>
				) : null}
			</Field.Root>
			<ErrorLine text={action.error} />
		</>
	);
}

/** The tokens typed, with or without separators; `undefined`: not a limit that may be set. */
function limitIn(text: string): number | undefined {
	const digits = text.replace(/[\s,._]/g, "");
	const limit = /^\d+$/.test(digits) ? Number(digits) : undefined;
	return limit !== undefined && limit >= LIMIT_MIN && limit <= LIMIT_MAX ? limit : undefined;
}
