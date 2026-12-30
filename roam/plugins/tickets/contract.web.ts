// Web-side extension seam for runner plugins (such as Chief) to inject live run badges and controls into Tickets,
// and for other views to open the Tickets side pane or embed the grouped list.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";
import type { ListBoard, ListTicket, Ticket, TrackerBoard } from "./contract.ts";
import { ticketsPlugin } from "./plugin.ts";

export type TicketCardProps = {
	readonly workspace: WorkspaceId;
	readonly ticket: ListTicket;
	readonly board: ListBoard;
};

export type TicketRunOverlayProps = {
	readonly workspace: WorkspaceId;
	readonly ticket: Ticket;
	readonly board: TrackerBoard;
};

/** What a runner plugin contributes to Tickets cards, list rows, and the ticket detail drawer. */
export type TicketRunOverlay = {
	readonly id: string;
	/** Compact status pill/indicator rendered on Kanban cards and grouped list rows. */
	readonly CardBadge?: ComponentType<TicketCardProps>;
	/** Full runner controls (thread status, open questions, design rounds, review/ship) inside the ticket detail view. */
	readonly DetailSection?: ComponentType<TicketRunOverlayProps>;
	/** Optional highlight flag: whether this ticket is currently waiting for the person (for sorting/badges). */
	readonly useWaitingIds?: (workspace: WorkspaceId) => ReadonlySet<string>;
};

export const TicketRunOverlays = ticketsPlugin.registry<readonly TicketRunOverlay[], readonly TicketRunOverlay[]>(
	"run-overlays",
	{ version: 2 },
);

/** Side pane token for opening Tickets inside a session (`useSessionSide().open`). */
export const TicketsSidePaneToken = plugin("gdezan.tickets").sidePart<undefined>("side-pane");
