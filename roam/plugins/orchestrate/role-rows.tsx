import { Stack } from "@earendil-works/elanor-react";
import { ErrorLine, NotAvailable, RowNote, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, type SessionModelsHold } from "@earendil-works/pi-roam/v1/web/providers";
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
	readonly models: SessionModelsHold;
	readonly onChange: ((change: RoleModelsChange) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	if (models.kind === "failed")
		return (
			<div className={styles.roles}>
				<ErrorLine text={models.error} />
			</div>
		);
	if (models.kind === "unavailable")
		return (
			<Stack align="center" className={styles.roles} gap="xxSmall">
				<NotAvailable />
				<RowNote>{models.why}</RowNote>
			</Stack>
		);
	return (
		<ul className={styles.roles}>
			{ROLES.map((role) => (
				<li data-orchestrate-role={role} key={role}>
					<span className={styles.role}>
						{t(role)}
						<small>{t(`${role}Does`)}</small>
					</span>
					<ModelPicker
						models={models.kind === "ready" ? models.rows : undefined}
						value={roles[role]}
						variant="ghost"
						{...(onChange === undefined ? {} : { onChange: (choice) => onChange({ [role]: choice }) })}
					/>
				</li>
			))}
		</ul>
	);
}
