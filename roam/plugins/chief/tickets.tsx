// The project's tickets beside the conversation: what waits for the person, what is at work, what is next and what
// shipped.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ConfirmPopover,
	ErrorLine,
	SearchField,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	Activity,
	type DragEvent,
	type HTMLAttributes,
	type KeyboardEvent,
	type ReactNode,
	type Ref,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { MODE_WORDS, orchestrateMessages } from "../orchestrate/contract.web.ts";
import { ProjectTickets } from "../tickets/views.tsx";
import styles from "./chief.module.css";
import { hasDetails, type Outage, type PageTicket, type Ticket, type TicketQuestion } from "./contract.ts";
import { comesFirst } from "./design-rules.ts";
import { SearchResults, useSearchQuery } from "./history.tsx";
import { messages } from "./messages.ts";
import {
	cantStart,
	type Group,
	groupOf,
	groupsOf,
	type HeldChief,
	outageShown,
	type Standing,
	standingOf,
	useLastAnswered,
} from "./page-state.ts";
import {
	Act,
	Fold,
	isStopped,
	Pop,
	passesFocus,
	Sign,
	SLOT_WORDS,
	StandingSign,
	StateSign,
	TicketTime,
	useConditionWords,
	useStandingWords,
	useTicketLine,
} from "./parts.tsx";
import { namedModel } from "./rules.ts";
import { isBlocked } from "./standing.ts";
import {
	Ask,
	Reported,
	type SaveTicket,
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
	readonly shown: boolean;
	readonly workspace: WorkspaceId;
	readonly held: HeldChief;
	readonly setup: Setup;
	readonly opened: string;
	readonly setOpened: (id: string) => void;
	/** Goes to a ticket's card in the conversation; `false` where none is in sight. */
	readonly toCard: (id: string) => boolean;
};

