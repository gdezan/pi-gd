import { ErrorLine, RowNote, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import styles from "./chief.module.css";
import { ModelRow, Models } from "./composer.tsx";
import type { ChiefKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { useDefaultLead } from "./page-state.ts";
import { Act } from "./parts.tsx";

export const SETTINGS_READ = ["board"] as const;

export function ChiefSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof ChiefKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const offered = useSessionModels(workspace, "new");
	const inherited = useDefaultLead(workspace, "new");
	const own = held.data.board.childLeadModel;
	return (
		<>
			<RowNote>{t("settingsNote")}</RowNote>
			<Models offered={offered}>
				{(models) => (
					<ul className={styles.roles}>
						<ModelRow
							does={t("childLeadDoes")}
							models={models}
							name="lead"
							onChange={
								edit === undefined
									? undefined
									: (model) => void action.overlap((ctx) => edit.setDefaultChildLead({ model }, ctx))
							}
							title={t("childLead")}
							value={own ?? inherited}
						/>
					</ul>
				)}
			</Models>
			{own === null || edit === undefined ? null : (
				<div className={styles.settingsFoot}>
					<Act
						data-chief-reset=""
						onClick={() => void action.overlap((ctx) => edit.setDefaultChildLead({ model: null }, ctx))}
					>
						{t("reset")}
					</Act>
				</div>
			)}
			<ErrorLine text={action.error} />
		</>
	);
}
