// Settings → Worktrees: where a new session works, and when a worktree is removed by itself. Pi's thing holds Global's,
// a project's thing its own over them.
import { Button, Field, Input } from "@earendil-works/elanor-react";
import { Pi, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	PickRow,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import { messages } from "../messages.ts";
import {
	type CleanupResult,
	DEFAULT_CLEANUP_RULES,
	DEFAULT_INACTIVE_DAYS,
	INACTIVE_DAYS_MAX,
	type ProjectCleanupMode,
	type ProjectWorktreeOverrides,
	type WorkspaceMode,
	type WorktreeSettingsChange,
	type WorktreesKind,
} from "./contract.ts";
import { CleanupWords } from "./parts.tsx";
import styles from "./worktrees.module.css";

export const WORKTREE_SETTINGS_READ = ["settings", "lastSweepAt"] as const;
const INFO = ["info"] as const;

/** The default workspace mode's row, here and on gd-ui's Common page. A project may also follow Global. */
export function DefaultModeRow({
	workspace,
	settings,
	onChange,
	error,
}: {
	readonly workspace: WorkspaceId;
	readonly settings: ProjectWorktreeOverrides;
	readonly onChange: ((change: WorktreeSettingsChange) => void) | undefined;
	readonly error: string | undefined;
}) {
	const { t } = useMessages(messages);
	const global = useGlobal(workspace);
	const own = [
		{ value: "local", label: t("currentCheckout") },
		{ value: "worktree", label: t("newWorktree") },
	] as const;
	return (
		<PickRow<WorkspaceMode | "inherit">
			data={{ "data-git-default-mode": "" }}
			description={error}
			label={t("defaultMode")}
			onPick={onChange && ((value) => onChange({ defaultMode: value === "inherit" ? null : value }))}
			options={global ? own : [{ value: "inherit", label: t("inheritGlobal") }, ...own]}
			value={settings.defaultMode ?? (global ? "local" : "inherit")}
		/>
	);
}

function useGlobal(workspace: WorkspaceId): boolean {
	const info = useWorkspace(workspace, INFO);
	return info.kind === "ready" && info.held.data.info.kind === Pi.name;
}

export function WorktreeSettingsView({
	workspace,
	held,
	readOnly,
}: ThingSettingsProps<typeof WorktreesKind, typeof WORKTREE_SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const global = useGlobal(workspace);
	const { settings, lastSweepAt } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const cleaning = useAction(held);
	const [result, setResult] = useState<CleanupResult>();
	const set =
		edit && ((change: WorktreeSettingsChange) => void action.overlap((ctx) => edit.setSettings(change, ctx)));
	const rules = settings.cleanupMode === "off" ? DEFAULT_CLEANUP_RULES : settings.cleanup;
	// In Global, a rule turned on also turns off "off".
	const rule = (change: NonNullable<WorktreeSettingsChange["cleanup"]>) =>
		set?.({ ...(settings.cleanupMode === "off" ? { cleanupMode: "custom" } : {}), cleanup: change });
	return (
		<div className={styles.settings} data-git-worktree-settings="">
			<RowList>
				<DefaultModeRow error={undefined} onChange={set} settings={settings} workspace={workspace} />
				{global ? null : (
					<PickRow<ProjectCleanupMode>
						data={{ "data-git-cleanup-mode": "" }}
						label={t("autoCleanup")}
						onPick={set && ((cleanupMode) => set({ cleanupMode }))}
						options={[
							{ value: "inherit", label: t("inheritGlobal") },
							{ value: "off", label: t("cleanupOff") },
							{ value: "custom", label: t("cleanupCustom") },
						]}
						value={settings.cleanupMode}
					/>
				)}
				{global || settings.cleanupMode === "custom" ? (
					<>
						<SwitchRow
							checked={rules.onPrMerged}
							data={{ "data-git-rule": "merged" }}
							label={t("onPrMerged")}
							onChange={set && ((onPrMerged) => rule({ onPrMerged }))}
						/>
						<SwitchRow
							checked={rules.inactiveDays !== null}
							data={{ "data-git-rule": "inactive" }}
							label={t("onInactive")}
							onChange={set && ((on) => rule({ inactiveDays: on ? DEFAULT_INACTIVE_DAYS : null }))}
						/>
						<SwitchRow
							checked={rules.onNoActiveSessions}
							data={{ "data-git-rule": "no-sessions" }}
							label={t("onNoSessions")}
							onChange={set && ((onNoActiveSessions) => rule({ onNoActiveSessions }))}
						/>
					</>
				) : null}
			</RowList>
			{(global || settings.cleanupMode === "custom") && rules.inactiveDays !== null ? (
				<Days days={rules.inactiveDays} onChange={set && ((inactiveDays) => rule({ inactiveDays }))} />
			) : null}
			<RowNote>{t("cleanupNote")}</RowNote>
			<div className={styles.sweep}>
				<span className={styles.sub}>
					{t("lastSweep")}
					{": "}
					{lastSweepAt === null ? t("neverSwept") : <TimeAgo at={lastSweepAt} />}
				</span>
				{edit === undefined ? null : (
					<Button
						className={styles.button}
						data-git-clean=""
						density="compact"
						hierarchy="secondary"
						onClick={() =>
							void cleaning.run(async (ctx) => setResult(await edit.cleanup({ dryRun: false }, ctx)))
						}
						pending={cleaning.pending}
					>
						{t("cleanNow")}
					</Button>
				)}
			</div>
			{result === undefined ? null : <CleanupWords result={result} />}
			<ErrorLine text={action.error ?? cleaning.error} />
		</div>
	);
}

function Days({ days, onChange }: { readonly days: number; readonly onChange: ((days: number) => void) | undefined }) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	const save = () => {
		const next = Math.round(Number(draft));
		setDraft(undefined);
		if (draft !== undefined && next >= 1) onChange?.(Math.min(next, INACTIVE_DAYS_MAX));
	};
	return (
		<Field.Root className={styles.days}>
			<Field.Label>{t("inactiveDays")}</Field.Label>
			<Input
				data-git-days=""
				disabled={onChange === undefined}
				inputMode="numeric"
				onBlur={save}
				onChange={(event) => setDraft(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter") save();
				}}
				value={draft ?? String(days)}
			/>
		</Field.Root>
	);
}
