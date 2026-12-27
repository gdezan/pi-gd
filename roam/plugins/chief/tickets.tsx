// The project's tickets beside the conversation: what waits for the person, what is at work, what is next and what
// shipped.
import { ConfirmPopover, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type DragEvent,
	type HTMLAttributes,
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { MODE_WORDS, orchestrateMessages } from "../orchestrate/contract.web.ts";
import styles from "./chief.module.css";
import type { Ticket } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Group, groupsOf, type HeldChief, standingOf, useLastAnswered } from "./page-state.ts";
import {
	Act,
	Fold,
	Pop,
	passesFocus,
	Sign,
	SLOT_WORDS,
	StandingSign,
	StateSign,
	TicketTime,
	useStandingWords,
	useTicketLine,
} from "./parts.tsx";
import { namedModel } from "./rules.ts";
import {
	Ask,
	Reported,
	type Setup,
	TicketEditor,
	UnsavedTicket,
	useMoveTicket,
	useTicketExit,
	Work,
} from "./ticket.tsx";

/** How many closed tickets show before the rest is asked for. */
export const FEW = 3;
const UNDO_MS = 8_000;

type ListProps = {
	readonly held: HeldChief;
	readonly setup: Setup;
	readonly opened: string;
	readonly setOpened: (id: string) => void;
	/** Goes to a ticket's card in the conversation; `false` where none is in sight. */
	readonly toCard: (id: string) => boolean;
};

export function Tickets({ held, setup, opened, setOpened, toCard }: ListProps) {
	const { t } = useMessages(messages);
	const [all, setAll] = useState(false);
	const [saveRef, leave] = useTicketExit(setOpened);
	const { project: board, lead } = held.data;
	const { needs, asks, ready, working, queued, closed } = groupsOf(board, lead);
	const root = useRef<HTMLDivElement>(null);
	useMotion(
		root,
		Object.values(board.tasks)
			.map(({ id, workState, queueOrder }) => `${id}${workState}${queueOrder}`)
			.join(),
	);
	const { row, zone, error } = useDrag(held, queued);
	const forYou = [
		...needs.map((ticket) => [ticket, "needs"] as const),
		...asks.map((ticket) => [ticket, "asks"] as const),
		...ready.map((ticket) => [ticket, "ready"] as const),
	];
	const toggle = (id: string) => void leave(opened === id ? "" : id);
	const body = (ticket: Ticket, group: Group): ReactNode => {
		if (group === "queued")
			return (
				<TicketEditor held={held} saveRef={opened === ticket.id ? saveRef : null} setup={setup} ticket={ticket} />
			);
		return (
			<>
				<UnsavedTicket ticket={ticket} />
				{(group === "needs" && ticket.workState === "needs_you") || group === "ready" ? (
					<Ask bare held={held} ticket={ticket} />
				) : (
					<Work held={held} setup={setup} ticket={ticket} />
				)}
			</>
		);
	};
	const rowOf = (ticket: Ticket, group: Group, onPress = () => toggle(ticket.id)) => (
		<Row
			drag={group === "queued" ? row(ticket) : undefined}
			group={group}
			held={held}
			key={ticket.id}
			onPress={onPress}
			open={opened === ticket.id}
			setup={setup}
			ticket={ticket}
		>
			{body(ticket, group)}
		</Row>
	);
	if (!lead.used) return <p className={styles.empty}>{t("ticketsAppear")}</p>;
	return (
		<div className={styles.tickets} ref={root}>
			{forYou.length === 0 ? null : (
				<section data-chief-section="for-you">
					<Head count={forYou.length} title={t("forYou")} warm />
					{forYou.map(([ticket, group]) =>
						rowOf(ticket, group, () => {
							if (opened === ticket.id || !toCard(ticket.id)) toggle(ticket.id);
						}),
					)}
				</section>
			)}
			<UndoBar held={held} />
			<section data-chief-section="working" {...zone("work")}>
				<Head count={working.length} title={t("atWork")} />
				{working.length === 0 ? <p className={styles.empty}>{t("nothingAtWork")}</p> : null}
				{working.map((ticket) => rowOf(ticket, "working"))}
			</section>
			<section data-chief-section="queued" {...zone("queue")}>
				<Head count={queued.length} title={t("next")} />
				{queued.length === 0 ? <p className={styles.empty}>{t("queueEmpty")}</p> : null}
				{queued.map((ticket) => rowOf(ticket, "queued"))}
				<ErrorLine text={error} />
			</section>
			{closed.length === 0 ? null : (
				<section data-chief-section="shipped">
					<Head count={closed.length} title={t("shipped")} />
					{closed.slice(0, all ? undefined : FEW).map((ticket) => (
						<Receipt held={held} key={ticket.id} ticket={ticket} />
					))}
					<MoreButton all={all} count={closed.length} setAll={setAll} />
				</section>
			)}
		</div>
	);
}

