import { Field, SegmentedControl, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, RowNote, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import styles from "./commits.module.css";
import { type CommitsKind, INSTRUCTIONS_MAX, type SettingsChange, type UpTo } from "./contract.ts";
import { messages } from "./messages.ts";

export const SETTINGS_READ = ["settings"] as const;

const CHOICES = [
	["commit", "upToCommit"],
	["push", "upToPush"],
	["pull", "upToPull"],
] as const;

export function CommitsSettings({ held, readOnly }: ThingSettingsProps<typeof CommitsKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { settings } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const label = useId();
	const [draft, setDraft] = useState<string>();
	const set = (change: SettingsChange) => action.overlap((ctx) => edit!.setFields(change, ctx));
	const save = async () => {
		if (draft === undefined) return;
		const result = await set({ instructions: draft });
		if (result.kind === "done") setDraft((now) => (now === draft ? undefined : now));
	};
	return (
		<>
			<RowNote>{t("settingsNote")}</RowNote>
			<div className={styles.setting}>
				<span id={label}>{t("upTo")}</span>
				<SegmentedControl.Root<UpTo>
					aria-labelledby={label}
					density="compact"
					disabled={edit === undefined}
					onValueChange={([upTo]) => {
						if (upTo !== undefined) void set({ upTo });
					}}
					value={[settings.upTo]}
				>
					{CHOICES.map(([upTo, words]) => (
						<SegmentedControl.Item data-commits-setting={upTo} key={upTo} value={upTo}>
							{t(words)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</div>
			<Field.Root className={styles.setting}>
				<Field.Label>{t("instructions")}</Field.Label>
				<TextArea
					disabled={edit === undefined}
					maxLength={INSTRUCTIONS_MAX}
					onBlur={save}
					onValueChange={setDraft}
					placeholder={t("instructionsHint")}
					rows={3}
					value={draft ?? settings.instructions}
				/>
			</Field.Root>
			<ErrorLine text={action.error} />
		</>
	);
}
