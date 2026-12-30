// Shared client hooks, small visual primitives, create form, and tracker settings popover for Tickets.
import { Button } from "@earendil-works/elanor-react";
import { type IdOf, idOf, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ChatBubbleIcon,
	DeleteIcon,
	ErrorLine,
	ExpandMoreIcon,
	type Held,
	inEffectOf,
	PersonIcon,
	Popover,
	SettingsIcon,
	SmartToyIcon,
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
import { type TicketCardProps, TicketRunOverlays } from "./contract.web.ts";
import { messages } from "./messages.ts";
import styles from "./tickets.module.css";

export const BOARD_READ = ["board"] as const;
const LISTING_READ = ["listing"] as const;
const BANNERS_READ = ["banners"] as const;
const SUMMARY_READ = ["summary"] as const;
export type HeldTracker = Held<typeof TrackerKind.contract, typeof BOARD_READ>;
function useProjectTracker<
	R extends typeof BOARD_READ | typeof SUMMARY_READ | typeof BANNERS_READ | typeof LISTING_READ,
>(project: WorkspaceId, read: R) {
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

export const useListingAt = (project: WorkspaceId) => useProjectTracker(project, LISTING_READ);
export const useTrackerAt = (project: WorkspaceId) => useProjectTracker(project, BOARD_READ);
export const useBannersAt = (project: WorkspaceId) => useProjectTracker(project, BANNERS_READ);
export const useTrackerSummaryAt = (project: WorkspaceId) => useProjectTracker(project, SUMMARY_READ);

/** Finds the enclosing Project workspace for a session or workspace id. */
export function useEnclosingProject(workspace: WorkspaceId | undefined): WorkspaceId | undefined {
	const located = useLocate(workspace === undefined ? undefined : { kind: "workspace", workspace });
	if (located.kind !== "ready") return undefined;
	return located.path.findLast(({ kind }) => kind === Project.name)?.workspace;
}

export const STATUS_LABEL_KEY = {
	backlog: "statusBacklog",
	todo: "statusTodo",
	in_progress: "statusInProgress",
	in_review: "statusInReview",
	done: "statusDone",
	cancelled: "statusCancelled",
} as const;

export const PRIORITY_LABEL_KEY = {
	none: "priorityNone",
	low: "priorityLow",
	medium: "priorityMedium",
	high: "priorityHigh",
	urgent: "priorityUrgent",
} as const;

const LABEL_COLORS: readonly LabelColor[] = ["neutral", "blue", "green", "amber", "red", "purple"];

const PIE: Partial<Record<TicketStatus, string>> = {
	in_progress: "M8 4.5a3.5 3.5 0 0 1 0 7z",
	in_review: "M8 4.5a3.5 3.5 0 1 1-3.5 3.5H8z",
};

/** A status by its shape, so it reads without its color: a ring that fills as work moves on. */
export function StatusSign({ status }: { readonly status: TicketStatus }) {
	const pie = PIE[status];
	return (
		<svg aria-hidden="true" className={styles.statusSign} data-status={status} viewBox="0 0 16 16">
			{status === "done" ? (
				<path
					d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13m3.3 4.9-4 4.3-2.6-2.5 1-1 1.6 1.5 2.9-3.2z"
					fill="currentColor"
				/>
			) : (
				<circle
					cx="8"
					cy="8"
					fill="none"
					r="5.75"
					stroke="currentColor"
					strokeDasharray={status === "backlog" ? "2 1.6" : undefined}
					strokeWidth="1.5"
				/>
			)}
			{pie ? <path d={pie} fill="currentColor" /> : null}
			{status === "cancelled" ? <path d="m6 6 4 4m0-4-4 4" stroke="currentColor" strokeWidth="1.5" /> : null}
		</svg>
	);
}

/** Urgent's own mark. The other priorities are told apart by their names alone. */
export function PriorityMark({ priority }: { readonly priority: TicketPriority }) {
	if (priority !== "urgent") return null;
	return (
		<svg aria-hidden="true" className={styles.urgentMark} viewBox="0 0 16 16">
			<path
				d="M4 1.5h8A2.5 2.5 0 0 1 14.5 4v8a2.5 2.5 0 0 1-2.5 2.5H4A2.5 2.5 0 0 1 1.5 12V4A2.5 2.5 0 0 1 4 1.5m3.1 2.7.2 4.8h1.4l.2-4.8zM8 10a.95.95 0 1 0 0 1.9A.95.95 0 0 0 8 10"
				fill="currentColor"
				fillRule="evenodd"
			/>
		</svg>
	);
}

export function PriorityName({ priority }: { readonly priority: TicketPriority }) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.priority} data-priority={priority}>
			{t(PRIORITY_LABEL_KEY[priority])}
		</span>
	);
}

