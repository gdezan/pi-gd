// Chief's part of `gdezan.tickets`: a compact run badge on Kanban cards and list rows, and in the ticket drawer what
// Chief's own page shows for a ticket's run.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	plugin,
	useAction,
	useLinks,
	useMessages,
	usePreHold,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import type {
	TicketCardProps,
	TicketRunOverlay,
	TicketRunOverlayProps,
	TicketRunOverlays as TicketsOverlays,
} from "../tickets/contract.web.ts";
import styles from "./chief.module.css";
import { ChiefKind, hasDetails, type PageTicket, type Ticket } from "./contract.ts";
import { messages } from "./messages.ts";
import { groupOf, type HeldChief, READ, useThingInEffect } from "./page-state.ts";
import { Act, followsHere, StateSign } from "./parts.tsx";
import { chiefPlugin } from "./plugin.ts";
import { BoardProject } from "./readable.tsx";
import { isBlocked, isShipped, waitsForYou } from "./standing.ts";
import { useSetup } from "./ticket.tsx";
import { Answer, isAnswered, Receipt, Todo, UndoBar } from "./tickets.tsx";
import { useChiefPress } from "./warm.tsx";

/** Bound by name so Chief contributes to Tickets' run overlay seam. */
export const TicketRunOverlays: typeof TicketsOverlays = plugin("gdezan.tickets").registry("run-overlays", {
	version: 3,
});

/** Neither the badge nor finding the ticket needs the lead. */
const BOARD = ["overview", "closed"] as const;

/** The ticket as Chief runs it; none where Chief does not have it. */
function useRun(workspace: WorkspaceId, id: string) {
	const thing = useThingInEffect(workspace);
	const hold = useThing(ChiefKind, workspace, thing, BOARD);
	if (thing === undefined || hold.kind !== "ready") return;
	const { overview, closed } = hold.held.data;
	const task = overview.tasks[id] ?? closed[id];
	return task && { thing, task };
}

/** How its run stands in a word, and the sign for that; none while it waits in line, or once closed with nothing shipped. */
function standsAt(task: PageTicket) {
	if (!hasDetails(task)) return isShipped(task) ? (["closed", "shipped"] as const) : undefined;
	if (waitsForYou(task)) return ["needs", "needsYou"] as const;
	if (isBlocked(task)) return ["working", "waitsToMerge"] as const;
	switch (task.workState) {
		case "launching":
		case "working":
			return ["working", "atWork"] as const;
		case "ready":
			return ["ready", "readyForReview"] as const;
		case "shipping":
			return ["working", "merges"] as const;
	}
	return isShipped(task) ? (["closed", "shipped"] as const) : undefined;
}

function ChiefCardBadge({ workspace, ticket }: TicketCardProps) {
	const { t } = useMessages(messages);
	const task = useRun(workspace, ticket.id)?.task;
	const stands = task && standsAt(task);
	if (!task || !stands) return null;
	const [group, words] = stands;
	return (
		<span
			data-chief-overlay-badge={task.workState}
			data-warm={group === "needs" ? "" : undefined}
			style={{
				display: "inline-flex",
				alignItems: "center",
				gap: "var(--gd-gap-fused, var(--semantic-dimension-space-gap-xx-small))",
				fontSize: "calc(11 * var(--gd-u, 1px))",
				color:
					group === "needs"
						? "var(--gd-warm, var(--semantic-color-icon-warning))"
						: "var(--gd-text-quiet, var(--semantic-color-text-secondary))",
			}}
		>
			<StateSign group={group} ticket={task} />
			<span>{t(words)}</span>
		</span>
	);
}

function ChiefDetailSection({ workspace, ticket }: TicketRunOverlayProps) {
	const run = useRun(workspace, ticket.id);
	return run === undefined ? null : <ChiefRun project={workspace} {...run} />;
}

type RunProps = {
	readonly project: WorkspaceId;
	readonly thing: NonNullable<ReturnType<typeof useThingInEffect>>;
	readonly task: PageTicket;
};

function ChiefRun({ project, thing, task }: RunProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useThing(ChiefKind, project, thing, READ);
	const preHold = usePreHold();
	const press = useChiefPress(project, thing, hold.kind === "ready" ? hold.held.data.lead.session : undefined);
	if (hold.kind !== "ready") return null;
	const { held } = hold;
	const group = groupOf(task, held.data.lead);
	const words = group === "asks" ? "asksInThread" : standsAt(task)?.[1];
	return (
		<BoardProject value={project}>
			<section
				className={styles.outline}
				data-chief-overlay-detail={task.id}
				style={{
					display: "flex",
					flexDirection: "column",
					flexShrink: 0,
					gap: "var(--gd-gap-related, var(--semantic-dimension-space-gap-small))",
					padding: "var(--gd-pad-panel, var(--semantic-dimension-space-padding-large))",
					borderRadius: "10px",
					background: "var(--gd-ground, var(--semantic-color-background-canvas))",
					border: "1px solid var(--gd-line, var(--semantic-color-border-secondary))",
					font: "var(--body)",
				}}
			>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: "var(--gd-gap-related, var(--semantic-dimension-space-gap-small))",
					}}
				>
					<StateSign group={group} ticket={task} />
					{words === undefined ? null : <span>{t(words)}</span>}
					<span style={{ flex: 1 }} />
					<a
						className={styles.link}
						data-chief-overlay-open=""
						href={links.href({ kind: "thing", workspace: project, thing })}
						onClick={(event) => followsHere(event) && press(preHold)}
					>
						{t("chief")}
					</a>
				</div>

				{!hasDetails(task) || group === "closed" ? (
					<Receipt held={held} ticket={task} />
				) : (
					<div className={styles.body} style={{ padding: 0 }}>
						{isAnswered(task, group) ? (
							<Answer held={held} ticket={task} />
						) : group === "queued" ? (
							<Start held={held} ticket={task} />
						) : (
							<AtWork group={group} held={held} project={project} ticket={task} />
						)}
					</div>
				)}
				<UndoBar held={held} />
			</section>
		</BoardProject>
	);
}

/** A queued ticket is edited in Tickets' own drawer, so of its run only the start is here. */
function Start({ held, ticket }: { readonly held: HeldChief; readonly ticket: Ticket }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { use } = held.can;
	return use === undefined ? null : (
		<>
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				<Act
					data-chief-start={ticket.id}
					disabled={action.pending}
					look="line"
					onClick={() => void action.run((ctx) => use.startQueued({ taskId: ticket.id }, ctx))}
				>
					{t("startNow")}
				</Act>
			</div>
		</>
	);
}

/** Reads the models and the ways to ship only for a ticket that has a thread. */
function AtWork({
	project,
	...props
}: Omit<Parameters<typeof Todo>[0], "setup" | "saveRef"> & { readonly project: WorkspaceId }) {
	return <Todo {...props} saveRef={null} setup={useSetup(props.held, project)} />;
}

export const ChiefTicketOverlay: TicketRunOverlay = {
	id: chiefPlugin.id("run-overlay"),
	CardBadge: ChiefCardBadge,
	DetailSection: ChiefDetailSection,
};
