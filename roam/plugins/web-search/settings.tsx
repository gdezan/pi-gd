// Web search's Settings part: each control writes only its own field.

import { Field, Input, SegmentedControl, Stack, TextArea } from "@earendil-works/elanor-react";
import { formatNumber, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	NotAvailable,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useId, useMemo, useState } from "react";
import {
	BROWSER_TIMEOUT_MAX,
	BROWSER_TIMEOUT_MIN,
	FETCH_CACHE_MAX,
	FETCH_CACHE_MIN,
	HTTP_TIMEOUT_MAX,
	HTTP_TIMEOUT_MIN,
	MAX_RESULTS_MAX,
	MAX_RESULTS_MIN,
	SEARCH_CACHE_MAX,
	SEARCH_CACHE_MIN,
	SearchCapableProviders,
	type SettingsChange,
	type WebSearchSettingsKind,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./settings.module.css";

export const SETTINGS_READ = ["settings"] as const;
const PROVIDERS = ["providers"] as const;

const MODES = [
	["search", "modeSearch"],
	["answer", "modeAnswer"],
] as const;

const DEPTHS = [
	["low", "depthLow"],
	["medium", "depthMedium"],
	["high", "depthHigh"],
] as const;

const PICKERS = [
	["pinnedModel", "pinnedModelLabel", "pinnedModelDesc", "data-web-search-pinned"],
	["fallbackModel", "fallbackModelLabel", "fallbackModelDesc", "data-web-search-fallback"],
] as const;

const NUMBERS = [
	["maxResults", "maxResultsLabel", "maxResultsHint", MAX_RESULTS_MIN, MAX_RESULTS_MAX, "max-results"],
	["searchCacheMinutes", "searchCacheLabel", "searchCacheHint", SEARCH_CACHE_MIN, SEARCH_CACHE_MAX, "search-cache"],
	["fetchCacheMinutes", "fetchCacheLabel", "fetchCacheHint", FETCH_CACHE_MIN, FETCH_CACHE_MAX, "fetch-cache"],
	["httpTimeoutMs", "httpTimeoutLabel", "timeoutHint", HTTP_TIMEOUT_MIN, HTTP_TIMEOUT_MAX, "http-timeout"],
	[
		"browserTimeoutMs",
		"browserTimeoutLabel",
		"timeoutHint",
		BROWSER_TIMEOUT_MIN,
		BROWSER_TIMEOUT_MAX,
		"browser-timeout",
	],
] as const;

export function WebSearchSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof WebSearchSettingsKind, typeof SETTINGS_READ>) {
	const { settings } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const models = useSearchCapableModels(workspace);
	const { t } = useMessages(messages);
	const modeLabel = useId();
	const depthLabel = useId();
	const [hosts, setHosts] = useState<string>();
	const set = (change: SettingsChange) => action.overlap((ctx) => edit!.setFields(change, ctx));
	const saveHosts = async () => {
		if (hosts === undefined) return;
		const allowedHosts = hosts
			.split("\n")
			.map((host) => host.trim())
			.filter(Boolean);
		const result = await set({ allowedHosts });
		if (result.kind === "done") setHosts((now) => (now === hosts ? undefined : now));
	};
	return (
		<>
			<RowNote>{t("settingsNote")}</RowNote>
			<div className={styles.choice}>
				<div className={styles.words}>
					<span className={styles.label} id={modeLabel}>
						{t("defaultModeLabel")}
					</span>
					<span className={styles.hint}>{t("defaultModeDesc")}</span>
				</div>
				<SegmentedControl.Root
					aria-labelledby={modeLabel}
					density="compact"
					disabled={edit === undefined}
					onValueChange={([defaultMode]) => {
						if (defaultMode !== undefined) void set({ defaultMode });
					}}
					value={[settings.defaultMode]}
				>
					{MODES.map(([mode, words]) => (
						<SegmentedControl.Item data-web-search-mode={mode} key={mode} value={mode}>
							{t(words)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</div>
			<div className={styles.choice}>
				<div className={styles.words}>
					<span className={styles.label} id={depthLabel}>
						{t("defaultDepthLabel")}
					</span>
					<span className={styles.hint}>{t("defaultDepthDesc")}</span>
				</div>
				<SegmentedControl.Root
					aria-labelledby={depthLabel}
					density="compact"
					disabled={edit === undefined}
					onValueChange={([defaultDepth]) => {
						if (defaultDepth !== undefined) void set({ defaultDepth });
					}}
					value={[settings.defaultDepth]}
				>
					{DEPTHS.map(([depth, words]) => (
						<SegmentedControl.Item data-web-search-depth={depth} key={depth} value={depth}>
							{t(words)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</div>
			<RowList>
				<SwitchRow
					checked={settings.preferCurrentModel}
					data={{ "data-web-search-prefer-current": "" }}
					description={t("preferCurrentDesc")}
					label={t("preferCurrentLabel")}
					onChange={edit === undefined ? undefined : (preferCurrentModel) => void set({ preferCurrentModel })}
				/>
			</RowList>
			{models.kind === "failed" ? (
				<ErrorLine text={models.error} />
			) : models.kind === "unavailable" ? (
				<Stack align="center" gap="xxSmall">
					<NotAvailable />
					{models.why === undefined ? null : <RowNote>{models.why}</RowNote>}
				</Stack>
			) : (
				PICKERS.map(([field, label, description, mark]) => (
					<div key={field}>
						<RowHeading>{t(label)}</RowHeading>
						<RowNote>{t(description)}</RowNote>
						<RowList data={{ [mark]: "" }}>
							<ModelPicker
								models={models.kind === "ready" ? models.rows : undefined}
								onChange={
									edit === undefined
										? undefined
										: (model) => void set({ [field]: { ...model, thinking: "off" } })
								}
								onNone={edit === undefined ? undefined : () => void set({ [field]: null })}
								value={settings[field]}
								variant="rows"
							/>
						</RowList>
					</div>
				))
			)}
			<div className={styles.numbers}>
				{NUMBERS.map(([field, label, hint, min, max, mark]) => (
					<NumberField
						disabled={edit === undefined}
						hint={t(hint, min, max)}
						key={field}
						label={t(label)}
						mark={`data-web-search-${mark}`}
						max={max}
						min={min}
						save={(value) => set({ [field]: value })}
						value={settings[field]}
					/>
				))}
			</div>
			<RowList>
				<SwitchRow
					checked={settings.browserFallback}
					data={{ "data-web-search-browser-fallback": "" }}
					description={t("browserFallbackDesc")}
					label={t("browserFallbackLabel")}
					onChange={edit === undefined ? undefined : (browserFallback) => void set({ browserFallback })}
				/>
			</RowList>
			<Field.Root className={styles.field}>
				<Field.Label>{t("allowedHostsLabel")}</Field.Label>
				<TextArea
					autoCapitalize="none"
					autoCorrect="off"
					data-web-search-allowed-hosts=""
					disabled={edit === undefined}
					monospace
					onBlur={() => void saveHosts()}
					onValueChange={setHosts}
					rows={3}
					spellCheck={false}
					value={hosts ?? settings.allowedHosts.join("\n")}
				/>
				<Field.Description>{t("allowedHostsHint")}</Field.Description>
			</Field.Root>
			<ErrorLine text={action.error} />
		</>
	);
}

function NumberField({
	label,
	hint,
	mark,
	min,
	max,
	value,
	disabled,
	save,
}: {
	readonly label: string;
	readonly hint: string;
	readonly mark: string;
	readonly min: number;
	readonly max: number;
	readonly value: number;
	readonly disabled: boolean;
	readonly save: (value: number) => Promise<{ readonly kind: string }>;
}) {
	const [draft, setDraft] = useState<string>();
	const typed = draft === undefined ? value : numberIn(draft, min, max);
	const commit = async () => {
		if (draft === undefined || typed === undefined) return;
		const result = typed === value ? undefined : await save(typed);
		if (result === undefined || result.kind === "done") setDraft((now) => (now === draft ? undefined : now));
	};
	return (
		<Field.Root className={styles.field} invalid={typed === undefined}>
			<Field.Label>{label}</Field.Label>
			<Input
				{...{ [mark]: "" }}
				disabled={disabled}
				inputMode="numeric"
				onBlur={() => void commit()}
				onKeyDown={(event) => {
					if (event.key === "Enter") void commit();
				}}
				onValueChange={setDraft}
				value={draft ?? formatNumber(value)}
			/>
			{typed === undefined ? <Field.Error match>{hint}</Field.Error> : <Field.Description>{hint}</Field.Description>}
		</Field.Root>
	);
}

/** The number typed, with or without separators; `undefined`: not one that may be set. */
function numberIn(text: string, min: number, max: number): number | undefined {
	const digits = text.replace(/[\s,_]/g, "");
	const value = /^\d+$/.test(digits) ? Number(digits) : undefined;
	return value !== undefined && value >= min && value <= max ? value : undefined;
}

/** The models that may search: those a new session may use, of the providers with web search. */
function useSearchCapableModels(workspace: WorkspaceId | undefined) {
	const offered = useSessionModels(workspace, "new");
	const params = useMemo(() => (workspace === undefined ? undefined : { workspace }), [workspace]);
	const refused = offered.kind === "failed" || offered.kind === "unavailable";
	const hold = useHeld(SearchCapableProviders, refused ? undefined : params, PROVIDERS);
	return useMemo(() => {
		if (refused) return offered;
		if (hold.kind !== "ready") return hold;
		const capable = hold.held.data.providers;
		if (offered.kind === "loading" || capable === null) return { kind: "loading" } as const;
		const rows = offered.rows.flatMap((row) => {
			const supported = capable.find(({ provider }) => provider === row.provider)?.models;
			if (supported === undefined) return [];
			const models = row.models.filter(({ model }) => supported.includes(model));
			// A search takes its effort from its depth and mode, never from the choice.
			return [{ ...row, models: models.map((info) => ({ ...info, reasoning: false })) }];
		});
		return { kind: "ready", rows } as const;
	}, [offered, hold, refused]);
}
