// Optional Reader and Reviewer overrides: stacked role header + full-width picker control so long real model and
// provider names never collide on phones, desktop popovers, Settings, or Chief Rules.
import { Stack } from "@earendil-works/elanor-react";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	CheckIcon,
	CloseIcon,
	ErrorLine,
	KeyboardArrowDownIcon,
	Menu,
	NotAvailable,
	RowNote,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, type ModelPickerHandle, type SessionModelsHold } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useRef, useState } from "react";
import { isReaderThinking, type Overrides, type OverridesChange, THINKING_LEVELS } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./orchestrate.module.css";

const sameModel = (a: ModelChoice | null | undefined, b: ModelChoice | null | undefined) =>
	a != null && b != null && a.provider === b.provider && a.model === b.model;

type OfferedRows = Extract<SessionModelsHold, { readonly kind: "ready" }>["rows"];

function describeModel(
	choice: ModelChoice | null | undefined,
	rows: OfferedRows | undefined,
	includeThinking = true,
): string | undefined {
	if (!choice) return undefined;
	const provider = rows?.find((each) => each.provider === choice.provider);
	const model = provider?.models.find((each) => each.model === choice.model);
	const name = model?.name ?? choice.model;
	return includeThinking ? `${name} · ${choice.thinking}` : name;
}

