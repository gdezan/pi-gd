import { ErrorLine, RowNote, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { OrchestrationKind, OverridesChange } from "./contract.ts";
import { messages } from "./messages.ts";
import { OverrideRows } from "./slot-rows.tsx";

export const SETTINGS_READ = ["overrides"] as const;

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
			: (overrides: OverridesChange) => void action.overlap((ctx) => edit.setOverrides(overrides, ctx));
	return (
		<>
			<RowNote>{t("settingsNote")}</RowNote>
			<OverrideRows models={offered} onChange={change} overrides={held.data.overrides} surface="card" />
			<ErrorLine text={action.error} />
		</>
	);
}
