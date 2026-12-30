// A ticket's reading view: its state, brief, sessions and discussion, with the reply box docked under them. Beside the
// queue on the Tickets page, over it in a session's side pane and in Chief's column.
import { Button } from "@earendil-works/elanor-react";
import { type SessionId, type ThingId, type WorkspaceId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	ArrowUpwardIcon,
	ChatBubbleIcon,
	ChevronLeftIcon,
	CloseIcon,
	ConfirmPopover,
	DescriptionIcon,
	EditIcon,
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	PersonIcon,
	Popover,
	plugin,
	SmartToyIcon,
	UploadFileIcon,
	useAction,
	useLinks,
	useMe,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	usePopup,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
	blockersOf,
	type ListTicket,
	PRIORITIES,
	STATUSES,
	type Ticket,
	type TicketPriority,
	type TicketStatus,
	type TrackerBoard,
	ticketKey,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./tickets.module.css";
import {
	type HeldTracker,
	LabelChip,
	LabelToggles,
	OverlayDetailSections,
	PRIORITY_LABEL_KEY,
	PriorityMark,
	Select,
	STATUS_LABEL_KEY,
	StatusSign,
	useSessionNames,
} from "./ui-state.tsx";

const BRIEF = ["title", "goal", "context", "constraints", "done", "proof"] as const;
type Brief = Readonly<Record<(typeof BRIEF)[number], string>>;
const BRIEF_LABEL = {
	title: "titleLabel",
	goal: "goalLabel",
	context: "contextLabel",
	constraints: "constraintsLabel",
	done: "doneLabel",
	proof: "proofLabel",
} as const;

const briefOf = ({ title, goal, context = "", constraints = "", done = "", proof = "" }: Ticket): Brief => ({
	title,
	goal,
	context,
	constraints,
	done,
	proof,
});

/** What a person has typed and not sent, by ticket: it waits while they look at the queue. */
const page = plugin("gdezan.tickets");
const CommentDraft = page.pageSlot<string>("comment-draft", { initial: "" });
const BriefDraft = page.pageSlot<{
	from: Brief;
	at: Ticket["updatedAt"];
	now: Brief;
} | null>("brief-draft", {
	initial: null,
});

/** How many comments show before the earlier ones are asked for. */
const RECENT = 4;

type DetailProps = {
	readonly workspace: WorkspaceId;
	readonly held: HeldTracker;
	readonly ticket: ListTicket;
	readonly currentSession?: SessionId;
	readonly onClose: () => void;
	readonly onOpenTicket?: (id: string) => void;
};

export function TicketDetailDrawer({
	beside = false,
	previous,
	next,
	...props
}: DetailProps & {
	/** Stands beside the queue instead of over it. */
	readonly beside?: boolean;
	/** The tickets around it in the queue. */
	readonly previous?: string | undefined;
	readonly next?: string | undefined;
}) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const { ticket, held, onClose, onOpenTicket } = props;
	const key = ticketKey(ticket.number, held.data.listing.prefix);
	const frame = useRef<HTMLElement>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: another ticket takes the focus as the first does.
	useEffect(() => {
		if (!frame.current?.contains(document.activeElement)) frame.current?.focus({ preventScroll: true });
	}, [ticket.id]);

	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			const { target } = event;
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
			if (!(target instanceof HTMLElement) || target.closest("[data-base-ui-portal]")) return;
			// The first Escape leaves a field, so that no one leaves the ticket from the middle of a word.
			if (target.matches("input, textarea") && frame.current?.contains(target)) frame.current.focus();
			else onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	const step = (to: string | undefined, name: string, icon: ReactNode, mark: string) => (
		<button
			aria-disabled={to === undefined}
			aria-label={name}
			className={styles.iconBtn}
			data-tickets-step={mark}
			onClick={() => to !== undefined && onOpenTicket?.(to)}
			title={name}
			type="button"
		>
			{icon}
		</button>
	);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: backdrop closes drawer on outside click (Escape also closes).
		// biome-ignore lint/a11y/useKeyWithClickEvents: Escape listener closes the drawer from keyboard.
		<div
			className={beside ? styles.beside : styles.drawerBackdrop}
			data-tickets-drawer={ticket.id}
			onClick={(event) => {
				if (!beside && event.target === event.currentTarget) onClose();
			}}
		>
			<aside
				aria-label={`${key} ${ticket.title}`}
				className={styles.ticket}
				ref={frame}
				role={beside ? "region" : "dialog"}
				tabIndex={-1}
			>
				<header className={styles.ticketHead}>
					{narrow ? (
						<button className={styles.back} data-tickets-drawer-close="" onClick={onClose} type="button">
							<ChevronLeftIcon />
							{t("kindTitle")}
						</button>
					) : null}
					<span className={styles.key} data-selectable="">
						{key}
					</span>
					<span className={styles.spacer} />
					{beside ? (
						<>
							{step(previous, t("previousTicket"), <ExpandLessIcon />, "previous")}
							{step(next, t("nextTicket"), <ExpandMoreIcon />, "next")}
						</>
					) : null}
					{narrow ? null : (
						<button
							aria-label={t("close")}
							className={styles.iconBtn}
							data-tickets-drawer-close=""
							onClick={onClose}
							type="button"
						>
							<CloseIcon />
						</button>
					)}
				</header>
				<SelectedTicket key={ticket.id} {...props} />
			</aside>
		</div>
	);
}

