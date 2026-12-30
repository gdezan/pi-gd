// Tickets views: desktop Kanban board, reusable grouped list (phone, desktop List view, side pane, Chief side column),
// thingPage main screen, in-session side pane, and linked-ticket composer prompt banner.
import { Button, SegmentedControl } from "@earendil-works/elanor-react";
import type { IdOf, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	CloseSmallIcon,
	type ConversationView,
	ErrorLine,
	ExpandMoreIcon,
	NotAvailable,
	Popover,
	plugin,
	SearchField,
	type ThingViewProps,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	usePopup,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps, SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type DragEvent,
	type KeyboardEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	blockersOf,
	byColumnOrder,
	type ListBoard,
	type ListTicket,
	linkedTickets,
	matchingTickets,
	PRIORITIES,
	STATUSES,
	type Ticket,
	type TicketPriority,
	type TicketStatus,
	type TrackerBoard,
	type TrackerKind,
	ticketKey,
} from "./contract.ts";
import { labelsOf, TicketDetailDrawer } from "./detail.tsx";
import { messages } from "./messages.ts";
import styles from "./tickets.module.css";
import {
	Assignee,
	type BOARD_READ,
	CreateTicketPopover,
	type HeldTracker,
	LabelChip,
	OverlayCardBadges,
	PRIORITY_LABEL_KEY,
	PriorityMark,
	PriorityName,
	STATUS_LABEL_KEY,
	StatusSign,
	TrackerSettingsPopover,
	useBannersAt,
	useEnclosingProject,
	useListingAt,
	useSessionNames,
	useTrackerAt,
} from "./ui-state.tsx";

type FilterState = {
	readonly query: string;
	readonly priority: TicketPriority | "all";
	readonly label: string;
	readonly assignee: "all" | "unassigned" | "chief" | "person" | "session";
	readonly showCancelled: boolean;
};

const DEFAULT_FILTER: FilterState = {
	query: "",
	priority: "all",
	label: "",
	assignee: "all",
	showCancelled: false,
};

/** A ticket to open on the tracker page a first write moves to, by project. */
const OpenOnArrival = plugin("gdezan.tickets").pageSlot<{
	thing: string;
	ticket: string;
	cancelled: boolean;
} | null>("open-on-arrival", {
	initial: null,
});

function useTicketQueue(board: TrackerBoard) {
	const [filter, setFilter] = useState(DEFAULT_FILTER);
	const change = useCallback((next: Partial<FilterState>) => setFilter((prev) => ({ ...prev, ...next })), []);
	const visible = useMemo(() => matchingTickets(board, { ...filter, includeClosed: true }), [board, filter]);
	const [selectedId, select] = useState<string | null>(null);
	const selected = selectedId ? board.tickets[selectedId] : undefined;
	const queue = useRef<HTMLDivElement>(null);
	const { open, close } = useReturn(queue, selected?.id, select);
	const created = (ticket: Ticket) => {
		// The create response can arrive before the board includes the new ticket.
		setFilter((current) => {
			const showCancelled = current.showCancelled || ticket.status === "cancelled";
			const next = { ...current, showCancelled };
			return matchingTickets(board, { ...next, includeClosed: true }, [ticket]).length
				? next
				: { ...DEFAULT_FILTER, showCancelled };
		});
		open(ticket.id);
	};
	return { queue, filter, change, visible, selected, open, close, created };
}

const LIST_ORDER: readonly TicketStatus[] = ["in_review", "in_progress", "todo", "backlog", "done", "cancelled"];

/** The tickets as the list shows them: by who has to act first, then by the column's own order. */
const groupsOf = <T extends ListTicket>(tickets: readonly T[], showCancelled: boolean) =>
	LIST_ORDER.filter((status) => showCancelled || status !== "cancelled")
		.map((status) => ({
			status,
			items: tickets.filter((each) => each.status === status).sort(byColumnOrder),
		}))
		.filter(({ items }) => items.length > 0);

