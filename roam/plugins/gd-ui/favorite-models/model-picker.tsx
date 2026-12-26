// Pi Roam's model picker with favorites: before anything is typed its list has only the starred models (all of them
// while none is), and a search covers every model. Pi Roam hands a replacement no built-in picker to wrap, so the rest
// is its own (`plugins/providers/model-picker.tsx`, 1.11.0), to compare when Pi Roam changes it.

import {
	Button,
	Dropdown,
	type DropdownTriggerProps,
	SearchableDropdown,
	type SearchableDropdownTriggerProps,
	Skeleton,
	Text,
} from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ModelChoice, THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import { type ModelInfo, ModelProvider, type ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import {
	AddThing,
	CheckIcon,
	ErrorLine,
	RowSheet,
	SmartToyIcon,
	useMessages,
	useNarrowViewport,
	usePopup,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import type { ModelPickerHandle, ModelPickerProps, ModelPickerVariant } from "@earendil-works/pi-roam/v1/web/providers";
import {
	memo,
	type ReactNode,
	type Ref,
	useCallback,
	useContext,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { ThinkingModeProps } from "../contract.web.ts";
import { useShows } from "../look.tsx";
import { ComposerWhere, thinkingMode } from "../machine-in-use.tsx";
import { type Favorites, useFavorites } from "./favorites.ts";
import { messages } from "./messages.ts";
import { favoriteGroups, groupedModels, type ListedModel, type ModelGroup, rankedModels } from "./model-list.ts";
import styles from "./model-picker.module.css";
import { useReturnFocus } from "./return-focus.ts";
import { StarIcon } from "./star-icon.tsx";

/** A thinking level (the harness's). */
type ThinkingLevel = ModelChoice["thinking"];
type PickerLevel = ThinkingLevel | "persistent";
type Mode = Parameters<ThinkingModeProps["children"]>[0];
const WITH_PERSISTENT = [...THINKING_LEVELS, "persistent"] as const;
const NO_FAVORITES: Favorites = { keys: new Set(), toggle: undefined, error: undefined };

/** The level a model picked starts with when the choice had none. */
const DEFAULT_LEVEL: ThinkingLevel = "medium";

type OfferedModel = { readonly providerLabel: string; readonly model: ModelInfo };

/** The model `choice` names among `models`; `undefined`: not offered there. */
function offeredModel(models: readonly ProviderRows[], choice: ModelChoice): OfferedModel | undefined {
	const row = models.find(({ provider }) => provider === choice.provider);
	const model = row?.models.find((info) => info.model === choice.model);
	return row === undefined || model === undefined ? undefined : { providerLabel: row.name, model };
}

const anyOffered = (models: readonly ProviderRows[]): boolean => models.some((row) => row.models.length > 0);

export function ModelPickerView(props: ModelPickerProps) {
	const where = useContext(ComposerWhere);
	const Provider = thinkingMode.use();
	const picker: ThinkingModeProps["children"] = (mode) => <Picker {...props} mode={mode} />;
	if (Provider === undefined || where === undefined || props.variant !== "ghost" || props.value === null)
		return picker();
	return (
		<Provider where={where} value={props.value}>
			{picker}
		</Provider>
	);
}

function Picker({
	mode,
	models,
	value,
	onChange,
	onNone,
	returnFocus,
	variant = "field",
	addProvidersAt,
	ref,
}: ModelPickerProps & { readonly mode: Mode }) {
	const { t } = useMessages(messages);
	// Held from the picker's mount, so the favorites are there when its list opens.
	const saved = useFavorites();
	const favorites = useShows("favorites") ? saved : NO_FAVORITES;
	if (models === undefined) {
		return (
			<Group state="loading" variant={variant}>
				{variant === "ghost" ? <GhostLoading /> : <FieldLoading />}
			</Group>
		);
	}
	// No models (no providers, or providers whose accounts offer none): read only, an empty choice says so (in a toolbar
	// nothing: the composer says it above its field) and a choice made still shows; a picker that can change opens all
	// the same, its list saying there are none, with the way to add a model provider.
	if (value === null && !anyOffered(models) && onChange === undefined) {
		return variant === "ghost" ? null : <Text data-providers-picker="none">{t("noProviders")}</Text>;
	}
	const chosen = value === null ? undefined : offeredModel(models, value);
	if (variant === "rows")
		return (
			<Rows
				chosen={chosen}
				favorites={favorites}
				models={models}
				onChange={onChange}
				onNone={onNone}
				value={value}
			/>
		);
	if (onChange === undefined) {
		return (
			<Group state="read" variant={variant}>
				<span className={`${partClass("model", variant)} ${styles.text}`} data-providers-picker="read">
					<ModelLabel chosen={chosen} none={t("noModel")} value={value} variant={variant} />
				</span>
				{value !== null && levelsShown(chosen) ? (
					<span className={`${partClass("thinking", variant)} ${styles.text}`} data-providers-picker="read">
						<LevelText level={mode?.on ? "persistent" : value.thinking} />
					</span>
				) : null}
			</Group>
		);
	}
	return (
		<Group state="pick" variant={variant}>
			<PickModel
				addProvidersAt={addProvidersAt}
				chosen={chosen}
				favorites={favorites}
				handle={ref}
				mode={mode}
				models={models}
				onChange={onChange}
				onNone={onNone}
				returnFocus={returnFocus}
				value={value}
				variant={variant}
			/>
			{value !== null && levelsShown(chosen) ? (
				<PickLevel mode={mode} onChange={onChange} returnFocus={returnFocus} value={value} variant={variant} />
			) : null}
		</Group>
	);
}

/**
 * The picker as settings rows: "Model" and, for a reasoning model or one not offered, "Thinking", each its value at the
 * end. On phones the searchable list opens in a drawer; Thinking stays a short dropdown.
 */
function Rows({
	models,
	value,
	chosen,
	favorites,
	onChange,
	onNone,
}: {
	readonly favorites: Favorites;
	readonly models: readonly ProviderRows[];
	readonly value: ModelChoice | null;
	readonly chosen: OfferedModel | undefined;
	readonly onChange: ((choice: ModelChoice) => void) | undefined;
	readonly onNone: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const level = value !== null && levelsShown(chosen);
	if (onChange === undefined)
		return (
			<>
				<ValueRow
					label={t("model")}
					value={<ModelLabel chosen={chosen} none={t("noModel")} value={value} variant="rows" />}
				/>
				{level ? <ValueRow label={t("thinking")} value={value.thinking} /> : null}
			</>
		);
	return (
		<>
			<EditableModel
				chosen={chosen}
				favorites={favorites}
				models={models}
				onChange={onChange}
				onNone={onNone}
				value={value}
			/>
			{level ? (
				<ValueRow
					control={<PickLevel onChange={onChange} returnFocus={undefined} value={value} variant="rows" />}
					label={t("thinking")}
				/>
			) : null}
		</>
	);
}

/** A model choice that can change, in a sheet or a popover. */
type ModelSelection = {
	readonly mode?: Mode;
	readonly favorites: Favorites;
	readonly models: readonly ProviderRows[];
	readonly value: ModelChoice | null;
	readonly onChange: (choice: ModelChoice) => void;
	readonly onNone: (() => void) | undefined;
};

/** An open sheet stays visible as a modal on widening. Read-only rows unmount its owner, closing it. */
function EditableModel(props: ModelSelection & { readonly chosen: OfferedModel | undefined }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [open, setOpen] = useState(false);
	const desktop = useRef<HTMLButtonElement>(null);
	const wasOpen = useRef(false);
	// On widening, dismissal replaces the button the sheet would focus with the desktop trigger.
	useLayoutEffect(() => {
		if (wasOpen.current && !open) desktop.current?.focus({ preventScroll: true });
		wasOpen.current = open;
	}, [open]);
	if (!narrow && !open)
		return <ValueRow label={t("model")} control={<PickModel {...props} rowTrigger={desktop} variant="rows" />} />;
	return (
		<>
			<ValueRow
				label={t("model")}
				data={{ "data-providers-model-trigger": "", "data-providers-picker": "pick" }}
				onChoose={() => setOpen(true)}
				value={<ModelLabel chosen={props.chosen} none={t("chooseModel")} value={props.value} variant="rows" />}
			/>
			{open ? <SheetModels {...props} onClose={() => setOpen(false)} /> : null}
		</>
	);
}

/** Keep the query above the frame: on widening the Settings bottom drawer becomes a modal. */
function SheetModels({
	onClose,
	chosen,
	...selection
}: ModelSelection & { readonly chosen: OfferedModel | undefined; readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const { choices, query } = useModelList(selection);
	// Fit a short list on open, but don't move search down each time a keystroke leaves fewer results.
	const body = useRef<HTMLDivElement>(null);
	const [height, setHeight] = useState<number>();
	return (
		<RowSheet
			Icon={SmartToyIcon}
			title={t("model")}
			line={<ModelLabel chosen={chosen} none={t("noModel")} value={selection.value} variant="rows" />}
			onClose={onClose}
		>
			{({ close }) => {
				const { root, shown } = choices(close);
				return (
					<div
						className={styles.sheet}
						data-providers-models=""
						ref={body}
						style={{ blockSize: shown.searching ? height : undefined }}
					>
						<SearchableDropdown.Root
							{...root}
							inline
							open
							inputValue={query}
							onInputValueChange={(next) => {
								if (!shown.searching) setHeight(body.current?.offsetHeight);
								root.onInputValueChange(next);
							}}
						>
							<ModelList {...shown} add={undefined} />
						</SearchableDropdown.Root>
					</div>
				);
			}}
		</RowSheet>
	);
}

/**
 * The picker's parts together. In a form, a group (a `fieldset`) named "Model": its controls carry their own names
 * (model, thinking level, search), so a caller captions it and never wraps it as a field's one control (a field would
 * lend both triggers its id and label). In a toolbar, the parts alone: the toolbar lays them out, as the composer's
 * footer does its controls (Elanor's gaps between them, its cut when narrow). Each part carries its state too
 * (`data-providers-picker`), which is the one mark a toolbar's picker has.
 */
function Group({
	state,
	variant,
	children,
}: {
	readonly state: "loading" | "read" | "pick";
	readonly variant: ModelPickerVariant;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	if (variant === "ghost") return children;
	return (
		<fieldset
			aria-busy={state === "loading" ? true : undefined}
			aria-label={t("model")}
			className={styles.picker}
			data-providers-picker={state}
		>
			{children}
		</fieldset>
	);
}

/**
 * A part's classes: the model's or the thinking level's and its look's (`field`, `ghost`), or a settings row's value.
 *
 */
function partClass(part: "model" | "thinking", variant: ModelPickerVariant): string {
	return variant === "rows" ? styles.row : `${styles[part]} ${styles[variant]}`;
}

const NO_ITEMS: readonly never[] = [];

/**
 * A toolbar's triggers while the models load, so the row keeps its height; inert (nothing to open yet, nothing to
 * read). A ghost trigger has no fill: a skeleton for its text, as Max's spec shows.
 */
function GhostLoading() {
	const { t } = useMessages(messages);
	return (
		<>
			<SearchableDropdown.Root items={NO_ITEMS}>
				<ModelTrigger data-providers-picker="loading" inert variant="ghost">
					<Skeleton>{t("modelSkeleton")}</Skeleton>
				</ModelTrigger>
			</SearchableDropdown.Root>
			<Dropdown.Root>
				<LevelTrigger data-providers-picker="loading" inert variant="ghost">
					<Skeleton>{DEFAULT_LEVEL}</Skeleton>
				</LevelTrigger>
			</Dropdown.Root>
		</>
	);
}

/**
 * A form's triggers while the models load, so the row keeps its height; inert. A text skeleton would not show on a
 * field trigger's fill, which is the skeleton's own colour: a skeleton over the whole trigger, as Elanor's Skeleton
 * covers a control.
 */
function FieldLoading() {
	const { t } = useMessages(messages);
	return (
		<>
			<SearchableDropdown.Root items={NO_ITEMS}>
				<Skeleton className={styles.model}>
					<ModelTrigger data-providers-picker="loading" inert variant="field">
						<span>{t("modelSkeleton")}</span>
					</ModelTrigger>
				</Skeleton>
			</SearchableDropdown.Root>
			<Dropdown.Root>
				<Skeleton className={styles.thinking}>
					<LevelTrigger data-providers-picker="loading" inert variant="field">
						<span>{DEFAULT_LEVEL}</span>
					</LevelTrigger>
				</Skeleton>
			</Dropdown.Root>
		</>
	);
}

/** The model's trigger in `variant`'s look, its text `children`: the one to pick with and the loading one. */
function ModelTrigger({
	variant,
	children,
	...props
}: Omit<SearchableDropdownTriggerProps, "className" | "variant" | "density"> & {
	readonly variant: ModelPickerVariant;
}) {
	return (
		<SearchableDropdown.Trigger {...props} {...triggerLook(variant)} className={partClass("model", variant)}>
			{children}
			{variant === "ghost" ? null : <SearchableDropdown.Icon />}
		</SearchableDropdown.Trigger>
	);
}

/** The thinking level's trigger in `variant`'s look, its text `children`: the one to pick with and the loading one. */
function LevelTrigger({
	variant,
	children,
	...props
}: Omit<DropdownTriggerProps, "className" | "variant" | "density"> & { readonly variant: ModelPickerVariant }) {
	return (
		<Dropdown.Trigger {...props} {...triggerLook(variant)} className={partClass("thinking", variant)}>
			{children}
			{variant === "ghost" ? null : <Dropdown.Icon />}
		</Dropdown.Trigger>
	);
}

/** The levels a narrow toolbar shortens (`LevelText`); the others are short already. */
const SHORT_LEVELS: Partial<Record<PickerLevel, string>> = { minimal: "min", medium: "med" };
const levelName = (level: PickerLevel) => (level === "persistent" ? "Persistent" : level);

/**
 * A chosen thinking level's text: its name, and in a narrow toolbar (a phone's composer, `model-picker.module.css`) its
 * short form where it has one. The lists and the trigger's name keep the full names.
 */
function LevelText({ level }: { readonly level: PickerLevel }) {
	const short = SHORT_LEVELS[level];
	if (short === undefined) return levelName(level);
	return (
		<>
			<span className={styles.levelFull}>{level}</span>
			<span className={styles.levelShort}>{short}</span>
		</>
	);
}

/** Whether a choice has a thinking level to show: its model reasons, or is not offered (nothing says it doesn't). */
function levelsShown(chosen: OfferedModel | undefined): boolean {
	return chosen === undefined || chosen.model.reasoning;
}

/**
 * The model's text: its name and its provider's (left out in a narrow toolbar: `model-picker.module.css`), `none` for
 * no choice, or the id of a model not offered: in a form marked so; in a toolbar plain, the composer saying above its
 * field why it gets no answer.
 */
function ModelLabel({
	value,
	chosen,
	none,
	variant,
}: {
	readonly value: ModelChoice | null;
	readonly chosen: OfferedModel | undefined;
	readonly none: string;
	readonly variant: ModelPickerVariant;
}) {
	const { t } = useMessages(messages);
	if (value === null) return <ModelName>{none}</ModelName>;
	if (chosen === undefined && variant === "ghost") return <ModelName>{value.model}</ModelName>;
	if (chosen === undefined) {
		return (
			<span className={styles.modelLabel} data-providers-gone="">
				<WarningIcon aria-label={t("notAvailable")} />
				<ModelName>{value.model}</ModelName>
				<span className={styles.notAvailable}>{t("notAvailable")}</span>
			</span>
		);
	}
	return (
		<span className={variant === "rows" ? styles.rowLabel : styles.modelLabel}>
			<ModelName>{chosen.model.name}</ModelName>
			<span className={styles.modelProvider}>({chosen.providerLabel})</span>
		</span>
	);
}

/** A model's name (or the text in its place), cut short first. */
function ModelName({ children }: { readonly children: ReactNode }) {
	return (
		<span className={styles.modelName} data-providers-name="">
			{children}
		</span>
	);
}

/** Elanor's trigger variant and density for the picker's: a form's field, or a toolbar's (or a row's) compact ghost. */
function triggerLook(variant: ModelPickerVariant) {
	return variant === "field"
		? ({ variant: "default", density: "default" } as const)
		: ({ variant: "ghost", density: "compact" } as const);
}

/** A touch screen: where an open from code opens the model's list as a tap does, the search not focused. */
const TOUCH = "(pointer: coarse)";

/** The model's trigger and popover. A composer's handle may also open it as a tap does. */
function PickModel({
	chosen,
	returnFocus,
	variant,
	addProvidersAt,
	handle,
	rowTrigger,
	...selection
}: ModelSelection & {
	readonly chosen: OfferedModel | undefined;
	readonly variant: ModelPickerVariant;
	readonly returnFocus?: (() => void) | undefined;
	readonly addProvidersAt?: WorkspaceId | undefined;
	readonly handle?: Ref<ModelPickerHandle> | undefined;
	readonly rowTrigger?: Ref<HTMLButtonElement>;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const focus = useReturnFocus(returnFocus);
	const { choices, opened } = useModelList(selection);
	const { root, shown } = choices((next, changed) => {
		// Base UI closes on its own items. "No model" is a separate button.
		if (next === null) popup.onOpenChange(false);
		else if (changed) focus.picked(t("pickedModel", next.info.name, next.providerLabel));
	});
	// Base UI reads the pointer that pressed the trigger: after a tap it focuses the popup and keeps the focus there, so
	// the search, and with it a touch screen's keyboard, stays down. An open from code (the handle: a composer's Choose
	// model) has no press, and Base UI focuses the search; on a touch screen it opens as a tap does instead. Set by each
	// open.
	const [asTap, setAsTap] = useState(false);
	// Opened from elsewhere, as its trigger's press opens it.
	useImperativeHandle(
		handle,
		() => ({
			open: () => {
				setAsTap(matchMedia(TOUCH).matches);
				opened();
				popup.onOpenChange(true);
			},
		}),
		[opened, popup],
	);
	// The add sheet for a model provider, asked from an empty list: the list closes first.
	const [adding, setAdding] = useState(false);
	const add =
		shown.offered || addProvidersAt === undefined
			? undefined
			: () => {
					popup.onOpenChange(false);
					setAdding(true);
				};
	return (
		<>
			<SearchableDropdown.Root
				{...root}
				open={popup.open}
				onOpenChange={(open, details) => {
					// Base UI's own open: its rule for the pointer that opened it.
					if (open) {
						setAsTap(false);
						opened();
					}
					popup.onOpenChange(open);
					if (!open) focus.closed(details.reason);
				}}
			>
				<ModelTrigger
					aria-label={t("model")}
					data-providers-model-trigger=""
					data-providers-picker="pick"
					ref={rowTrigger ?? focus.trigger}
					variant={variant}
				>
					<ModelLabel chosen={chosen} none={t("chooseModel")} value={selection.value} variant={variant} />
				</ModelTrigger>
				<SearchableDropdown.Portal>
					<SearchableDropdown.Positioner>
						<SearchableDropdown.Popup
							aria-label={t("chooseModel")}
							data-providers-models=""
							finalFocus={focus.finalFocus}
							initialFocus={asTap ? focus.popup : undefined}
							// Base UI moves a focus on the popup into the search unless a tap opened it, and no prop tells it an
							// open from code counts as one: its escape hatch.
							onFocus={asTap ? (event) => event.preventBaseUIHandler() : undefined}
							ref={focus.popup}
						>
							<ModelList {...shown} add={add} />
						</SearchableDropdown.Popup>
					</SearchableDropdown.Positioner>
				</SearchableDropdown.Portal>
			</SearchableDropdown.Root>
			{adding && addProvidersAt !== undefined ? (
				<AddThing
					kind={ModelProvider}
					onAdded={() => setAdding(false)}
					onClose={() => setAdding(false)}
					workspace={addProvidersAt}
				/>
			) : null}
		</>
	);
}

/** What `ModelList` shows: the groups, or while searching the models found. */
type Shown = {
	readonly groups: readonly ModelGroup[];
	readonly found: readonly ListedModel[];
	readonly searching: boolean;
	readonly offered: boolean;
	readonly none: { readonly chosen: boolean; readonly pick: () => void } | undefined;
	/** The list has the favorites alone. */
	readonly limited: boolean;
	readonly favorites: Favorites;
};

/**
 * The model list's state: `choices` binds its owner's pick handler to the list. `opened`, called as the list opens,
 * starts it with an empty search.
 */
function useModelList({ favorites, models, value, mode, onChange, onNone }: ModelSelection) {
	const [query, setQuery] = useState("");
	const current = value?.provider;
	const groups = useMemo(() => groupedModels(models, current), [models, current]);
	const all = useMemo(() => groups.flatMap((group) => group.models), [groups]);
	const shownGroups = useMemo(() => favoriteGroups(groups, favorites.keys), [groups, favorites.keys]);
	const ranked = useMemo(() => rankedModels(groups, query), [groups, query]);
	const searching = ranked !== undefined;
	const found = useMemo(() => ranked ?? shownGroups.flatMap((group) => group.models), [ranked, shownGroups]);
	const selected = useMemo(
		() =>
			value === null
				? null
				: (all.find((each) => each.provider === value.provider && each.info.model === value.model) ?? null),
		[all, value],
	);
	const offered = anyOffered(models);
	// The sheet supplies its close only inside RowSheet. Keep the query and provider order above its frame.
	const choices = (picked: (model: ListedModel | null, changed: boolean) => void) => {
		const none =
			onNone === undefined
				? undefined
				: {
						chosen: value === null,
						pick: async () => {
							if (mode?.on && !(await mode.change(false))) return;
							if (value !== null) onNone();
							picked(null, value !== null);
						},
					};
		const root = {
			items: all,
			// Base UI's filter decides only whether an item matches, not the order: the search hands its ranked results.
			filteredItems: found,
			isItemEqualToValue: sameModel,
			itemToStringLabel: nameOf,
			// Enter takes the first result while typing, until another is highlighted.
			autoHighlight: true,
			onInputValueChange: setQuery,
			value: selected,
			onValueChange: async (next: ListedModel | null) => {
				if (next === null) return;
				const same = value !== null && value.provider === next.provider && value.model === next.info.model;
				if (!same) {
					if (mode?.on && !(await mode.change(false))) return;
					onChange({
						provider: next.provider,
						model: next.info.model,
						thinking: value?.thinking ?? DEFAULT_LEVEL,
					});
				}
				picked(next, !same);
			},
		};
		const limited = !searching && shownGroups !== groups;
		return {
			root,
			shown: { groups: shownGroups, found, searching, offered, none, limited, favorites } satisfies Shown,
		};
	};
	const opened = useCallback(() => setQuery(""), []);
	return { choices, opened, query };
}

/** Two listed models are the same choice: one provider's one model. */
function sameModel(item: ListedModel, value: ListedModel): boolean {
	return item.provider === value.provider && item.info.model === value.info.model;
}

/** A listed model's text, for the list's accessible names. */
function nameOf(item: ListedModel): string {
	return item.info.name;
}

/**
 * The search, and the models: the favorites, grouped by provider, before anything is typed, ranked while searching; each row names its
 * provider either way, since the list opens scrolled to the chosen row, its group's label out of sight.
 */
function ModelList({
	groups,
	found,
	searching,
	offered,
	add,
	none,
	limited,
	favorites,
}: Shown & {
	readonly add: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	if (!offered)
		return (
			<div className={styles.none} data-providers-no-models="">
				<Text>{t("noModelsHere")}</Text>
				{add === undefined ? null : (
					<Button data-providers-add-provider="" hierarchy="secondary" onClick={add}>
						{t("addProvider")}
					</Button>
				)}
			</div>
		);
	const row = (each: ListedModel) => (
		<ModelRow
			favorite={favorites.keys.has(each.key)}
			key={each.key}
			model={each}
			onStar={searching ? favorites.toggle : undefined}
		/>
	);
	return (
		<>
			<SearchableDropdown.InputGroup>
				<SearchableDropdown.Input
					aria-label={t("search")}
					data-providers-search=""
					placeholder={t(limited ? "searchAll" : "search")}
				/>
			</SearchableDropdown.InputGroup>
			{none === undefined ? null : (
				<button className={styles.noModel} data-providers-no-model="" onClick={none.pick} type="button">
					{t("noModelRow")}
					{none.chosen ? <CheckIcon /> : null}
				</button>
			)}
			<SearchableDropdown.Empty>{t("noneFound")}</SearchableDropdown.Empty>
			<SearchableDropdown.List aria-label={t("modelsTitle")}>
				{searching
					? found.map(row)
					: groups.map((group) => (
							<SearchableDropdown.Group data-providers-group={group.provider} key={group.provider}>
								<SearchableDropdown.GroupLabel>{group.providerLabel}</SearchableDropdown.GroupLabel>
								{group.models.map(row)}
							</SearchableDropdown.Group>
						))}
			</SearchableDropdown.List>
			<ErrorLine text={favorites.error} />
		</>
	);
}

/** A model's row: its star while searching, its name, its provider's name, the check. */
const ModelRow = memo(function ModelRow({
	model,
	favorite,
	onStar,
}: Omit<StarProps, "onStar"> & { readonly onStar: StarProps["onStar"] | undefined }) {
	return (
		<SearchableDropdown.Item className={styles.option} data-providers-model={model.info.model} value={model}>
			{onStar === undefined ? null : <Star favorite={favorite} model={model} onStar={onStar} />}
			{model.info.name}
			<span className={styles.provider}>{model.providerLabel}</span>
			<SearchableDropdown.ItemIndicator data-providers-check="" />
		</SearchableDropdown.Item>
	);
});

type StarProps = {
	readonly model: ListedModel;
	readonly favorite: boolean;
	readonly onStar: (model: ListedModel) => void;
};

/** A row's star. Its presses stay its own: the row would take one as the pick of its model. */
function Star({ model, favorite, onStar }: StarProps) {
	const { t } = useMessages(messages);
	return (
		<button
			aria-label={t(favorite ? "removeFavorite" : "addFavorite", model.info.name)}
			aria-pressed={favorite}
			className={styles.star}
			data-favorite-star=""
			onClick={(event) => {
				event.stopPropagation();
				onStar(model);
			}}
			onMouseDown={(event) => {
				event.stopPropagation();
				event.preventDefault();
			}}
			onMouseUp={(event) => event.stopPropagation()}
			tabIndex={-1}
			type="button"
		>
			<StarIcon filled={favorite} />
		</button>
	);
}

/**
 * The thinking level's trigger and list, a popover at both widths; the level there is, picked again, changes nothing.
 */
function PickLevel({
	mode,
	value,
	onChange,
	returnFocus,
	variant,
}: {
	readonly mode?: Mode;
	readonly value: ModelChoice;
	readonly onChange: (choice: ModelChoice) => void;
	readonly returnFocus: (() => void) | undefined;
	readonly variant: ModelPickerVariant;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const focus = useReturnFocus(returnFocus);
	const selected = mode?.on ? "persistent" : value.thinking;
	const levels = mode === undefined ? THINKING_LEVELS : WITH_PERSISTENT;
	return (
		<Dropdown.Root<PickerLevel>
			value={selected}
			open={popup.open}
			onOpenChange={(open, details) => {
				popup.onOpenChange(open);
				if (!open) focus.closed(details.reason);
			}}
			onValueChange={async (next) => {
				if (next === null || next === selected) return;
				if (next === "persistent") {
					if (!(await mode?.change(true))) return;
				} else {
					if (mode?.on && !(await mode.change(false))) return;
					if (next !== value.thinking) onChange({ ...value, thinking: next });
				}
				focus.picked(t("pickedLevel", levelName(next)));
			}}
		>
			<LevelTrigger
				aria-label={t("thinkingLevel")}
				data-providers-picker="pick"
				data-providers-thinking=""
				ref={focus.trigger}
				variant={variant}
			>
				<Dropdown.Value>{(level: PickerLevel) => <LevelText level={level} />}</Dropdown.Value>
			</LevelTrigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup data-providers-levels="" finalFocus={focus.finalFocus} ref={focus.popup}>
						<Dropdown.List>
							{levels.map((level) => (
								<Dropdown.Item data-providers-level={level} key={level} value={level}>
									<Dropdown.ItemText>{levelName(level)}</Dropdown.ItemText>
									<Dropdown.ItemIndicator data-providers-check="" />
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}
