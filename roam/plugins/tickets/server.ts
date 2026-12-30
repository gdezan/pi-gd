// Tickets server facet: TrackerKind implementation, proof HTTP route, and project tracker selection.
import {
	type Caller,
	constant,
	defineFacet,
	epochNow,
	invalid,
	type PiRoamPrincipal,
	type Self,
	type Static,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { BoardStore, serveBoards } from "./board-document.ts";
import {
	bannersOf,
	byColumnOrder,
	findTicket,
	type ImportTicketInput,
	type NewTicketInput,
	ProjectTrackerThings,
	type RawProofUpload,
	type Ticket,
	type TicketAssignee,
	type TicketProofFile,
	type TicketUpdateInput,
	type TrackerBoard,
	type TrackerConfigureInput,
	TrackerKind,
	type TrackerListing,
	ticketKey,
	type VisualUpload,
} from "./contract.ts";
import { linkedTicketsPrompt } from "./prompt.ts";
import {
	attachmentFrom,
	fileOf,
	keepVisualsFromMachine,
	mediaFilesOf,
	serveTicketProof,
	TicketProofStore,
	urlsOf,
} from "./proof.ts";
import { launchTicketSession, WorktreeCreators } from "./sessions.ts";
import {
	type Call,
	infoOf,
	logActivity,
	nextOrderIn,
	placeColumn,
	plain,
	refused,
	resolveDependsOn,
	resolveLabels,
	serveTrackerPlace,
	summaryOf,
	type TrackerThingId,
	ticketIn,
	touch,
	trackerOf,
	trackerSide,
} from "./store.ts";

const PREFIX_RE = /^[A-Za-z][A-Za-z0-9]{0,9}$/;

export default defineFacet((host) => {
	host.serve(WorktreeCreators, { compose: (table) => table[0]?.value });
	serveBoards(host);
	serveTrackerPlace(host);
	serveSelections(host, [ProjectTrackerThings]);
	serveTicketProof(host);
	thingServer(host, TrackerKind, {
		implement: ({ thing, workspace, caller, self }) => trackerMembers(self, thing, workspace, caller),
		deleted: async (thing, ctx) => {
			await (await ctx.get(BoardStore, {})).clear({ thing }, ctx);
			await (await ctx.get(TicketProofStore, {})).clear({ thing }, ctx);
		},
	});
});

function listingOf({ prefix, labels, tickets }: TrackerBoard): Static<typeof TrackerListing> {
	const rows: Static<typeof TrackerListing>["tickets"] = {};
	for (const {
		id,
		number,
		title,
		goal,
		status,
		priority,
		labels,
		order,
		assignee,
		dependsOn,
		createdAt,
		updatedAt,
		linkedSessions,
		comments,
	} of Object.values(tickets)) {
		rows[id] = {
			id,
			number,
			title,
			goal,
			status,
			priority,
			labels,
			order,
			assignee,
			...(dependsOn && { dependsOn }),
			createdAt,
			updatedAt,
			linkedSessions,
			commentCount: comments.length,
		};
	}
	return { ...(prefix && { prefix }), labels, tickets: rows };
}

function trackerMembers(self: Self<PiRoamPrincipal>, thing: TrackerThingId, workspace: WorkspaceId, caller: Caller) {
	const side = trackerSide(self, thing);
	const { board, isPis } = side;
	const worktreeCreator = self.registry(WorktreeCreators);

	const callerName = async (ctx: Call): Promise<string> => {
		if (ctx.principal?.kind === "person") return ctx.principal.name;
		if (caller.kind === "agent") {
			const info = await side.host.root((root) => infoOf(caller.session, root), ctx).catch(() => undefined);
			return info?.name ?? "Agent";
		}
		return "Chief";
	};

	const redirect = async (ctx: Call) => trackerOf(side, workspace, ctx);

	return {
		board: () => board.value,
		detail: async ({ ticket }: { ticket: string }) => ticketIn(board.value.value, ticket),
		listing: () => self.derive([board.value], ([now]) => listingOf(now)),
		banners: () => self.derive([board.value], ([now]) => bannersOf(now)),
		linkedPrompt: () =>
			caller.kind === "agent"
				? self.derive([board.value], ([now]) => linkedTicketsPrompt(now, caller.session) ?? null)
				: constant(null),
		summary: () => self.derive([board.value, isPis], ([now, only]) => summaryOf(now, only)),

		open: async (_args: Record<string, never>, ctx: Call) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.open({}, ctx);
			return { thing };
		},

		create: async (args: { tickets: NewTicketInput[] }, ctx: Call) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.create(args, ctx);
			const by = await callerName(ctx);
			return board.change((draft) => {
				const made: Ticket[] = [];
				for (const item of args.tickets) {
					const existing =
						item.requestId !== undefined
							? Object.values(draft.tickets).find(
									(each) => each.requestId === item.requestId && each.status !== "cancelled",
								)
							: undefined;
					if (existing !== undefined) {
						made.push(existing);
						continue;
					}
					made.push(createOne(draft, { ...item, assignee: assigneeOf(item.assignee, ctx) }, by));
				}
				return made;
			}, ctx);
		},

		update: async (args: TicketUpdateInput, ctx: Call) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.update(args, ctx);
			const by = await callerName(ctx);
			const update = { ...args, assignee: assigneeOf(args.assignee, ctx) };
			return board.change((draft) => applyUpdate(draft, update, by), ctx);
		},

		reorder: async (
			args: {
				status: Ticket["status"];
				ticketIds?: string[];
				move?: { ticket: string; before?: string | null };
			},
			ctx: Call,
		) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.reorder(args, ctx);
			const { status, ticketIds = [], move } = args;
			const by = await callerName(ctx);
			await board.change((draft) => {
				const columnWithout = (taken: readonly Ticket[]) =>
					Object.values(draft.tickets)
						.filter((each) => each.status === status && !taken.includes(each))
						.sort(byColumnOrder);
				if (move === undefined) {
					const listed = [...new Set(ticketIds.map((ref) => ticketIn(draft, ref)))];
					placeColumn([...listed, ...columnWithout(listed)], status, by);
					return null;
				}
				const moved = ticketIn(draft, move.ticket);
				const before = move.before ? findTicket(draft, move.before) : undefined;
				if (before === moved) return null;
				const column = columnWithout([moved]);
				const at = before === undefined ? -1 : column.indexOf(before);
				column.splice(at === -1 ? column.length : at, 0, moved);
				placeColumn(column, status, by);
				return null;
			}, ctx);
			return null;
		},

		delete: async ({ ticket: ref }: { readonly ticket: string }, ctx: Call) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.delete({ ticket: ref }, ctx);
			const removedFiles = await board.change((draft) => {
				const ticket = ticketIn(draft, ref);
				if (ticket.status === "in_progress" || ticket.status === "in_review")
					throw refused("stop or move this ticket out of active work before deleting", "errorDeleteActive");
				const blocked = Object.values(draft.tickets).some(
					(each) => each.id !== ticket.id && each.dependsOn?.includes(ticket.id),
				);
				if (blocked) throw refused("another ticket depends on this one", "errorDeleteBlocked");
				const files = mediaFilesOf(ticket).map(({ id }) => id);
				delete draft.tickets[ticket.id];
				return files;
			}, ctx);
			if (removedFiles.length > 0) {
				await (await ctx.get(TicketProofStore, {})).remove({ thing, files: removedFiles }, ctx);
			}
			return null;
		},

		comment: async ({ ticket: ref, text }: { readonly ticket: string; readonly text: string }, ctx: Call) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.comment({ ticket: ref, text }, ctx);
			const by = await callerName(ctx);
			const byPerson = ctx.principal?.kind === "person";
			const session = caller.kind === "agent" ? caller.session : undefined;
			return board.change((draft) => {
				const ticket = ticketIn(draft, ref);
				const at = epochNow();
				ticket.comments.push(
					plain({
						id: uuidv7(),
						text: text.trim(),
						by,
						byPerson,
						session,
						at,
					}),
				);
				logActivity(ticket, "commented", text, by);
				touch(ticket);
				return ticket;
			}, ctx);
		},

		attachProof: async (args: { ticket: string; visuals: VisualUpload[] }, ctx: Call) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.attachProof(args, ctx);
			const { ticket: ref, visuals } = args;
			if (caller.kind !== "agent")
				throw invalid(
					"args",
					"tickets: attachProof copies from a session's machine; use attachRawProof for uploads",
				);
			// Verify ticket exists before copying files from machine.
			ticketIn(board.value.value, ref);
			const by = await callerName(ctx);
			const kept = await keepVisualsFromMachine(thing, caller.session, caller, visuals, ctx);
			return board.change((draft) => {
				const ticket = ticketIn(draft, ref);
				const at = epochNow();
				for (const item of kept) {
					ticket.attachments.push(attachmentFrom(item, by, at));
				}
				logActivity(ticket, "proofAttached", kept.map((each) => each.caption).join("; "), by);
				touch(ticket);
				return ticket;
			}, ctx);
		},

		attachRawProof: async (args: { ticket: string; upload: RawProofUpload }, ctx: Call) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.attachRawProof(args, ctx);
			const { ticket: ref, upload } = args;
			ticketIn(board.value.value, ref);
			const by = await callerName(ctx);
			const store = await ctx.get(TicketProofStore, {});
			const kept = await store.keepRaw({ thing, upload }, ctx);
			return board.change((draft) => {
				const ticket = ticketIn(draft, ref);
				const at = epochNow();
				ticket.attachments.push(
					attachmentFrom(
						{
							caption: kept.caption,
							file: kept.file as TicketProofFile,
							...(kept.before ? { before: kept.before as TicketProofFile } : {}),
						},
						by,
						at,
					),
				);
				logActivity(ticket, "proofAttached", kept.caption, by);
				touch(ticket);
				return ticket;
			}, ctx);
		},

		proofUrls: async ({ ticket: ref }: { readonly ticket: string }, ctx: Call) => {
			const ticket = ticketIn(board.value.value, ref);
			return urlsOf(ticket, workspace, thing, ctx);
		},

		proofFile: async ({ ticket: ref, file }: { readonly ticket: string; readonly file: string }, ctx: Call) => {
			const ticket = ticketIn(board.value.value, ref);
			return fileOf(ticket, thing, file, ctx);
		},

		startSession: async (
			{ ticket: ref, useWorktree = false }: { readonly ticket: string; readonly useWorktree?: boolean },
			ctx: Call,
		) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.startSession({ ticket: ref, useWorktree }, ctx);
			const current = board.value.value;
			const target = ticketIn(current, ref);
			const by = await callerName(ctx);
			const session = await launchTicketSession(
				side,
				target,
				current.prefix,
				useWorktree,
				worktreeCreator.value,
				ctx,
			);
			const ticket = await board.change((draft) => {
				const found = ticketIn(draft, target.id);
				if (!found.linkedSessions.includes(session)) found.linkedSessions.push(session);
				found.assignee = { kind: "session", session };
				if (found.status === "backlog" || found.status === "todo") {
					found.status = "in_progress";
					found.order = nextOrderIn(draft, "in_progress");
				}
				logActivity(found, "sessionLinked", useWorktree ? "started in git worktree" : "started session", by);
				touch(found);
				return found;
			}, ctx);
			return { session, ticket };
		},

		configure: async (args: TrackerConfigureInput, ctx: Call) => {
			const own = await trackerOf(side, workspace, ctx, "edit");
			if (own !== undefined) return own.configure(args, ctx);
			const { prefix, labels } = args;
			return board.change((draft) => {
				if (prefix !== undefined) {
					if (prefix === null) {
						delete draft.prefix;
					} else {
						const cleaned = prefix.trim().toUpperCase();
						if (!PREFIX_RE.test(cleaned))
							throw refused(
								"prefix must be 1 to 10 letters or digits starting with a letter",
								"errorInvalidPrefix",
							);
						draft.prefix = cleaned;
					}
				}
				if (labels !== undefined) {
					draft.labels = labels.map((each) => ({
						id: each.id.trim() || uuidv7(),
						name: each.name.trim(),
						color: each.color,
					}));
					const validIds = new Set(draft.labels.map((each) => each.id));
					for (const ticket of Object.values(draft.tickets)) {
						const kept = ticket.labels.filter((id) => validIds.has(id));
						if (kept.length === ticket.labels.length) continue;
						ticket.labels = kept;
						touch(ticket);
					}
				}
				return draft;
			}, ctx);
		},

		importTickets: async (args: { tickets: ImportTicketInput[] }, ctx: Call) => {
			const own = await redirect(ctx);
			if (own !== undefined) return own.importTickets(args, ctx);
			const items = args.tickets;
			return board.change((draft) => {
				const imported: Ticket[] = [];
				// Append the batch in its own queue order, but give out keys in creation order.
				let offset = 0;
				for (const ticket of Object.values(draft.tickets)) offset = Math.max(offset, ticket.order + 1);
				const sorted = [...items].sort((a, b) => a.createdAt - b.createdAt);
				for (const item of sorted) {
					if (draft.tickets[item.id] !== undefined) {
						imported.push(draft.tickets[item.id]!);
						continue;
					}
					const number = draft.nextNumber++;
					const ticket = plain<Ticket>({
						id: item.id,
						number,
						title: item.title,
						goal: item.goal,
						context: item.context,
						constraints: item.constraints,
						done: item.done,
						proof: item.proof,
						status: item.status,
						priority: item.priority ?? "none",
						labels: item.labels ? [...item.labels] : [],
						order: item.order === undefined ? nextOrderIn(draft, item.status) : offset + item.order,
						assignee: item.assignee ?? null,
						linkedSessions: [],
						dependsOn: item.dependsOn && item.dependsOn.length > 0 ? [...item.dependsOn] : undefined,
						comments: [],
						docs: [],
						attachments: [],
						activity: item.activity ? [...item.activity] : [],
						resolvedReason: item.resolvedReason,
						requestId: item.requestId,
						createdAt: item.createdAt,
						updatedAt: item.updatedAt,
					});
					draft.tickets[ticket.id] = ticket;
					imported.push(ticket);
				}
				return imported;
			}, ctx);
		},
	};
}