/** A native choice with the arrow that tells it from a text field or a button. */
export function Select(props: Omit<React.ComponentProps<"select">, "className">) {
	return (
		<span className={styles.selectBox}>
			<select className={styles.select} {...props} />
			<ExpandMoreIcon />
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

export function Assignee({
	ticket,
	names,
}: {
	readonly ticket: Pick<Ticket, "assignee" | "status">;
	readonly names: ReadonlyMap<SessionId, string>;
}) {
	const { t } = useMessages(messages);
	const { assignee, status } = ticket;
	// Work under way without anyone on it is worth a look; a ticket that waits is not.
	if (assignee === null)
		return status === "in_progress" || status === "in_review" ? (
			<span className={styles.assignee}>{t("unassigned")}</span>
		) : null;
	const [Icon, text] =
		assignee.kind === "chief"
			? ([SmartToyIcon, t("assigneeChief")] as const)
			: assignee.kind === "person"
				? ([PersonIcon, assignee.name] as const)
				: ([ChatBubbleIcon, names.get(assignee.session) ?? t("assigneeSession")] as const);
	return (
		<span className={styles.assignee} title={text}>
			<Icon />
			<span>{text}</span>
		</span>
	);
}

/** Renders any runner overlay badges (e.g. Chief live state) for a ticket card or list row. */
export function OverlayCardBadges({ workspace, ticket, board }: TicketCardProps) {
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

/** A project's labels to press on and off. */
export function LabelToggles({
	labels,
	picked,
	onChange,
}: {
	readonly labels: readonly ProjectLabel[];
	readonly picked: readonly string[];
	readonly onChange: (picked: string[]) => void;
}) {
	return (
		<div className={styles.wrapRow}>
			{labels.map(({ id, name, color }) => {
				const on = picked.includes(id);
				return (
					<button
						aria-pressed={on}
						className={styles.chipToggle}
						data-tickets-label-toggle={id}
						key={id}
						onClick={() => onChange(on ? picked.filter((each) => each !== id) : [...picked, id])}
						type="button"
					>
						<span aria-hidden="true" className={styles.labelDot} data-color={color} />
						{name}
					</button>
				);
			})}
		</div>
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
			return {
				ownThing: ownThing as IdOf<typeof TrackerKind>,
				ticket: made[0],
			};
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
								{/* biome-ignore lint/a11y/noLabelWithoutControl: the choice is in Select. */}
								<label className={styles.fieldBlock}>
									<span className={styles.fieldLabel}>{t("statusLabel")}</span>
									<Select
										data-tickets-create-status=""
										onChange={(e) => setStatus(e.target.value as TicketStatus)}
										value={status}
									>
										{STATUSES.map((each) => (
											<option key={each} value={each}>
												{t(STATUS_LABEL_KEY[each])}
											</option>
										))}
									</Select>
								</label>
								{/* biome-ignore lint/a11y/noLabelWithoutControl: the choice is in Select. */}
								<label className={styles.fieldBlock}>
									<span className={styles.fieldLabel}>{t("priorityLabel")}</span>
									<Select
										data-tickets-create-priority=""
										onChange={(e) => setPriority(e.target.value as TicketPriority)}
										value={priority}
									>
										{PRIORITIES.map((each) => (
											<option key={each} value={each}>
												{t(PRIORITY_LABEL_KEY[each])}
											</option>
										))}
									</Select>
								</label>
							</div>
							{labels.length > 0 ? (
								<div className={styles.fieldBlock}>
									<span className={styles.fieldLabel}>{t("labelsLabel")}</span>
									<LabelToggles labels={labels} onChange={setSelectedLabels} picked={selectedLabels} />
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
						className={`${styles.iconBtn}`}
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
									<Select
										aria-label={t("labelColor")}
										onChange={(e) => setNewColor(e.target.value as LabelColor)}
										value={newColor}
									>
										{LABEL_COLORS.map((color) => (
											<option key={color} value={color}>
												{color}
											</option>
										))}
									</Select>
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
