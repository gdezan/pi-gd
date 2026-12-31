// Optional Reader and Reviewer overrides: both default to "Same as session" (`null`).
// Reader also supports a thinking-level override on the session's model (`{ thinking }`).
import { Stack } from "@earendil-works/elanor-react";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, Menu, NotAvailable, RowNote, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, type ModelPickerHandle, type SessionModelsHold } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useRef, useState } from "react";
import { isReaderThinking, type Overrides, type OverridesChange, THINKING_LEVELS } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./orchestrate.module.css";

const sameModel = (a: ModelChoice | null | undefined, b: ModelChoice | null | undefined) =>
	a != null && b != null && a.provider === b.provider && a.model === b.model;

/** Optional Reader and Reviewer override rows, shared by the composer popover, Settings, and Chief Rules. */
export function OverrideRows({
	overrides,
	models,
	sessionModel,
	onChange,
}: {
	readonly overrides: Overrides;
	readonly models: SessionModelsHold;
	readonly sessionModel?: ModelChoice | null;
	readonly onChange: ((change: OverridesChange) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const [pickingReader, setPickingReader] = useState(false);
	const [pickingReviewer, setPickingReviewer] = useState(false);
	const readerPicker = useRef<ModelPickerHandle>(null);
	const reviewerPicker = useRef<ModelPickerHandle>(null);

	useEffect(() => {
		if (pickingReader) readerPicker.current?.open();
	}, [pickingReader]);
	useEffect(() => {
		if (pickingReviewer) reviewerPicker.current?.open();
	}, [pickingReviewer]);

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

	const offeredRows = models.kind === "ready" ? models.rows : undefined;
	const reader = overrides.reader;
	const readerIsModel = reader !== null && !isReaderThinking(reader);
	const reviewer = overrides.reviewer;
	const reviewerMatchesSession = sameModel(reviewer, sessionModel);

	return (
		<ul className={styles.roles}>
			<li data-orchestrate-slot="reader">
				<span className={styles.role}>
					{t("reader")}
					<small>{t("readerDoes")}</small>
				</span>
				<span className={styles.pickerWrap}>
					{readerIsModel || pickingReader ? (
						<>
							<ModelPicker
								models={offeredRows}
								onNone={
									onChange === undefined
										? undefined
										: () => {
												setPickingReader(false);
												onChange({ reader: null });
											}
								}
								ref={readerPicker}
								returnFocus={pickingReader ? () => setPickingReader(false) : undefined}
								value={readerIsModel ? reader : null}
								variant="ghost"
								{...(onChange === undefined
									? {}
									: {
											onChange: (choice) => {
												setPickingReader(false);
												onChange({ reader: choice });
											},
										})}
							/>
							{readerIsModel && onChange !== undefined ? (
								<button
									aria-label={t("clearOverride")}
									className={styles.clear}
									data-orchestrate-clear="reader"
									onClick={() => onChange({ reader: null })}
									title={t("clearOverride")}
									type="button"
								>
									×
								</button>
							) : null}
						</>
					) : onChange === undefined ? (
						<span className={styles.inherited}>
							{reader === null ? t("sameAsSession") : t("sessionThinking", reader.thinking)}
						</span>
					) : (
						<Menu.Root>
							<Menu.Trigger
								render={
									<button className={styles.pick} data-orchestrate-pick="reader" type="button">
										{reader === null ? t("sameAsSession") : t("sessionThinking", reader.thinking)}
									</button>
								}
							/>
							<Menu.Portal>
								<Menu.Positioner align="end" sideOffset={4}>
									<Menu.Popup className={styles.menu} data-orchestrate-reader-menu="">
										<Menu.Item data-orchestrate-reader="same" onClick={() => onChange({ reader: null })}>
											{t("sameAsSession")}
										</Menu.Item>
										{THINKING_LEVELS.map((level) => (
											<Menu.Item
												data-orchestrate-reader={level}
												key={level}
												onClick={() => onChange({ reader: { thinking: level } })}
											>
												{t("sessionThinking", level)}
											</Menu.Item>
										))}
										<Menu.Item data-orchestrate-reader="model" onClick={() => setPickingReader(true)}>
											{t("chooseModel")}
										</Menu.Item>
									</Menu.Popup>
								</Menu.Positioner>
							</Menu.Portal>
						</Menu.Root>
					)}
				</span>
			</li>

			<li data-orchestrate-slot="reviewer">
				<span className={styles.role}>
					{t("reviewer")}
					<small>{t("reviewerDoes")}</small>
					{reviewerMatchesSession ? (
						<small className={styles.warn} data-orchestrate-reviewer-same="">
							{t("reviewerSameHint")}
						</small>
					) : null}
				</span>
				<span className={styles.pickerWrap}>
					{reviewer !== null || pickingReviewer ? (
						<>
							<ModelPicker
								models={offeredRows}
								onNone={
									onChange === undefined
										? undefined
										: () => {
												setPickingReviewer(false);
												onChange({ reviewer: null });
											}
								}
								ref={reviewerPicker}
								returnFocus={pickingReviewer ? () => setPickingReviewer(false) : undefined}
								value={reviewer}
								variant="ghost"
								{...(onChange === undefined
									? {}
									: {
											onChange: (choice) => {
												setPickingReviewer(false);
												onChange({ reviewer: choice });
											},
										})}
							/>
							{reviewer !== null && onChange !== undefined ? (
								<button
									aria-label={t("clearOverride")}
									className={styles.clear}
									data-orchestrate-clear="reviewer"
									onClick={() => onChange({ reviewer: null })}
									title={t("clearOverride")}
									type="button"
								>
									×
								</button>
							) : null}
						</>
					) : onChange === undefined ? (
						<span className={styles.inherited}>{t("sameAsSession")}</span>
					) : (
						<button
							className={styles.pick}
							data-orchestrate-pick="reviewer"
							onClick={() => setPickingReviewer(true)}
							type="button"
						>
							{t("sameAsSession")}
						</button>
					)}
				</span>
			</li>
		</ul>
	);
}