/** `me` is whoever is signed in; an agent has no such person, so its value stays as given. */
function assigneeOf(assignee: TicketAssignee | undefined, ctx: Call): TicketAssignee | undefined {
	if (assignee?.kind !== "person" || assignee.person !== "me" || ctx.principal?.kind !== "person") return assignee;
	return { kind: "person", person: ctx.principal.person, name: ctx.principal.name };
}

function createOne(
	draft: import("./contract.ts").TrackerBoard,
	asked: import("./contract.ts").NewTicketInput,
	by: string,
): Ticket {
	const id = uuidv7();
	const number = draft.nextNumber++;
	const status = asked.status ?? "backlog";
	const now = epochNow();
	const labels = resolveLabels(draft, asked.labels);
	const dependsOn = resolveDependsOn(draft, id, asked.dependsOn);
	const ticket = plain<Ticket>({
		id,
		number,
		title: asked.title.trim(),
		goal: (asked.goal ?? "").trim(),
		context: asked.context?.trim() || undefined,
		constraints: asked.constraints?.trim() || undefined,
		done: asked.done?.trim() || undefined,
		proof: asked.proof?.trim() || undefined,
		status,
		priority: asked.priority ?? "none",
		labels,
		order: nextOrderIn(draft, status),
		assignee: asked.assignee ?? null,
		linkedSessions: [],
		dependsOn,
		comments: [],
		docs: [],
		attachments: [],
		activity: [],
		requestId: asked.requestId,
		createdAt: now,
		updatedAt: now,
	});
	logActivity(ticket, "created", `${ticketKey(number, draft.prefix)} created in ${status}`, by);
	draft.tickets[id] = ticket;
	return ticket;
}

