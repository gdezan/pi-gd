import { Stack } from "@earendil-works/elanor-react";
import { ErrorLine, NotAvailable, RowNote, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, type SessionModelsHold } from "@earendil-works/pi-roam/v1/web/providers";
import { SLOTS, type SlotModels, type SlotModelsChange } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./orchestrate.module.css";

/** Each slot and its model, with Pi Roam's own picker. */
export function SlotRows({
	chosen,
	models,
	onChange,
}: {
	readonly chosen: SlotModels;
	readonly models: SessionModelsHold;
	readonly onChange: ((change: SlotModelsChange) => void) | undefined;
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
			{SLOTS.map((slot) => (
				<li data-orchestrate-slot={slot} key={slot}>
					<span className={styles.role}>
						{t(slot)}
						<small>{t(`${slot}Does`)}</small>
					</span>
					<ModelPicker
						models={models.kind === "ready" ? models.rows : undefined}
						value={chosen[slot]}
						variant="ghost"
						{...(onChange === undefined ? {} : { onChange: (choice) => onChange({ [slot]: choice }) })}
					/>
				</li>
			))}
		</ul>
	);
}
