// The text generator's Settings part: each control writes only its own field.
import { Field, TextArea } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { INSTRUCTIONS_MAX, type Settings, type TextGeneratorKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./settings.module.css";

export const SETTINGS_READ = ["settings"] as const;

export function TextGeneratorSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof TextGeneratorKind, typeof SETTINGS_READ>) {
	const { settings } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const offered = useSessionModels(workspace, "new");
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	const set = (change: Partial<Settings>) => action.overlap((ctx) => edit!.setFields(change, ctx));
	const saveInstructions = async () => {
		if (draft === undefined) return;
		const result = await set({ nameInstructions: draft });
		if (result.kind === "done") setDraft((now) => (now === draft ? undefined : now));
	};
	return (
		<>
			<RowNote>{`${t("note")} ${t("automatic")}`}</RowNote>
			<RowList>
				<ModelPicker
					models={offered.kind === "ready" ? offered.rows : undefined}
					onChange={edit === undefined ? undefined : (model) => void set({ model })}
					onNone={edit === undefined ? undefined : () => void set({ model: null })}
					value={settings.model}
					variant="rows"
				/>
				<SwitchRow
					checked={settings.names}
					description={t("namesLine")}
					label={t("names")}
					onChange={edit === undefined ? undefined : (names) => void set({ names })}
				/>
				<SwitchRow
					checked={settings.suggestions}
					description={t("suggestionsLine")}
					label={t("suggestions")}
					onChange={edit === undefined ? undefined : (suggestions) => void set({ suggestions })}
				/>
			</RowList>
			<Field.Root className={styles.instructions}>
				<Field.Label>{t("nameInstructions")}</Field.Label>
				<TextArea
					disabled={edit === undefined}
					maxLength={INSTRUCTIONS_MAX}
					onBlur={saveInstructions}
					onValueChange={setDraft}
					placeholder={t("nameInstructionsHint")}
					rows={3}
					value={draft ?? settings.nameInstructions}
				/>
			</Field.Root>
			<ErrorLine text={action.error} />
		</>
	);
}
