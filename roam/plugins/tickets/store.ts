// Tracker store and pure domain rules: key lookup, priority ordering, dependency cycles, summary, and per-project
// tracker auto-creation.
import {
	BACKGROUND_CONTEXT,
	bool,
	type Ctx,
	type EpochMs,
	epochNow,
	type FacetHost,
	forbidden,
	type Host,
	type IdOf,
	idOf,
	invalid,
	nul,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Self,
	str,
	ThingPlace,
	ThingsList,
	union,
	until,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ACTIVITY_MAX,
	blockersOf,
	byColumnOrder,
	byPickupPriority,
	findTicket,
	OPEN_STATUSES,
	SAID_MAX,
	type Ticket,
	type TicketActivity,
	type TicketStatus,
	type TrackerBoard,
	TrackerBoard as TrackerBoardSchema,
	TrackerKind,
	type TrackerSummary,
	ticketKey,
	wouldCycle,
} from "./contract.ts";
export { blockersOf, byColumnOrder, byPickupPriority, findTicket, wouldCycle };

import { messages } from "./messages.ts";
import { ticketsPlugin } from "./plugin.ts";

export type Call = Ctx<PiRoamPrincipal>;
export type TrackerThingId = IdOf<typeof TrackerKind>;

export const EMPTY_BOARD: TrackerBoard = {
	nextNumber: 1,
	labels: [],
	tickets: {},
	revision: 0,
};

export const TrackerValue = ticketsPlugin.thingValue(TrackerKind, "board", {
	version: 1,
	schema: union([TrackerBoardSchema, nul()]),
	empty: null,
});

export const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const short = (text: string, max = SAID_MAX): string => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

type Refusal = Extract<Parameters<typeof messages.message>[0], `error${string}`>;
export const refused = (why: string, message: Refusal) =>
	invalid("args", `tickets: ${why}`, { message: messages.message(message) });

export function touch(ticket: Ticket): void {
	ticket.updatedAt = Math.max(epochNow(), ticket.updatedAt + 1) as EpochMs;
}

export function logActivity(ticket: Ticket, kind: TicketActivity["kind"], said?: string, by?: string): void {
	const entry = plain<TicketActivity>({
		kind,
		at: epochNow(),
		by,
		said: said?.trim() ? short(said, SAID_MAX) : undefined,
	});
	ticket.activity = [...ticket.activity, entry].slice(-ACTIVITY_MAX);
}

export function ticketIn(board: TrackerBoard, ref: string): Ticket {
	const found = findTicket(board, ref);
	if (found === undefined) throw refused(`there is no ticket "${ref}" on this board`, "errorNoTicket");
	return found;
}

/** Resolves dependency refs to canonical UUIDs and rejects missing tickets or cycles. */
export function resolveDependsOn(
	board: TrackerBoard,
	ticketId: string,
	refs: readonly string[] | undefined,
): string[] | undefined {
	if (refs === undefined || refs.length === 0) return undefined;
	const resolved: string[] = [];
	for (const ref of refs) {
		const target = ticketIn(board, ref);
		if (target.id === ticketId || wouldCycle(board, ticketId, target.id)) {
			throw refused(`${ticketKey(target.number, board.prefix)} would create a dependency cycle`, "errorCycle");
		}
		if (!resolved.includes(target.id)) resolved.push(target.id);
	}
	return resolved.length > 0 ? resolved : undefined;
}

/** Resolves label refs (id, or name in any case) to ids and refuses a label the board does not have. */
export function resolveLabels(board: TrackerBoard, refs: readonly string[] | undefined): string[] {
	const ids = (refs ?? []).map((ref) => {
		const trimmed = ref.trim();
		const found = board.labels.find(
			(each) => each.id === trimmed || each.name.toLowerCase() === trimmed.toLowerCase(),
		);
		if (found === undefined) throw refused(`unknown label "${ref}"`, "errorUnknownLabel");
		return found.id;
	});
	return [...new Set(ids)];
}

/** Makes `column` the order of `status`; only the tickets that change count as updated. */
export function placeColumn(column: readonly Ticket[], status: TicketStatus, by: string): void {
	for (const [order, ticket] of column.entries()) {
		if (ticket.status === status && ticket.order === order) continue;
		if (ticket.status !== status) {
			ticket.status = status;
			logActivity(ticket, "status", status, by);
		}
		ticket.order = order;
		touch(ticket);
	}
}

export function nextOrderIn(board: TrackerBoard, status: TicketStatus): number {
	let max = -1;
	for (const ticket of Object.values(board.tickets)) {
		if (ticket.status === status && ticket.order > max) max = ticket.order;
	}
	return max + 1;
}