/** Optional Reader and Reviewer override rows, shared by the composer menu, Settings, and Chief Rules. */
export function OverrideRows({
	overrides,
	models,
	sessionModel,
	surface = "plain",
	onChange,
}: {
	readonly overrides: Overrides;
	readonly models: SessionModelsHold;
	readonly sessionModel?: ModelChoice | null;
	readonly surface?: "plain" | "card";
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
			<div className={styles.roles} data-surface={surface}>
				<ErrorLine text={models.error} />
			</div>
		);
	if (models.kind === "unavailable")
		return (
			<Stack align="center" className={styles.roles} data-surface={surface} gap="xxSmall">
				<NotAvailable />
				<RowNote>{models.why}</RowNote>
			</Stack>
		);

	const offeredRows = models.kind === "ready" ? models.rows : undefined;
	const reader = overrides.reader;
	const readerIsModel = reader !== null && !isReaderThinking(reader);
	const reviewer = overrides.reviewer;
	const reviewerMatchesSession = sameModel(reviewer, sessionModel);
	const resolvedSession = describeModel(sessionModel, offeredRows, true);
	const resolvedReaderThinking = isReaderThinking(reader)
		? describeModel(sessionModel, offeredRows, false)
		: undefined;

	return (
		<ul className={styles.roles} data-surface={surface}>
			<li data-orchestrate-slot="reader">
				<div className={styles.roleHead}>
					<span className={styles.role}>
						<span className={styles.roleName}>{t("reader")}</span>
						<small>{t("readerDoes")}</small>
					</span>
					{reader !== null && onChange !== undefined ? (
						<button
							aria-label={t("clearRole", t("reader"))}
							className={styles.clear}
							data-orchestrate-clear="reader"
							onClick={() => onChange({ reader: null })}
							title={t("clearRole", t("reader"))}
							type="button"
						>
							<CloseIcon className={styles.clearIcon} />
						</button>
					) : null}
				</div>
				<div className={styles.pickerWrap}>
					{readerIsModel || pickingReader ? (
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
							variant="field"
							{...(onChange === undefined
								? {}
								: {
										onChange: (choice) => {
											setPickingReader(false);
											onChange({ reader: choice });
										},
									})}
						/>
					) : onChange === undefined ? (
						<span className={styles.inherited} data-orchestrate-active={reader === null ? undefined : ""}>
							{reader === null ? t("sameAsSession") : t("sessionThinking", reader.thinking)}
							{(reader === null ? resolvedSession : resolvedReaderThinking) ? (
								<small className={styles.resolved}>
									{reader === null ? resolvedSession : resolvedReaderThinking}
								</small>
							) : null}
						</span>
					) : (
						<Menu.Root>
							<Menu.Trigger
								render={
									<button
										className={styles.pick}
										data-orchestrate-active={reader === null ? undefined : ""}
										data-orchestrate-pick="reader"
										type="button"
									>
										<span className={styles.pickText}>
											<span>
												{reader === null ? t("sameAsSession") : t("sessionThinking", reader.thinking)}
											</span>
											{(reader === null ? resolvedSession : resolvedReaderThinking) ? (
												<small className={styles.resolved}>
													{reader === null ? resolvedSession : resolvedReaderThinking}
												</small>
											) : null}
										</span>
										<KeyboardArrowDownIcon className={styles.chevron} />
									</button>
								}
							/>
							<Menu.Portal>
								<Menu.Positioner align="end" sideOffset={4}>
									<Menu.Popup className={styles.menu} data-orchestrate-reader-menu="">
										<Menu.Item
											data-orchestrate-reader="same"
											icon={
												reader === null ? (
													<CheckIcon className={styles.menuCheck} />
												) : (
													<span className={styles.menuCheck} />
												)
											}
											onClick={() => onChange({ reader: null })}
										>
											{t("sameAsSession")}
										</Menu.Item>
										{THINKING_LEVELS.map((level) => (
											<Menu.Item
												data-orchestrate-reader={level}
												icon={
													isReaderThinking(reader) && reader.thinking === level ? (
														<CheckIcon className={styles.menuCheck} />
													) : (
														<span className={styles.menuCheck} />
													)
												}
												key={level}
												onClick={() => onChange({ reader: { thinking: level } })}
											>
												{t("sessionThinking", level)}
											</Menu.Item>
										))}
										<Menu.Separator />
										<Menu.Item
											data-orchestrate-reader="model"
											icon={<span className={styles.menuCheck} />}
											onClick={() => setPickingReader(true)}
										>
											{t("chooseModel")}
										</Menu.Item>
									</Menu.Popup>
								</Menu.Positioner>
							</Menu.Portal>
						</Menu.Root>
					)}
				</div>
			</li>

			<li data-orchestrate-slot="reviewer">
				<div className={styles.roleHead}>
					<span className={styles.role}>
						<span className={styles.roleName}>{t("reviewer")}</span>
						<small>{t("reviewerDoes")}</small>
					</span>
					{reviewer !== null && onChange !== undefined ? (
						<button
							aria-label={t("clearRole", t("reviewer"))}
							className={styles.clear}
							data-orchestrate-clear="reviewer"
							onClick={() => onChange({ reviewer: null })}
							title={t("clearRole", t("reviewer"))}
							type="button"
						>
							<CloseIcon className={styles.clearIcon} />
						</button>
					) : null}
				</div>
				<div className={styles.pickerWrap}>
					{reviewer !== null || pickingReviewer ? (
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
							variant="field"
							{...(onChange === undefined
								? {}
								: {
										onChange: (choice) => {
											setPickingReviewer(false);
											onChange({ reviewer: choice });
										},
									})}
						/>
					) : onChange === undefined ? (
						<span className={styles.inherited}>
							{t("sameAsSession")}
							{resolvedSession ? <small className={styles.resolved}>{resolvedSession}</small> : null}
						</span>
					) : (
						<button
							className={styles.pick}
							data-orchestrate-pick="reviewer"
							onClick={() => setPickingReviewer(true)}
							type="button"
						>
							<span className={styles.pickText}>
								<span>{t("sameAsSession")}</span>
								{resolvedSession ? <small className={styles.resolved}>{resolvedSession}</small> : null}
							</span>
							<KeyboardArrowDownIcon className={styles.chevron} />
						</button>
					)}
				</div>
				{reviewerMatchesSession ? (
					<small className={styles.warn} data-orchestrate-reviewer-same="">
						{t("reviewerSameHint")}
					</small>
				) : null}
			</li>
		</ul>
	);
}