/** A text field as tall as its words. */
function Growing({ value, className, ...props }: React.ComponentProps<"textarea"> & { readonly value: string }) {
	return (
		<span className={styles.growing} data-value={value}>
			<textarea className={className} rows={1} value={value} {...props} />
		</span>
	);
}

/** A part people need only sometimes: a line with what is in it, and the rest behind it. */
function More({
	title,
	fact,
	open,
	children,
}: {
	readonly title: string;
	readonly fact: ReactNode;
	readonly open?: boolean;
	readonly children: ReactNode;
}) {
	return (
		<details className={styles.more} open={open}>
			<summary>
				<strong>{title}</strong>
				<span>{fact}</span>
				<ExpandMoreIcon />
			</summary>
			<div className={styles.moreBody}>{children}</div>
		</details>
	);
}

function SelectedTicket(props: DetailProps) {
	const {
		held,
		ticket: { id, updatedAt },
	} = props;
	const { t } = useMessages(messages);
	const { overlap } = useAction(held);
	const { read } = held.can;
	const [ticket, setTicket] = useState<Ticket>();
	const [error, setError] = useState<string>();
	const [attempt, retry] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a changed row or a retry needs a fresh detail read.
	useEffect(() => {
		if (!read) return;
		const abort = new AbortController();
		setError(undefined);
		void overlap((ctx) => read.detail({ ticket: id }, withAbortSignal(abort.signal, ctx))).then((result) => {
			if (abort.signal.aborted) return;
			if (result.kind === "done") setTicket(result.value);
			else setError(result.error);
		});
		return () => abort.abort();
	}, [read, id, updatedAt, attempt, overlap]);
	if (!read) return <ErrorLine text={t("errorNoTicket")} />;
	if (error !== undefined)
		return (
			<>
				<ErrorLine text={error} />
				<Button onClick={() => retry((n) => n + 1)} type="button">
					{t("retry")}
				</Button>
			</>
		);
	return ticket ? <TicketContent {...props} ticket={ticket} /> : <output>{t("loading")}</output>;
}

