import { ErrorLine, RowNote, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { OrchestrationKind, SlotModelsChange } from "./contract.ts";
import { messages } from "./messages.ts";
import { Presets } from "./presets-row.tsx";
import { SlotRows } from "./slot-rows.tsx";

export const SETTINGS_READ = ["models"] as const;

export function OrchestrationSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof OrchestrationKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const offered = useSessionModels(workspace, "new");
	const change =
		edit === undefined
			? undefined
			: (models: SlotModelsChange) => void action.overlap((ctx) => edit.setModels(models, ctx));
	return (
		<>
			<RowNote>{t("settingsNote")}</RowNote>
			<Presets models={offered} now={held.data.models} onChange={change} />
			<SlotRows chosen={held.data.models} models={offered} onChange={change} />
			<ErrorLine text={action.error} />
		</>
	);
}
