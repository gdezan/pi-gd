// The list column: the search, then the place's pages and entries by category.
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	BuildIcon,
	ChatBubbleIcon,
	ComputerIcon,
	DescriptionIcon,
	ErrorLine,
	ExpandMoreIcon,
	GroupIcon,
	groupRows,
	Menu,
	NeurologyIcon,
	SearchField,
	ShapesIcon,
	useCommand,
	useKindGrouping,
	useLinks,
	useMessages,
	useNames,
	usePageSlot,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComponentType,
	type KeyboardEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { changedCount } from "../changed.ts";
import { PaletteIcon, TuneIcon } from "../icons.tsx";
import { messages } from "../messages.ts";
import { gdUiPlugin } from "../plugin.ts";
import { BackToApp } from "./back.tsx";
import { CATEGORIES, CATEGORY_WORDS, type Category } from "./categories.ts";
import { type Entries, type Entry, type Place, useNeedsSignIn } from "./entries.ts";
import { Fold } from "./fold.tsx";
import { useLookValues } from "./look-values.ts";
import type { Page } from "./pages.tsx";
import styles from "./screen.module.css";
import type { Hit } from "./search.ts";
import { NavScroll, OpenCategories, Query } from "./state.ts";

const CATEGORY_ICONS: Readonly<Record<Category, ComponentType>> = {
	appearance: PaletteIcon,
	sessions: ChatBubbleIcon,
	models: NeurologyIcon,
	prompt: DescriptionIcon,
	tools: BuildIcon,
	system: ComputerIcon,
	people: GroupIcon,
	more: ShapesIcon,
};

const SETTINGS = { kind: "settings" } as const;
const CHILDREN = ["children"] as const;