function applyUpdate(
	draft: import("./contract.ts").TrackerBoard,
	args: import("./contract.ts").TicketUpdateInput,
	by: string,
): Ticket {
	const ticket = ticketIn(draft, args.ticket);
	if (args.expectedRevision !== undefined && ticket.updatedAt !== args.expectedRevision) {
		throw refused("ticket changed since you read it", "errorRevision");
	}
	if (args.title !== undefined) ticket.title = args.title.trim();
	if (args.goal !== undefined) ticket.goal = args.goal.trim();
	for (const key of ["context", "constraints", "done", "proof", "resolvedReason"] as const) {
		if (args[key] === null || args[key]?.trim() === "") delete ticket[key];
		else if (args[key] !== undefined) ticket[key] = args[key].trim();
	}
	if (args.status !== undefined && args.status !== ticket.status) {
		const prev = ticket.status;
		ticket.status = args.status;
		if (args.order === undefined) ticket.order = nextOrderIn(draft, args.status);
		logActivity(ticket, "status", `${prev} -> ${args.status}`, by);
	}
	if (args.order !== undefined) ticket.order = args.order;
	if (args.priority !== undefined && args.priority !== ticket.priority) {
		ticket.priority = args.priority;
		logActivity(ticket, "priority", args.priority, by);
	}
	if (args.labels !== undefined) ticket.labels = resolveLabels(draft, args.labels);
	if (args.assignee !== undefined) {
		ticket.assignee = args.assignee;
		const who =
			args.assignee === null
				? "unassigned"
				: args.assignee.kind === "chief"
					? "Chief"
					: args.assignee.kind === "person"
						? args.assignee.name
						: `session ${args.assignee.session}`;
		logActivity(ticket, "assigned", who, by);
	}
	if (args.dependsOn !== undefined) {
		const next = args.dependsOn === null ? undefined : resolveDependsOn(draft, ticket.id, args.dependsOn);
		if (next === undefined) delete ticket.dependsOn;
		else ticket.dependsOn = next;
	}
	if (args.addDoc !== undefined) {
		const doc = plain({
			thingId: args.addDoc.thingId,
			title: args.addDoc.title.trim(),
			note: args.addDoc.note?.trim() || undefined,
			addedAt: epochNow(),
		});
		const at = ticket.docs.findIndex((each) => each.thingId === doc.thingId);
		if (at === -1) ticket.docs.push(doc);
		else ticket.docs[at] = doc;
		logActivity(ticket, "docAttached", doc.title, by);
	}
	if (args.removeDoc !== undefined) {
		ticket.docs = ticket.docs.filter((each) => each.thingId !== args.removeDoc);
	}
	if (args.linkSession !== undefined && !ticket.linkedSessions.includes(args.linkSession)) {
		ticket.linkedSessions.push(args.linkSession);
		logActivity(ticket, "sessionLinked", args.linkSession, by);
	}
	if (args.unlinkSession !== undefined) {
		ticket.linkedSessions = ticket.linkedSessions.filter((each) => each !== args.unlinkSession);
	}
	if (args.activity !== undefined) {
		logActivity(ticket, args.activity.kind, args.activity.said, by);
	}
	touch(ticket);
	return ticket;
}
