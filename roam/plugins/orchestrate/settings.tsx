import { ErrorLine, RowNote, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { OrchestrationKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { RoleRows } from "./role-rows.tsx";

export const SETTINGS_READ = ["roles"] as const;

export function OrchestrationSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof OrchestrationKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const offered = useSessionModels(workspace, "new");
	return (
		<>
			<RowNote>{t("settingsNote")}</RowNote>
			<RoleRows
				models={offered.kind === "ready" ? offered.rows : undefined}
				onChange={edit === undefined ? undefined : (change) => action.overlap((ctx) => edit.setRoles(change, ctx))}
				roles={held.data.roles}
			/>
			<ErrorLine text={action.error} />
		</>
	);
}