/** Every filter behind one button, each a press to set and a press to clear. */
function FilterPopover({
	labels,
	filter,
	active,
	onChange,
}: {
	readonly labels: TrackerBoard["labels"];
	readonly filter: FilterState;
	readonly active: number;
	readonly onChange: (change: Partial<FilterState>) => void;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const choice = (on: boolean, change: Partial<FilterState>, hook: string, children: ReactNode) => (
		<button
			aria-pressed={on}
			className={styles.chipToggle}
			data-tickets-filter={hook}
			key={hook}
			onClick={() => onChange(change)}
			type="button"
		>
			{children}
		</button>
	);
	const assignees = [
		["unassigned", t("unassigned")],
		["person", t("assigneePeople")],
		["session", t("assigneeSessions")],
		["chief", t("assigneeChief")],
	] as const;
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={
					<button
						aria-label={active > 0 ? t("filterCount", active) : t("filter")}
						className={styles.tool}
						data-tickets-filters=""
						type="button"
					/>
				}
			>
				<svg aria-hidden="true" viewBox="0 0 18 18">
					<path d="M3 5.5h12M5.5 9h7M7.5 12.5h3" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
				</svg>
				<span className={styles.toolWord}>{t("filter")}</span>
				{active > 0 ? <span className={styles.count}>{active}</span> : null}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" sideOffset={6}>
					<Popover.Popup data-tickets-filter-popover="">
						<div className={styles.filters}>
							<fieldset>
								<legend>{t("priorityLabel")}</legend>
								{PRIORITIES.map((each) => {
									const on = filter.priority === each;
									return choice(
										on,
										{ priority: on ? "all" : each },
										`priority-${each}`,
										<>
											<PriorityMark priority={each} />
											{t(PRIORITY_LABEL_KEY[each])}
										</>,
									);
								})}
							</fieldset>
							{labels.length > 0 ? (
								<fieldset>
									<legend>{t("labelsLabel")}</legend>
									{labels.map(({ id, name, color }) => {
										const on = filter.label === id;
										return choice(
											on,
											{ label: on ? "" : id },
											`label-${id}`,
											<>
												<span aria-hidden="true" className={styles.labelDot} data-color={color} />
												{name}
											</>,
										);
									})}
								</fieldset>
							) : null}
							<fieldset>
								<legend>{t("assigneeLabel")}</legend>
								{assignees.map(([each, name]) => {
									const on = filter.assignee === each;
									return choice(on, { assignee: on ? "all" : each }, `assignee-${each}`, name);
								})}
							</fieldset>
							<label className={styles.check}>
								<input
									checked={filter.showCancelled}
									data-tickets-toggle-cancelled=""
									onChange={(event) => onChange({ showCancelled: event.target.checked })}
									type="checkbox"
								/>
								{t("showCancelled")}
							</label>
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** What narrows the queue now, each with its way out. */
function ActiveFilters({
	labels,
	filter,
	count,
	onChange,
}: {
	readonly labels: TrackerBoard["labels"];
	readonly filter: FilterState;
	readonly count: number;
	readonly onChange: (change: Partial<FilterState>) => void;
}) {
	const { t } = useMessages(messages);
	const label = labels.find(({ id }) => id === filter.label);
	const words: (readonly [string, Partial<FilterState>])[] = [];
	if (filter.priority !== "all") words.push([t(PRIORITY_LABEL_KEY[filter.priority]), { priority: "all" }]);
	if (label) words.push([label.name, { label: "" }]);
	if (filter.assignee !== "all") {
		const name = {
			unassigned: "unassigned",
			person: "assigneePeople",
			session: "assigneeSessions",
			chief: "assigneeChief",
		} as const;
		words.push([t(name[filter.assignee]), { assignee: "all" }]);
	}
	if (words.length === 0 && filter.query.trim() === "") return null;
	return (
		<div className={styles.active} data-tickets-active-filters="">
			<output className={styles.count}>{t("resultCount", count)}</output>
			{words.map(([name, change]) => (
				<button
					aria-label={t("removeFilter", name)}
					className={styles.chipToggle}
					key={Object.keys(change)[0]}
					onClick={() => onChange(change)}
					type="button"
				>
					{name}
					<CloseSmallIcon />
				</button>
			))}
		</div>
	);
}

/** The project's queue as a board or a list, and beside it the ticket a person follows up on. */
export function TicketsPage({ workspace, thing, held }: ThingViewProps<typeof TrackerKind, typeof BOARD_READ>) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [mode, setMode] = useState<"board" | "list">("board");
	const { board } = held.data;
	const { queue, filter, change, visible, selected, open, close, created } = useTicketQueue(board);
	const selectedId = selected?.id ?? null;
	const links = useLinks();
	const [arrival, setArrival] = usePageSlot(OpenOnArrival, workspace);
	useEffect(() => {
		if (arrival?.thing !== thing) return;
		if (arrival.cancelled) change({ showCancelled: true });
		open(arrival.ticket);
		setArrival(null);
	}, [arrival, change, open, setArrival, thing]);
	const wrote = (ownThing: IdOf<typeof TrackerKind>, ticket?: Ticket) => {
		if (ownThing === thing) {
			if (ticket) created(ticket);
			return;
		}
		if (ticket) setArrival({ thing: ownThing, ticket: ticket.id, cancelled: ticket.status === "cancelled" });
		links.replace({ kind: "thing", workspace, thing: ownThing });
	};
	const afterCreate = (ticket: Ticket, ownThing: IdOf<typeof TrackerKind>) => wrote(ownThing, ticket);
	const showBoard = !narrow && mode === "board";
	const totalTickets = Object.keys(board.tickets).length;
	const active = [filter.priority !== "all", filter.label, filter.assignee !== "all"].filter(Boolean).length;
	const narrowed = active > 0 || filter.query.trim() !== "";
	const toolbar = useRef<HTMLElement>(null);
	/** For a control that goes away when it is pressed: the focus stays with what narrows the queue. */
	const focusTool = (which: "input" | "[data-tickets-filters]") =>
		toolbar.current?.querySelector<HTMLElement>(which)?.focus();
	const inOrder = useMemo(
		() => groupsOf(visible, filter.showCancelled).flatMap(({ items }) => items),
		[visible, filter.showCancelled],
	);
	const at = inOrder.findIndex(({ id }) => id === selected?.id);

	return (
		<div className={`${styles.page} ${styles.whole}`} data-open={Boolean(selected)} data-tickets-page={workspace}>
			<header className={styles.toolbar} ref={toolbar}>
				<h1>{t("kindTitle")}</h1>
				<div className={styles.search}>
					<SearchField
						autoFocus={false}
						clearLabel={t("clearSearch")}
						onChange={(query) => change({ query })}
						placeholder={t("searchPlaceholder")}
						value={filter.query}
					/>
				</div>
				<FilterPopover active={active} filter={filter} labels={board.labels} onChange={change} />
				<span className={styles.toolbarSpacer} />
				{!narrow ? (
					<SegmentedControl.Root<"board" | "list">
						aria-label={t("viewTitle")}
						onValueChange={([next]) => {
							if (next === undefined) return;
							setMode(next);
							if (next === "board") close();
						}}
						value={[selected ? "list" : mode]}
					>
						<SegmentedControl.Item data-tickets-view="board" value="board">
							{t("boardView")}
						</SegmentedControl.Item>
						<SegmentedControl.Item data-tickets-view="list" value="list">
							{t("listView")}
						</SegmentedControl.Item>
					</SegmentedControl.Root>
				) : null}
				<TrackerSettingsPopover held={held} onSaved={wrote} />
				<CreateTicketPopover
					held={held}
					onCreated={afterCreate}
					trigger={
						<Button
							aria-label={t("newTicket")}
							data-gd-solid=""
							data-tickets-new=""
							density="compact"
							hierarchy="primary"
							type="button"
						>
							<AddIcon />
							<span className={styles.toolWord}>{t("newTicket")}</span>
						</Button>
					}
				/>
			</header>

			<div className={styles.workspace}>
				<div className={styles.queue}>
					<ActiveFilters
						count={inOrder.length}
						filter={filter}
						labels={board.labels}
						onChange={(next) => {
							change(next);
							focusTool("[data-tickets-filters]");
						}}
					/>
					<div className={styles.body} ref={queue}>
						{totalTickets === 0 ? (
							<div className={styles.empty}>
								<strong>{t("emptyBoard")}</strong>
								<span>{t("emptyBoardDetail")}</span>
							</div>
						) : inOrder.length === 0 ? (
							<div className={styles.empty} data-tickets-no-match="">
								<strong>{t("emptyFilter")}</strong>
								{narrowed ? (
									<Button
										className={styles.outlined}
										data-tickets-clear-filters=""
										density="compact"
										hierarchy="tertiary"
										onClick={() => {
											change({ ...DEFAULT_FILTER, showCancelled: filter.showCancelled });
											focusTool("input");
										}}
										type="button"
									>
										{t("clearFilters")}
									</Button>
								) : null}
							</div>
						) : (
							<>
								{showBoard ? (
									// Kept while its tickets stand as a list beside the open one: closing it is a way back.
									<div hidden={Boolean(selected)}>
										<TicketBoard
											held={held}
											onCreated={afterCreate}
											onSelect={open}
											selectedId={selectedId}
											showCancelled={filter.showCancelled}
											tickets={visible}
											workspace={workspace}
										/>
									</div>
								) : null}
								{showBoard && !selected ? null : (
									<TicketList
										board={board}
										onSelect={open}
										selectedId={selectedId}
										showCancelled={filter.showCancelled}
										tickets={visible}
										unfolded={narrowed}
										workspace={workspace}
									/>
								)}
							</>
						)}
					</div>
				</div>

				{selected ? (
					<TicketDetailDrawer
						beside
						held={held}
						next={at < 0 ? undefined : inOrder[at + 1]?.id}
						onClose={close}
						onOpenTicket={open}
						previous={at < 0 ? undefined : inOrder[at - 1]?.id}
						ticket={selected}
						workspace={workspace}
					/>
				) : null}
			</div>
		</div>
	);
}

/**
 * Opens tickets out of the queue and brings the person back to it: the queue where it was, the focus on the ticket they
 * looked at last. On a phone the ticket is a step in the history, so the phone's own Back returns as well.
 */
function useReturn(
	queue: RefObject<HTMLElement | null>,
	selected: string | undefined,
	select: (id: string | null) => void,
) {
	const narrow = useNarrowViewport();
	const sheet = useSheet();
	const left = useRef<{ top: number; left: number } | null>(null);
	const last = useRef<string | undefined>(undefined);

	useLayoutEffect(() => {
		const scroller = queue.current;
		const before = last.current;
		last.current = selected;
		if (scroller === null || before === selected) return;
		const at = (id: string) =>
			[
				...scroller.querySelectorAll<HTMLElement>(
					`[data-ticket-card="${id}"], [data-ticket-row="${id}"], [data-tickets-linked-row="${id}"]`,
				),
			].find((each) => each.offsetParent !== null);
		if (selected !== undefined) {
			at(selected)?.scrollIntoView({ block: "nearest" });
			return;
		}
		if (left.current) scroller.scrollTo(left.current);
		left.current = null;
		const row = before === undefined ? undefined : (at(before) ?? scroller.querySelector<HTMLElement>("button"));
		row?.scrollIntoView({ block: "nearest", inline: "nearest" });
		row?.focus({ preventScroll: true });
	}, [queue, selected]);

	const open = useCallback(
		(id: string) => {
			const scroller = queue.current;
			if (selected === undefined && scroller) left.current = { top: scroller.scrollTop, left: scroller.scrollLeft };
			select(id);
			if (narrow) sheet.open("ticket", { ended: () => select(null) });
		},
		[narrow, queue, select, selected, sheet],
	);
	const close = useCallback(() => {
		if (sheet.isOpen("ticket")) sheet.close();
		else select(null);
	}, [sheet, select]);
	return { open, close };
}

/** Desktop Kanban board with HTML5 drag-and-drop across columns and within columns. */
function TicketBoard({
	workspace,
	held,
	tickets,
	selectedId,
	showCancelled,
	onSelect,
	onCreated,
}: {
	readonly workspace: WorkspaceId;
	readonly held: HeldTracker;
	readonly tickets: readonly Ticket[];
	readonly selectedId: string | null;
	readonly showCancelled: boolean;
	readonly onSelect: (id: string) => void;
	readonly onCreated: (ticket: Ticket, ownThing: IdOf<typeof TrackerKind>) => void;
}) {
	const { t } = useMessages(messages);
	const { board } = held.data;
	const action = useAction(held);
	const canUse = held.can.use;
	const names = useSessionNames(workspace);
	const [draggingId, setDraggingId] = useState<string | null>(null);
	const [dragOverCol, setDragOverCol] = useState<TicketStatus | null>(null);

	const statuses = showCancelled ? STATUSES : STATUSES.filter((s) => s !== "cancelled");

	const byStatus = useMemo(() => {
		const map = new Map<TicketStatus, Ticket[]>(statuses.map((s) => [s, []]));
		for (const ticket of tickets) {
			map.get(ticket.status)?.push(ticket);
		}
		for (const list of map.values()) list.sort(byColumnOrder);
		return map;
	}, [tickets, statuses]);

	const dropOnColumn = async (status: TicketStatus, beforeId?: string) => {
		setDragOverCol(null);
		if (!canUse || draggingId === null) return;
		const dragged = draggingId;
		setDraggingId(null);
		if (beforeId === dragged) return;
		await action.run((ctx) => canUse.reorder({ status, move: { ticket: dragged, before: beforeId ?? null } }, ctx));
	};

	return (
		<>
			<ErrorLine text={action.error} />
			<div className={styles.board} data-tickets-board="">
				{statuses.map((status) => {
					const items = byStatus.get(status) ?? [];
					return (
						<section
							aria-label={t(STATUS_LABEL_KEY[status])}
							className={styles.column}
							data-drag-over={dragOverCol === status}
							data-tickets-column={status}
							key={status}
							onDragOver={(e: DragEvent) => {
								if (!canUse) return;
								e.preventDefault();
								setDragOverCol(status);
							}}
							onDragLeave={() => {
								if (dragOverCol === status) setDragOverCol(null);
							}}
							onDrop={(e: DragEvent) => {
								e.preventDefault();
								void dropOnColumn(status);
							}}
						>
							<div className={styles.columnHead}>
								<StatusSign status={status} />
								<span className={styles.columnTitle}>{t(STATUS_LABEL_KEY[status])}</span>
								<span className={styles.count}>{items.length}</span>
								<CreateTicketPopover
									held={held}
									initialStatus={status}
									onCreated={onCreated}
									trigger={
										<button
											aria-label={`${t("newTicket")} (${t(STATUS_LABEL_KEY[status])})`}
											className={styles.iconBtn}
											data-tickets-column-add={status}
											type="button"
										>
											<AddIcon />
										</button>
									}
								/>
							</div>

							<div className={styles.cards}>
								{items.length === 0 ? (
									<div className={styles.emptyCol}>{t("emptyColumn")}</div>
								) : (
									items.map((ticket) => {
										const key = ticketKey(ticket.number, board.prefix);
										return (
											<button
												className={styles.card}
												data-dragging={draggingId === ticket.id}
												data-selected={selectedId === ticket.id}
												data-ticket-card={ticket.id}
												draggable={Boolean(canUse)}
												key={ticket.id}
												onClick={() => onSelect(ticket.id)}
												onDragEnd={() => {
													setDraggingId(null);
													setDragOverCol(null);
												}}
												onDragStart={(e: DragEvent) => {
													setDraggingId(ticket.id);
													e.dataTransfer.setData("text/plain", ticket.id);
													e.dataTransfer.effectAllowed = "move";
												}}
												onDrop={(e: DragEvent) => {
													e.preventDefault();
													e.stopPropagation();
													void dropOnColumn(status, ticket.id);
												}}
												type="button"
											>
												<span className={styles.cardTop}>
													<PriorityMark priority={ticket.priority} />
													<PriorityName priority={ticket.priority} />
													<span className={styles.key}>{key}</span>
													<span className={styles.toolbarSpacer} />
													<OverlayCardBadges board={board} ticket={ticket} workspace={workspace} />
												</span>
												<span className={styles.cardTitle}>{ticket.title}</span>
												<TicketFacts board={board} names={names} ticket={ticket} />
											</button>
										);
									})
								)}
							</div>
						</section>
					);
				})}
			</div>
		</>
	);
}

/** What a card or a row says under its title: labels, what holds it up, how much was said, and who has it. */
function TicketFacts({
	board,
	ticket,
	names,
	children,
}: {
	readonly board: ListBoard;
	readonly ticket: ListTicket;
	readonly names: ReturnType<typeof useSessionNames>;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const blockers = blockersOf<ListTicket>(board, ticket);
	const commentCount = "comments" in ticket ? ticket.comments.length : ticket.commentCount;
	return (
		<span className={styles.facts}>
			{labelsOf(board, ticket.labels).map((label) => (
				<LabelChip key={label.id} label={label} />
			))}
			{blockers.length > 0 ? (
				<span className={styles.blockedTag}>{t("blockedByCount", blockers.length)}</span>
			) : null}
			{commentCount > 0 ? <span>{t("commentsCount", commentCount)}</span> : null}
			{children}
			<Assignee names={names} ticket={ticket} />
		</span>
	);
}

/** The arrows walk the rows, as in every list of the product. */
function walkRows(event: KeyboardEvent<HTMLElement>) {
	const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
	if (by === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
	const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
	const next = rows[rows.indexOf(event.target as HTMLElement) + by];
	if (next === undefined) return;
	event.preventDefault();
	next.focus();
}

/**
 * The queue as a list, grouped by status: on phones, in the page's List view, beside an open ticket, in a session's side
 * pane and in Chief's column. Rows take one line or two by the room they have. Finished work is folded until asked for.
 */
export function TicketList({
	workspace,
	board,
	tickets,
	selectedId,
	showCancelled = false,
	compact = false,
	unfolded = false,
	onSelect,
}: {
	readonly workspace: WorkspaceId;
	readonly board: ListBoard;
	readonly tickets?: readonly ListTicket[];
	readonly selectedId: string | null;
	readonly showCancelled?: boolean;
	readonly compact?: boolean;
	/** Shows every group's rows: someone looks for a ticket. */
	readonly unfolded?: boolean;
	readonly onSelect: (id: string) => void;
}) {
	const { t } = useMessages(messages);
	const names = useSessionNames(workspace);
	const [folds, setFolds] = useState<Partial<Record<TicketStatus, boolean>>>({});
	const selectedStatus = selectedId ? board.tickets[selectedId]?.status : undefined;
	useEffect(() => {
		if (selectedStatus) setFolds((current) => ({ ...current, [selectedStatus]: true }));
	}, [selectedStatus]);
	const groups = useMemo(
		() => groupsOf(tickets ?? Object.values(board.tickets), showCancelled),
		[tickets, board.tickets, showCancelled],
	);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between the buttons in it.
		<div className={`${styles.list} ${compact ? styles.listCompact : ""}`} data-tickets-list="" onKeyDown={walkRows}>
			{groups.map(({ status, items }) => {
				const open = folds[status] ?? (unfolded || status !== "done");
				return (
					<section className={styles.group} data-tickets-group={status} key={status}>
						<button
							aria-expanded={open}
							className={styles.groupHead}
							onClick={() => setFolds({ ...folds, [status]: !open })}
							type="button"
						>
							<StatusSign status={status} />
							<span>{t(STATUS_LABEL_KEY[status])}</span>
							<span className={styles.count}>{items.length}</span>
							<ExpandMoreIcon />
						</button>
						{open
							? items.map((ticket) => (
									<button
										aria-current={selectedId === ticket.id ? "true" : undefined}
										className={styles.row}
										data-selected={selectedId === ticket.id}
										data-ticket-row={ticket.id}
										key={ticket.id}
										onClick={() => onSelect(ticket.id)}
										type="button"
									>
										<PriorityMark priority={ticket.priority} />
										<span className={styles.rowTitle}>{ticket.title}</span>
										<span className={styles.rowMeta}>
											<span className={styles.key}>{ticketKey(ticket.number, board.prefix)}</span>
											<PriorityName priority={ticket.priority} />
											<TicketFacts board={board} names={names} ticket={ticket}>
												<OverlayCardBadges board={board} ticket={ticket} workspace={workspace} />
											</TicketFacts>
										</span>
									</button>
								))
							: null}
					</section>
				);
			})}
		</div>
	);
}

/** The project list beside a runner's own rows. Keep an open drawer when the runner picks up its ticket. */
export function ProjectTickets({
	workspace,
	shown,
	children,
	query = "",
}: {
	readonly workspace: WorkspaceId;
	readonly shown: Readonly<Record<string, unknown>>;
	readonly children?: ReactNode;
	readonly query?: string;
}) {
	const tracker = useListingAt(workspace);
	const [selectedId, select] = useState<string | null>(null);
	if (!tracker) return null;
	const board = tracker.held.data.listing;
	const selected = selectedId && board.tickets[selectedId];
	const tickets = matchingTickets(board, {
		...DEFAULT_FILTER,
		query,
		includeClosed: true,
	}).filter(({ id }) => !Object.hasOwn(shown, id));
	if (!selected && !tickets.length) return children;
	return (
		<div className={styles.embedded}>
			<TicketList
				board={board}
				compact
				unfolded={query.trim() !== ""}
				tickets={tickets}
				selectedId={selectedId}
				onSelect={select}
				workspace={workspace}
			/>
			{selected && <ProjectTicketDrawer key={selected.id} workspace={workspace} id={selected.id} select={select} />}
		</div>
	);
}

function ProjectTicketDrawer({
	workspace,
	id,
	select,
}: {
	workspace: WorkspaceId;
	id: string;
	select: (id: string | null) => void;
}) {
	const { t } = useMessages(messages);
	const tracker = useTrackerAt(workspace);
	if (tracker === null) return <output>{t("loading")}</output>;
	const ticket = tracker?.held.data.board.tickets[id];
	if (!tracker || !ticket) return <NotAvailable />;
	return (
		<TicketDetailDrawer
			held={tracker.held}
			workspace={workspace}
			ticket={ticket}
			onClose={() => select(null)}
			onOpenTicket={select}
		/>
	);
}

/** In-session side pane (`SessionParts`) for browsing, creating, and linking tickets while working in a session. */
export function TicketsSidePane({ session }: SidePartProps<undefined>) {
	const project = useEnclosingProject(session);
	if (project === undefined) return null;
	return <TicketsSidePaneInProject project={project} session={session} />;
}

function TicketsSidePaneInProject({
	project,
	session,
}: {
	readonly project: WorkspaceId;
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	const tracker = useTrackerAt(project);
	if (tracker === null) return <output>{t("loading")}</output>;
	if (!tracker) return <NotAvailable />;
	return <SessionTickets held={tracker.held} project={project} session={session} />;
}

function SessionTickets({
	held,
	project,
	session,
}: {
	readonly held: HeldTracker;
	readonly project: WorkspaceId;
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	const { board } = held.data;
	const { queue, filter, change, visible: matches, selected, open, close, created } = useTicketQueue(board);
	const { query } = filter;
	const linked = query.trim() ? [] : linkedTickets(board, session);
	const visible = matches.filter((ticket) => !linked.includes(ticket));
	const selectedId = selected?.id ?? null;
	return (
		<div className={styles.page} data-tickets-side-pane="">
			<header className={styles.toolbar}>
				<div className={styles.search}>
					<SearchField
						autoFocus={false}
						clearLabel={t("clearSearch")}
						onChange={(query) => change({ query })}
						placeholder={t("searchPlaceholder")}
						value={query}
					/>
				</div>
				<CreateTicketPopover
					held={held}
					onCreated={created}
					trigger={
						<button aria-label={t("newTicket")} data-tickets-new="" className={styles.iconBtn} type="button">
							<AddIcon />
						</button>
					}
				/>
			</header>

			<div className={styles.body} ref={queue}>
				{linked.length > 0 ? (
					<div className={styles.listCompact}>
						{linked.map((ticket) => {
							const key = ticketKey(ticket.number, board.prefix);
							return (
								<button
									className={styles.row}
									data-selected={selectedId === ticket.id}
									data-tickets-linked-row={ticket.id}
									data-line=""
									key={ticket.id}
									onClick={() => open(ticket.id)}
									type="button"
								>
									<StatusSign status={ticket.status} />
									<span className={styles.key}>{key}</span>
									<span className={styles.rowTitle}>{ticket.title}</span>
								</button>
							);
						})}
					</div>
				) : null}

				{visible.length === 0 && linked.length === 0 ? (
					<div className={styles.empty}>
						<strong>{t(query.trim() ? "emptyFilter" : "emptyBoard")}</strong>
					</div>
				) : (
					<TicketList
						board={board}
						compact
						onSelect={open}
						showCancelled={filter.showCancelled}
						unfolded={query.trim() !== ""}
						selectedId={selectedId}
						tickets={visible}
						workspace={project}
					/>
				)}
			</div>

			{selected ? (
				<TicketDetailDrawer
					currentSession={session}
					held={held}
					key={selected.id}
					onClose={close}
					onOpenTicket={open}
					ticket={selected}
					workspace={project}
				/>
			) : null}
		</div>
	);
}

/**
 * Composer footer chip for a normal session linked to an open ticket: shows the linked ticket key/title and provides
 * a one-click "Start working" action that fills and focuses the composer with a kickoff prompt.
 */
export function LinkedTicketComposer({ where, insert, focus }: ComposerButtonProps) {
	const { session, conversation } = where;
	if (session === undefined || conversation === undefined) return null;
	return <LinkedTicketSession conversation={conversation} focus={focus} insert={insert} session={session} />;
}

type LinkedTicketProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly insert: ComposerButtonProps["insert"];
	readonly focus: ComposerButtonProps["focus"];
};

function LinkedTicketSession(props: LinkedTicketProps) {
	const project = useEnclosingProject(props.session);
	if (project === undefined) return null;
	return <LinkedTicketBar {...props} project={project} />;
}

function LinkedTicketBar({
	project,
	session,
	conversation,
	insert,
	focus,
}: LinkedTicketProps & { readonly project: WorkspaceId }) {
	const { t } = useMessages(messages);
	const linked = useBannersAt(project)?.held.data.banners[session];
	if (linked === undefined) return null;
	const { key } = linked;
	return (
		<div className={styles.linkedBanner} data-tickets-linked-banner={linked.id}>
			<StatusSign status={linked.status} />
			<span>{t("linkedTicketBanner", key, linked.title)}</span>
			<span className={styles.toolbarSpacer} />
			<StartWorking
				conversation={conversation}
				label={t("startWorkingPrompt", key)}
				onStart={() => {
					insert(t("startWorkingMessage", key, linked.title));
					focus();
				}}
				session={session}
			/>
		</div>
	);
}

/** The kickoff button, offered only while the conversation has no messages yet. */
function StartWorking({
	session,
	conversation,
	label,
	onStart,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly label: string;
	readonly onStart: () => void;
}) {
	const hold = useHeld(AgentConversation, { session, conversation }, ["view"]);
	if (hold.kind !== "ready") return null;
	const view = hold.held.data.view as ConversationView | null;
	if (view !== null && view.entries.length > 0) return null;
	return (
		<Button data-tickets-start-working="" density="compact" hierarchy="tertiary" onClick={onStart} type="button">
			{label}
		</Button>
	);
}