export function summaryOf(board: TrackerBoard, isPis: boolean): TrackerSummary {
	if (isPis) return { used: false, open: 0, todo: 0, inProgress: 0, inReview: 0 };
	const list = Object.values(board.tickets);
	let open = 0;
	let todo = 0;
	let inProgress = 0;
	let inReview = 0;
	for (const ticket of list) {
		if (OPEN_STATUSES.has(ticket.status)) open += 1;
		if (ticket.status === "todo") todo += 1;
		if (ticket.status === "in_progress") inProgress += 1;
		if (ticket.status === "in_review") inReview += 1;
	}
	return { used: list.length > 0 || board.revision > 0, open, todo, inProgress, inReview };
}

export type TrackerSide = {
	readonly thing: TrackerThingId;
	readonly board: {
		readonly value: Watchable<TrackerBoard>;
		change<T>(edit: (board: TrackerBoard) => T, ctx: Call): Promise<T>;
	};
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	readonly isPis: Watchable<boolean>;
};

/** Server-only lookup of whether a tracker thing is the seeded one in Pi (callers may not read Pi's Workspace directly). */
export const TrackerPlace = ticketsPlugin.local("place", {
	version: 1,
	params: { thing: str<TrackerThingId>() },
	members: { isPis: bool() },
});

export function serveTrackerPlace(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TrackerPlace, ({ thing }, self) => {
		const place = self.get(ThingPlace, { thing }).workspace;
		const pi = self.get(Workspace, { workspace: PI_WORKSPACE }).info;
		return {
			isPis: self.derive([place, pi], ([at, { workspace }]) => at === workspace),
		};
	});
}

export function trackerSide(self: Self<PiRoamPrincipal>, thing: TrackerThingId): TrackerSide {
	const stored = TrackerValue.at(self, thing);
	const runtime = self.registry(ServerRuntime);
	const { isPis } = self.get(TrackerPlace, { thing });
	return {
		thing,
		board: {
			value: self.derive([stored.value, isPis], ([now, only]) => (only || now === null ? EMPTY_BOARD : now)),
			change: async <T>(edit: (board: TrackerBoard) => T, ctx: Call) => {
				if (isPis.value) throw refused("this tracker is in no project", "errorNoProject");
				let answer: T | undefined;
				await stored.update((now) => {
					const draft = now === null ? plain(EMPTY_BOARD) : plain(now);
					answer = plain(edit(draft));
					draft.revision += 1;
					return draft;
				}, ctx);
				return answer!;
			},
		},
		host: { root: (run, context) => runtime.value.host.root(run, context) },
		isPis,
	};
}

export async function infoOf(workspace: WorkspaceId, root: Call) {
	return until((await root.get(Workspace, { workspace })).info, () => true, root);
}

export async function projectOf({ thing }: Pick<TrackerSide, "thing">, root: Call): Promise<WorkspaceId> {
	const project = await until((await root.get(ThingPlace, { thing })).workspace, () => true, root);
	if ((await infoOf(project, root)).kind !== Project.name)
		throw refused("this tracker is in no project", "errorNoProject");
	return project;
}

const making = new Map<WorkspaceId, Promise<TrackerThingId>>();

/** Finds or creates the project's own TrackerKind thing. */
export function trackerMadeIn(
	project: WorkspaceId,
	host: Pick<Host<PiRoamPrincipal>, "root">,
): Promise<TrackerThingId> {
	const existing = making.get(project);
	if (existing !== undefined) return existing;
	const made = host
		.root(async (root) => {
			const things = await root.get(ThingsList, { workspace: project, kind: TrackerKind.name, from: "here" });
			const { rows } = await until(things.list, () => true, root);
			const row = rows.find(({ from }) => from === null);
			if (row !== undefined) return idOf(TrackerKind, row)!;
			const by = { kind: "plugin", plugin: ticketsPlugin.name } as const;
			const args = { workspace: project, name: "Tickets", input: {}, by };
			return (await makeThing(await root.get(Things, {}), TrackerKind, args, root)).thing;
		}, BACKGROUND_CONTEXT)
		.finally(() => making.delete(project));
	making.set(project, made);
	return made;
}

/** Redirects a call on Pi's seeded tracker to the caller's project's own tracker (creating it if needed). */
export async function trackerOf<T extends "use" | "edit" = "use">(
	side: TrackerSide,
	workspace: WorkspaceId,
	ctx: Call,
	tick: T = "use" as T,
) {
	const isPis = await until(side.isPis, () => true, ctx);
	if (!isPis) return undefined;
	const found = await side.host.root(async (root) => {
		for (let at: WorkspaceId | null = workspace; at !== null; ) {
			const { kind, parent }: Awaited<ReturnType<typeof infoOf>> = await infoOf(at, root);
			if (kind === Project.name) return trackerMadeIn(at, side.host);
			at = parent;
		}
		throw refused("this is in no project", "errorNoProject");
	}, ctx);
	const own = withTicks(await ctx.get(TrackerKind.contract, { workspace, thing: found }), tick);
	if (own === undefined) throw forbidden("tickets: you may not use this project's tracker");
	return own;
}
