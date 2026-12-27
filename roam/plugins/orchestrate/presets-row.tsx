import { CloseIcon, ConfirmPopover, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SessionModelsHold } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useRef, useState } from "react";
import { PRESET_NAME_MAX, type Preset, SLOTS, type SlotModels, type SlotModelsChange } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./orchestrate.module.css";
import { usePresets } from "./page-state.ts";
import { BUILT_IN, presetOf } from "./presets.ts";

/** Every preset, the one in use pressed. A mix that is none of them can be saved as one. */
export function Presets({
	now,
	models,
	onChange,
}: {
	/** What applies here. */
	readonly now: SlotModels;
	readonly models: SessionModelsHold;
	readonly onChange: ((models: SlotModelsChange) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const held = usePresets();
	const saving = useAction(held);
	const [name, setName] = useState<string>();
	const row = useRef<HTMLDivElement>(null);
	const naming = name !== undefined;
	const wasNaming = useRef(false);
	const deleted = useRef<string>(undefined);
	const saved = held?.data.presets;
	useEffect(() => {
		const usable = (within: Element | null | undefined) =>
			within?.querySelector<HTMLElement>("button:not(:disabled)");
		const isGone = deleted.current !== undefined && !saved?.some(({ name }) => name === deleted.current);
		if (naming) row.current?.querySelector("input")?.focus();
		else if (wasNaming.current || isGone) (usable(row.current) ?? usable(row.current?.parentElement))?.focus();
		if (isGone) deleted.current = undefined;
		wasNaming.current = naming;
	}, [naming, saved]);
	if (held === undefined) return null;
	const { edit } = held.can;
	const all = [...BUILT_IN, ...held.data.presets];
	const used = presetOf(all, now);
	const isOffered = ({ models: wanted }: Preset) =>
		models.kind === "ready" &&
		SLOTS.every((slot) =>
			models.rows.some(
				(offer) =>
					offer.provider === wanted[slot].provider &&
					offer.models.some(({ model }) => model === wanted[slot].model),
			),
		);
	const save = async () => {
		const result = await saving.run((ctx) => edit!.savePreset({ name: name!, models: now }, ctx));
		if (result.kind === "done") setName(undefined);
	};
	return (
		<div className={styles.presets} data-orchestrate-presets="" ref={row}>
			<fieldset aria-label={t("presets")}>
				{all.map((preset) => {
					const offered = isOffered(preset);
					return (
						<span className={styles.preset} data-used={preset === used ? "" : undefined} key={preset.name}>
							<button
								aria-pressed={preset === used}
								data-orchestrate-preset={preset.name}
								disabled={onChange === undefined || !offered}
								onClick={() => onChange?.(preset.models)}
								title={offered || models.kind !== "ready" ? undefined : t("presetMissing")}
								type="button"
							>
								{preset.name}
							</button>
							{edit === undefined || BUILT_IN.includes(preset) ? null : (
								<ConfirmPopover
									act={t("delete")}
									data={{ "data-orchestrate-preset-delete-confirm": "" }}
									onConfirm={async (ctx) => {
										deleted.current = preset.name;
										await edit.removePreset({ name: preset.name }, ctx);
									}}
									text={t("deletePresetSays")}
									title={t("deletePreset", preset.name)}
									trigger={
										<button
											aria-label={t("deletePreset", preset.name)}
											data-orchestrate-preset-delete={preset.name}
											title={t("deletePreset", preset.name)}
											type="button"
										>
											<CloseIcon />
										</button>
									}
								/>
							)}
						</span>
					);
				})}
				{used !== undefined || edit === undefined || naming ? null : (
					<button className={styles.act} data-orchestrate-preset-save="" onClick={() => setName("")} type="button">
						{t("savePreset")}
					</button>
				)}
			</fieldset>
			{naming ? (
				<form
					onSubmit={(event) => {
						event.preventDefault();
						void save();
					}}
				>
					<input
						aria-label={t("presetName")}
						data-orchestrate-preset-name=""
						maxLength={PRESET_NAME_MAX}
						onChange={(event) => setName(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== "Escape") return;
							event.stopPropagation();
							setName(undefined);
						}}
						placeholder={t("presetName")}
						value={name}
					/>
					<button className={styles.act} disabled={name.trim() === "" || saving.pending} type="submit">
						{t("save")}
					</button>
					<button className={styles.act} onClick={() => setName(undefined)} type="button">
						{t("cancel")}
					</button>
				</form>
			) : null}
			<ErrorLine text={saving.error} />
		</div>
	);
}
