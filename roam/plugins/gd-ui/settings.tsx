import {
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { Fragment } from "react";
import type { GdUiKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { GROUPS, needOf, PIECE_NAMES, PIECES } from "./pieces.ts";
import { TextSizes } from "./text-sizes.tsx";

export const SETTINGS_READ = ["look", "sizes"] as const;

export function GdUiSettings({ held, readOnly }: ThingSettingsProps<typeof GdUiKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { look, sizes } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	return (
		<>
			<RowNote>{t("note")}</RowNote>
			<TextSizes
				look={look}
				resize={
					edit &&
					((area, device, value) =>
						action.overlap((ctx) => edit.change({ sizes: { [area]: { [device]: value } } }, ctx)))
				}
				sizes={sizes}
			/>
			{GROUPS.map((group) => (
				<Fragment key={group}>
					<RowHeading>{t(`${group}Group`)}</RowHeading>
					<RowList>
						{PIECE_NAMES.filter((piece) => PIECES[piece].group === group).map((piece) => {
							const need = needOf(piece);
							return (
								<SwitchRow
									checked={look[piece]}
									data={{ "data-gd-switch": piece }}
									description={t(`${piece}Line`)}
									disabled={need !== undefined && !look[need]}
									key={piece}
									label={t(`${piece}Name`)}
									onChange={
										edit === undefined
											? undefined
											: (on) => void action.overlap((ctx) => edit.change({ [piece]: on }, ctx))
									}
								/>
							);
						})}
					</RowList>
				</Fragment>
			))}
			<ErrorLine text={action.error} />
		</>
	);
}
