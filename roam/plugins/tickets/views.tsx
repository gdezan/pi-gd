// Tickets views: desktop Kanban board, reusable grouped list (phone, desktop List view, side pane, Chief side column),
// thingPage main screen, in-session side pane, and linked-ticket composer prompt banner.
import { Button, SegmentedControl } from "@earendil-works/elanor-react";
import type { IdOf, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	type ConversationView,
	ErrorLine,
	plugin,
	SearchField,
	type ThingViewProps,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps, SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type DragEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import {
	blockersOf,
	byColumnOrder,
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
	AssigneePill,
	type BOARD_READ,
	CreateTicketPopover,
	type HeldTracker,
	LabelChip,
	OverlayCardBadges,
	PRIORITY_LABEL_KEY,
	PriorityBadge,
	STATUS_LABEL_KEY,
	StatusDot,
	TrackerSettingsPopover,
	useEnclosingProject,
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
const OpenOnArrival = plugin("gdezan.tickets").pageSlot<{ thing: string; ticket: string } | null>("open-on-arrival", {
	initial: null,
});

/**
 * The page's selected ticket. A project's first write makes its own tracker: `wrote` moves the page there, else the
 * write stays invisible here, and carries the made ticket's selection across.
 */
function useTicketSelection(workspace: WorkspaceId, thing: IdOf<typeof TrackerKind>) {
	const links = useLinks();
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [arrival, setArrival] = usePageSlot(OpenOnArrival, workspace);
	useEffect(() => {
		if (arrival?.thing !== thing) return;
		setSelectedId(arrival.ticket);
		setArrival(null);
	}, [arrival, setArrival, thing]);
	const wrote = (ownThing: IdOf<typeof TrackerKind>, ticket?: Ticket) => {
		if (ticket !== undefined) setSelectedId(ticket.id);
		if (ownThing === thing) return;
		if (ticket !== undefined) setArrival({ thing: ownThing, ticket: ticket.id });
		links.replace({ kind: "thing", workspace, thing: ownThing });
	};
	return { selectedId, setSelectedId, wrote };
}

/** Main thingPage view for `TrackerKind`: Kanban board on desktop (with List toggle), grouped list on phone. */
export function TicketsPage({ workspace, thing, held }: ThingViewProps<typeof TrackerKind, typeof BOARD_READ>) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [mode, setMode] = useState<"board" | "list">("board");
	const [filter, setFilter] = useState<FilterState>(DEFAULT_FILTER);
	const { selectedId, setSelectedId, wrote } = useTicketSelection(workspace, thing);
	const { board } = held.data;
	const visible = useMemo(() => matchingTickets(board, { ...filter, includeClosed: true }), [board, filter]);
	const selected = selectedId ? board.tickets[selectedId] : undefined;
	const showBoard = !narrow && mode === "board";
	const totalTickets = Object.keys(board.tickets).length;
	const created = (ticket: Ticket, ownThing: IdOf<typeof TrackerKind>) => wrote(ownThing, ticket);

	return (
		<div className={styles.page} data-tickets-page={workspace}>
			<header className={styles.toolbar}>
				<div className={styles.toolbarGrow}>
					<SearchField
						autoFocus={false}
						clearLabel={t("close")}
						onChange={(query) => setFilter((prev) => ({ ...prev, query }))}
						placeholder={t("searchPlaceholder")}
						value={filter.query}
					/>
				</div>

				<div className={styles.filterRow}>
					<select
						aria-label={t("priorityLabel")}
						className={styles.select}
						data-tickets-filter-priority=""
						onChange={(e) =>
							setFilter((prev) => ({ ...prev, priority: e.target.value as FilterState["priority"] }))
						}
						value={filter.priority}
					>
						<option value="all">{t("allPriorities")}</option>
						{PRIORITIES.map((p) => (
							<option key={p} value={p}>
								{t(PRIORITY_LABEL_KEY[p] as "priorityNone")}
							</option>
						))}
					</select>

					{board.labels.length > 0 ? (
						<select
							aria-label={t("labelsLabel")}
							className={styles.select}
							data-tickets-filter-label=""
							onChange={(e) => setFilter((prev) => ({ ...prev, label: e.target.value }))}
							value={filter.label}
						>
							<option value="">{t("allLabels")}</option>
							{board.labels.map((label) => (
								<option key={label.id} value={label.id}>
									{label.name}
								</option>
							))}
						</select>
					) : null}

					<select
						aria-label={t("assigneeLabel")}
						className={styles.select}
						data-tickets-filter-assignee=""
						onChange={(e) =>
							setFilter((prev) => ({ ...prev, assignee: e.target.value as FilterState["assignee"] }))
						}
						value={filter.assignee}
					>
						<option value="all">{t("allAssignees")}</option>
						<option value="unassigned">{t("unassigned")}</option>
						<option value="chief">{t("assigneeChief")}</option>
						<option value="person">{t("assigneeMe")}</option>
						<option value="session">{t("assigneeSession")}</option>
					</select>

					<button
						aria-pressed={filter.showCancelled}
						className={styles.chipToggle}
						data-tickets-toggle-cancelled=""
						onClick={() => setFilter((prev) => ({ ...prev, showCancelled: !prev.showCancelled }))}
						type="button"
					>
						{t("showCancelled")}
					</button>
				</div>

				<span className={styles.toolbarSpacer} />

				{!narrow ? (
					<SegmentedControl.Root<"board" | "list">
						aria-label={t("viewTitle")}
						onValueChange={([next]) => {
							if (next !== undefined) setMode(next);
						}}
						value={[mode]}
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
					onCreated={created}
					trigger={
						<Button data-gd-solid="" data-tickets-new="" density="compact" hierarchy="primary" type="button">
							<AddIcon />
							{t("newTicket")}
						</Button>
					}
				/>
			</header>

			<div className={styles.body}>
				{totalTickets === 0 ? (
					<div
						className={styles.dialogBody}
						style={{ alignItems: "center", justifyContent: "center", minHeight: "240px", textAlign: "center" }}
					>
						<ViewColumn2Icon />
						<strong>{t("emptyBoard")}</strong>
						<span className={styles.count}>{t("emptyBoardDetail")}</span>
						{held.can.use ? (
							<CreateTicketPopover
								held={held}
								onCreated={created}
								trigger={
									<Button data-gd-solid="" density="compact" hierarchy="primary" type="button">
										<AddIcon />
										{t("newTicket")}
									</Button>
								}
							/>
						) : null}
					</div>
				) : visible.length === 0 ? (
					<div className={styles.emptyCol}>{t("emptyFilter")}</div>
				) : showBoard ? (
					<TicketBoard
						held={held}
						onCreated={created}
						onSelect={setSelectedId}
						selectedId={selectedId}
						showCancelled={filter.showCancelled}
						tickets={visible}
						workspace={workspace}
					/>
				) : (
					<TicketList
						board={board}
						onSelect={setSelectedId}
						selectedId={selectedId}
						showCancelled={filter.showCancelled}
						tickets={visible}
						workspace={workspace}
					/>
				)}
			</div>

			{selected ? (
				<TicketDetailDrawer
					held={held}
					key={selected.id}
					onClose={() => setSelectedId(null)}
					onOpenTicket={setSelectedId}
					ticket={selected}
					workspace={workspace}
				/>
			) : null}
		</div>
	);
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
							aria-label={t(STATUS_LABEL_KEY[status] as "statusBacklog")}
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
								<StatusDot status={status} />
								<span className={styles.columnTitle}>{t(STATUS_LABEL_KEY[status] as "statusBacklog")}</span>
								<span className={styles.count}>{items.length}</span>
								<CreateTicketPopover
									held={held}
									initialStatus={status}
									onCreated={onCreated}
									trigger={
										<button
											aria-label={`${t("newTicket")} (${t(STATUS_LABEL_KEY[status] as "statusBacklog")})`}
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
										const labels = labelsOf(board, ticket.labels);
										const blockers = blockersOf(board, ticket);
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
												<div className={styles.cardTop}>
													<span className={styles.key}>{key}</span>
													<PriorityBadge priority={ticket.priority} />
													<span className={styles.toolbarSpacer} />
													<OverlayCardBadges board={board} ticket={ticket} workspace={workspace} />
												</div>
												<div className={styles.cardTitle}>{ticket.title}</div>
												{labels.length > 0 ||
												blockers.length > 0 ||
												ticket.assignee !== null ||
												ticket.comments.length > 0 ? (
													<div className={styles.cardMeta}>
														{labels.map((label) => (
															<LabelChip key={label.id} label={label} />
														))}
														{blockers.length > 0 ? (
															<span className={styles.blockedTag}>
																{t("blockedByCount", blockers.length)}
															</span>
														) : null}
														{ticket.comments.length > 0 ? (
															<span>{t("commentsCount", ticket.comments.length)}</span>
														) : null}
														<span className={styles.toolbarSpacer} />
														<AssigneePill names={names} assignee={ticket.assignee} />
													</div>
												) : null}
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

/**
 * Reusable grouped list view of tickets (by status).
 * Used on phones, in desktop List view, inside the session side pane, and embedded in Chief's side column.
 */
export function TicketList({
	workspace,
	board,
	tickets,
	selectedId,
	showCancelled = false,
	compact = false,
	onSelect,
}: {
	readonly workspace: WorkspaceId;
	readonly board: TrackerBoard;
	readonly tickets?: readonly Ticket[];
	readonly selectedId: string | null;
	readonly showCancelled?: boolean;
	readonly compact?: boolean;
	readonly onSelect: (id: string) => void;
}) {
	const { t } = useMessages(messages);
	const names = useSessionNames(workspace);
	const all = tickets ?? Object.values(board.tickets);
	const order: readonly TicketStatus[] = showCancelled
		? ["in_review", "in_progress", "todo", "backlog", "done", "cancelled"]
		: ["in_review", "in_progress", "todo", "backlog", "done"];

	const groups = useMemo(() => {
		const map = new Map<TicketStatus, Ticket[]>(order.map((s) => [s, []]));
		for (const ticket of all) {
			map.get(ticket.status)?.push(ticket);
		}
		for (const list of map.values()) list.sort(byColumnOrder);
		return order.map((status) => ({ status, items: map.get(status) ?? [] })).filter(({ items }) => items.length > 0);
	}, [all, order]);

	return (
		<div className={`${styles.list} ${compact ? styles.listCompact : ""}`} data-tickets-list="">
			{groups.map(({ status, items }) => (
				<section className={styles.group} data-tickets-group={status} key={status}>
					<div className={styles.groupHead}>
						<StatusDot status={status} />
						<span>{t(STATUS_LABEL_KEY[status] as "statusBacklog")}</span>
						<span className={styles.count}>{items.length}</span>
					</div>
					<div className={styles.groupRows}>
						{items.map((ticket) => {
							const key = ticketKey(ticket.number, board.prefix);
							const labels = labelsOf(board, ticket.labels);
							return (
								<button
									className={styles.row}
									data-selected={selectedId === ticket.id}
									data-ticket-row={ticket.id}
									key={ticket.id}
									onClick={() => onSelect(ticket.id)}
									type="button"
								>
									<span className={styles.key}>{key}</span>
									<PriorityBadge priority={ticket.priority} />
									<span className={styles.rowTitle}>{ticket.title}</span>
									<span className={styles.rowRight}>
										{!compact &&
											labels.slice(0, 2).map((label) => <LabelChip key={label.id} label={label} />)}
										<OverlayCardBadges board={board} ticket={ticket} workspace={workspace} />
										<AssigneePill names={names} assignee={ticket.assignee} />
									</span>
								</button>
							);
						})}
					</div>
				</section>
			))}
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
	const tracker = useTrackerAt(workspace);
	const [selectedId, select] = useState<string | null>(null);
	if (!tracker) return null;
	const { held } = tracker;
	const { board } = held.data;
	const selected = selectedId && board.tickets[selectedId];
	const tickets = matchingTickets(board, { ...DEFAULT_FILTER, query, includeClosed: true }).filter(
		({ id }) => !Object.hasOwn(shown, id),
	);
	if (!selected && !tickets.length) return children;
	return (
		<div className={styles.embedded}>
			<TicketList
				board={board}
				compact
				tickets={tickets}
				selectedId={selectedId}
				onSelect={select}
				workspace={workspace}
			/>
			{selected && (
				<TicketDetailDrawer
					held={held}
					key={selected.id}
					workspace={workspace}
					ticket={selected}
					onClose={() => select(null)}
					onOpenTicket={select}
				/>
			)}
		</div>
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
	const [query, setQuery] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);

	if (!tracker) return null;

	const { held } = tracker;
	const { board } = held.data;
	const linked = query.trim() ? [] : linkedTickets(board, session);
	const visible = matchingTickets(board, { ...DEFAULT_FILTER, query, includeClosed: true }).filter(
		(ticket) => !linked.includes(ticket),
	);
	const selected = selectedId ? board.tickets[selectedId] : undefined;

	return (
		<div className={styles.page} data-tickets-side-pane="">
			<header className={styles.toolbar}>
				<div className={styles.toolbarGrow}>
					<SearchField
						autoFocus={false}
						clearLabel={t("close")}
						onChange={setQuery}
						placeholder={t("searchPlaceholder")}
						value={query}
					/>
				</div>
				<CreateTicketPopover
					held={held}
					onCreated={(ticket) => setSelectedId(ticket.id)}
					trigger={
						<button
							aria-label={t("newTicket")}
							className={`${styles.iconBtn} ${styles.iconBtnOutlined}`}
							type="button"
						>
							<AddIcon />
						</button>
					}
				/>
			</header>

			<div className={styles.body}>
				{linked.length > 0 ? (
					<div className={styles.listCompact}>
						{linked.map((ticket) => {
							const key = ticketKey(ticket.number, board.prefix);
							return (
								<button
									className={styles.row}
									data-selected={selectedId === ticket.id}
									data-tickets-linked-row={ticket.id}
									key={ticket.id}
									onClick={() => setSelectedId(ticket.id)}
									type="button"
								>
									<StatusDot status={ticket.status} />
									<span className={styles.key}>{key}</span>
									<span className={styles.rowTitle}>{ticket.title}</span>
								</button>
							);
						})}
					</div>
				) : null}

				{visible.length === 0 && linked.length === 0 ? (
					<div className={styles.emptyCol}>{t("emptyBoard")}</div>
				) : (
					<TicketList
						board={board}
						compact
						onSelect={setSelectedId}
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
					onClose={() => setSelectedId(null)}
					onOpenTicket={setSelectedId}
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
	const tracker = useTrackerAt(project);
	if (!tracker) return null;
	const { board } = tracker.held.data;
	const [linked] = linkedTickets(board, session);
	if (linked === undefined) return null;
	const key = ticketKey(linked.number, board.prefix);
	return (
		<div className={styles.linkedBanner} data-tickets-linked-banner={linked.id}>
			<StatusDot status={linked.status} />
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
