import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, type ModelPickerProps } from "@earendil-works/pi-roam/v1/web/providers";
import { ROLES, type RoleModels, type RoleModelsChange } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./orchestrate.module.css";

/** Each role and its model, with Pi Roam's own picker. */
export function RoleRows({
	roles,
	models,
	onChange,
}: {
	readonly roles: RoleModels;
	readonly models: ModelPickerProps["models"];
	readonly onChange: ((change: RoleModelsChange) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<ul className={styles.roles}>
			{ROLES.map((role) => (
				<li data-orchestrate-role={role} key={role}>
					<span className={styles.role}>
						{t(role)}
						<small>{t(`${role}Does`)}</small>
					</span>
					<ModelPicker
						models={models}
						value={roles[role]}
						variant="ghost"
						{...(onChange === undefined ? {} : { onChange: (choice) => onChange({ [role]: choice }) })}
					/>
				</li>
			))}
		</ul>
	);
}
