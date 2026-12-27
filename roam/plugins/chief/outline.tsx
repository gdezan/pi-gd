// The project's running threads and tickets under its heading in the touch list.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { KeyboardArrowDownIcon, useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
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
	READ,
	standingOf,
	useOpened,
	useRules,
	useThingInEffect,
	useUnfolded,
} from "./page-state.ts";
import { useOpenThread } from "./parts.tsx";
import { useSetup, useTicketExit } from "./ticket.tsx";
import { Answer, FEW, isAnswered, MoreButton, Receipt, Row, Todo, UndoBar } from "./tickets.tsx";

/** An element's name in gd-ui's list, which moves it with the rows around it, and whether it waits for the person there. */
const slides = (name: string, waits = false) =>
	({ "data-gd-slides": name, "data-gd-waits": waits ? "" : undefined }) as HTMLAttributes<HTMLElement>;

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
	return hold.kind === "ready" ? <Tickets held={hold.held} project={project} {...parts} /> : null;
}

type ListProps = { readonly held: HeldChief } & LeadOutlineProps;

function Tickets({ held, project, Machine, threads }: ListProps) {
	const { t } = useMessages(messages);
	const openThread = useOpenThread();
	const [opened, setOpened] = useOpened(project);
	const [saveRef, leave] = useTicketExit(setOpened);
	const { project: board, lead } = held.data;
	const { needs, asks, ready, working, queued, closed } = groupsOf(board, lead);
	const rules = useRules(board.rules);
	const [all, setAll] = useUnfolded(`all ${project}`);
	const route = useRoute();
	const shown = route.kind === "target" && route.target.kind === "workspace" ? route.target.workspace : undefined;
	const rowOf = (group: Group) => (ticket: Ticket) => {
		const thread = openThreadOf(ticket);
		const waits = group === "needs" || group === "asks" || group === "ready";
		const failed = ticket.workState === "failed" || ticket.shipProblem !== undefined;
		const word = failed ? "stoppedShort" : group === "ready" ? "ready" : "question";
		const common = {
			beside: thread === null ? null : <Machine session={thread} />,
			group,
			end: (
				<span className={styles.outlineEnd}>
					{waits ? <b data-warm={failed ? "" : undefined}>{t(word)}</b> : null}
				</span>
			),
			marks: slides(`ticket ${ticket.id}`, waits),
			sign: waits && !failed ? <span className={styles.outlineDot} /> : undefined,
			standing: group === "queued" ? standingOf(board, ticket, rules?.start ?? "self") : undefined,
			ticket,
		};
		if ((group === "asks" || group === "working") && thread !== null) {
			return (
				<Row
					key={ticket.id}
					{...common}
					current={thread === shown}
					onPress={() => openThread(thread)}
					open={false}
				/>
			);
		}
		const open = opened === ticket.id;
		return (
			<Row
				key={ticket.id}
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
	if (Object.keys(board.tasks).length === 0) return null;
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
			{queued.length === 0 ? null : (
				<Shelf name={`next ${project}`} title={t("nextCount", queued.length)}>
					{queued.map(rowOf("queued"))}
				</Shelf>
			)}
			{closed.length === 0 ? null : (
				<Shelf name={`shipped ${project}`} title={t("shippedCount", closed.length)}>
					{closed.slice(0, all ? undefined : FEW).map((ticket) => (
						<div key={ticket.id} {...slides(`ticket ${ticket.id}`)}>
							<Receipt held={held} ticket={ticket} />
						</div>
					))}
					<MoreButton all={all} count={closed.length} setAll={setAll} />
				</Shelf>
			)}
		</div>
	);
}

/** Reads the models and the ways to ship, only while its ticket is open. */
function Planned({ project, ...props }: Omit<Parameters<typeof Todo>[0], "setup"> & { readonly project: WorkspaceId }) {
	return <Todo {...props} setup={useSetup(props.held, project)} />;
}

function Shelf({
	name,
	title,
	children,
}: {
	readonly name: string;
	readonly title: string;
	readonly children: ReactNode;
}) {
	const [open, setOpen] = useUnfolded(name);
	return (
		<>
			<button
				aria-expanded={open}
				className={styles.outlineShelf}
				data-chief-shelf={name.split(" ")[0]}
				onClick={() => setOpen(!open)}
				type="button"
				{...slides(name)}
			>
				<KeyboardArrowDownIcon />
				{title}
			</button>
			{open ? children : null}
		</>
	);
}
