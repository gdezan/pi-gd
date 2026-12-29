// Shared client hooks, small visual primitives, create form, and tracker settings popover for Tickets.
import { Button } from "@earendil-works/elanor-react";
import { type IdOf, idOf, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	DeleteIcon,
	ErrorLine,
	type Held,
	inEffectOf,
	Popover,
	SettingsIcon,
	useAction,
	useLocate,
	useMessages,
	usePopup,
	useRegistry,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import {
	type LabelColor,
	PRIORITIES,
	type ProjectLabel,
	STATUSES,
	type Ticket,
	type TicketPriority,
	type TicketStatus,
	type TrackerBoard,
	TrackerKind,
} from "./contract.ts";
import { TicketRunOverlays } from "./contract.web.ts";
import { messages } from "./messages.ts";
import styles from "./tickets.module.css";

export const BOARD_READ = ["board"] as const;
const SUMMARY_READ = ["summary"] as const;
export type HeldTracker = Held<typeof TrackerKind.contract, typeof BOARD_READ>;
function useProjectTracker<R extends typeof BOARD_READ | typeof SUMMARY_READ>(project: WorkspaceId, read: R) {
	const listed = useThings(project, { kind: TrackerKind });
	const row = listed.kind === "ready" ? inEffectOf(listed.rows, TrackerKind.name) : undefined;
	const thing = row && idOf(TrackerKind, row);
	const hold = useThing(TrackerKind, project, thing, read);
	const last = useRef<{
		project: WorkspaceId;
		thing: IdOf<typeof TrackerKind>;
		held: Held<typeof TrackerKind.contract, R>;
	} | null>(null);
	if (listed.kind === "loading" || (thing !== undefined && hold.kind === "loading"))
		return last.current?.project === project ? last.current : null;
	if (thing === undefined || hold.kind !== "ready") return undefined;
	last.current = { project, thing, held: hold.held };
	return last.current;
}

export const useTrackerAt = (project: WorkspaceId) => useProjectTracker(project, BOARD_READ);
export const useTrackerSummaryAt = (project: WorkspaceId) => useProjectTracker(project, SUMMARY_READ);

/** Finds the enclosing Project workspace for a session or workspace id. */
export function useEnclosingProject(workspace: WorkspaceId | undefined): WorkspaceId | undefined {
	const located = useLocate(workspace === undefined ? undefined : { kind: "workspace", workspace });
	if (located.kind !== "ready") return undefined;
	return located.path.findLast(({ kind }) => kind === Project.name)?.workspace;
}

export const STATUS_LABEL_KEY: Readonly<Record<TicketStatus, Parameters<typeof messages.message>[0]>> = {
	backlog: "statusBacklog",
	todo: "statusTodo",
	in_progress: "statusInProgress",
	in_review: "statusInReview",
	done: "statusDone",
	cancelled: "statusCancelled",
};

export const PRIORITY_LABEL_KEY: Readonly<Record<TicketPriority, Parameters<typeof messages.message>[0]>> = {
	none: "priorityNone",
	low: "priorityLow",
	medium: "priorityMedium",
	high: "priorityHigh",
	urgent: "priorityUrgent",
};

const LABEL_COLORS: readonly LabelColor[] = ["neutral", "blue", "green", "amber", "red", "purple"];

export function StatusDot({ status }: { readonly status: TicketStatus }) {
	return <span aria-hidden="true" className={styles.statusDot} data-status={status} />;
}

export function PriorityBadge({ priority }: { readonly priority: TicketPriority }) {
	const { t } = useMessages(messages);
	if (priority === "none") return null;
	return (
		<span className={styles.priorityBadge} data-priority={priority}>
			{t(PRIORITY_LABEL_KEY[priority] as "priorityHigh")}
		</span>
	);
}

export function LabelChip({ label }: { readonly label: ProjectLabel }) {
	return (
		<span className={styles.labelChip} data-ticket-label={label.id}>
			<span aria-hidden="true" className={styles.labelDot} data-color={label.color} />
			<span>{label.name}</span>
		</span>
	);
}

const CHILDREN = ["children"] as const;
export function useSessionNames(workspace: WorkspaceId) {
	const place = useWorkspace(workspace, CHILDREN);
	return new Map(
		(place.kind === "ready" ? place.held.data.children.rows : [])
			.filter((row) => row.kind === SessionWorkspace.name && row.presence.kind === "present")
			.map((row) => [sessionOf(row.workspace), row.name]),
	);
}

export function AssigneePill({
	assignee,
	names,
}: {
	readonly assignee: Ticket["assignee"];
	readonly names: ReadonlyMap<SessionId, string>;
}) {
	const { t } = useMessages(messages);
	if (assignee === null) return null;
	const text =
		assignee.kind === "chief"
			? t("assigneeChief")
			: assignee.kind === "person"
				? assignee.name
				: (names.get(assignee.session) ?? t("assigneeSession"));
	return (
		<span className={styles.assigneePill} title={text}>
			{text}
		</span>
	);
}

/** Renders any runner overlay badges (e.g. Chief live state) for a ticket card or list row. */
export function OverlayCardBadges({
	workspace,
	ticket,
	board,
}: {
	readonly workspace: WorkspaceId;
	readonly ticket: Ticket;
	readonly board: TrackerBoard;
}) {
	const overlays = useRegistry(TicketRunOverlays) ?? [];
	if (overlays.length === 0) return null;
	return (
		<>
			{overlays.map(({ id, CardBadge }) =>
				CardBadge ? <CardBadge board={board} key={id} ticket={ticket} workspace={workspace} /> : null,
			)}
		</>
	);
}

/** Renders any runner overlay detail sections (e.g. Chief run/questions/review/ship) inside the detail drawer. */
export function OverlayDetailSections({
	workspace,
	ticket,
	board,
}: {
	readonly workspace: WorkspaceId;
	readonly ticket: Ticket;
	readonly board: TrackerBoard;
}) {
	const overlays = useRegistry(TicketRunOverlays) ?? [];
	if (overlays.length === 0) return null;
	return (
		<>
			{overlays.map(({ id, DetailSection }) =>
				DetailSection ? <DetailSection board={board} key={id} ticket={ticket} workspace={workspace} /> : null,
			)}
		</>
	);
}

/** Popover form to create a new ticket (defaults to `initialStatus`, or `backlog`). */
export function CreateTicketPopover({
	held,
	initialStatus = "backlog",
	trigger,
	onCreated,
}: {
	readonly held: HeldTracker;
	readonly initialStatus?: TicketStatus;
	readonly trigger: React.ReactElement;
	readonly onCreated?: (ticket: Ticket, ownThing: IdOf<typeof TrackerKind>) => void;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const [title, setTitle] = useState("");
	const [goal, setGoal] = useState("");
	const [status, setStatus] = useState<TicketStatus>(initialStatus);
	const [priority, setPriority] = useState<TicketPriority>("none");
	const [selectedLabels, setSelectedLabels] = useState<readonly string[]>([]);
	const action = useAction(held);
	const canUse = held.can.use;
	const { labels } = held.data.board;

	useEffect(() => {
		if (popup.open) setStatus(initialStatus);
	}, [popup.open, initialStatus]);

	const reset = () => {
		setTitle("");
		setGoal("");
		setStatus(initialStatus);
		setPriority("none");
		setSelectedLabels([]);
	};

	const submit = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!canUse || !title.trim()) return;
		const res = await action.run(async (ctx) => {
			const { thing: ownThing } = await canUse.open({}, ctx);
			const made = await canUse.create(
				{
					tickets: [
						{
							title: title.trim(),
							goal: goal.trim(),
							status,
							priority,
							...(selectedLabels.length > 0 ? { labels: [...selectedLabels] } : {}),
						},
					],
				},
				ctx,
			);
			return { ownThing: ownThing as IdOf<typeof TrackerKind>, ticket: made[0] };
		});
		if (res.kind === "done" && res.value.ticket) {
			reset();
			popup.onOpenChange(false);
			onCreated?.(res.value.ticket, res.value.ownThing);
		}
	};

	if (canUse === undefined) return null;

	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger render={trigger} />
			<Popover.Portal>
				<Popover.Positioner align="end" sideOffset={6}>
					<Popover.Popup data-tickets-create-popover="">
						<form className={styles.dialogBody} onSubmit={submit}>
							<Popover.Title render={<strong />}>{t("newTicket")}</Popover.Title>
							<label className={styles.fieldBlock}>
								<span className={styles.fieldLabel}>{t("titleLabel")}</span>
								<input
									className={styles.input}
									data-tickets-create-title=""
									onChange={(e) => setTitle(e.target.value)}
									placeholder={t("titlePlaceholder")}
									required
									value={title}
								/>
							</label>
							<label className={styles.fieldBlock}>
								<span className={styles.fieldLabel}>{t("goalLabel")}</span>
								<textarea
									className={styles.textarea}
									data-tickets-create-goal=""
									onChange={(e) => setGoal(e.target.value)}
									placeholder={t("goalPlaceholder")}
									value={goal}
								/>
							</label>
							<div className={styles.fieldGrid}>
								<label className={styles.fieldBlock}>
									<span className={styles.fieldLabel}>{t("statusLabel")}</span>
									<select
										className={styles.select}
										data-tickets-create-status=""
										onChange={(e) => setStatus(e.target.value as TicketStatus)}
										value={status}
									>
										{STATUSES.map((each) => (
											<option key={each} value={each}>
												{t(STATUS_LABEL_KEY[each] as "statusBacklog")}
											</option>
										))}
									</select>
								</label>
								<label className={styles.fieldBlock}>
									<span className={styles.fieldLabel}>{t("priorityLabel")}</span>
									<select
										className={styles.select}
										data-tickets-create-priority=""
										onChange={(e) => setPriority(e.target.value as TicketPriority)}
										value={priority}
									>
										{PRIORITIES.map((each) => (
											<option key={each} value={each}>
												{t(PRIORITY_LABEL_KEY[each] as "priorityNone")}
											</option>
										))}
									</select>
								</label>
							</div>
							{labels.length > 0 ? (
								<div className={styles.fieldBlock}>
									<span className={styles.fieldLabel}>{t("labelsLabel")}</span>
									<div className={styles.filterRow}>
										{labels.map((label) => {
											const picked = selectedLabels.includes(label.id);
											return (
												<button
													aria-pressed={picked}
													className={styles.chipToggle}
													key={label.id}
													onClick={() =>
														setSelectedLabels(
															picked
																? selectedLabels.filter((id) => id !== label.id)
																: [...selectedLabels, label.id],
														)
													}
													type="button"
												>
													<span aria-hidden="true" className={styles.labelDot} data-color={label.color} />
													<span>{label.name}</span>
												</button>
											);
										})}
									</div>
								</div>
							) : null}
							<ErrorLine text={action.error} />
							<div className={styles.actionsRow}>
								<Button
									data-gd-solid=""
									data-tickets-create-submit=""
									density="compact"
									hierarchy="primary"
									pending={action.pending}
									type="submit"
								>
									{t("createTicket")}
								</Button>
								<Button
									density="compact"
									hierarchy="tertiary"
									onClick={() => popup.onOpenChange(false)}
									type="button"
								>
									{t("cancel")}
								</Button>
							</div>
						</form>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** Popover to configure the project's key prefix (e.g. PI) and label catalog. */
export function TrackerSettingsPopover({
	held,
	onSaved,
}: {
	readonly held: HeldTracker;
	readonly onSaved?: (ownThing: IdOf<typeof TrackerKind>) => void;
}) {
	const { t } = useMessages(messages);
	const canEdit = held.can.edit;
	const { board } = held.data;
	const popup = usePopup();
	const [prefix, setPrefix] = useState(board.prefix ?? "");
	const [labels, setLabels] = useState<ProjectLabel[]>(board.labels);
	const [newName, setNewName] = useState("");
	const [newColor, setNewColor] = useState<LabelColor>("blue");
	const action = useAction(held);

	useEffect(() => {
		if (!popup.open) return;
		setPrefix(board.prefix ?? "");
		setLabels(board.labels);
		setNewName("");
	}, [popup.open, board.prefix, board.labels]);

	if (canEdit === undefined) return null;

	const save = async () => {
		const trimmed = prefix.trim();
		const res = await action.run(async (ctx) => {
			const { thing: ownThing } = await canEdit.open({}, ctx);
			await canEdit.configure({ prefix: trimmed ? trimmed : null, labels }, ctx);
			return ownThing as IdOf<typeof TrackerKind>;
		});
		if (res.kind === "done") {
			popup.onOpenChange(false);
			onSaved?.(res.value);
		}
	};

	const addLabel = () => {
		const name = newName.trim();
		if (!name) return;
		const id =
			name
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "-")
				.replace(/^-+|-+$/g, "") || `label-${labels.length + 1}`;
		if (labels.some((each) => each.id === id)) return;
		setLabels([...labels, { id, name, color: newColor }]);
		setNewName("");
	};

	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={
					<button
						aria-label={t("settingsTitle")}
						className={`${styles.iconBtn} ${styles.iconBtnOutlined}`}
						data-tickets-settings=""
						type="button"
					/>
				}
			>
				<SettingsIcon />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" sideOffset={6}>
					<Popover.Popup data-tickets-settings-popover="">
						<div className={styles.dialogBody}>
							<Popover.Title render={<strong />}>{t("settingsTitle")}</Popover.Title>
							<label className={styles.fieldBlock}>
								<span className={styles.fieldLabel}>{t("prefixLabel")}</span>
								<input
									className={styles.input}
									data-tickets-prefix-input=""
									maxLength={10}
									onChange={(e) => setPrefix(e.target.value)}
									placeholder={t("prefixPlaceholder")}
									value={prefix}
								/>
							</label>
							<div className={styles.fieldBlock}>
								<span className={styles.fieldLabel}>{t("labelsLabel")}</span>
								{labels.map((label) => (
									<div className={styles.labelRow} key={label.id}>
										<LabelChip label={label} />
										<span className={styles.toolbarSpacer} />
										<button
											aria-label={t("removeLabel")}
											className={styles.iconBtn}
											onClick={() => setLabels(labels.filter((each) => each.id !== label.id))}
											type="button"
										>
											<DeleteIcon />
										</button>
									</div>
								))}
								<div className={styles.labelRow}>
									<input
										className={styles.input}
										data-tickets-new-label=""
										onChange={(e) => setNewName(e.target.value)}
										placeholder={t("labelNamePlaceholder")}
										value={newName}
									/>
									<select
										aria-label={t("labelsLabel")}
										className={styles.select}
										onChange={(e) => setNewColor(e.target.value as LabelColor)}
										value={newColor}
									>
										{LABEL_COLORS.map((color) => (
											<option key={color} value={color}>
												{color}
											</option>
										))}
									</select>
									<button
										aria-label={t("addLabel")}
										className={`${styles.iconBtn} ${styles.iconBtnOutlined}`}
										data-tickets-add-label=""
										onClick={addLabel}
										type="button"
									>
										<AddIcon />
									</button>
								</div>
							</div>
							<ErrorLine text={action.error} />
							<div className={styles.actionsRow}>
								<Button
									data-gd-solid=""
									data-tickets-settings-save=""
									density="compact"
									hierarchy="primary"
									onClick={save}
									pending={action.pending}
									type="button"
								>
									{t("save")}
								</Button>
								<Button
									density="compact"
									hierarchy="tertiary"
									onClick={() => popup.onOpenChange(false)}
									type="button"
								>
									{t("cancel")}
								</Button>
							</div>
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