export function Nav({
	place,
	entries,
	pages,
	current,
	switches,
	find,
	onPage,
	onEntry,
}: {
	readonly place: Place;
	readonly entries: Entries;
	readonly pages: readonly Page[];
	/** The entry or page the other column shows. */
	readonly current: string | undefined;
	/** Whether the title switches place. */
	readonly switches: boolean;
	readonly find: (query: string) => readonly Hit[];
	readonly onPage: (page: string) => void;
	readonly onEntry: (thing: ThingId) => void;
}) {
	const { t } = useMessages(messages);
	const names = useNames();
	const grouping = useKindGrouping();
	const [open, setOpen] = usePageSlot(OpenCategories, place.workspace);
	const [scroll, setScroll] = usePageSlot(NavScroll, place.workspace);
	const [query, setQuery] = usePageSlot(Query, place.workspace);
	const nav = useRef<HTMLElement>(null);
	const { here, above } = entries;
	const listed = above !== undefined;
	const look = useLookValues(place.workspace, above && [...above, ...(here ?? [])]);
	const changed = look.held ? changedCount(look.held.data.look, look.held.data.sizes) : 0;

	// Once the list is there to scroll: a view built again is where it was left.
	// biome-ignore lint/correctness/useExhaustiveDependencies: restored once, then the person's scroll rules.
	useLayoutEffect(() => {
		if (listed && nav.current) nav.current.scrollTop = scroll;
	}, [listed]);

	const currentCategory =
		above?.find((entry) => entry.row.thing === current)?.category ??
		pages.find((each) => each.page === current)?.category;
	useEffect(() => {
		if (currentCategory !== undefined && currentCategory !== "set" && currentCategory !== "top")
			setOpen((before) => (before.includes(currentCategory) ? before : [...before, currentCategory]));
	}, [currentCategory, setOpen]);

	const item = (id: string, title: string, onChoose: () => void, Icon?: ComponentType, state?: ReactNode) => (
		<button
			aria-current={current === id ? "page" : undefined}
			className={styles.item}
			data-gd-settings-item={id}
			key={id}
			onClick={onChoose}
			type="button"
		>
			{Icon ? <Icon /> : null}
			<span className={styles.name}>{title}</span>
			{state}
		</button>
	);
	const fact = (text: string | undefined) =>
		text === undefined ? undefined : <span className={styles.state}>{text}</span>;
	const origins = new Set(above?.map((entry) => entry.row.from));
	const origin = (entry: Entry) => {
		if (place.global !== false || origins.size < 2 || entry.row.from === null) return undefined;
		const step = place.path.find((each) => each.workspace === entry.row.from);
		return step && names.place(step.kind, step.name);
	};
	const state = (entry: Entry) => {
		if (entry.idle) return fact(t("screenNotInEffect"));
		if (entry.row.implements === ModelProvider.name && entry.row.letIn)
			return <SignInState entry={entry} fallback={entry.aside ?? origin(entry)} workspace={place.workspace} />;
		if (entry.row.thing === look.entry?.row.thing && changed > 0) return fact(t("groupChanged", { count: changed }));
		return fact(entry.aside ?? origin(entry));
	};
	const entryItem = (entry: Entry) =>
		item(entry.row.thing, entry.title, () => onEntry(entry.row.thing), undefined, state(entry));
	const pageItem = (page: Page) =>
		item(
			page.page,
			page.title,
			() => onPage(page.page),
			page.category === "top" ? TuneIcon : undefined,
			fact(page.state),
		);
	const fold = (key: string, head: ReactNode, children: ReactNode, data: Record<`data-${string}`, string>) => {
		const unfolded = open.includes(key);
		return (
			<Fold
				data={data}
				head={head}
				key={key}
				onToggle={() => setOpen(unfolded ? open.filter((each) => each !== key) : [...open, key])}
				open={unfolded}
			>
				{children}
			</Fold>
		);
	};
	// Entries of no category of their own may be many of one kind (a project's sessions): those fold into one row.
	const grouped = (rows: readonly Entry[]) =>
		grouping === undefined
			? null
			: groupRows(rows, (entry) => entry.row.kind, grouping).map(({ group, rows }) =>
					rows.length === 1
						? entryItem(rows[0]!)
						: fold(
								`group:${group.key}`,
								<>
									<span className={styles.name}>{group.title}</span>
									<span className={styles.state}>{rows.length}</span>
								</>,
								rows.map(entryItem),
								{ "data-gd-settings-group": group.key },
							),
				);

	const parent = place.path.at(-2);
	const root = place.path[0];
	const from =
		parent === undefined || root === undefined
			? undefined
			: parent === root
				? t("screenFrom", names.place(root.kind, root.name))
				: t("screenFromBoth", names.place(parent.kind, parent.name), names.place(root.kind, root.name));
	const set = pages.filter((each) => each.category === "set");

	return (
		<nav
			aria-label={t("screenTitle")}
			className={styles.nav}
			data-gd-settings-nav=""
			onScroll={(event) => query || setScroll(event.currentTarget.scrollTop)}
			ref={nav}
		>
			<div className={styles.top}>
				<BackToApp />
				<div className={styles.title}>
					<h2>{t("screenTitle")}</h2>
					{switches ? <Places place={place} /> : <span className={styles.place}>{place.name}</span>}
				</div>
				<Search find={find} query={query} setQuery={setQuery} />
			</div>
			{query ? null : (
				<>
					{pages.filter((each) => each.category === "top").map(pageItem)}
					{place.global === false ? (
						<div data-gd-settings-set="">
							<h3 className={styles.heading}>
								{place.session ? t("screenSetSession") : t("screenSetIn", place.name ?? "")}
							</h3>
							{here === undefined ? null : grouped(here)}
							{set.map(pageItem)}
						</div>
					) : null}
					{place.global === false && from !== undefined && above?.length ? (
						<h3 className={styles.heading}>{from}</h3>
					) : null}
					{CATEGORIES.map((category) => {
						const inside = above?.filter((entry) => entry.category === category) ?? [];
						const extra = pages.filter((each) => each.category === category);
						if (inside.length === 0 && extra.length === 0) return null;
						const Icon = CATEGORY_ICONS[category];
						return fold(
							category,
							<>
								<Icon />
								<span className={styles.name}>{t(CATEGORY_WORDS[category])}</span>
								{inside
									.filter((entry) => entry.row.implements === ModelProvider.name && entry.row.letIn)
									.map((entry) => (
										<SignInDot entry={entry} key={entry.row.thing} workspace={place.workspace} />
									))}
							</>,
							<>
								{category === "more" ? grouped(inside) : inside.map(entryItem)}
								{extra.map(pageItem)}
							</>,
							{ "data-gd-settings-category": category },
						);
					})}
					<ErrorLine text={entries.error} />
				</>
			)}
		</nav>
	);
}

/** A model provider's row says so when it needs signing in again. */
function SignInState({
	workspace,
	entry,
	fallback,
}: {
	readonly workspace: WorkspaceId;
	readonly entry: Entry;
	readonly fallback: string | undefined;
}) {
	const { t } = useMessages(messages);
	if (useNeedsSignIn(workspace, entry)) return <span className={styles.warn}>{t("screenNeedsSignIn")}</span>;
	return fallback === undefined ? null : <span className={styles.state}>{fallback}</span>;
}

/** On a folded category, so that a provider asking to sign in is seen. */
function SignInDot({ workspace, entry }: { readonly workspace: WorkspaceId; readonly entry: Entry }) {
	const { t } = useMessages(messages);
	return useNeedsSignIn(workspace, entry) ? (
		<span aria-label={t("screenNeedsSignIn")} className={styles.dot} role="img" />
	) : null;
}

