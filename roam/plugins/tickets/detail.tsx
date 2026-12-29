// Ticket detail drawer: draft-separated brief editor, status/priority/labels/assignee/dependencies, Start session
// (main folder or git worktree), linked docs, visual proof gallery + upload, passive comments, activity, and runner overlay.
import { Button } from "@earendil-works/elanor-react";
import type { SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";

import {
	AddIcon,
	CallSplitIcon,
	CloseIcon,
	ConfirmPopover,
	DeleteIcon,
	DescriptionIcon,
	ErrorLine,
	LinkIcon,
	Menu,
	OpenInNewIcon,
	UploadFileIcon,
	useAction,
	useLinks,
	useMe,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef, useState } from "react";
import {
	blockersOf,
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
	OverlayDetailSections,
	PRIORITY_LABEL_KEY,
	STATUS_LABEL_KEY,
	StatusDot,
	useSessionNames,
} from "./ui-state.tsx";

export function TicketDetailDrawer({
	workspace,
	held,
	ticket,
	currentSession,
	onClose,
	onOpenTicket,
}: {
	readonly workspace: WorkspaceId;
	readonly held: HeldTracker;
	readonly ticket: Ticket;
	readonly currentSession?: SessionId;
	readonly onClose: () => void;
	readonly onOpenTicket?: (id: string) => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const me = useMe();
	const { board } = held.data;
	const canUse = held.can.use;
	const action = useAction(held);
	const closeBtn = useRef<HTMLButtonElement>(null);

	// Separate local drafts from saved state; reset whenever switching tickets or saving.
	const [title, setTitle] = useState(ticket.title);
	const [goal, setGoal] = useState(ticket.goal);
	const [contextText, setContextText] = useState(ticket.context ?? "");
	const [constraints, setConstraints] = useState(ticket.constraints ?? "");
	const [done, setDone] = useState(ticket.done ?? "");
	const [proofText, setProofText] = useState(ticket.proof ?? "");
	const [commentText, setCommentText] = useState("");
	const [proofCaption, setProofCaption] = useState("");
	const [showActivity, setShowActivity] = useState(false);
	const [proofUrls, setProofUrls] = useState<Readonly<Record<string, string>>>({});
	const fileInput = useRef<HTMLInputElement>(null);

	const key = ticketKey(ticket.number, board.prefix);

	useEffect(() => {
		if (ticket.id) {
			setTitle(ticket.title);
			setGoal(ticket.goal);
			setContextText(ticket.context ?? "");
			setConstraints(ticket.constraints ?? "");
			setDone(ticket.done ?? "");
			setProofText(ticket.proof ?? "");
		}
	}, [ticket.id, ticket.title, ticket.goal, ticket.context, ticket.constraints, ticket.done, ticket.proof]);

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

	// Close on Escape.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	const dirty =
		title !== ticket.title ||
		goal !== ticket.goal ||
		contextText !== (ticket.context ?? "") ||
		constraints !== (ticket.constraints ?? "") ||
		done !== (ticket.done ?? "") ||
		proofText !== (ticket.proof ?? "");

	const saveBrief = async () => {
		if (!canUse || !title.trim()) return;
		await action.run((ctx) =>
			canUse.update(
				{
					ticket: ticket.id,
					expectedRevision: ticket.updatedAt,
					title: title.trim(),
					goal: goal.trim(),
					context: contextText.trim() || null,
					constraints: constraints.trim() || null,
					done: done.trim() || null,
					proof: proofText.trim() || null,
				},
				ctx,
			),
		);
	};

	const patch = async (fields: Omit<Parameters<NonNullable<typeof canUse>["update"]>[0], "ticket">) => {
		if (!canUse) return;
		await action.run((ctx) => canUse.update({ ticket: ticket.id, ...fields }, ctx));
	};

	const postComment = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!canUse || !commentText.trim()) return;
		const res = await action.run((ctx) => canUse.comment({ ticket: ticket.id, text: commentText.trim() }, ctx));
		if (res.kind === "done") setCommentText("");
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
	const canDelete = ticket.status !== "in_progress" && ticket.status !== "in_review";

	const sessions = useSessionNames(workspace);
	const linkable = [...sessions].filter(([id]) => !ticket.linkedSessions.includes(id));
	const assignedSession = ticket.assignee?.kind === "session" ? ticket.assignee.session : undefined;
	const assignable = new Map(sessions);
	if (assignedSession !== undefined && !assignable.has(assignedSession))
		assignable.set(assignedSession, t("assigneeSession"));
	const assigneeValue = assignedSession ?? ticket.assignee?.kind ?? "none";

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: backdrop closes drawer on outside click (Escape also closes).
		// biome-ignore lint/a11y/useKeyWithClickEvents: Escape listener closes the drawer from keyboard.
		<div
			className={styles.drawerBackdrop}
			data-tickets-drawer={ticket.id}
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			{/* A select is as wide as its longest option: without `minWidth` a long session name widens the drawer. */}
			<aside aria-label={`${key} ${ticket.title}`} className={styles.drawer} role="dialog" style={{ minWidth: 0 }}>
				<header className={styles.drawerHead}>
					<StatusDot status={ticket.status} />
					<span className={styles.key} data-selectable="">
						{key}
					</span>
					<span className={styles.toolbarSpacer} />
					{canUse ? (
						<div className={styles.actionsRow}>
							<Button
								data-gd-solid=""
								data-tickets-start-session=""
								density="compact"
								hierarchy="primary"
								onClick={() => void startSession(false)}
								pending={action.pending}
								type="button"
							>
								{t("startSession")}
							</Button>
							<Menu.Root>
								<Menu.Trigger
									render={
										<button
											aria-label={t("moreActions")}
											className={`${styles.iconBtn} ${styles.iconBtnOutlined}`}
											data-tickets-detail-more=""
											type="button"
										/>
									}
								>
									<CallSplitIcon />
								</Menu.Trigger>
								<Menu.Portal>
									<Menu.Positioner align="end" sideOffset={4}>
										<Menu.Popup>
											<Menu.Item
												data-tickets-start-worktree=""
												icon={<CallSplitIcon />}
												onClick={() => void startSession(true)}
											>
												{t("startSessionWorktree")}
											</Menu.Item>
											{currentSession && !ticket.linkedSessions.includes(currentSession) ? (
												<Menu.Item
													data-tickets-link-current=""
													icon={<LinkIcon />}
													onClick={() => void patch({ linkSession: currentSession })}
												>
													{t("linkCurrentSession")}
												</Menu.Item>
											) : null}
										</Menu.Popup>
									</Menu.Positioner>
								</Menu.Portal>
							</Menu.Root>
						</div>
					) : null}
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
								<button
									aria-label={t("deleteTicket")}
									className={styles.iconBtn}
									data-tickets-delete=""
									type="button"
								>
									<DeleteIcon />
								</button>
							}
						/>
					) : null}
					<button
						aria-label={t("close")}
						className={styles.iconBtn}
						data-tickets-drawer-close=""
						onClick={onClose}
						ref={closeBtn}
						type="button"
					>
						<CloseIcon />
					</button>
				</header>

				<div className={styles.drawerBody}>
					<ErrorLine text={action.error} />

					{/* Runner overlay (e.g. Chief live run state, questions, design rounds, review/ship) */}
					<OverlayDetailSections board={board} ticket={ticket} workspace={workspace} />

					{/* Title & metadata */}
					<div className={styles.fieldBlock}>
						<input
							aria-label={t("titleLabel")}
							className={`${styles.input} ${styles.titleInput}`}
							data-tickets-detail-title=""
							disabled={!canUse}
							onChange={(e) => setTitle(e.target.value)}
							value={title}
						/>
					</div>

					<div className={styles.fieldGrid}>
						<label className={styles.fieldBlock}>
							<span className={styles.fieldLabel}>{t("statusLabel")}</span>
							<select
								className={styles.select}
								data-tickets-detail-status=""
								disabled={!canUse}
								onChange={(e) => void patch({ status: e.target.value as TicketStatus })}
								value={ticket.status}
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
								data-tickets-detail-priority=""
								disabled={!canUse}
								onChange={(e) => void patch({ priority: e.target.value as TicketPriority })}
								value={ticket.priority}
							>
								{PRIORITIES.map((each) => (
									<option key={each} value={each}>
										{t(PRIORITY_LABEL_KEY[each] as "priorityNone")}
									</option>
								))}
							</select>
						</label>

						<label className={styles.fieldBlock}>
							<span className={styles.fieldLabel}>{t("assigneeLabel")}</span>
							<select
								className={styles.select}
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
										void patch({ assignee: { kind: "session", session }, linkSession: session });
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
						</label>
					</div>

					{/* Labels */}
					{board.labels.length > 0 ? (
						<div className={styles.fieldBlock}>
							<span className={styles.fieldLabel}>{t("labelsLabel")}</span>
							<div className={styles.filterRow}>
								{board.labels.map((label) => {
									const picked = ticket.labels.includes(label.id);
									return (
										<button
											aria-pressed={picked}
											className={styles.chipToggle}
											disabled={!canUse}
											key={label.id}
											onClick={() =>
												void patch({
													labels: picked
														? ticket.labels.filter((id) => id !== label.id)
														: [...ticket.labels, label.id],
												})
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

					{/* Structured brief */}
					<div className={styles.fieldBlock}>
						<label className={styles.fieldLabel} htmlFor={`tk-goal-${ticket.id}`}>
							{t("goalLabel")}
						</label>
						<textarea
							className={styles.textarea}
							data-tickets-detail-goal=""
							disabled={!canUse}
							id={`tk-goal-${ticket.id}`}
							onChange={(e) => setGoal(e.target.value)}
							placeholder={t("goalPlaceholder")}
							value={goal}
						/>
					</div>

					<details open={Boolean(contextText || constraints || done || proofText)}>
						<summary className={styles.fieldLabel}>
							{t("contextLabel")} / {t("constraintsLabel")} / {t("doneLabel")}
						</summary>
						<div
							className={styles.fieldBlock}
							style={{ marginTop: "var(--gd-gap-related, var(--semantic-dimension-space-gap-small))" }}
						>
							<label className={styles.fieldBlock}>
								<span className={styles.fieldLabel}>{t("contextLabel")}</span>
								<textarea
									className={styles.textarea}
									disabled={!canUse}
									onChange={(e) => setContextText(e.target.value)}
									value={contextText}
								/>
							</label>
							<label className={styles.fieldBlock}>
								<span className={styles.fieldLabel}>{t("constraintsLabel")}</span>
								<textarea
									className={styles.textarea}
									disabled={!canUse}
									onChange={(e) => setConstraints(e.target.value)}
									value={constraints}
								/>
							</label>
							<label className={styles.fieldBlock}>
								<span className={styles.fieldLabel}>{t("doneLabel")}</span>
								<textarea
									className={styles.textarea}
									disabled={!canUse}
									onChange={(e) => setDone(e.target.value)}
									value={done}
								/>
							</label>
							<label className={styles.fieldBlock}>
								<span className={styles.fieldLabel}>{t("proofLabel")}</span>
								<textarea
									className={styles.textarea}
									disabled={!canUse}
									onChange={(e) => setProofText(e.target.value)}
									value={proofText}
								/>
							</label>
						</div>
					</details>

					{dirty && canUse ? (
						<div className={styles.actionsRow}>
							<Button
								data-gd-solid=""
								data-tickets-detail-save=""
								density="compact"
								hierarchy="primary"
								onClick={() => void saveBrief()}
								pending={action.pending}
								type="button"
							>
								{t("save")}
							</Button>
							<Button
								density="compact"
								hierarchy="tertiary"
								onClick={() => {
									setTitle(ticket.title);
									setGoal(ticket.goal);
									setContextText(ticket.context ?? "");
									setConstraints(ticket.constraints ?? "");
									setDone(ticket.done ?? "");
									setProofText(ticket.proof ?? "");
								}}
								type="button"
							>
								{t("cancel")}
							</Button>
						</div>
					) : null}

					{/* Dependencies */}
					<section className={styles.section}>
						<div className={styles.sectionHead}>
							<span>{t("dependsOnLabel")}</span>
							{blockers.length > 0 ? (
								<span className={styles.blockedTag}>{t("blockedByCount", blockers.length)}</span>
							) : null}
						</div>
						<div className={styles.filterRow}>
							{(ticket.dependsOn ?? []).map((depId) => {
								const dep = board.tickets[depId];
								if (!dep) return null;
								return (
									<span className={styles.labelChip} key={depId}>
										<StatusDot status={dep.status} />
										<button
											className={styles.iconBtn}
											onClick={() => onOpenTicket?.(dep.id)}
											style={{ width: "auto", paddingInline: "2px" }}
											type="button"
										>
											{ticketKey(dep.number, board.prefix)}
										</button>
										{canUse ? (
											<button
												aria-label={t("close")}
												className={styles.iconBtn}
												onClick={() => {
													const next = (ticket.dependsOn ?? []).filter((id) => id !== depId);
													void patch({ dependsOn: next.length > 0 ? next : null });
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
								<select
									aria-label={t("dependsOnLabel")}
									className={styles.select}
									onChange={(e) => {
										if (!e.target.value) return;
										const next = [...new Set([...(ticket.dependsOn ?? []), e.target.value])];
										void patch({ dependsOn: next });
										e.target.value = "";
									}}
									value=""
								>
									<option value="">+ {t("dependsOnLabel")}</option>
									{otherTickets
										.filter((each) => !(ticket.dependsOn ?? []).includes(each.id))
										.map((each) => (
											<option key={each.id} value={each.id}>
												{ticketKey(each.number, board.prefix)} {each.title}
											</option>
										))}
								</select>
							) : null}
						</div>
					</section>

					{/* Linked sessions */}
					<section className={styles.section}>
						<div className={styles.sectionHead}>
							<span>{t("sessionsLabel")}</span>
							{canUse && linkable.length > 0 ? (
								<select
									aria-label={t("linkSession")}
									className={styles.select}
									data-tickets-link-session=""
									onChange={(e) => {
										if (e.target.value) void patch({ linkSession: e.target.value as SessionId });
										e.target.value = "";
									}}
									style={{ minWidth: 0 }}
									value=""
								>
									<option value="">+ {t("linkSession")}</option>
									{linkable.map(([id, name]) => (
										<option key={id} value={id}>
											{name}
										</option>
									))}
								</select>
							) : null}
						</div>
						{ticket.linkedSessions.length > 0 ? (
							<div className={styles.filterRow}>
								{ticket.linkedSessions.map((sessionId) => (
									<span className={styles.labelChip} data-tickets-session={sessionId} key={sessionId}>
										<a
											href={links.href({ kind: "workspace", workspace: sessionId })}
											style={{
												display: "inline-flex",
												alignItems: "center",
												gap: "4px",
												color: "inherit",
												textDecoration: "none",
											}}
										>
											<OpenInNewIcon />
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
					</section>

					{/* Ticket-level linked documents */}
					<section className={styles.section}>
						<div className={styles.sectionHead}>
							<span>{t("docsLabel")}</span>
							{canUse && availableDocs.length > 0 ? (
								<select
									aria-label={t("attachDoc")}
									className={styles.select}
									onChange={(e) => {
										const picked = availableDocs.find((d) => d.thing === e.target.value);
										if (picked) void patch({ addDoc: { thingId: picked.thing, title: picked.name } });
										e.target.value = "";
									}}
									value=""
								>
									<option value="">+ {t("attachDoc")}</option>
									{availableDocs.map((doc) => (
										<option key={doc.thing} value={doc.thing}>
											{doc.name}
										</option>
									))}
								</select>
							) : null}
						</div>
						{ticket.docs.length > 0 ? (
							<div className={styles.filterRow}>
								{ticket.docs.map((doc) => (
									<span className={styles.labelChip} key={doc.thingId}>
										<DescriptionIcon />
										<a
											href={links.href({ kind: "thing", workspace, thing: doc.thingId as ThingId })}
											style={{ color: "inherit", textDecoration: "none" }}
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
					</section>

					{/* Visual proof attachments */}
					<section className={styles.section}>
						<div className={styles.sectionHead}>
							<span>{t("proofGalleryLabel")}</span>
							{canUse ? (
								<div className={styles.actionsRow}>
									<input
										aria-label={t("proofCaptionPlaceholder")}
										className={styles.input}
										onChange={(e) => setProofCaption(e.target.value)}
										placeholder={t("proofCaptionPlaceholder")}
										style={{ width: "130px" }}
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
						</div>
						{ticket.attachments.length > 0 ? (
							<div className={styles.proofGrid}>
								{ticket.attachments.map((att) => {
									const url = proofUrls[att.file.id];
									return (
										<figure className={styles.proofCard} key={att.id} style={{ margin: 0 }}>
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
					</section>

					{/* Passive comments */}
					<section className={styles.section}>
						<div className={styles.sectionHead}>
							<span>
								{t("commentsLabel")} ({ticket.comments.length})
							</span>
						</div>
						<div className={styles.commentList}>
							{ticket.comments.map((comment) => (
								<article className={styles.commentCard} data-tickets-comment={comment.id} key={comment.id}>
									<div className={styles.commentMeta}>
										<strong>{comment.by}</strong>
										<TimeAgo at={comment.at} />
									</div>
									<div className={styles.commentText} data-selectable="">
										{comment.text}
									</div>
								</article>
							))}
						</div>
						{canUse ? (
							<form className={styles.fieldBlock} onSubmit={postComment}>
								<textarea
									aria-label={t("commentPlaceholder")}
									className={styles.textarea}
									data-tickets-comment-input=""
									onChange={(e) => setCommentText(e.target.value)}
									placeholder={t("commentPlaceholder")}
									value={commentText}
								/>
								<div className={styles.actionsRow}>
									<Button
										data-tickets-comment-submit=""
										density="compact"
										disabled={!commentText.trim()}
										hierarchy="secondary"
										pending={action.pending}
										type="submit"
									>
										<AddIcon />
										{t("postComment")}
									</Button>
								</div>
							</form>
						) : null}
					</section>

					{/* Activity */}
					{ticket.activity.length > 0 ? (
						<section className={styles.section}>
							<button
								aria-expanded={showActivity}
								className={styles.chipToggle}
								onClick={() => setShowActivity((v) => !v)}
								style={{ alignSelf: "flex-start" }}
								type="button"
							>
								{t("activityLabel")} ({ticket.activity.length})
							</button>
							{showActivity ? (
								<div className={styles.commentList}>
									{[...ticket.activity].reverse().map((act, index) => (
										<div className={styles.commentMeta} data-selectable="" key={`${act.at}-${index}`}>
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
							) : null}
						</section>
					) : null}
				</div>
			</aside>
		</div>
	);
}

/** Label lookup helper for callers rendering cards/rows. */
export function labelsOf(board: TrackerBoard, ids: readonly string[]) {
	const map = new Map(board.labels.map((each) => [each.id, each]));
	return ids.flatMap((id) => {
		const found = map.get(id);
		return found ? [found] : [];
	});
}

export { LabelChip };
