// Global's first page: what asks for the person, what people reach for most, what they changed, and the screens that
// are elsewhere.
import { Button, IconButton, SegmentedControl } from "@earendil-works/elanor-react";
import { idOf, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ChevronRightIcon,
	ErrorLine,
	PiSettings,
	RowList,
	useAction,
	useHeld,
	useMe,
	useMessages,
	useMessageText,
	useRegistry,
	useThing,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import {
	messages as chromeMessages,
	MeModalRoute,
	type MeSection,
	meRoute,
	Theme,
} from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { type PreferenceView, PreferenceViews, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { RemoveIcon } from "../icons.tsx";
import { useTouch } from "../layout.ts";
import { messages } from "../messages.ts";
import { PIECES } from "../pieces.ts";
import { type Device, SIZES } from "../sizes.ts";
import { useOptimisticSizes } from "../text-sizes.tsx";
import { useCommonSettings } from "./common-settings.ts";
import { type Entries, type Entry, useNeedsSignIn } from "./entries.ts";
import { Fold } from "./fold.tsx";
import { useLookValues } from "./look-values.ts";
import styles from "./screen.module.css";

/** The preferences Common offers after the theme, in this order. */
const MENUS = ["pi.chrome.language", "pi.transcript.detail"];

export function Common({
	workspace,
	entries,
	onEntry,
}: {
	readonly workspace: WorkspaceId;
	readonly entries: Entries;
	readonly onEntry: (thing: ThingId) => void;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const views = useRegistry(PreferenceViews) ?? [];
	const theme = views.find((view) => view.preference.name === Theme.name);
	const all = entries.above ?? [];
	const defaults = all.find(({ row }) => row.kind === SessionDefaultsKind.name && row.letIn);
	const theirs = useCommonSettings().flatMap((setting) => {
		const row = all.find(({ row }) => row.kind === setting.kind && row.letIn)?.row;
		return row ? [{ ...setting, row }] : [];
	});
	const [differing, setDiffering] = useState<ReadonlySet<string>>(new Set());
	const report = useCallback(
		(part: string, differs: boolean) =>
			setDiffering((before) => {
				if (before.has(part) === differs) return before;
				const next = new Set(before);
				if (differs) next.add(part);
				else next.delete(part);
				return next;
			}),
		[],
	);
	return (
		<>
			<h2>{t("screenCommon")}</h2>
			{all
				.filter(({ row }) => row.implements === ModelProvider.name && row.letIn)
				.map((entry) => (
					<NeedsSignIn entry={entry} key={entry.row.thing} onEntry={onEntry} workspace={workspace} />
				))}
			<div className={styles.card} data-gd-settings-preferences="">
				<RowList>
					{theme ? <ThemeRow label={text(theme.title)} /> : null}
					{MENUS.flatMap((name) => views.filter((view) => view.preference.name === name)).map(
						({ preference, title, description, component: Row }) => (
							<Row
								description={description === undefined ? undefined : text(description)}
								key={preference.name}
								label={text(title)}
							/>
						),
					)}
				</RowList>
			</div>
			<section>
				<h3 className={styles.heading}>{t("screenSessions")}</h3>
				<div className={styles.card}>
					<RowList>
						{defaults ? (
							<NewSessionModel entry={defaults} onEntry={onEntry} report={report} workspace={workspace} />
						) : null}
						<ConversationSize entries={all} workspace={workspace} />
						{theirs.map(({ part, row, Row }) => (
							<Row key={part} report={report} row={row} workspace={workspace} />
						))}
					</RowList>
				</div>
			</section>
			<Changed differing={differing} entries={all} report={report} views={views} workspace={workspace}>
				{defaults && differing.has(NEW_MODEL) ? <ResetNewModel entry={defaults} workspace={workspace} /> : null}
				{theirs
					.filter(({ part }) => differing.has(part))
					.map(({ part, row, Reset }) => (
						<Reset className={styles.quietButton!} key={part} row={row} workspace={workspace} />
					))}
			</Changed>
			<Elsewhere />
		</>
	);
}

const THEMES = ["system", "light", "dark"] as const;

function ThemeRow({ label }: { readonly label: string }) {
	const { t } = useMessages(chromeMessages);
	const [theme, set] = usePreference(Theme);
	const action = useAction();
	return (
		<ValueRow
			control={
				<SegmentedControl.Root<(typeof THEMES)[number]>
					aria-label={label}
					density="compact"
					onValueChange={([next]) => next && void action.overlap((ctx) => set(next, ctx))}
					value={[theme]}
				>
					{THEMES.map((value) => (
						<SegmentedControl.Item data-gd-settings-theme={value} key={value} value={value}>
							{t(value)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			}
			description={action.error}
			label={label}
		/>
	);
}

function NeedsSignIn({
	workspace,
	entry,
	onEntry,
}: {
	readonly workspace: WorkspaceId;
	readonly entry: Entry;
	readonly onEntry: (thing: ThingId) => void;
}) {
	const { t } = useMessages(messages);
	if (!useNeedsSignIn(workspace, entry)) return null;
	return (
		<button
			className={styles.needs}
			data-gd-settings-needs={entry.row.thing}
			onClick={() => onEntry(entry.row.thing)}
			type="button"
		>
			<WarningIcon />
			<span>{t("screenSignInAgain", entry.title)}</span>
			<ChevronRightIcon />
		</button>
	);
}

/** The part of what differs that the model for new sessions is: it starts as none. */
const NEW_MODEL = "new-model";

/** The model new sessions start with, `null` for none chosen, `undefined` while loading. */
function useNewModel(workspace: WorkspaceId, entry: Entry) {
	const hold = useThing(SessionDefaultsKind, workspace, idOf(SessionDefaultsKind, entry.row), ["defaults"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const chosen = held?.data.defaults.model;
	const provider = useHeld(ModelProvider.contract, chosen ? { workspace, thing: chosen.provider } : undefined, [
		"models",
	]);
	const name =
		provider.kind === "ready"
			? provider.held.data.models.rows.find(({ model }) => model === chosen?.model)?.name
			: undefined;
	return { held, chosen, name: name ?? chosen?.model };
}

function NewSessionModel({
	workspace,
	entry,
	onEntry,
	report,
}: {
	readonly workspace: WorkspaceId;
	readonly entry: Entry;
	readonly onEntry: (thing: ThingId) => void;
	readonly report: (part: string, differs: boolean) => void;
}) {
	const { t } = useMessages(messages);
	const { chosen, name } = useNewModel(workspace, entry);
	const differs = chosen !== undefined && chosen !== null;
	useEffect(() => report(NEW_MODEL, differs), [differs, report]);
	return (
		<ValueRow
			data={{ "data-gd-settings-new-model": "" }}
			label={t("screenNewModel")}
			onChoose={() => onEntry(entry.row.thing)}
			value={chosen === null ? t("screenNewModelAsked") : name}
		/>
	);
}

function ResetNewModel({ workspace, entry }: { readonly workspace: WorkspaceId; readonly entry: Entry }) {
	const { t } = useMessages(messages);
	const { held, name } = useNewModel(workspace, entry);
	const edit = held?.can.edit;
	const action = useAction(held);
	const label = t("screenNewModel");
	return (
		<ResetRow
			description={action.error}
			id={NEW_MODEL}
			label={label}
			reset={edit && (() => void action.run((ctx) => edit.setFields({ model: null }, ctx)))}
			value={name}
		/>
	);
}

function ConversationSize({
	workspace,
	entries,
}: {
	readonly workspace: WorkspaceId;
	readonly entries: readonly Entry[];
}) {
	const { t } = useMessages(messages);
	const device: Device = useTouch() ? "phone" : "computer";
	const { held } = useLookValues(workspace, entries);
	const edit = held?.can.edit;
	const action = useAction(held);
	const [sizes, set] = useOptimisticSizes(
		held?.data.sizes,
		edit &&
			((area, device, value) =>
				action.overlap((ctx) => edit.change({ sizes: { [area]: { [device]: value } } }, ctx))),
	);
	if (sizes === undefined) return null;
	const value = sizes.conversation[device];
	const { min, max } = SIZES.conversation;
	const what = t(device === "phone" ? "sizeOnPhone" : "sizeOnComputer", { size: t("conversationSize") });
	return (
		<ValueRow
			control={
				<span className={styles.stepper}>
					<IconButton
						aria-label={t("sizeSmaller", { what })}
						data-gd-settings-smaller=""
						disabled={set === undefined || value <= min}
						hierarchy="secondary"
						onClick={() => set?.("conversation", device, value - 1)}
					>
						<RemoveIcon />
					</IconButton>
					<output>{value} px</output>
					<IconButton
						aria-label={t("sizeBigger", { what })}
						data-gd-settings-bigger=""
						disabled={set === undefined || value >= max}
						hierarchy="secondary"
						onClick={() => set?.("conversation", device, value + 1)}
					>
						<AddIcon />
					</IconButton>
				</span>
			}
			data={{ "data-gd-settings-size": device }}
			description={action.error ?? t(device === "phone" ? "screenOnPhones" : "screenOnComputers")}
			label={t("screenTextSize")}
		/>
	);
}

function Changed({
	workspace,
	entries,
	views,
	differing,
	report,
	children,
}: {
	readonly workspace: WorkspaceId;
	readonly entries: readonly Entry[];
	readonly views: readonly PreferenceView[];
	/** The preferences and other plugins' settings that differ, as their rows report. */
	readonly differing: ReadonlySet<string>;
	readonly report: (part: string, differs: boolean) => void;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const { held, changed } = useLookValues(workspace, entries);
	const edit = held?.can.edit;
	const action = useAction(held);
	const [open, setOpen] = useState(false);
	const count = differing.size + (changed ? changed.pieces.length + changed.sizes.length : 0);
	const reset = (id: string, label: string, value: string, run: () => void) => (
		<ResetRow id={id} key={id} label={label} reset={edit && run} value={value} />
	);
	const watchers = views.map(({ preference }) => (
		<Watch key={preference.name} preference={preference} report={report} />
	));
	if (count === 0) return watchers;
	return (
		<div className={styles.card} data-gd-settings-changed={count}>
			{watchers}
			<Fold
				data={{ "data-gd-settings-changed-fold": "" }}
				head={
					<>
						<span className={styles.name}>{t("screenChanged")}</span>
						<span className={styles.state}>{count}</span>
					</>
				}
				onToggle={() => setOpen(!open)}
				open={open}
			>
				<RowList>
					{views
						.filter(({ preference }) => differing.has(preference.name))
						.map((view) => (
							<ChangedPreference key={view.preference.name} view={view} />
						))}
					{changed?.pieces.map((piece) =>
						reset(piece, t(`${piece}Name`), t(held!.data.look[piece] ? "valueOn" : "valueOff"), () =>
							action.overlap((ctx) => edit!.change({ [piece]: PIECES[piece].on }, ctx)),
						),
					)}
					{children}
					{changed?.sizes.map((size) =>
						reset(
							`${size.area}-${size.device}`,
							t(size.device === "phone" ? "sizeOnPhone" : "sizeOnComputer", { size: t(`${size.area}Size`) }),
							`${held!.data.sizes[size.area][size.device]} px`,
							() =>
								action.overlap((ctx) =>
									edit!.change(
										{ sizes: { [size.area]: { [size.device]: SIZES[size.area][size.device] } } },
										ctx,
									),
								),
						),
					)}
				</RowList>
				<ErrorLine text={action.error} />
			</Fold>
		</div>
	);
}

/** Says whether a preference differs from its default, so that the count is right while the fold is closed. */
function Watch({
	preference,
	report,
}: {
	readonly preference: PreferenceView["preference"];
	readonly report: (name: string, differs: boolean) => void;
}) {
	const [value] = usePreference(preference);
	const differs = JSON.stringify(value) !== JSON.stringify(preference.default);
	useEffect(() => report(preference.name, differs), [preference.name, differs, report]);
	return null;
}

function ChangedPreference({ view }: { readonly view: PreferenceView }) {
	const text = useMessageText();
	const [, set] = usePreference(view.preference);
	const action = useAction();
	return (
		<ResetRow
			description={action.error}
			id={view.preference.name}
			label={text(view.title)}
			reset={() => void action.run((ctx) => set(view.preference.default, ctx))}
		/>
	);
}

/** One changed value with its way back to the default; without `reset` it only shows. */
function ResetRow({
	id,
	label,
	reset,
	value,
	description,
}: {
	readonly id: string;
	readonly label: string;
	readonly reset: (() => void) | undefined;
	readonly value?: string | undefined;
	readonly description?: string | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<ValueRow
			control={
				reset === undefined ? undefined : (
					<Button
						aria-label={t("screenResetNamed", label)}
						className={styles.quietButton}
						data-gd-settings-reset={id}
						density="compact"
						hierarchy="tertiary"
						onClick={reset}
					>
						{t("screenReset")}
					</Button>
				)
			}
			description={description}
			label={label}
			value={value}
		/>
	);
}

/** The person's own screens and Pi's, which are elsewhere. */
function Elsewhere() {
	const { t } = useMessages(messages);
	const me = useMe();
	const href = useModalRouteHref();
	const rows = useRegistry(PiSettings) ?? [];
	if (me?.kind !== "person") return null;
	const mine = [
		["profile", "screenProfile", { kind: "profile" }],
		["preferences", "screenPreferences", { kind: "preferences" }],
		["keys", "screenKeys", { kind: "section", name: "keys" }],
		["sign-ins", "screenSignIns", { kind: "sign-ins" }],
	] as const satisfies readonly (readonly [string, string, MeSection])[];
	return (
		<section>
			<h3 className={styles.heading}>{t("screenElsewhere")}</h3>
			<div className={styles.chips}>
				<RowList data={{ "data-gd-settings-elsewhere": "" }}>
					{mine.map(([id, words, section]) => (
						<ValueRow
							data={{ "data-gd-settings-link": id }}
							href={href(MeModalRoute, meRoute.format(section))}
							key={id}
							label={t(words)}
						/>
					))}
					{me.owner ? rows.map(({ part, component: Row }) => <Row key={part} />) : null}
				</RowList>
			</div>
		</section>
	);
}