/** The search box and, while it has words, what it finds: arrows move, Enter opens. "/" reaches it. */
function Search({
	query,
	setQuery,
	find,
}: {
	readonly query: string;
	readonly setQuery: (query: string) => void;
	readonly find: (query: string) => readonly Hit[];
}) {
	const { t } = useMessages(messages);
	const box = useRef<HTMLDivElement>(null);
	const [at, setAt] = useState(0);
	const hits = find(query);
	const active = Math.min(at, hits.length - 1);
	const reach = useCallback(() => {
		const input = box.current?.querySelector("input");
		input?.focus();
		input?.select();
	}, []);
	useCommand({ id: gdUiPlugin.id("search-settings"), title: messages.message("screenSearch"), keys: ["/"] }, reach);
	// A press from outside this part of the page reaches no command of it, and a page just opened has the focus on
	// Coding's main area, so "/" is heard on the window too; a command that took the press has prevented it.
	useEffect(() => {
		const press = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "/" || event.defaultPrevented || event.isComposing) return;
			if (event.ctrlKey || event.metaKey || event.altKey) return;
			if ((event.target as Element).closest('input, textarea, [contenteditable], [role="dialog"]')) return;
			event.preventDefault();
			reach();
		};
		window.addEventListener("keydown", press);
		return () => window.removeEventListener("keydown", press);
	}, [reach]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `active` says that another result is the chosen one.
	useEffect(() => {
		box.current?.querySelector(`[data-gd-settings-hit][aria-selected="true"]`)?.scrollIntoView({ block: "nearest" });
	}, [active]);
	const type = (next: string) => {
		setAt(0);
		setQuery(next);
	};
	const keys = (event: KeyboardEvent) => {
		if (event.nativeEvent.isComposing) return;
		const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
		if (step !== 0 && hits.length > 0) {
			event.preventDefault();
			setAt((active + step + hits.length) % hits.length);
		} else if (event.key === "Enter" && hits[active]) {
			event.preventDefault();
			box.current?.querySelector<HTMLElement>(`[data-gd-settings-hit][aria-selected="true"]`)?.click();
		} else if (event.key === "Escape" && query) {
			event.stopPropagation();
			type("");
		}
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: the keys of the search field inside.
		<div className={styles.search} onKeyDown={keys} ref={box}>
			<SearchField
				autoFocus={false}
				clearLabel={t("screenClear")}
				data={{ "data-gd-settings-search": "" }}
				onChange={type}
				placeholder={t("screenSearch")}
				value={query}
			/>
			{query ? (
				<div aria-label={t("screenFound")} className={styles.hits} role="listbox">
					{hits.map((hit, index) => {
						const props = {
							"aria-selected": index === active,
							className: styles.hit,
							"data-gd-settings-hit": hit.id,
							onPointerMove: () => setAt(index),
							role: "option",
							tabIndex: -1,
						};
						const words = (
							<>
								<span>{hit.title}</span>
								<small>{hit.where}</small>
							</>
						);
						return hit.href === undefined ? (
							<button
								{...props}
								key={hit.id}
								onClick={() => {
									type("");
									hit.go();
								}}
								type="button"
							>
								{words}
							</button>
						) : (
							<a {...props} href={hit.href} key={hit.id} onClick={() => type("")}>
								{words}
							</a>
						);
					})}
					{hits.length === 0 ? <p className={styles.none}>{t("screenNothing")}</p> : null}
				</div>
			) : null}
		</div>
	);
}

/** The title's place: the places above, this one, and those right below. */
function Places({ place }: { readonly place: Place }) {
	const { t } = useMessages(messages);
	const names = useNames();
	const links = useLinks();
	const held = useWorkspace(place.workspace, CHILDREN);
	const below = held.kind === "ready" ? held.held.data.children.rows : [];
	const places = [
		...place.path
			.filter((step) => step.present || step.workspace === place.workspace)
			.map((step) => ({ ...step, depth: 0 })),
		...below.filter((row) => row.presence.kind === "present").map((row) => ({ ...row, depth: 1 })),
	];
	if (places.length < 2) return <span className={styles.place}>{place.name}</span>;
	return (
		<Menu.Root>
			<Menu.Trigger
				aria-label={t("screenSwitchPlace", place.name ?? "")}
				className={styles.placeButton}
				data-gd-settings-place=""
			>
				<span>{place.name}</span>
				<ExpandMoreIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup className={styles.places}>
						{places.map(({ workspace, kind, name, depth }) => (
							<Menu.Item
								aria-current={workspace === place.workspace ? "page" : undefined}
								data-gd-settings-go={workspace}
								data-below={depth ? "" : undefined}
								key={workspace}
								onClick={() => links.open({ kind: "workspace", workspace }, SETTINGS)}
							>
								{names.place(kind, name)}
							</Menu.Item>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