export function Tickets({ shown, held, workspace, setup, opened, setOpened, toCard }: ListProps) {
	const { t } = useMessages(messages);
	const [all, setAll] = useState(false);
	const [search, setSearch] = useSearchQuery(workspace);
	const query = search.trim();
	const [saveRef, leave] = useTicketExit(setOpened);
	const { overview, lead } = held.data;
	const history = useWatch(shown ? held.can.read?.closed : undefined);
	const board = history ? { ...overview, tasks: { ...history, ...overview.tasks } } : overview;
	const loading = shown && history === undefined && Object.keys(overview.tasks).length < overview.ticketCount;
	const { needs, asks, ready, working, queued, closed } = groupsOf(board, lead);
	const root = useRef<HTMLDivElement>(null);
	useMotion(
		root,
		Object.values(board.tasks)
			.map((ticket) => `${ticket.id}${ticket.workState}${hasDetails(ticket) ? ticket.queueOrder : ""}`)
			.join(),
	);
	const { row, zone, error } = useDrag(held, queued);
	const forYou = [
		...needs.map((ticket) => [ticket, "needs"] as const),
		...asks.map((ticket) => [ticket, "asks"] as const),
		...ready.map((ticket) => [ticket, "ready"] as const),
	];
	const toggle = (id: string) => void leave(opened === id ? "" : id);
	const how = useHow(setup);
	const rowOf = (ticket: Ticket, group: Group, onPress = () => toggle(ticket.id)) => (
		<Row
			group={group}
			outage={outageShown(board, ticket, group)}
			how={how(ticket, group)}
			key={ticket.id}
			marks={group === "queued" ? row(ticket) : undefined}
			onPress={onPress}
			open={opened === ticket.id}
			standing={group === "queued" ? standingOf(board, ticket, setup.rules?.start ?? "self") : undefined}
			ticket={ticket}
		>
			{isAnswered(ticket, group) ? (
				<Answer held={held} ticket={ticket} />
			) : (
				<Todo
					group={group}
					held={held}
					saveRef={opened === ticket.id ? saveRef : null}
					setup={setup}
					ticket={ticket}
				/>
			)}
		</Row>
	);
	// Keep the tracker drawer and its drafts once opened, but do not fetch it behind the phone conversation.
	const [visited, setVisited] = useState(false);
	if (shown && !loading && !visited) setVisited(true);
	const projectTickets = visited && (
		<Activity mode={shown && !loading ? "visible" : "hidden"}>
			<ProjectTickets workspace={workspace} shown={board.tasks} query={query}>
				{!lead.used && <p className={styles.empty}>{t("ticketsAppear")}</p>}
			</ProjectTickets>
		</Activity>
	);
	if (!lead.used) return <div className={styles.tickets}>{projectTickets}</div>;
	const field = (
		<SearchField
			autoFocus={false}
			clearLabel={t("clearSearch")}
			data={{ "data-chief-search-field": "" }}
			onChange={setSearch}
			placeholder={t("searchHint")}
			value={search}
		/>
	);
	if (query !== "")
		return (
			<div className={styles.tickets} ref={root}>
				{field}
				<SearchResults
					tasks={loading ? undefined : board.tasks}
					held={held}
					query={query}
					rowOf={(ticket) => {
						const group = groupOf(ticket, lead);
						return !hasDetails(ticket) || group === "closed" ? (
							<Receipt held={held} ticket={ticket} />
						) : (
							rowOf(ticket, group)
						);
					}}
					workspace={workspace}
				/>
				{projectTickets}
			</div>
		);
	return (
		<div className={styles.tickets} ref={root}>
			{field}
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
			{projectTickets}
			{loading ? (
				<output>{t("loading")}</output>
			) : closed.length === 0 ? null : (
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

/** Whether a ticket waits for words or a yes, which needs nothing beside the board. */
export const isAnswered = (ticket: Ticket, group: Group) => ticket.workState === "needs_you" || group === "ready";

type OpenTicket = { readonly held: HeldChief; readonly ticket: Ticket };

/** The inside of a row whose ticket `isAnswered`. */
export const Answer = (props: OpenTicket) => (
	<>
		<UnsavedTicket ticket={props.ticket} />
		<Ask bare {...props} />
	</>
);

/** The inside of any other row. */
export const Todo = ({
	group,
	saveRef,
	...props
}: OpenTicket & {
	readonly group: Group;
	readonly setup: Setup;
	readonly saveRef: Ref<SaveTicket | null>;
}) =>
	group === "queued" ? (
		<TicketEditor saveRef={saveRef} {...props} />
	) : (
		<>
			<UnsavedTicket ticket={props.ticket} />
			<Work {...props} />
		</>
	);

/** Which model does a ticket, in which mode, and whether its design comes first, where that is not what most have. */
function useHow({ rules, models }: Setup): (ticket: Ticket, group: Group) => string {
	const { t } = useMessages(messages);
	const { t: tOrchestrate } = useMessages(orchestrateMessages);
	return (ticket, group) => {
		if (group !== "queued" && group !== "working") return "";
		const model = rules === undefined ? ticket.model : (namedModel(ticket, rules) ?? null);
		// Its thread's own model stays on the ticket, also where that is only its slot's.
		const common = rules?.models[ticket.slot];
		const named = model !== null && (model.model !== common?.model || model.provider !== common.provider);
		return [
			named ? models.nameOf(model) : ticket.slot === "lead" ? "" : t(SLOT_WORDS[ticket.slot][0]),
			ticket.deploy === undefined ? "" : t("deployment", ticket.deploy),
			ticket.mode === "solo" ? "" : tOrchestrate(MODE_WORDS[ticket.mode][0]),
			comesFirst(ticket, rules?.designRules) ? t("designFirst") : "",
		]
			.filter(Boolean)
			.join(", ");
	};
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

/** A ticket in a list. */
export function Row({
	ticket,
	group,
	standing,
	outage,
	how = "",
	open,
	current = false,
	onPress,
	marks,
	sign,
	end,
	beside,
	children,
}: {
	readonly ticket: Ticket;
	readonly group: Group;
	/** A queued ticket's. */
	readonly standing: Standing | undefined;
	/** Its machine is out. */
	readonly outage: Outage | undefined;
	readonly how?: string;
	readonly open: boolean;
	/** Whether the page shows its thread. */
	readonly current?: boolean;
	readonly onPress: (row: HTMLElement) => void;
	/** What else its element has. */
	readonly marks?: HTMLAttributes<HTMLElement> | undefined;
	/** In place of the sign and the time that every list shows. */
	readonly sign?: ReactNode;
	readonly end?: ReactNode;
	/** A control beside the title. */
	readonly beside?: ReactNode;
	/** What unfolds; none where a press leads elsewhere. */
	readonly children?: ReactNode;
}) {
	const line = useTicketLine();
	const standingWords = useStandingWords();
	const conditionWords = useConditionWords();
	const { condition } = ticket;
	// Its place in the line says nothing where a usage limit holds the line up.
	const limited = condition?.kind === "waiting" && condition.on === "provider" ? condition : undefined;
	const calls = isStopped(ticket, group);
	const unfolds = children !== undefined;
	return (
		<article
			className={styles.ticket}
			data-calls={calls ? "" : undefined}
			data-chief-standing={standing?.kind}
			data-chief-state={ticket.workState}
			data-chief-ticket={ticket.id}
			data-open={open ? "" : undefined}
			ref={passRowFocus}
			{...marks}
		>
			<button
				aria-current={current ? "page" : undefined}
				aria-expanded={unfolds ? open : undefined}
				className={styles.ticketMain}
				data-chief-unfold=""
				onClick={(event) => onPress(event.currentTarget)}
				type="button"
			>
				{sign ??
					(standing === undefined ? (
						<StateSign group={group} outage={outage} ticket={ticket} />
					) : (
						<StandingSign standing={standing} />
					))}
				<strong>{ticket.title}</strong>
				{end ?? (standing === undefined ? <TicketTime group={group} ticket={ticket} /> : <span />)}
				{open && ((group === "needs" && ticket.workState === "needs_you") || isBlocked(ticket)) ? null : (
					<span className={styles.ticketFact} data-warm={calls ? "" : undefined}>
						{standing === undefined
							? line(ticket, group, outage)
							: limited === undefined
								? standingWords(standing)
								: conditionWords(limited)}
						{how === "" ? null : ` · ${how}`}
					</span>
				)}
			</button>
			{beside}
			{unfolds ? (
				<Fold open={open}>
					<div className={styles.body}>{children}</div>
				</Fold>
			) : null}
		</article>
	);
}

/** A closed ticket: what came of it on its line, and its receipt behind it. */
export function Receipt({ ticket, held }: { readonly ticket: PageTicket; readonly held: HeldChief }) {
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
	readonly ticket: PageTicket;
	readonly held: HeldChief;
	readonly className: string | undefined;
	readonly children: ReactNode;
}) {
	return (
		<Pop className={className} label={ticket.title} name="receipt" trigger={children}>
			<ReceiptDetails key={`${ticket.id}/${ticket.updatedAt}`} row={ticket} held={held} />
		</Pop>
	);
}

function ReceiptDetails({ row, held }: { row: PageTicket; held: HeldChief }) {
	const { id } = row;
	const { t } = useMessages(messages);
	const { overlap } = useAction(held);
	const { use, read } = held.can;
	const [result, setResult] = useState<{ ticket: Ticket } | { error: string }>();
	useEffect(() => {
		if (!read || result) return;
		let current = true;
		void overlap((ctx) => read.receipt({ taskId: id }, ctx)).then((answer) => {
			if (current)
				setResult(
					answer.kind === "done" ? { ticket: answer.value } : { error: "error" in answer ? answer.error : "" },
				);
		});
		return () => {
			current = false;
		};
	}, [read, id, overlap, result]);
	if (!read) return <ErrorLine text={t("receiptFailed")} />;
	if (!result) return <output>{t("loading")}</output>;
	if ("error" in result)
		return (
			<>
				<ErrorLine text={result.error || t("receiptFailed")} />
				<Act onClick={() => setResult(undefined)}>{t("searchAgain")}</Act>
			</>
		);
	const { ticket } = result;
	const { approval, review, resolvedReason } = ticket;
	const shipped = ticket.updatedAt > row.updatedAt ? ticket.shipped : row.shipped;
	const takenBack = shipped?.how === "merge" ? shipped.takenBack : undefined;
	return (
		<div className={styles.receipt} data-selectable="">
			<h3>{ticket.title}</h3>
			{resolvedReason === undefined || resolvedReason === ticket.latestReport?.outcome ? null : (
				<p>{resolvedReason}</p>
			)}
			<Reported held={held} inPopup ticket={ticket} />
			{shipped?.how === "merge" ? (
				<>
					<p className={styles.quiet}>
						{t("mergedTo", shipped.base)} <code title={shipped.commit}>{shipped.commit.slice(0, 7)}</code>
					</p>
					{shipped.worktree === undefined || shipped.worktree.state === "leaving" ? null : (
						<p className={styles.quiet} data-chief-worktree={shipped.worktree.state}>
							{shipped.worktree.state === "kept"
								? t("worktreeKept", shipped.worktree.why)
								: t("worktreeRemoved")}
						</p>
					)}
				</>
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
				{use === undefined || shipped === undefined || shipped.how === "pull" || takenBack !== undefined ? null : (
					<ConfirmPopover
						act={t("takeBack")}
						data={{ "data-chief-take-back-confirm": "" }}
						onConfirm={async (ctx) => {
							setResult({ ticket: await use.takeBack({ taskId: ticket.id }, ctx) });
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
	);
}

/** What was just answered, and its way back while its thread has not gone on for long. */
export function UndoBar({ held }: { readonly held: HeldChief }) {
	const { t } = useMessages(messages);
	const [answered, setAnswered] = useLastAnswered();
	const action = useAction(held);
	const { use } = held.can;
	useEffect(() => {
		if (answered === undefined) return;
		const timer = setTimeout(() => setAnswered((now) => (now === answered ? undefined : now)), UNDO_MS);
		return () => clearTimeout(timer);
	}, [answered, setAnswered]);
	const isIt = ({ answer }: TicketQuestion) => answer !== undefined && answer.decisionId === answered;
	const ticket = Object.values(held.data.overview.tasks)
		.filter(hasDetails)
		.find(({ questions }) => questions.some(isIt));
	const question = ticket?.questions.find(isIt);
	if (ticket === undefined || question?.answer === undefined || use === undefined) return null;
	const { id: questionId, answer } = question;
	return (
		<output className={styles.undo} data-chief-undo-bar="">
			<span>
				{ticket.title} · {t("answered", answer.choice || (answer.customText ?? ""))}
			</span>
			<Act
				data-chief-undo={ticket.id}
				disabled={action.pending}
				onClick={async () => {
					const result = await action.run((ctx) =>
						use.undoDecision({ taskId: ticket.id, questionId, decisionId: answer.decisionId }, ctx),
					);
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
		return ticket !== undefined && !cantStart(standingOf(held.data.overview, ticket, "self"));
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
