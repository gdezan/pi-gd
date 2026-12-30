// The project's running threads and tickets under its heading in the touch list.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import type { HTMLAttributes, ReactNode } from "react";
import type { LeadOutlineProps } from "../gd-ui/contract.web.ts";
import styles from "./chief.module.css";
import { ChiefKind, type Ticket } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	type Group,
	groupsOf,
	type HeldChief,
	openThreadOf,
	outageShown,
	READ,
	useOpened,
	useThingInEffect,
} from "./page-state.ts";
import { useOpenThread } from "./parts.tsx";
import { BoardProject, IfReadable } from "./readable.tsx";
import { isBlocked } from "./standing.ts";
import { useSetup, useTicketExit } from "./ticket.tsx";
import { Answer, isAnswered, Row, Todo, UndoBar } from "./tickets.tsx";

const FOLD_MS = 250;

/** Keeps the row that is pressed under the finger while the one open above it folds. */
function holdStill(row: HTMLElement) {
	const scroller = row.closest("[data-coding-rail-scroll]");
	if (scroller === null) return;
	const { top } = row.getBoundingClientRect();
	const end = performance.now() + FOLD_MS;
	let held = true;
	const letGo = () => {
		held = false;
	};
	scroller.addEventListener("pointerdown", letGo, { once: true, passive: true });
	const step = () => {
		if (!held) return;
		scroller.scrollTop += row.getBoundingClientRect().top - top;
		if (performance.now() < end) requestAnimationFrame(step);
	};
	requestAnimationFrame(step);
}

export function Outline({ project, ...parts }: LeadOutlineProps) {
	const hold = useThing(ChiefKind, project, useThingInEffect(project), READ);
	return hold.kind === "ready" ? (
		<BoardProject value={project}>
			<Tickets held={hold.held} project={project} {...parts} />
		</BoardProject>
	) : null;
}

type ListProps = { readonly held: HeldChief } & LeadOutlineProps;

function Tickets({ held, project, Machine, threads }: ListProps) {
	const { t } = useMessages(messages);
	const openThread = useOpenThread();
	const [opened, setOpened] = useOpened(project);
	const [saveRef, leave] = useTicketExit(setOpened);
	const { overview: board, lead } = held.data;
	const { needs, asks, ready, working } = groupsOf(board, lead);
	const route = useRoute();
	const shown = route.kind === "target" && route.target.kind === "workspace" ? route.target.workspace : undefined;
	const rowOf = (group: Group) => (ticket: Ticket) => {
		const session = openThreadOf(ticket);
		return (
			<IfReadable key={ticket.id} session={session}>
				{(readable) => drawn(group, ticket, readable === "yes" ? session : null)}
			</IfReadable>
		);
	};
	const drawn = (group: Group, ticket: Ticket, thread: SessionId | null) => {
		const waits = group === "needs" || group === "asks" || group === "ready";
		const failed = ticket.workState === "failed" || (ticket.shipProblem !== undefined && !isBlocked(ticket));
		const word = failed ? "stoppedShort" : group === "ready" && !isBlocked(ticket) ? "ready" : "question";
		const common = {
			beside: thread === null ? null : <Machine session={thread} />,
			group,
			end: (
				<span className={styles.outlineEnd}>
					{waits ? <b data-warm={failed ? "" : undefined}>{t(word)}</b> : null}
				</span>
			),
			marks: {
				"data-gd-slides": `ticket ${ticket.id}`,
				"data-gd-waits": waits ? "" : undefined,
			} as HTMLAttributes<HTMLElement>,
			sign: waits && !failed ? <span className={styles.outlineDot} /> : undefined,
			standing: undefined,
			outage: outageShown(held.data.overview, ticket, group),
			ticket,
		};
		if ((group === "asks" || group === "working") && thread !== null) {
			return <Row {...common} current={thread === shown} onPress={() => openThread(thread)} open={false} />;
		}
		const open = opened === ticket.id;
		return (
			<Row
				{...common}
				onPress={(row) => {
					if (!open) holdStill(row);
					void leave(open ? "" : ticket.id);
				}}
				open={open}
			>
				{isAnswered(ticket, group) ? (
					<Answer held={held} ticket={ticket} />
				) : (
					<Planned group={group} held={held} project={project} saveRef={open ? saveRef : null} ticket={ticket} />
				)}
			</Row>
		);
	};
	if (!needs.length && !asks.length && !ready.length && !working.length) return null;
	const branched = new Map<string, boolean>();
	const tickets: ReactNode[] = [];
	for (const group of ["asks", "working"] as const) {
		for (const ticket of group === "asks" ? asks : working) {
			const session = openThreadOf(ticket);
			if (session && threads.has(session)) branched.set(session, group === "asks");
			else tickets.push(rowOf(group)(ticket));
		}
	}
	return (
		<div className={styles.outline} data-chief-outline="">
			{branched.size === 0 ? null : (
				<ul>
					{Array.from(threads, ([session, branch]) => {
						const waits = branched.get(session);
						return waits === undefined ? null : branch(waits);
					})}
				</ul>
			)}
			{needs.map(rowOf("needs"))}
			{tickets}
			{ready.map(rowOf("ready"))}
			<UndoBar held={held} />
		</div>
	);
}

/** Reads the models and the ways to ship, only while its ticket is open. */
function Planned({ project, ...props }: Omit<Parameters<typeof Todo>[0], "setup"> & { readonly project: WorkspaceId }) {
	return <Todo {...props} setup={useSetup(props.held, project)} />;
}
