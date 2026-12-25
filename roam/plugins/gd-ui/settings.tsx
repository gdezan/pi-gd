import { Button, Collapsible, IconButton, Switch } from "@earendil-works/elanor-react";
import { bool } from "@earendil-works/pi-roam/v1";
import {
	ConfirmPopover,
	ErrorLine,
	ExpandMoreIcon,
	plugin,
	RestartAltIcon,
	type ThingSettingsProps,
	useAction,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useId, useRef } from "react";
import { cell } from "./cell.ts";
import { changedCount, changedOf } from "./changed.ts";
import type { GdUiKind, LookChange } from "./contract.ts";
import { messages } from "./messages.ts";
import { GROUPS, type Group, type Look, needOf, PIECE_NAMES, PIECES, type Piece } from "./pieces.ts";
import styles from "./settings.module.css";
import { sizesOf } from "./sizes.ts";
import { TextSizes } from "./text-sizes.tsx";

export const SETTINGS_READ = ["look", "sizes"] as const;

const GroupOpen = plugin("gdezan.gd-ui").pageSlot<boolean>("settings-group", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

type Change = (change: LookChange) => void;

/** The switch a search result asks to see: its group unfolds and it is scrolled to, once. */
export const shownPiece = cell<Piece | undefined>(undefined);
/** Past the group's unfolding, so that the row is where it will be. */
const UNFOLDED_MS = 240;

export function GdUiSettings({ held, readOnly }: ThingSettingsProps<typeof GdUiKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { look, sizes } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const changed = changedOf(look, sizes);
	const count = changedCount(look, sizes);
	const names = [
		...changed.pieces.map((piece) => t(`${piece}Name`)),
		...changed.sizes.map(({ area, device }) =>
			t(device === "phone" ? "sizeOnPhone" : "sizeOnComputer", { size: t(`${area}Size`) }),
		),
	];
	return (
		<div className={styles.page}>
			<p className={styles.lead}>{t("note")}</p>
			<TextSizes
				look={look}
				resize={
					edit &&
					((area, device, value) =>
						action.overlap((ctx) => edit.change({ sizes: { [area]: { [device]: value } } }, ctx)))
				}
				sizes={sizes}
			/>
			<section>
				<h3 className={styles.heading}>{t("showsGroup")}</h3>
				<div className={styles.card}>
					{GROUPS.map((group) => (
						<PieceGroup
							change={edit && ((change) => void action.overlap((ctx) => edit.change(change, ctx)))}
							group={group}
							key={group}
							look={look}
						/>
					))}
				</div>
			</section>
			{edit === undefined ? null : (
				<ConfirmPopover
					act={t("resetAll")}
					onConfirm={async (ctx) => {
						const pieces = Object.fromEntries(changed.pieces.map((piece) => [piece, PIECES[piece].on]));
						await edit.change({ ...pieces, sizes: sizesOf({}) }, ctx);
					}}
					text={t("resetAllText", { names: names.join(", ") })}
					title={t("resetAllTitle", { count })}
					trigger={
						<Button
							className={styles.resetAll}
							data-gd-reset-all
							data-idle={count === 0 ? "" : undefined}
							density="compact"
							hierarchy="tertiary"
							iconStart={<RestartAltIcon />}
						>
							{t("resetAll")}
						</Button>
					}
				/>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

function PieceGroup({
	group,
	look,
	change,
}: {
	readonly group: Group;
	readonly look: Look;
	readonly change: Change | undefined;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = usePageSlot(GroupOpen, group);
	const asked = shownPiece.use();
	const wanted = asked !== undefined && PIECES[asked].group === group;
	useEffect(() => {
		if (wanted) setOpen(true);
	}, [wanted, setOpen]);
	const pieces = PIECE_NAMES.filter((piece) => PIECES[piece].group === group);
	const on = pieces.filter((piece) => look[piece]).length;
	const changed = pieces.filter((piece) => look[piece] !== PIECES[piece].on).length;
	return (
		<Collapsible.Root className={styles.group} onOpenChange={setOpen} open={open}>
			<h4>
				<Collapsible.Trigger className={styles.head} data-gd-group={group}>
					<span className={styles.groupName}>{t(`${group}Group`)}</span>
					<span className={styles.count}>{t("groupOn", { on, total: pieces.length })}</span>
					{changed === 0 ? null : <span className={styles.changed}>{t("groupChanged", { count: changed })}</span>}
					<ExpandMoreIcon />
				</Collapsible.Trigger>
			</h4>
			<Collapsible.Panel className={styles.panel}>
				<ul className={styles.rows}>
					{pieces.map((piece) => (
						<PieceRow change={change} key={piece} look={look} piece={piece} />
					))}
				</ul>
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

function PieceRow({
	piece,
	look,
	change,
}: {
	readonly piece: Piece;
	readonly look: Look;
	readonly change: Change | undefined;
}) {
	const { t } = useMessages(messages);
	const id = useId();
	const control = useRef<HTMLSpanElement>(null);
	const row = useRef<HTMLLIElement>(null);
	const asked = shownPiece.use() === piece;
	useEffect(() => {
		if (!asked) return;
		const timer = setTimeout(() => {
			row.current?.scrollIntoView({ block: "center" });
			control.current?.focus({ preventScroll: true });
			shownPiece.set(undefined);
		}, UNFOLDED_MS);
		return () => clearTimeout(timer);
	}, [asked]);
	const need = needOf(piece);
	const idle = need !== undefined && !look[need];
	const on = look[piece];
	const designed = PIECES[piece].on;
	const name = t(`${piece}Name`);
	return (
		<li
			className={styles.row}
			data-gd-row={piece}
			data-idle={idle ? "" : undefined}
			data-part={need === undefined ? undefined : ""}
			ref={row}
		>
			<div className={styles.words}>
				<div className={styles.name}>
					<span id={`${id}name`}>{name}</span>
					{change === undefined || on === designed ? null : (
						<IconButton
							aria-label={t(designed ? "pieceResetOn" : "pieceResetOff", { name })}
							className={styles.reset}
							data-gd-reset
							hierarchy="tertiary"
							onClick={() => {
								control.current?.focus();
								change({ [piece]: designed });
							}}
						>
							<RestartAltIcon />
						</IconButton>
					)}
				</div>
				<span className={styles.line} id={`${id}line`}>
					{t(`${piece}Line`)}
				</span>
			</div>
			{change === undefined ? (
				<span className={styles.value} data-gd-value>
					{t(on ? "valueOn" : "valueOff")}
				</span>
			) : (
				<>
					<Switch.Root
						aria-describedby={`${id}line`}
						aria-labelledby={`${id}name`}
						checked={on}
						className={styles.switch}
						data-gd-switch={piece}
						disabled={idle}
						id={id}
						onCheckedChange={(next) => change({ [piece]: next })}
						ref={control}
					>
						<Switch.Thumb />
					</Switch.Root>
					{/* biome-ignore lint/a11y/noLabelWithoutControl: covers the row under the reset button, which may not be inside a label; the switch is named by the row's words. */}
					<label aria-hidden className={styles.press} htmlFor={id} />
				</>
			)}
		</li>
	);
}
