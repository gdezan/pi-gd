import {
	ErrorLine,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ProviderUsageKind } from "./contract.ts";
import { messages } from "./messages.ts";

export const SETTINGS_READ = ["autoResumeDefault"] as const;

export function ProviderUsageSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof ProviderUsageKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	return (
		<>
			<RowNote>{t("note")}</RowNote>
			<RowList>
				<SwitchRow
					checked={held.data.autoResumeDefault}
					description={t("autoResumeHint")}
					label={t("autoResume")}
					onChange={
						edit === undefined
							? undefined
							: (enabled) => void action.run((ctx) => edit.setAutoResumeDefault({ enabled }, ctx))
					}
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}
