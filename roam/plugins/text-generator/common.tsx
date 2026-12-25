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
import { SwitchRow, useAction, useMessages, useThing, ValueRow } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, useEffect } from "react";
import { DEFAULT_SETTINGS, type Settings, TextGeneratorKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { textGeneratorPlugin } from "./plugin.ts";
import { SETTINGS_READ } from "./settings.tsx";

type Place = { readonly workspace: WorkspaceId; readonly row: ManagedRow };

type CommonSetting = {
	readonly part: string;
	readonly order: number;
	readonly kind: KindName;
	readonly title: MessageData;
	readonly Row: ComponentType<Place & { readonly report: (part: string, differs: boolean) => void }>;
	readonly Reset: ComponentType<Place & { readonly className: string }>;
};

function useSettings({ workspace, row }: Place) {
	const hold = useThing(TextGeneratorKind, workspace, idOf(TextGeneratorKind, row), SETTINGS_READ);
	return hold.kind === "ready" ? hold.held : undefined;
}

/** `shown`: its switch's line, on a setting Common offers. */
function setting(field: keyof Settings, order: number, shown?: "namesLine" | "suggestionsShort"): CommonSetting {
	const part = `gdezan.text-generator.${field}`;
	return {
		part,
		order,
		kind: TextGeneratorKind.name,
		title: messages.message(field),
		Row: ({ report, ...place }) => {
			const { t } = useMessages(messages);
			const held = useSettings(place);
			const edit = held?.can.edit;
			const action = useAction(held);
			const value = held?.data.settings[field];
			const differs = held !== undefined && JSON.stringify(value) !== JSON.stringify(DEFAULT_SETTINGS[field]);
			useEffect(() => {
				report(part, differs);
				return () => report(part, false);
			}, [differs, report]);
			if (shown === undefined || typeof value !== "boolean") return null;
			return (
				<SwitchRow
					checked={value}
					data={{ "data-text-generator-common": field }}
					description={action.error ?? t(shown)}
					label={t(field)}
					onChange={edit && ((on) => void action.overlap((ctx) => edit.setFields({ [field]: on }, ctx)))}
				/>
			);
		},
		Reset: ({ className, ...place }) => {
			const { t } = useMessages(messages);
			const hold = useThing(TextGeneratorKind, place.workspace, idOf(TextGeneratorKind, place.row), []);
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

const commonSettings: readonly CommonSetting[] = [
	setting("suggestions", 10, "suggestionsShort"),
	setting("names", 30, "namesLine"),
	setting("model", 40),
	setting("nameInstructions", 50),
];

const CommonSettings = textGeneratorPlugin.registry<readonly CommonSetting[], readonly CommonSetting[]>(
	"common-settings",
	{
		version: 1,
	},
);

export const commonFacet: Parameters<typeof defineFacet>[0] = (host, self) => {
	host.serve(CommonSettings, { compose: (table) => table[0]?.value ?? [] });
	self.contribute(CommonSettings, commonSettings);
};