/** Shows the rest of `count` closed tickets. */
export function MoreButton({
	all,
	count,
	setAll,
}: {
	readonly all: boolean;
	readonly count: number;
	readonly setAll: (all: boolean) => void;
}) {
	const { t } = useMessages(messages);
	return count <= FEW ? null : (
		<button aria-expanded={all} className={styles.more} data-chief-more="" onClick={() => setAll(!all)} type="button">
			{all ? t("showFewer") : t("showMore", count - FEW)}
		</button>
	);
}

const Head = ({ title, count, warm }: { readonly title: string; readonly count: number; readonly warm?: boolean }) => (
	<h3 data-chief-head="" tabIndex={-1}>
		{title} <span data-warm={warm ? "" : undefined}>{count}</span>
	</h3>
);

const passRowFocus = passesFocus("[data-chief-ticket]");

function Row({
	ticket,
	group,
	held,
	setup,
	open,
	onPress,
	drag,
	children,
}: {
	readonly ticket: Ticket;
	readonly group: Group;
	readonly held: HeldChief;
	readonly setup: Setup;
	readonly open: boolean;
	readonly onPress: () => void;
	readonly drag: HTMLAttributes<HTMLElement> | undefined;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const { t: tOrchestrate } = useMessages(orchestrateMessages);
	const line = useTicketLine();
	const standingWords = useStandingWords();
	const standing =
		group === "queued" ? standingOf(held.data.project, ticket, setup.rules?.start ?? "self") : undefined;
	const calls = group === "needs" || group === "asks" || ticket.shipProblem !== undefined;
	const model = setup.rules === undefined ? ticket.model : (namedModel(ticket, setup.rules) ?? null);
	// Its thread's own model stays on the ticket, also where that is only its slot's.
	const common = setup.rules?.models[ticket.slot];
	const named = model !== null && (model.model !== common?.model || model.provider !== common.provider);
	const how =
		group === "queued" || group === "working"
			? [
					named ? setup.models.nameOf(model) : ticket.slot === "lead" ? "" : t(SLOT_WORDS[ticket.slot][0]),
					ticket.mode === "solo" ? "" : tOrchestrate(MODE_WORDS[ticket.mode][0]),
				]
			: [];
	const extra = how.filter(Boolean).join(", ");
	return (
		<article
			className={styles.ticket}
			data-calls={calls ? "" : undefined}
			data-chief-standing={standing?.kind}
			data-chief-state={ticket.workState}
			data-chief-ticket={ticket.id}
			data-open={open ? "" : undefined}
			ref={passRowFocus}
			{...drag}
		>
			<button
				aria-expanded={open}
				className={styles.ticketMain}
				data-chief-unfold=""
				onClick={onPress}
				type="button"
			>
				{standing === undefined ? (
					<StateSign group={group} ticket={ticket} />
				) : (
					<StandingSign standing={standing} />
				)}
				<strong>{ticket.title}</strong>
				{standing === undefined ? <TicketTime group={group} ticket={ticket} /> : <span />}
				{open && ticket.workState === "needs_you" ? null : (
					<span className={styles.ticketFact} data-warm={calls ? "" : undefined}>
						{standing === undefined ? line(ticket, group) : standingWords(standing)}
						{extra === "" ? null : ` · ${extra}`}
					</span>
				)}
			</button>
			<Fold open={open}>
				<div className={styles.body}>{children}</div>
			</Fold>
		</article>
	);
}

/** A closed ticket: what came of it on its line, and its receipt behind it. */
function Receipt({ ticket, held }: { readonly ticket: Ticket; readonly held: HeldChief }) {
	const { t } = useMessages(messages);
	const { shipped, workState } = ticket;
	const takenBack = shipped?.how === "merge" ? shipped.takenBack : undefined;
	const result = () => {
		if (takenBack !== undefined) return t("takenBack");
		if (shipped?.how === "merge") return t("merged");
		if (shipped?.how === "pull") return t("pullNumber", shipped.number);
		return t(workState === "cancelled" ? "closed" : "done");
	};
	return (
		<div data-chief-shipped={ticket.id}>
			<ReceiptPop className={styles.shipped} held={held} ticket={ticket}>
				<StateSign group="closed" ticket={ticket} />
				<strong>{ticket.title}</strong>
				<em>{result()}</em>
				<TimeAgo at={shipped?.at ?? ticket.updatedAt} className={styles.time} />
			</ReceiptPop>
		</div>
	);
}

/** What came of a closed ticket, behind `children`: its thread is archived, so what that reported is told here. */
export function ReceiptPop({
	ticket,
	held,
	className,
	children,
}: {
	readonly ticket: Ticket;
	readonly held: HeldChief;
	readonly className: string | undefined;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const { use } = held.can;
	const { shipped, approval, review, resolvedReason } = ticket;
	const takenBack = shipped?.how === "merge" ? shipped.takenBack : undefined;
	return (
		<Pop className={className} label={ticket.title} name="receipt" trigger={children}>
			<div className={styles.receipt} data-selectable="">
				<h3>{ticket.title}</h3>
				{resolvedReason === undefined || resolvedReason === ticket.latestReport?.outcome ? null : (
					<p>{resolvedReason}</p>
				)}
				<Reported held={held} inPopup ticket={ticket} />
				{shipped?.how === "merge" ? (
					<p className={styles.quiet}>
						{t("mergedTo", shipped.base)} <code title={shipped.commit}>{shipped.commit.slice(0, 7)}</code>
					</p>
				) : shipped?.how === "pull" ? (
					<p className={styles.quiet}>
						<a href={shipped.url} rel="noreferrer" target="_blank">
							{t("pullOpened", shipped.number)}
						</a>
					</p>
				) : null}
				{takenBack === undefined ? null : (
					<p className={styles.quiet}>
						{t("takenBackBy")} <code title={takenBack.commit}>{takenBack.commit.slice(0, 7)}</code>
					</p>
				)}
				<ul>
					{review?.pass === true ? (
						<li className={styles.proven}>
							<Sign name="check" />
							{t("reviewed")}
						</li>
					) : null}
					{approval === undefined ? null : (
						<li className={styles.proven} data-chief-accepted-by="">
							<Sign name="check" />
							<span>
								{t("acceptedBy", approval.by)}
								{approval.words === undefined ? null : <q>{approval.words}</q>}
							</span>
						</li>
					)}
				</ul>
				<div className={styles.acts}>
					{use === undefined ||
					shipped === undefined ||
					shipped.how === "pull" ||
					takenBack !== undefined ? null : (
						<ConfirmPopover
							act={t("takeBack")}
							data={{ "data-chief-take-back-confirm": "" }}
							onConfirm={async (ctx) => {
								await use.takeBack({ taskId: ticket.id }, ctx);
							}}
							text={shipped.how === "merge" ? t("takeBackMerge", shipped.base) : t("takeBackDone")}
							title={t("takeBackAsk")}
							trigger={
								<button className={styles.act} data-chief-take-back="" data-look="plain" type="button">
									{t("takeBack")}
								</button>
							}
						/>
					)}
				</div>
			</div>
		</Pop>
	);
}

/** What was just answered, and its way back while its thread has not gone on for long. */
function UndoBar({ held }: { readonly held: HeldChief }) {
	const { t } = useMessages(messages);
	const [answered, setAnswered] = useLastAnswered();
	const action = useAction(held);
	const { use } = held.can;
	useEffect(() => {
		if (answered === undefined) return;
		const timer = setTimeout(() => setAnswered((now) => (now === answered ? undefined : now)), UNDO_MS);
		return () => clearTimeout(timer);
	}, [answered, setAnswered]);
	const ticket = answered === undefined ? undefined : held.data.project.tasks[answered];
	const answer = ticket?.decisionAnswer ?? null;
	if (ticket === undefined || answer === null || use === undefined) return null;
	return (
		<output className={styles.undo} data-chief-undo-bar="">
			<span>
				{ticket.title} · {t("answered", answer.choice || (answer.customText ?? ""))}
			</span>
			<Act
				data-chief-undo={ticket.id}
				disabled={action.pending}
				onClick={async () => {
					const result = await action.run((ctx) => use.undoDecision({ taskId: ticket.id }, ctx));
					if (result.kind === "done") setAnswered(undefined);
				}}
			>
				{t("undo")}
			</Act>
			<ErrorLine text={action.error} />
		</output>
	);
}

/** Moves a queued ticket: dragged before another, to the end or to the threads at work, which starts it; or with Alt and an arrow. */
function useDrag(held: HeldChief, queued: readonly Ticket[]) {
	const { queue, move, error } = useMoveTicket(held);
	const starting = useAction(held);
	const [dragged, setDragged] = useState<string>();
	const [over, setOver] = useState<string>();
	const { use } = held.can;
	const end = () => {
		setDragged(undefined);
		setOver(undefined);
	};
	const canStart = (id: string) => {
		const ticket = queued.find((each) => each.id === id);
		return ticket !== undefined && standingOf(held.data.project, ticket, "self").kind !== "blocked";
	};
	const row = (ticket: Ticket): HTMLAttributes<HTMLElement> | undefined =>
		move === undefined
			? undefined
			: ({
					draggable: true,
					"data-dragged": dragged === ticket.id ? "" : undefined,
					"data-over": over === ticket.id && dragged !== ticket.id ? "" : undefined,
					onDragStart: (event: DragEvent) => {
						event.dataTransfer.setData("text/plain", ticket.title);
						event.dataTransfer.effectAllowed = "move";
						setDragged(ticket.id);
					},
					onDragEnd: end,
					onDragOver: (event: DragEvent) => {
						if (dragged === undefined) return;
						event.preventDefault();
						event.stopPropagation();
						setOver(ticket.id);
					},
					onDrop: (event: DragEvent) => {
						if (dragged === undefined) return;
						event.preventDefault();
						event.stopPropagation();
						end();
						if (dragged === ticket.id) return;
						void move(dragged, queue.filter((id) => id !== dragged).indexOf(ticket.id));
					},
					onKeyDown: (event: KeyboardEvent) => {
						if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
						if ((event.target as Element).matches("textarea, input")) return;
						event.preventDefault();
						const to = queue.indexOf(ticket.id) + (event.key === "ArrowUp" ? -1 : 1);
						if (to < 0 || to >= queue.length) return;
						const button = event.target as HTMLElement;
						void move(ticket.id, to).then(() =>
							requestAnimationFrame(() => button.focus({ preventScroll: true })),
						);
					},
				} as HTMLAttributes<HTMLElement>);
	const zone = (name: "work" | "queue") =>
		({
			"data-zone": dragged !== undefined && over === name ? "" : undefined,
			onDragOver: (event: DragEvent) => {
				if (dragged === undefined || (name === "work" && !canStart(dragged))) return;
				event.preventDefault();
				setOver(name);
			},
			onDrop: (event: DragEvent) => {
				if (dragged === undefined) return;
				event.preventDefault();
				end();
				if (name === "queue") void move?.(dragged, queue.length - 1);
				else void starting.run((ctx) => use!.startQueued({ taskId: dragged }, ctx));
			},
		}) as HTMLAttributes<HTMLElement>;
	return { row, zone, error: error ?? starting.error };
}

/** A row that takes another place in the column glides there. */
function useMotion(root: { readonly current: HTMLElement | null }, order: string) {
	const last = useRef<{ readonly order: string; readonly tops: ReadonlyMap<string, number> }>(undefined);
	useLayoutEffect(() => {
		const before = last.current;
		const tops = new Map<string, number>();
		const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
		for (const row of root.current?.querySelectorAll<HTMLElement>("[data-chief-ticket]") ?? []) {
			const id = row.dataset.chiefTicket!;
			tops.set(id, row.offsetTop);
			const by = (before?.tops.get(id) ?? row.offsetTop) - row.offsetTop;
			if (by === 0 || before?.order === order || calm) continue;
			row.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
				duration: 240,
				easing: "cubic-bezier(0.23, 1, 0.32, 1)",
			});
		}
		last.current = { order, tops };
	});
}
