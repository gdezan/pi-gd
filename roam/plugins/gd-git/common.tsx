// Its settings on gd-ui's Common page and under "Changed from the default" there. This plugin serves them in a registry of
// its own, and gd-ui reads it by its name (`gd-ui/settings-screen/common-settings.ts`): neither imports the other, so
// each builds and runs without it.
import { Button } from "@earendil-works/elanor-react";
import {
	type defineFacet,
	idOf,
	type KindName,
	type ManagedRow,
	type MessageData,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { PickRow, useAction, useMessages, useThing, ValueRow } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, useEffect } from "react";
import { CommitsKind, DEFAULT_SETTINGS, type Settings, type UpTo } from "./contract.ts";
import { messages } from "./messages.ts";
import { gitPlugin } from "./plugin.ts";
import { SETTINGS_READ } from "./settings.tsx";
import { WorktreesKind } from "./worktrees/contract.ts";
import { DefaultModeRow } from "./worktrees/settings.tsx";

type Place = { readonly workspace: WorkspaceId; readonly row: ManagedRow };

type CommonSetting = {
	readonly part: string;
	readonly order: number;
	readonly kind: KindName;
	readonly title: MessageData;
	readonly Row: ComponentType<Place & { readonly report: (part: string, differs: boolean) => void }>;
	readonly Reset: ComponentType<Place & { readonly className: string }>;
};

const CHOICES = [
	["commit", "upToCommit"],
	["push", "upToPush"],
	["pull", "upToPull"],
] as const;

function useSettings({ workspace, row }: Place) {
	const hold = useThing(CommitsKind, workspace, idOf(CommitsKind, row), SETTINGS_READ);
	return hold.kind === "ready" ? hold.held : undefined;
}

/** `offered`: whether Common has its row. */
function setting(field: keyof Settings, order: number, offered: boolean): CommonSetting {
	const part = `gdezan.git.${field}`;
	return {
		part,
		order,
		kind: CommitsKind.name,
		title: messages.message(field),
		Row: ({ report, ...place }) => {
			const { t } = useMessages(messages);
			const held = useSettings(place);
			const edit = held?.can.edit;
			const action = useAction(held);
			const differs = held !== undefined && held.data.settings[field] !== DEFAULT_SETTINGS[field];
			useEffect(() => {
				report(part, differs);
				return () => report(part, false);
			}, [differs, report]);
			if (!offered || held === undefined) return null;
			return (
				<PickRow<UpTo>
					data={{ "data-commits-common": field }}
					description={action.error}
					label={t("upTo")}
					onPick={edit && ((upTo) => void action.overlap((ctx) => edit.setFields({ upTo }, ctx)))}
					options={CHOICES.map(([value, words]) => ({ value, label: t(words) }))}
					value={held.data.settings.upTo}
				/>
			);
		},
		Reset: ({ className, ...place }) => {
			const { t } = useMessages(messages);
			const hold = useThing(CommitsKind, place.workspace, idOf(CommitsKind, place.row), []);
			const held = hold.kind === "ready" ? hold.held : undefined;
			const edit = held?.can.edit;
			const action = useAction(held);
			return (
				<ValueRow
					control={
						edit && (
							<Button
								aria-label={t("resetNamed", t(field))}
								className={className}
								data-gd-settings-reset={part}
								density="compact"
								hierarchy="tertiary"
								onClick={() =>
									void action.overlap((ctx) => edit.setFields({ [field]: DEFAULT_SETTINGS[field] }, ctx))
								}
							>
								{t("reset")}
							</Button>
						)
					}
					description={action.error}
					label={t(field)}
				/>
			);
		},
	};
}

const defaultMode: CommonSetting = {
	part: "gdezan.git.defaultMode",
	order: 25,
	kind: WorktreesKind.name,
	title: messages.message("defaultMode"),
	Row: ({ report, ...place }) => {
		const hold = useThing(WorktreesKind, place.workspace, idOf(WorktreesKind, place.row), ["settings"]);
		const held = hold.kind === "ready" ? hold.held : undefined;
		const edit = held?.can.edit;
		const action = useAction(held);
		const differs = held !== undefined && held.data.settings.defaultMode !== null;
		useEffect(() => {
			report(defaultMode.part, differs);
			return () => report(defaultMode.part, false);
		}, [differs, report]);
		if (held === undefined) return null;
		return (
			<DefaultModeRow
				error={action.error}
				onChange={edit && ((change) => void action.overlap((ctx) => edit.setSettings(change, ctx)))}
				settings={held.data.settings}
				workspace={place.workspace}
			/>
		);
	},
	Reset: ({ className, ...place }) => {
		const { t } = useMessages(messages);
		const hold = useThing(WorktreesKind, place.workspace, idOf(WorktreesKind, place.row), []);
		const held = hold.kind === "ready" ? hold.held : undefined;
		const edit = held?.can.edit;
		const action = useAction(held);
		return (
			<ValueRow
				control={
					edit && (
						<Button
							aria-label={t("resetNamed", t("defaultMode"))}
							className={className}
							data-gd-settings-reset={defaultMode.part}
							density="compact"
							hierarchy="tertiary"
							onClick={() => void action.overlap((ctx) => edit.setSettings({ defaultMode: null }, ctx))}
						>
							{t("reset")}
						</Button>
					)
				}
				description={action.error}
				label={t("defaultMode")}
			/>
		);
	},
};

const commonSettings: readonly CommonSetting[] = [
	setting("upTo", 20, true),
	defaultMode,
	setting("instructions", 60, false),
];

const CommonSettings = gitPlugin.registry<readonly CommonSetting[], readonly CommonSetting[]>("common-settings", {
	version: 1,
});

export const commonFacet: Parameters<typeof defineFacet>[0] = (host, self) => {
	host.serve(CommonSettings, { compose: (table) => table[0]?.value ?? [] });
	self.contribute(CommonSettings, commonSettings);
};
