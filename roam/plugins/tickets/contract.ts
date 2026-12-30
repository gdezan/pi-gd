// Tickets: a project's issue tracker (Kanban board, grouped list, priorities, labels, comments, linked docs, proof,
// and normal-session links). Data only: every facet imports it.
import {
	arr,
	bool,
	bytes,
	EpochMs,
	editor,
	int,
	lit,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	ThingId,
	union,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { ticketsPlugin } from "./plugin.ts";

export const TicketStatus = oneOf("backlog", "todo", "in_progress", "in_review", "done", "cancelled");
export type TicketStatus = Static<typeof TicketStatus>;

export const STATUSES: readonly TicketStatus[] = ["backlog", "todo", "in_progress", "in_review", "done", "cancelled"];
export const OPEN_STATUSES: ReadonlySet<TicketStatus> = new Set(["backlog", "todo", "in_progress", "in_review"]);

export const TicketPriority = oneOf("none", "low", "medium", "high", "urgent");
export type TicketPriority = Static<typeof TicketPriority>;

export const PRIORITIES: readonly TicketPriority[] = ["urgent", "high", "medium", "low", "none"];
export const PRIORITY_RANK: Readonly<Record<TicketPriority, number>> = {
	urgent: 0,
	high: 1,
	medium: 2,
	low: 3,
	none: 4,
};

export const LabelColor = oneOf("neutral", "blue", "green", "amber", "red", "purple");
export type LabelColor = Static<typeof LabelColor>;

export const ProjectLabel = obj({
	id: str({ min: 1, max: 60 }),
	name: str({ min: 1, max: 40 }),
	color: LabelColor,
});
export type ProjectLabel = Static<typeof ProjectLabel>;

export const TicketAssignee = union([
	obj({ kind: lit("person"), person: str(), name: str() }),
	obj({ kind: lit("session"), session: SessionId }),
	obj({ kind: lit("chief") }),
	nul(),
]);
export type TicketAssignee = Static<typeof TicketAssignee>;

export const TICKET_BRIEF = {
	context: opt(str()),
	constraints: opt(str()),
	done: opt(str()),
	proof: opt(str()),
};

export const TicketComment = obj({
	id: str(),
	text: str({ min: 1 }),
	by: str(),
	byPerson: bool(),
	session: opt(SessionId),
	at: EpochMs,
});
export type TicketComment = Static<typeof TicketComment>;

export const TicketDocLink = obj({
	thingId: str(),
	title: str({ min: 1 }),
	note: opt(str()),
	addedAt: EpochMs,
});
export type TicketDocLink = Static<typeof TicketDocLink>;

export const TicketProofFile = obj({
	id: str(),
	kind: oneOf("picture", "video"),
	mime: str(),
	size: int(),
});
export type TicketProofFile = Static<typeof TicketProofFile>;

export const CAPTION_MAX = 140;
export const VISUALS_MAX = 12;
export const ACTIVITY_MAX = 60;
export const SAID_MAX = 300;

export const TicketAttachment = obj({
	id: str(),
	caption: str({ min: 1, max: CAPTION_MAX }),
	file: TicketProofFile,
	before: opt(TicketProofFile),
	by: str(),
	at: EpochMs,
});
export type TicketAttachment = Static<typeof TicketAttachment>;

export const VisualUpload = obj({
	caption: str({ min: 1, max: CAPTION_MAX }),
	path: str({ min: 1 }),
	before: opt(str({ min: 1 })),
});
export type VisualUpload = Static<typeof VisualUpload>;

export const RawProofUpload = obj({
	caption: str({ min: 1, max: CAPTION_MAX }),
	data: bytes(),
	before: opt(bytes()),
	/** Preserved id when migrating an existing proof blob. */
	fileId: opt(str()),
	beforeId: opt(str()),
});
export type RawProofUpload = Static<typeof RawProofUpload>;

export const ActivityKind = oneOf(
	"created",
	"status",
	"priority",
	"assigned",
	"commented",
	"sessionLinked",
	"docAttached",
	"proofAttached",
	"chief",
);
export type ActivityKind = Static<typeof ActivityKind>;

export const TicketActivity = obj({
	kind: ActivityKind,
	at: EpochMs,
	by: opt(str()),
	said: opt(str()),
});
export type TicketActivity = Static<typeof TicketActivity>;

const ROW = {
	id: str(),
	number: int({ min: 1 }),
	title: str({ min: 1 }),
	goal: str(),
	status: TicketStatus,
	priority: TicketPriority,
	labels: arr(str()),
	order: int(),
	assignee: TicketAssignee,
	dependsOn: opt(arr(str(), { min: 1 })),
	createdAt: EpochMs,
};
export const Ticket = obj({
	...ROW,
	...TICKET_BRIEF,
	linkedSessions: arr(SessionId),
	comments: arr(TicketComment),
	docs: arr(TicketDocLink),
	attachments: arr(TicketAttachment),
	activity: arr(TicketActivity),
	resolvedReason: opt(str()),
	requestId: opt(str()),
	updatedAt: EpochMs,
});
export type Ticket = Static<typeof Ticket>;

const TrackerRow = obj({ ...ROW, commentCount: int(), linkedSessions: arr(SessionId), updatedAt: EpochMs });
export type ListTicket = Ticket | Static<typeof TrackerRow>;
export const TrackerListing = obj({
	prefix: opt(str({ min: 1, max: 10 })),
	labels: arr(ProjectLabel),
	tickets: map(TrackerRow),
});
export type TrackerListing = Static<typeof TrackerListing>;
export type ListBoard = TrackerBoard | TrackerListing;

export const TrackerBoard = obj({
	prefix: opt(str({ min: 1, max: 10 })),
	nextNumber: int({ min: 1 }),
	labels: arr(ProjectLabel),
	tickets: map(Ticket),
	revision: int(),
});
export type TrackerBoard = Static<typeof TrackerBoard>;

export const TrackerSummary = obj({
	used: bool(),
	open: int(),
	todo: int(),
	inProgress: int(),
	inReview: int(),
});
export type TrackerSummary = Static<typeof TrackerSummary>;

/** Formats a ticket's human-readable key: `PI-12` when a prefix is set, else `#12`. */
export const ticketKey = (number: number, prefix?: string): string => (prefix ? `${prefix}-${number}` : `#${number}`);

/** Resolves a ticket by UUID, `PI-12`, `#12`, or bare number `12`. */
export function findTicket(board: TrackerBoard, ref: string): Ticket | undefined {
	const trimmed = ref.trim();
	if (board.tickets[trimmed] !== undefined) return board.tickets[trimmed];
	const match = /^(?:[A-Za-z0-9]+-|#)?(\d+)$/.exec(trimmed);
	if (match === null) return undefined;
	const num = Number(match[1]);
	return Object.values(board.tickets).find((each) => each.number === num);
}

/** Order within a status column: manual order, then creation time. */
export const byColumnOrder = (a: Pick<Ticket, "order" | "createdAt">, b: Pick<Ticket, "order" | "createdAt">) =>
	a.order - b.order || a.createdAt - b.createdAt;

/** Chief pickup order in `todo`: priority first, then manual order, then creation time. */
export const byPickupPriority = (
	a: Pick<Ticket, "priority" | "order" | "createdAt">,
	b: Pick<Ticket, "priority" | "order" | "createdAt">,
) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || byColumnOrder(a, b);

const LinkedTicket = obj({ id: str(), key: str(), title: str(), status: TicketStatus });

function linkedSessions(ticket: ListTicket) {
	return ticket.assignee?.kind === "session"
		? [...ticket.linkedSessions, ticket.assignee.session]
		: ticket.linkedSessions;
}

export function linkedTickets<T extends ListTicket>(board: { tickets: Record<string, T> }, session: SessionId): T[] {
	return Object.values(board.tickets)
		.filter((ticket) => OPEN_STATUSES.has(ticket.status) && linkedSessions(ticket).includes(session))
		.sort(byPickupPriority);
}

/** The first open ticket for each session, in the same order as the side pane. */
export function bannersOf(board: TrackerBoard) {
	const banners: Record<string, Static<typeof LinkedTicket>> = {};
	for (const ticket of Object.values(board.tickets)
		.filter((t) => OPEN_STATUSES.has(t.status))
		.sort(byPickupPriority)) {
		const { id, number, title, status } = ticket;
		for (const session of linkedSessions(ticket))
			banners[session] ??= { id, key: ticketKey(number, board.prefix), title, status };
	}
	return banners;
}

export function matchingTickets<T extends ListTicket>(
	board: Pick<TrackerBoard, "prefix" | "labels"> & { tickets: Record<string, T> },
	filter: {
		readonly status?: TicketStatus;
		readonly priority?: TicketPriority | "all";
		readonly label?: string;
		readonly assignee?: NonNullable<TicketAssignee>["kind"] | "all" | "unassigned";
		readonly query?: string;
		readonly includeClosed?: boolean;
		readonly showCancelled?: boolean;
	},
	tickets: readonly T[] = Object.values(board.tickets),
) {
	const { status, priority, label, assignee } = filter;
	const q = filter.query?.trim().toLowerCase();
	const labelId =
		label &&
		(board.labels.find((each) => each.id === label || each.name.toLowerCase() === label.toLowerCase())?.id ?? label);
	return tickets.filter((ticket) => {
		if (status !== undefined ? status !== ticket.status : !filter.includeClosed && !OPEN_STATUSES.has(ticket.status))
			return false;
		if (filter.showCancelled === false && ticket.status === "cancelled") return false;
		if (priority && priority !== "all" && ticket.priority !== priority) return false;
		if (labelId && !ticket.labels.includes(labelId)) return false;
		if (assignee && assignee !== "all" && (ticket.assignee?.kind ?? "unassigned") !== assignee) return false;
		return !q || `${ticketKey(ticket.number, board.prefix)} ${ticket.title} ${ticket.goal}`.toLowerCase().includes(q);
	});
}

/** Whether adding `dependsOn` to `ticketId` creates a dependency cycle. */
export function wouldCycle(board: Pick<TrackerBoard, "tickets">, ticketId: string, dependsOn: string): boolean {
	const seen = new Set([dependsOn]);
	for (const at of seen) {
		for (const next of board.tickets[at]?.dependsOn ?? []) seen.add(next);
	}
	return seen.has(ticketId);
}

/** Unfinished dependencies (`status !== "done"`). */
export function blockersOf<T extends Pick<Ticket, "status">>(
	board: { tickets: Record<string, T> },
	ticket: Pick<Ticket, "dependsOn">,
): T[] {
	return (ticket.dependsOn ?? []).flatMap((id) => {
		const dep = board.tickets[id];
		return dep !== undefined && dep.status !== "done" ? [dep] : [];
	});
}

export const NewTicketInput = obj({
	title: str({ min: 1 }),
	goal: opt(str()),
	...TICKET_BRIEF,
	/** Defaults to `backlog` so creating a ticket never auto-starts Chief unexpectedly. */
	status: opt(TicketStatus),
	priority: opt(TicketPriority),
	labels: opt(arr(str())),
	assignee: opt(TicketAssignee),
	dependsOn: opt(arr(str())),
	requestId: opt(str()),
});
export type NewTicketInput = Static<typeof NewTicketInput>;

export const TICKET_UPDATE_FIELDS = {
	/** Internal UUID or readable key (`PI-12`, `#12`, `12`). */
	ticket: str({ min: 1 }),
	expectedRevision: opt(EpochMs),
	title: opt(str({ min: 1 })),
	goal: opt(str()),
	context: opt(union([str(), nul()])),
	constraints: opt(union([str(), nul()])),
	done: opt(union([str(), nul()])),
	proof: opt(union([str(), nul()])),
	status: opt(TicketStatus),
	priority: opt(TicketPriority),
	labels: opt(arr(str())),
	assignee: opt(TicketAssignee),
	dependsOn: opt(union([arr(str()), nul()])),
	order: opt(int()),
	resolvedReason: opt(union([str(), nul()])),
	addDoc: opt(obj({ thingId: str({ min: 1 }), title: str({ min: 1 }), note: opt(str()) })),
	removeDoc: opt(str({ min: 1 })),
	linkSession: opt(SessionId),
	unlinkSession: opt(SessionId),
	/** Extra activity entry appended alongside the change (used by runners such as Chief). */
	activity: opt(obj({ kind: ActivityKind, said: opt(str()) })),
};
export const TicketUpdateInput = obj(TICKET_UPDATE_FIELDS);
export type TicketUpdateInput = Static<typeof TicketUpdateInput>;

export const ImportTicketInput = obj({
	id: str({ min: 1 }),
	title: str({ min: 1 }),
	goal: str(),
	...TICKET_BRIEF,
	status: TicketStatus,
	priority: opt(TicketPriority),
	labels: opt(arr(str())),
	order: opt(int()),
	assignee: opt(TicketAssignee),
	dependsOn: opt(arr(str())),
	resolvedReason: opt(str()),
	requestId: opt(str()),
	createdAt: EpochMs,
	updatedAt: EpochMs,
	activity: opt(arr(TicketActivity)),
});
export type ImportTicketInput = Static<typeof ImportTicketInput>;

export const TrackerConfigureInput = obj({
	/** `null` clears the prefix back to `#12`. */
	prefix: opt(union([str({ min: 1, max: 10 }), nul()])),
	labels: opt(arr(ProjectLabel)),
});
export type TrackerConfigureInput = Static<typeof TrackerConfigureInput>;

export const TrackerKind = ticketsPlugin.thing("tracker", {
	version: 3,
	override: true,
	state: {
		board: whileFollowed(TrackerBoard),
		listing: whileFollowed(TrackerListing),
		banners: whileFollowed(map(LinkedTicket)),
		linkedPrompt: union([str(), nul()]),
		summary: TrackerSummary,
	},
	methods: {
		detail: method(obj({ ticket: str() }), Ticket),
		/** Ensures the project has its own tracker thing and returns its id. */
		open: method(obj({}), obj({ thing: ThingId })),
		/** Creates one or more tickets. Defaults to `backlog` and `none` priority. */
		create: method(obj({ tickets: arr(NewTicketInput, { min: 1 }) }), arr(Ticket)),
		/** Updates fields, status, docs, linked sessions, or activity on a ticket (by id or key). */
		update: method(TicketUpdateInput, Ticket),
		/**
		 * Atomically orders a status column. `move` puts one ticket into `status` before `before` (else at the end);
		 * `ticketIds` puts every listed ticket into `status`, in that order.
		 */
		reorder: method(
			obj({
				status: TicketStatus,
				ticketIds: opt(arr(str())),
				move: opt(obj({ ticket: str({ min: 1 }), before: opt(union([str({ min: 1 }), nul()])) })),
			}),
		),
		/** Deletes an unstarted ticket (refused if depended on or currently active). */
		delete: method(obj({ ticket: str({ min: 1 }) })),
		/** Appends a comment to a ticket. */
		comment: method(obj({ ticket: str({ min: 1 }), text: str({ min: 1 }) }), Ticket),
		/** Copies proof visuals from the calling session's machine into server storage and attaches them. */
		attachProof: method(
			obj({ ticket: str({ min: 1 }), visuals: arr(VisualUpload, { min: 1, max: VISUALS_MAX }) }),
			Ticket,
		),
		/** Stores proof bytes directly (browser upload or Chief migration) and attaches them. */
		attachRawProof: method(obj({ ticket: str({ min: 1 }), upload: RawProofUpload }), Ticket),
		/** Signed 24-hour URLs for a ticket's proof files (signed-in browsers only). */
		proofUrls: method(obj({ ticket: str({ min: 1 }) }), map(str())),
		/** Raw bytes of one proof file attached to a ticket (for agents). */
		proofFile: method(obj({ ticket: str({ min: 1 }), file: str({ min: 1 }) }), obj({ mime: str(), data: bytes() })),
		/** Launches a normal Pi session for a ticket (main folder or git worktree), links and assigns it, sets in_progress. */
		startSession: method(
			obj({ ticket: str({ min: 1 }), useWorktree: opt(bool()) }),
			obj({ session: SessionId, ticket: Ticket }),
		),
		/** Updates project prefix and/or label catalog. */
		configure: method(TrackerConfigureInput, TrackerBoard),
		/** Idempotent bulk import preserving existing UUIDs and timestamps (used by Chief migration). */
		importTickets: method(obj({ tickets: arr(ImportTicketInput) }), arr(Ticket)),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["board", "listing", "detail", "summary", "banners", "linkedPrompt", "proofUrls", "proofFile"],
			atLeast: viewer,
		},
		use: {
			label: messages.message("tickUse"),
			gives: [
				"read",
				"open",
				"create",
				"update",
				"reorder",
				"delete",
				"comment",
				"attachProof",
				"attachRawProof",
				"startSession",
				"importTickets",
			],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["use", "configure"],
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Tickets", input: {} },
});

export const ProjectTrackerThings = ticketsPlugin.selection("project-tracker", {
	kinds: [TrackerKind],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
