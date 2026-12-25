import {
	ActionRow,
	CheckRow,
	ErrorLine,
	type MakeProps,
	PickRow,
	RefreshIcon,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { ModelsRefreshedRow, ModelsRow } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import type { AntigravityKind, Approvals } from "./contract.ts";
import { messages } from "./messages.ts";

export const SETTINGS_READ = ["cli", "stopped", "settings", "info", "models", "modelsRefreshedAt"] as const;
const APPROVALS = [
	{ value: "ask", label: "approvalsAsk" },
	{ value: "edits", label: "approvalsEdits" },
	{ value: "all", label: "approvalsAll" },
] as const satisfies readonly { value: Approvals; label: string }[];

/** The notice, which a person accepts by adding Antigravity. */
export function AntigravityMake({ onState, blocked }: MakeProps<{ readonly accepted: true }>) {
	const { t } = useMessages(messages);
	const [accepted, setAccepted] = useState(false);
	useMakeState(
		onState,
		() => (accepted ? { kind: "ready", input: { accepted } } : { kind: "missing", line: t("noticeMissing") }),
		[accepted, t],
	);
	return (
		<div data-antigravity-notice="">
			<RowHeading>{t("noticeTitle")}</RowHeading>
			<RowNote>{t("noticePlan")}</RowNote>
			<RowNote>{t("noticeRisk")}</RowNote>
			<RowNote>{t("noticeData")}</RowNote>
			<RowList>
				<CheckRow
					checked={accepted}
					data={{ "data-antigravity-accept": "" }}
					disabled={blocked}
					label={t("noticeAccept")}
					onChange={setAccepted}
				/>
			</RowList>
		</div>
	);
}

export function AntigravitySettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof AntigravityKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { cli, stopped, settings, info, models, modelsRefreshedAt } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const check = readOnly ? undefined : held.can.check;
	const again = readOnly ? undefined : held.can.again;
	const change = useAction(held);
	const refresh = useAction(held);
	return (
		<>
			{stopped === null ? null : (
				<>
					<RowNote>{t("stopped", stopped.reason)}</RowNote>
					{again === undefined ? null : (
						<ActionRow
							Icon={RefreshIcon}
							label={t("resume")}
							onChoose={() => void change.run((ctx) => again.clearStop(ctx))}
						/>
					)}
				</>
			)}
			{cli === "ready" ? null : <RowNote>{t(cli)}</RowNote>}
			<RowList>
				<PickRow
					description={t("approvalsNote")}
					label={t("approvals")}
					onPick={
						edit && ((approvals: Approvals) => void change.overlap((ctx) => edit.configure({ approvals }, ctx)))
					}
					options={APPROVALS.map(({ value, label }) => ({ value, label: t(label) }))}
					presentation="dropdown"
					value={settings.approvals}
				/>
				<SwitchRow
					checked={settings.claude}
					label={t("showClaude")}
					{...(edit && {
						onChange: (claude: boolean) => void change.overlap((ctx) => edit.configure({ claude }, ctx)),
					})}
				/>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refresh={
						check && {
							pending: refresh.pending,
							run: () => void refresh.run((ctx) => check.refresh(ctx)),
						}
					}
					refreshedAt={modelsRefreshedAt}
				/>
			</RowList>
			<ErrorLine text={change.error ?? refresh.error} />
		</>
	);
}

export function AntigravityStatus({
	held: {
		data: { cli, stopped },
	},
}: ThingSettingsProps<typeof AntigravityKind, readonly ["cli", "stopped"]>) {
	const { t } = useMessages(messages);
	if (stopped !== null) return <span>{t("stoppedStatus")}</span>;
	return <span>{t(cli === "unavailable" ? "unavailableStatus" : cli === "shared" ? "sharedStatus" : cli)}</span>;
}