function TicketContent({
	workspace,
	held,
	ticket,
	currentSession,
	onClose,
	onOpenTicket,
}: DetailProps & { ticket: Ticket }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const me = useMe();
	const { listing: board } = held.data;
	const canUse = held.can.use;
	const action = useAction(held);
	const labelsPopup = usePopup();
	const ownership = useId();
	const [commentText, setCommentText] = usePageSlot(CommentDraft, ticket.id);
	const [draft, setDraft] = usePageSlot(BriefDraft, ticket.id);
	const [allComments, setAllComments] = useState(false);
	const [proofCaption, setProofCaption] = useState("");
	const [proofUrls, setProofUrls] = useState<Readonly<Record<string, string>>>({});
	const fileInput = useRef<HTMLInputElement>(null);
	const editButton = useRef<HTMLButtonElement>(null);
	const discussion = useRef<HTMLDivElement>(null);
	const [postedCount, setPostedCount] = useState(0);
	useEffect(() => {
		if (!postedCount || ticket.comments.length < postedCount) return;
		discussion.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
		setPostedCount(0);
	}, [ticket.comments.length, postedCount]);
	const saved = briefOf(ticket);

	// Load signed proof URLs whenever attachments change.
	const attachmentKey = ticket.attachments.map((a) => a.id).join(",");
	const runProof = action.overlap;
	const canRead = held.can.read;
	useEffect(() => {
		if (!attachmentKey || canRead === undefined) {
			setProofUrls({});
			return;
		}
		let cancelled = false;
		void runProof((ctx) => canRead.proofUrls({ ticket: ticket.id }, ctx)).then((res) => {
			if (!cancelled && res.kind === "done") setProofUrls(res.value);
		});
		return () => {
			cancelled = true;
		};
	}, [ticket.id, attachmentKey, canRead, runProof]);

	const edit = () => setDraft({ from: saved, at: ticket.updatedAt, now: saved });
	const stopEditing = () => {
		setDraft(null);
		requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
	};
	const changed = draft === null ? [] : BRIEF.filter((each) => draft.now[each].trim() !== draft.from[each].trim());

	const saveBrief = async (event: FormEvent) => {
		event.preventDefault();
		if (!canUse || draft === null || !draft.now.title.trim()) return;
		if (changed.length === 0) return stopEditing();
		// The server refuses a write over someone else's change of the same part; other parts stay as they are now.
		const overtaken = changed.some((each) => saved[each] !== draft.from[each]);
		const parts = Object.fromEntries(
			changed.map((each) => {
				const text = draft.now[each].trim();
				return [each, text || (each === "goal" ? "" : null)];
			}),
		);
		const res = await action.run((ctx) =>
			canUse.update(
				{
					ticket: ticket.id,
					expectedRevision: overtaken ? draft.at : ticket.updatedAt,
					...parts,
				},
				ctx,
			),
		);
		if (res.kind === "done") stopEditing();
	};

	const patch = async (fields: Omit<Parameters<NonNullable<typeof canUse>["update"]>[0], "ticket">) => {
		if (!canUse) return;
		await action.run((ctx) => canUse.update({ ticket: ticket.id, ...fields }, ctx));
	};

	const postComment = async () => {
		if (!canUse || action.pending || !commentText.trim()) return;
		const res = await action.run((ctx) => canUse.comment({ ticket: ticket.id, text: commentText.trim() }, ctx));
		if (res.kind !== "done") return;
		setCommentText((current) => (current === commentText ? "" : current));
		setPostedCount(res.value.comments.length);
	};

	const startSession = async (useWorktree: boolean) => {
		if (!canUse) return;
		const res = await action.run((ctx) => canUse.startSession({ ticket: ticket.id, useWorktree }, ctx));
		if (res.kind === "done") {
			links.open({ kind: "workspace", workspace: res.value.session });
		}
	};

	const uploadProofFile = async (file: File) => {
		if (!canUse) return;
		const bytes = new Uint8Array(await file.arrayBuffer());
		const caption = proofCaption.trim() || file.name.slice(0, 120) || "Proof";
		const res = await action.run((ctx) =>
			canUse.attachRawProof({ ticket: ticket.id, upload: { caption, data: bytes } }, ctx),
		);
		if (res.kind === "done") setProofCaption("");
	};

	const projectDocs = useThings(workspace, { kind: DocumentKind });
	const availableDocs =
		projectDocs.kind === "ready"
			? projectDocs.rows.filter((row) => !ticket.docs.some((d) => d.thingId === row.thing))
			: [];

	const blockers = blockersOf(board, ticket);
	const otherTickets = Object.values(board.tickets)
		.filter((each) => each.id !== ticket.id)
		.sort((a, b) => a.number - b.number);
	const picked = labelsOf(board, ticket.labels);
	const comments = allComments ? ticket.comments : ticket.comments.slice(-RECENT);
	const earlier = ticket.comments.length - comments.length;
	const lastActivity = ticket.activity.at(-1);
	const briefParts = (["context", "constraints", "done", "proof"] as const).filter((each) => saved[each] !== "");
	const canDelete = ticket.status !== "in_progress" && ticket.status !== "in_review";

	const sessions = useSessionNames(workspace);
	const linkable = [...sessions].filter(([id]) => !ticket.linkedSessions.includes(id));
	const assignedSession = ticket.assignee?.kind === "session" ? ticket.assignee.session : undefined;
	const assignable = new Map(sessions);
	if (assignedSession !== undefined && !assignable.has(assignedSession))
		assignable.set(assignedSession, t("assigneeSession"));
	const assigneeValue = assignedSession ?? ticket.assignee?.kind ?? "none";

	const linkOutcome =
		ticket.assignee === null
			? t("linkKeepsNobody")
			: ticket.assignee.kind === "session"
				? t("linkKeepsSession")
				: t("linkKeeps", ticket.assignee.kind === "chief" ? t("assigneeChief") : ticket.assignee.name);
	const canLink = linkable.length > 0;

	const extras = [
		{
			title: t("dependsOnLabel"),
			count: (ticket.dependsOn ?? []).length,
			open: blockers.length > 0,
			body: (
				<>
					<div className={styles.wrapRow}>
						{(ticket.dependsOn ?? []).map((depId) => {
							const dep = board.tickets[depId];
							if (!dep) return null;
							return (
								<span className={styles.linkChip} key={depId}>
									<StatusSign status={dep.status} />
									<button className={styles.linkBtn} onClick={() => onOpenTicket?.(dep.id)} type="button">
										{ticketKey(dep.number, board.prefix)} {dep.title}
									</button>
									{canUse ? (
										<button
											aria-label={t("close")}
											className={styles.iconBtn}
											onClick={() => {
												const next = (ticket.dependsOn ?? []).filter((id) => id !== depId);
												void patch({
													dependsOn: next.length > 0 ? next : null,
												});
											}}
											type="button"
										>
											<CloseIcon />
										</button>
									) : null}
								</span>
							);
						})}
						{canUse && otherTickets.length > 0 ? (
							<Select
								aria-label={t("dependsOnLabel")}
								onChange={(e) => {
									if (!e.target.value) return;
									const next = [...new Set([...(ticket.dependsOn ?? []), e.target.value])];
									void patch({ dependsOn: next });
									e.target.value = "";
								}}
								value=""
							>
								<option value="">{t("dependsOnLabel")}…</option>
								{otherTickets
									.filter((each) => !(ticket.dependsOn ?? []).includes(each.id))
									.map((each) => (
										<option key={each.id} value={each.id}>
											{ticketKey(each.number, board.prefix)} {each.title}
										</option>
									))}
							</Select>
						) : null}
					</div>
				</>
			),
		},
		{
			title: t("docsLabel"),
			count: ticket.docs.length,
			open: false,
			body: (
				<>
					{ticket.docs.length > 0 ? (
						<div className={styles.wrapRow}>
							{ticket.docs.map((doc) => (
								<span className={styles.linkChip} key={doc.thingId}>
									<DescriptionIcon />
									<a
										href={links.href({
											kind: "thing",
											workspace,
											thing: doc.thingId as ThingId,
										})}
									>
										{doc.title}
									</a>
									{canUse ? (
										<button
											aria-label={t("detachDoc")}
											className={styles.iconBtn}
											onClick={() => void patch({ removeDoc: doc.thingId })}
											type="button"
										>
											<CloseIcon />
										</button>
									) : null}
								</span>
							))}
						</div>
					) : null}
					{canUse && availableDocs.length > 0 ? (
						<Select
							aria-label={t("attachDoc")}
							onChange={(e) => {
								const picked = availableDocs.find((d) => d.thing === e.target.value);
								if (picked)
									void patch({
										addDoc: { thingId: picked.thing, title: picked.name },
									});
								e.target.value = "";
							}}
							value=""
						>
							<option value="">{t("attachDoc")}…</option>
							{availableDocs.map((doc) => (
								<option key={doc.thing} value={doc.thing}>
									{doc.name}
								</option>
							))}
						</Select>
					) : null}
				</>
			),
		},
		{
			title: t("proofGalleryLabel"),
			count: ticket.attachments.length,
			open: ticket.attachments.length > 0,
			body: (
				<>
					{ticket.attachments.length > 0 ? (
						<div className={styles.proofGrid}>
							{ticket.attachments.map((att) => {
								const url = proofUrls[att.file.id];
								return (
									<figure className={styles.proofCard} key={att.id}>
										{url ? (
											att.file.kind === "video" ? (
												// biome-ignore lint/a11y/useMediaCaption: user-uploaded visual proof video.
												<video className={styles.proofMedia} controls src={url} />
											) : (
												<a href={url} rel="noreferrer" target="_blank">
													<img alt={att.caption} className={styles.proofMedia} src={url} />
												</a>
											)
										) : null}
										<figcaption className={styles.proofCaption} data-selectable="">
											{att.caption}
										</figcaption>
									</figure>
								);
							})}
						</div>
					) : null}
					{canUse ? (
						<div className={styles.uploadRow}>
							<input
								aria-label={t("proofCaptionPlaceholder")}
								className={styles.input}
								onChange={(e) => setProofCaption(e.target.value)}
								placeholder={t("proofCaptionPlaceholder")}
								value={proofCaption}
							/>
							<input
								accept="image/png,image/jpeg,image/gif,image/webp,image/avif,video/mp4,video/webm"
								hidden
								onChange={(e) => {
									const picked = e.target.files?.[0];
									if (picked) void uploadProofFile(picked);
									e.target.value = "";
								}}
								ref={fileInput}
								type="file"
							/>
							<button
								aria-label={t("uploadProof")}
								className={`${styles.iconBtn} ${styles.iconBtnOutlined}`}
								onClick={() => fileInput.current?.click()}
								type="button"
							>
								<UploadFileIcon />
							</button>
						</div>
					) : null}
				</>
			),
		},
	];
	const missing = canUse
		? extras.filter((each) => each.count === 0 && (each.title !== t("docsLabel") || availableDocs.length > 0))
		: [];

	return (
		<>
			<div className={styles.ticketBody}>
				<div className={styles.measure}>
					{draft === null ? (
						<div className={styles.titleRow}>
							<h2 data-selectable="" data-tickets-detail-title="">
								{ticket.title}
							</h2>
							{canUse ? (
								<button
									aria-label={t("editTicket")}
									className={styles.iconBtn}
									data-tickets-detail-edit=""
									onClick={edit}
									ref={editButton}
									title={t("editTicket")}
									type="button"
								>
									<EditIcon />
								</button>
							) : null}
						</div>
					) : null}

					<div className={styles.props}>
						<span className={styles.propBox}>
							<StatusSign status={ticket.status} />
							<select
								aria-label={t("statusLabel")}
								className={styles.prop}
								data-tickets-detail-status=""
								disabled={!canUse}
								onChange={(e) => void patch({ status: e.target.value as TicketStatus })}
								value={ticket.status}
							>
								{STATUSES.map((each) => (
									<option key={each} value={each}>
										{t(STATUS_LABEL_KEY[each])}
									</option>
								))}
							</select>
						</span>
						<span className={styles.propBox}>
							<PriorityMark priority={ticket.priority} />
							<select
								aria-label={t("priorityLabel")}
								className={styles.prop}
								data-tickets-detail-priority=""
								disabled={!canUse}
								onChange={(e) => void patch({ priority: e.target.value as TicketPriority })}
								value={ticket.priority}
							>
								{PRIORITIES.map((each) => (
									<option key={each} value={each}>
										{each === "none" || each === "urgent"
											? t(PRIORITY_LABEL_KEY[each])
											: t("priorityNamed", t(PRIORITY_LABEL_KEY[each]))}
									</option>
								))}
							</select>
						</span>
						<span className={styles.propBox}>
							{ticket.assignee?.kind === "chief" ? (
								<SmartToyIcon />
							) : ticket.assignee?.kind === "session" ? (
								<ChatBubbleIcon />
							) : (
								<PersonIcon />
							)}
							<select
								aria-label={t("assigneeLabel")}
								className={styles.prop}
								data-tickets-detail-assignee=""
								disabled={!canUse}
								onChange={(e) => {
									const v = e.target.value;
									if (v === "none") void patch({ assignee: null });
									else if (v === "chief") void patch({ assignee: { kind: "chief" } });
									else if (v === "person")
										void patch({
											assignee:
												me?.kind === "person"
													? { kind: "person", person: me.person, name: me.name }
													: { kind: "person", person: "me", name: "Me" },
										});
									else {
										const session = v as SessionId;
										void patch({
											assignee: { kind: "session", session },
											linkSession: session,
										});
									}
								}}
								value={assigneeValue}
							>
								<option value="none">{t("unassigned")}</option>
								<option value="chief">{t("assigneeChief")}</option>
								<option value="person">
									{ticket.assignee?.kind === "person" ? ticket.assignee.name : t("assigneeMe")}
								</option>
								{assignable.size > 0 ? (
									<optgroup label={t("sessionsLabel")}>
										{[...assignable].map(([id, name]) => (
											<option key={id} value={id}>
												{name}
											</option>
										))}
									</optgroup>
								) : null}
							</select>
						</span>
						{board.labels.length === 0 ? null : canUse ? (
							<Popover.Root popup={labelsPopup}>
								<Popover.Trigger
									render={
										<button
											aria-label={[t("labelsLabel"), ...picked.map(({ name }) => name)].join(" ")}
											className={styles.propBox}
											data-tickets-detail-labels=""
											type="button"
										/>
									}
								>
									{picked.length === 0 ? (
										<span className={styles.quiet}>{t("addLabelTo")}</span>
									) : (
										picked.map((label) => <LabelChip key={label.id} label={label} />)
									)}
								</Popover.Trigger>
								<Popover.Portal>
									<Popover.Positioner align="start" sideOffset={6}>
										<Popover.Popup>
											<div className={styles.filters}>
												<Popover.Title render={<strong className={styles.fieldLabel} />}>
													{t("labelsLabel")}
												</Popover.Title>
												<LabelToggles
													labels={board.labels}
													onChange={(labels) => void patch({ labels })}
													picked={ticket.labels}
												/>
											</div>
										</Popover.Popup>
									</Popover.Positioner>
								</Popover.Portal>
							</Popover.Root>
						) : (
							picked.map((label) => <LabelChip key={label.id} label={label} />)
						)}
						{blockers.length > 0 ? (
							<span className={styles.blockedTag}>{t("blockedByCount", blockers.length)}</span>
						) : null}
					</div>

					<ErrorLine text={action.error} />
					{/* A runner's own controls, such as Chief's questions, review and shipping. */}
					<OverlayDetailSections board={board} ticket={ticket} workspace={workspace} />

					{draft === null ? (
						<div className={styles.brief} data-selectable="">
							{saved.goal !== "" ? (
								<p data-tickets-detail-goal="">{saved.goal}</p>
							) : canUse && briefParts.length === 0 ? (
								<button className={styles.textBtn} onClick={edit} type="button">
									{t("addBrief")}
								</button>
							) : null}
							{briefParts.map((each) => (
								<section key={each}>
									<h3>{t(BRIEF_LABEL[each])}</h3>
									<p>{saved[each]}</p>
								</section>
							))}
						</div>
					) : (
						<form className={styles.editor} id={`tk-brief-${ticket.id}`} onSubmit={saveBrief}>
							{BRIEF.map((each) => (
								// biome-ignore lint/a11y/noLabelWithoutControl: the field is in Growing.
								<label className={styles.fieldBlock} key={each}>
									<span className={styles.fieldLabel}>{t(BRIEF_LABEL[each])}</span>
									<Growing
										autoFocus={each === "title"}
										className={styles.textarea}
										data-tickets-edit={each}
										readOnly={action.pending}
										onChange={(event) =>
											setDraft({
												...draft,
												now: { ...draft.now, [each]: event.target.value },
											})
										}
										onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
											if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
											if (each !== "title" && !event.metaKey && !event.ctrlKey) return;
											event.preventDefault();
											event.currentTarget.form?.requestSubmit();
										}}
										required={each === "title"}
										value={draft.now[each]}
									/>
								</label>
							))}
						</form>
					)}

					<section className={styles.section} data-tickets-sessions="">
						<h3>{t("sessionsLabel")}</h3>
						{ticket.linkedSessions.length > 0 ? (
							<div className={styles.wrapRow}>
								{ticket.linkedSessions.map((sessionId) => (
									<span className={styles.linkChip} data-tickets-session={sessionId} key={sessionId}>
										<a
											href={links.href({
												kind: "workspace",
												workspace: sessionId,
											})}
										>
											<ChatBubbleIcon />
											<span>{sessions.get(sessionId) ?? t("openSession")}</span>
										</a>
										{canUse ? (
											<button
												aria-label={t("unlinkSession")}
												className={styles.iconBtn}
												onClick={() => void patch({ unlinkSession: sessionId })}
												type="button"
											>
												<CloseIcon />
											</button>
										) : null}
									</span>
								))}
							</div>
						) : null}
						{canUse ? (
							<>
								<p className={styles.quiet} data-tickets-ownership="" id={ownership}>
									{t("startAssigns")} {canLink ? linkOutcome : null}
								</p>
								<div className={styles.wrapRow}>
									<Button
										className={styles.outlined}
										aria-describedby={ownership}
										data-tickets-start-session=""
										density="compact"
										hierarchy="tertiary"
										onClick={() => void startSession(false)}
										pending={action.pending}
										type="button"
									>
										{t("startSession")}
									</Button>
									<Button
										className={styles.outlined}
										aria-describedby={ownership}
										data-tickets-start-worktree=""
										density="compact"
										disabled={action.pending}
										hierarchy="tertiary"
										onClick={() => void startSession(true)}
										type="button"
									>
										{t("inWorktree")}
									</Button>
									{currentSession && !ticket.linkedSessions.includes(currentSession) ? (
										<Button
											className={styles.outlined}
											aria-describedby={ownership}
											data-tickets-link-current=""
											density="compact"
											hierarchy="tertiary"
											onClick={() => void patch({ linkSession: currentSession })}
											type="button"
										>
											{t("linkCurrentSession")}
										</Button>
									) : null}
									{canLink ? (
										<Select
											aria-label={t("linkSession")}
											aria-describedby={ownership}
											data-tickets-link-session=""
											onChange={(e) => {
												if (e.target.value)
													void patch({
														linkSession: e.target.value as SessionId,
													});
												e.target.value = "";
											}}
											value=""
										>
											<option value="">{t("linkSession")}</option>
											{linkable.map(([id, name]) => (
												<option key={id} value={id}>
													{name}
												</option>
											))}
										</Select>
									) : null}
								</div>
							</>
						) : null}
					</section>

					<section className={styles.section} data-tickets-discussion="">
						<h3>
							{t("commentsLabel")} {ticket.comments.length > 0 ? <span>{ticket.comments.length}</span> : null}
						</h3>
						{earlier > 0 ? (
							<button className={styles.textBtn} onClick={() => setAllComments(true)} type="button">
								{t("earlierComments", earlier)}
							</button>
						) : null}
						{ticket.comments.length === 0 ? <p className={styles.quiet}>{t("noComments")}</p> : null}
						<div className={styles.comments} ref={discussion} role="log">
							{comments.map((comment) => (
								<article data-tickets-comment={comment.id} key={comment.id}>
									<header>
										<strong>{comment.by}</strong>
										<TimeAgo at={comment.at} />
									</header>
									<p data-selectable="">{comment.text}</p>
								</article>
							))}
						</div>
					</section>

					<div className={styles.moreList}>
						{extras
							.filter((each) => each.count > 0)
							.map((each) => (
								<More fact={each.count} key={each.title} open={each.open} title={each.title}>
									{each.body}
								</More>
							))}
						{missing.length > 0 ? (
							<More fact={missing.map((each) => each.title).join(", ")} title={t("addMore")}>
								{missing.map((each) => (
									<section className={styles.addPart} key={each.title}>
										<h3>{each.title}</h3>
										{each.body}
									</section>
								))}
							</More>
						) : null}
						{lastActivity ? (
							<More fact={<TimeAgo at={lastActivity.at} />} title={t("activityLabel")}>
								<div className={styles.activity}>
									{[...ticket.activity].reverse().map((act, index) => (
										<div data-selectable="" key={`${act.at}-${index}`}>
											<span>{act.by ?? act.kind}</span>
											<span>
												{(act.kind === "assigned" || act.kind === "sessionLinked"
													? sessions.get(act.said?.replace(/^session /, "") as SessionId)
													: undefined) ??
													act.said ??
													act.kind}
											</span>
											<TimeAgo at={act.at} />
										</div>
									))}
								</div>
							</More>
						) : null}
					</div>

					{canUse && canDelete ? (
						<ConfirmPopover
							act={t("deleteTicket")}
							data={{ "data-tickets-delete-confirm": "" }}
							onConfirm={async (ctx) => {
								await canUse.delete({ ticket: ticket.id }, ctx);
								onClose();
							}}
							text={t("deleteConfirm")}
							title={t("deleteTicket")}
							trigger={
								<button className={styles.textBtn} data-tickets-delete="" type="button">
									{t("deleteTicket")}
								</button>
							}
						/>
					) : null}
				</div>
			</div>

			{canUse === undefined ? null : draft !== null ? (
				<footer className={styles.dock}>
					<div className={`${styles.measure} ${styles.saveRow}`}>
						<Button density="compact" hierarchy="tertiary" onClick={stopEditing} type="button">
							{t("cancel")}
						</Button>
						<Button
							data-gd-solid=""
							data-tickets-detail-save=""
							density="compact"
							form={`tk-brief-${ticket.id}`}
							hierarchy="primary"
							pending={action.pending}
							type="submit"
						>
							{t("save")}
						</Button>
					</div>
				</footer>
			) : (
				<footer className={styles.dock}>
					<form
						className={`${styles.measure} ${styles.reply}`}
						onSubmit={(event) => {
							event.preventDefault();
							void postComment();
						}}
					>
						<Growing
							aria-label={t("commentPlaceholder")}
							data-tickets-comment-input=""
							onChange={(event) => setCommentText(event.target.value)}
							onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
								if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing)
									return;
								event.preventDefault();
								void postComment();
							}}
							placeholder={t("commentPlaceholder")}
							value={commentText}
						/>
						<button
							aria-label={t("postComment")}
							className={styles.send}
							data-tickets-comment-submit=""
							disabled={!commentText.trim() || action.pending}
							title={t("postComment")}
							type="submit"
						>
							<ArrowUpwardIcon />
						</button>
					</form>
				</footer>
			)}
		</>
	);
}

/** Label lookup helper for callers rendering cards/rows. */
export function labelsOf(board: Pick<TrackerBoard, "labels">, ids: readonly string[]) {
	const map = new Map(board.labels.map((each) => [each.id, each]));
	return ids.flatMap((id) => {
		const found = map.get(id);
		return found ? [found] : [];
	});
}
