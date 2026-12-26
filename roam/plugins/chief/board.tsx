// The board, a pane beside a chat: four columns that work flows through, from the queue to resolved, side by side or as
// tabs by the pane's own width, and a drawer over them that a card, a new ticket or what the project's Chiefs know
// opens in.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	CloseIcon,
	type Command,
	ErrorLine,
	useAction,
	useCommand,
	useCommandKeys,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type SessionPartProps,
	type SideCommandsProps,
	type SidePartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
	createContext,
	type DragEvent,
	type MouseEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import styles from "./chief.module.css";
import type { ChiefTask } from "./contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { Decisions, Documents, HoldLine, Memories, pickByNumber, TaskBody, UndoAct, UndoBar } from "./overview.tsx";
import {
	BoardPane,
	chiefsOn,
	groupOf,
	groupsOf,
	type HeldBoard,
	nextAutoPullId,
	offerBoard,
	openBoard,
	queueOwner,
	standingOf,
	undoOf,
	useChiefBoard,
	useHeaderBoard,
	useLastDone,
	useModelName,
	useTicketDraft,
} from "./page-state.ts";
import {
	Act,
	BranchChip,
	Brief,
	besideRow,
	HeaderButton,
	Main,
	NoBoard,
	NoTasks,
	OpenThread,
	Pick,
	PrioritySign,
	passesFocus,
	Sign,
	STATE_WORDS,
	StateSign,
	TaskTime,
	Toggle,
	usePriorityName,
	useTaskLine,
} from "./parts.tsx";
import { chiefPlugin } from "./plugin.ts";
import { autoPulls, blockerOf } from "./queue.ts";
import {
	AddTickets,
	MoveActs,
	type SaveTicket,
	StandingSign,
	StartNow,
	TicketEditor,
	useMoveTicket,
	useStandingWords,
	useTicketExit,
} from "./ticket.tsx";

export const OpenChiefBoard: Command = {
	id: chiefPlugin.id("open-board"),
	title: messages.message("openBoard"),
	icon: ChiefIcon,
};
export const AddToQueue: Command = {
	id: chiefPlugin.id("add-to-queue"),
	title: messages.message("addToQueue"),
	icon: ChiefIcon,
	keys: ["n"],
};

const COLUMNS = ["queued", "working", "yours", "resolved"] as const;
type Column = (typeof COLUMNS)[number];
const TITLES = {
	queued: "queued",
	working: "stateWorking",
	yours: "needsYouAndReady",
	resolved: "stateResolved",
} as const satisfies Readonly<Record<Column, string>>;

const SHELVES = [
	["memory", "memory"],
	["decision", "decisions"],
	["document", "docs"],
] as const;
type ShelfName = (typeof SHELVES)[number][0];

type Shown =
	| { readonly kind: "task"; readonly task: string }
	| { readonly kind: "new" }
	| { readonly kind: "shelf"; readonly shelf: ShelfName };

type Dragged = { readonly task: ChiefTask; readonly over?: { readonly column: Column; readonly at: number } };

type BoardState = {
	readonly held: HeldBoard;
	readonly shown: Shown | undefined;
	readonly show: (shown: Shown | undefined) => void;
	readonly dragged: Dragged | undefined;
	readonly setDragged: (dragged: Dragged | undefined) => void;
	/** What the focus goes back to once the drawer closes. */
	readonly opener: RefObject<HTMLElement | null>;
	/** More than one Chief has work here, so each card says whose it is. */
	readonly named: boolean;
};
const Board = createContext<BoardState | undefined>(undefined);
const useBoard = () => useContext(Board)!;

/** Of the settled threads, how many show before the rest is asked for. */
const SETTLED = 20;
const UNDO_FOR_MS = 10 * 60_000;

function KanbanBoard({
	held,
	workspace,
	session,
}: {
	readonly held: HeldBoard;
	/** The project whose board it is. */
	readonly workspace: WorkspaceId;
	/** The session beside it. */
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	const { board } = held.data;
	const [asked, setAsked] = useState<Shown>();
	const [dragged, setDragged] = useState<Dragged>();
	const [column, setColumn] = useState<Column>("queued");
	const root = useRef<HTMLDivElement>(null);
	// A ticket deleted elsewhere takes its drawer with it.
	const shown = asked?.kind === "task" && board.tasks[asked.task] === undefined ? undefined : asked;
	const opener = useRef<HTMLElement | null>(null);
	const [saveTicket, leave] = useTicketExit<Shown | undefined>(setAsked);
	const show = (next: Shown | undefined) => {
		if (shown === undefined) opener.current = document.activeElement as HTMLElement | null;
		void leave(next);
	};
	const covered = shown !== undefined && shown.kind !== "new";
	const owner = held.can.use === undefined ? undefined : queueOwner(board, session);
	const { queued, working, needs, ready, resolved } = groupsOf(board);
	const tasks: Readonly<Record<Column, readonly ChiefTask[]>> = {
		queued,
		working,
		yours: [...needs, ...ready],
		resolved,
	};
	const named = new Set([...queued, ...working, ...needs, ...ready].map(({ ownerChief }) => ownerChief)).size > 1;
	useMotion(root, COLUMNS.map((each) => tasks[each].map(({ id }) => id).join()).join("|"));
	useCommand(AddToQueue, owner === undefined ? undefined : () => show({ kind: "new" }));
	useEffect(() => {
		if (shown === undefined) return;
		const close = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			// A menu or a question over the drawer closes itself.
			if (event.target !== document.body && !root.current?.contains(event.target as Node)) return;
			void leave(undefined);
		};
		document.addEventListener("keydown", close);
		return () => document.removeEventListener("keydown", close);
	}, [shown, leave]);
	const isEmpty = Object.keys(board.tasks).length === 0 && owner === undefined;
	return (
		<Board value={{ held, shown, show, dragged, setDragged, opener, named }}>
			<div className={styles.board} data-chief-board="" ref={root}>
				<Head canAdd={owner !== undefined} inert={covered} />
				{(Object.keys(board.chiefs) as SessionId[]).map((chief) => (
					<HoldLine held={held} key={chief} session={chief} />
				))}
				{isEmpty ? (
					<div className={styles.boardEmpty} data-chief-empty="">
						<p className={styles.strong}>{t("noTasks")}</p>
						<p className={styles.quiet}>{t("noChief")}</p>
					</div>
				) : (
					<>
						<nav aria-label={t("columns")} className={styles.tabs} inert={covered}>
							{COLUMNS.map((each) => (
								<button
									aria-pressed={each === column}
									data-chief-head={each === column ? "" : undefined}
									data-chief-tab={each}
									key={each}
									onClick={() => setColumn(each)}
									type="button"
								>
									{t(each === "yours" ? "stateNeedsYou" : TITLES[each])}
									<span
										className={styles.fact}
										data-warm={each === "yours" && needs.length > 0 ? "" : undefined}
									>
										{tasks[each].length}
									</span>
								</button>
							))}
						</nav>
						<div className={styles.columns} inert={covered}>
							<Queued canAdd={owner !== undefined} current={column === "queued"} tasks={queued} />
							<Working current={column === "working"} tasks={working} />
							<Yours current={column === "yours"} tasks={tasks.yours} />
							<Resolved current={column === "resolved"} tasks={resolved} />
						</div>
					</>
				)}
				<UndoBar held={held} />
				<Drawer owner={owner} saveTicket={saveTicket} workspace={workspace} />
			</div>
		</Board>
	);
}

function Head({ canAdd, inert }: { readonly canAdd: boolean; readonly inert: boolean }) {
	const { t } = useMessages(messages);
	const { held, shown, show } = useBoard();
	const action = useAction(held);
	const keys = useCommandKeys(AddToQueue);
	const { board } = held.data;
	const { use } = held.can;
	const on = autoPulls(board);
	const nextId = nextAutoPullId(board);
	const next = nextId === undefined ? undefined : board.tasks[nextId]?.title;
	const proposed = board.memories.filter(({ status }) => status === "proposed").length;
	const counts: Readonly<Record<ShelfName, number>> = {
		memory: board.memories.length,
		decision: board.decisions.filter(({ supersededBy }) => supersededBy === undefined).length,
		document: board.docs.length,
	};
	return (
		<header className={styles.boardHead} inert={inert}>
			<Toggle
				data-chief-auto-pull=""
				label={t("autoPull")}
				on={on}
				onChange={
					use === undefined ? undefined : (to) => void action.overlap((ctx) => use.setAutoPull({ on: to }, ctx))
				}
				title={t("autoPullDoes")}
			>
				<span>{t("autoPull")}</span>
			</Toggle>
			<span className={styles.next} data-chief-next="">
				{next === undefined ? null : t("autoPullNext", next)}
			</span>
			<ErrorLine text={action.error} />
			<span className={styles.shelfButtons}>
				{SHELVES.map(([shelf, title]) => {
					const asks = shelf === "memory" && proposed > 0;
					const count = asks ? t("proposed", proposed) : String(counts[shelf]);
					return (
						<button
							aria-expanded={shown?.kind === "shelf" && shown.shelf === shelf}
							aria-label={`${t(title)}, ${count}`}
							data-chief-shelf-open={shelf}
							key={shelf}
							onClick={() => show({ kind: "shelf", shelf })}
							title={t(title)}
							type="button"
						>
							<Sign name={shelf} />
							<span className={styles.wide}>{t(title)}</span>
							<span className={styles.fact} data-warm={asks ? "" : undefined}>
								{asks ? (
									<>
										<span className={styles.wide}>{count}</span>
										<span className={styles.slim}>{proposed}</span>
									</>
								) : (
									count
								)}
							</span>
						</button>
					);
				})}
			</span>
			{canAdd ? (
				<span title={keys === null ? t("addToQueue") : `${t("addToQueue")} (${keys})`}>
					<Main
						aria-label={t("addToQueue")}
						data-chief-add-ticket=""
						onClick={() => show({ kind: "new" })}
						pending={false}
					>
						<span className={styles.addWords}>
							<AddIcon />
							<span>{t("addToQueue")}</span>
						</span>
					</Main>
				</span>
			) : null}
		</header>
	);
}

/** Where a dragged card may be let go, and what that does: move it in the queue, start it, or accept it. */
function useDrop(column: Column) {
	const { held, dragged, setDragged } = useBoard();
	const { queue, move, error } = useMoveTicket(held);
	const [, setDone] = useLastDone();
	const action = useAction(held);
	const { use } = held.can;
	const task = dragged?.task;
	const { draft } = useTicketDraft(task?.id ?? "");
	const takes =
		task !== undefined &&
		use !== undefined &&
		((task.workState === "queued" &&
			(column === "queued" ||
				(column === "working" && draft === undefined && blockerOf(held.data.board, task) === undefined))) ||
			(task.workState === "ready" && column === "resolved"));
	const over = dragged?.over?.column === column ? dragged.over.at : undefined;
	return {
		over: takes && column === "queued" ? over : undefined,
		error: action.error ?? error,
		data: {
			"data-takes": takes && column !== "queued" ? "" : undefined,
			"data-over": takes && column !== "queued" && over !== undefined ? "" : undefined,
			onDragOver: (event: DragEvent<HTMLElement>) => {
				if (!takes) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "move";
				const cards = [...event.currentTarget.querySelectorAll("[data-chief-card]")];
				const below = cards.findIndex((card) => {
					const { top, height } = card.getBoundingClientRect();
					return event.clientY < top + height / 2;
				});
				const at = below === -1 ? cards.length : below;
				if (over !== at) setDragged({ task, over: { column, at } });
			},
			onDragLeave: (event: DragEvent<HTMLElement>) => {
				if (task !== undefined && !event.currentTarget.contains(event.relatedTarget as Node | null))
					setDragged({ task });
			},
			onDrop: (event: DragEvent<HTMLElement>) => {
				if (!takes) return;
				event.preventDefault();
				setDragged(undefined);
				const taskId = task.id;
				if (column === "queued") {
					const from = queue.indexOf(taskId);
					const to = over === undefined ? from : over > from ? over - 1 : over;
					if (to !== from) void move?.(taskId, to);
				} else
					void action.overlap(async (ctx) => {
						if (column === "working") return use.startQueued({ taskId, expectedRevision: task.updatedAt }, ctx);
						await use.accept({ taskId }, ctx);
						setDone({ task: taskId, at: Date.now() });
					});
			},
		},
	};
}

function ColumnFrame({
	name,
	count,
	current,
	act,
	empty,
	drop,
	children,
}: {
	readonly name: Column;
	readonly count: number;
	readonly current: boolean;
	readonly act?: ReactNode;
	readonly empty: string;
	readonly drop?: ReturnType<typeof useDrop>;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	return (
		<section
			aria-label={t(TITLES[name])}
			className={styles.column}
			data-chief-column={name}
			data-current={current ? "" : undefined}
			{...drop?.data}
		>
			<header>
				<h3 data-chief-head="" tabIndex={-1}>
					{t(TITLES[name])}
				</h3>
				<span className={styles.fact}>{count}</span>
				{act}
			</header>
			<ErrorLine text={drop?.error} />
			<div className={styles.cards}>
				{children}
				{count === 0 ? <p className={styles.fact}>{empty}</p> : null}
			</div>
		</section>
	);
}

const CARD = "[data-chief-card]";
const passFocus = passesFocus(CARD);

/** What a card has whichever column it is in: it opens the drawer, from anywhere but its own buttons, and may be dragged. */
function Card({
	task,
	drags = false,
	children,
	...data
}: {
	readonly task: ChiefTask;
	readonly drags?: boolean;
	readonly children: ReactNode;
} & { readonly [data: `data-${string}`]: string | undefined }) {
	const { shown, show, held, dragged, setDragged, opener } = useBoard();
	const leaves = useCallback(
		(card: HTMLElement | null) => {
			if (card === null) return undefined;
			const pass = passFocus(card);
			return () => {
				if (card.contains(opener.current)) opener.current = besideRow(card, CARD) ?? null;
				pass?.();
			};
		},
		[opener],
	);
	const open = (event: MouseEvent<HTMLElement>) => {
		const pressed = (event.target as Element).closest("button");
		if (pressed === null || pressed.hasAttribute("data-chief-card-open")) show({ kind: "task", task: task.id });
	};
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: its name is the button that opens it with a key.
		<article
			className={styles.kanbanCard}
			data-chief-card={task.id}
			data-chief-state={task.workState}
			data-dragged={dragged?.task.id === task.id ? "" : undefined}
			data-open={shown?.kind === "task" && shown.task === task.id ? "" : undefined}
			draggable={drags && held.can.use !== undefined}
			onClick={open}
			onDragEnd={() => setDragged(undefined)}
			onDragStart={(event) => {
				event.dataTransfer.effectAllowed = "move";
				event.dataTransfer.setData("text/plain", task.title);
				setDragged({ task });
			}}
			ref={leaves}
			{...data}
		>
			{children}
		</article>
	);
}

const Name = ({ task }: { readonly task: ChiefTask }) => (
	<button className={styles.cardName} data-chief-card-open="" type="button">
		{task.title}
	</button>
);

function Owner({ task }: { readonly task: ChiefTask }) {
	const { t } = useMessages(messages);
	return useBoard().named ? (
		<p className={styles.owner} data-chief-owner="">
			<ChiefIcon />
			<span>{t("ownedBy", task.ownerChiefName ?? t("unnamedChief"))}</span>
		</p>
	) : null;
}

type ColumnProps = { readonly tasks: readonly ChiefTask[]; readonly current: boolean };

function Queued({ tasks, current, canAdd }: ColumnProps & { readonly canAdd: boolean }) {
	const { t } = useMessages(messages);
	const { show } = useBoard();
	const drop = useDrop("queued");
	return (
		<ColumnFrame
			act={
				canAdd ? (
					<button
						aria-label={t("addToQueue")}
						className={styles.iconButton}
						data-chief-add-quick=""
						onClick={() => show({ kind: "new" })}
						title={t("addToQueue")}
						type="button"
					>
						<AddIcon />
					</button>
				) : null
			}
			count={tasks.length}
			current={current}
			drop={drop}
			empty={t("queueEmpty")}
			name="queued"
		>
			{tasks.map((task, at) => (
				<QueuedCard
					key={task.id}
					mark={
						drop.over === at
							? "before"
							: drop.over === tasks.length && at === tasks.length - 1
								? "after"
								: undefined
					}
					task={task}
				/>
			))}
		</ColumnFrame>
	);
}

function QueuedCard({ task, mark }: { readonly task: ChiefTask; readonly mark: "before" | "after" | undefined }) {
	const { t } = useMessages(messages);
	const words = useStandingWords();
	const priorityName = usePriorityName();
	const { held } = useBoard();
	const standing = standingOf(held.data.board, task);
	const isNext = standing.kind === "line" && standing.place === 1;
	const priority = task.priority ?? "normal";
	const worktree = task.useWorktree !== false;
	return (
		<Card data-chief-standing={isNext ? "next" : standing.kind} data-drop={mark} drags task={task}>
			<div className={styles.cardTop}>
				<StandingSign standing={standing} />
				<span className={styles.fact} data-chief-badge="">
					{isNext ? `${words(standing)} · ${t("autoPull")}` : words(standing)}
				</span>
				<MoveActs held={held} task={task} />
			</div>
			<Name task={task} />
			{standing.kind === "blocked" ? (
				<p className={styles.waits} data-chief-waits="" title={standing.by}>
					{t("waitsOn", standing.by)}
				</p>
			) : null}
			<Owner task={task} />
			<div className={styles.cardBottom}>
				<span className={styles.traits}>
					<span title={`${t("priority")}: ${priorityName(priority)}`}>
						<PrioritySign priority={priority} />
						{priority === "normal" ? null : priorityName(priority)}
					</span>
					<span title={t(worktree ? "worktree" : "noWorktree")}>
						{worktree ? <Sign name="branch" /> : t("noWorktree")}
					</span>
					{task.orchestrate ? (
						<span title={t("orchestrateOn")}>
							<Sign name="orchestrate" />
						</span>
					) : null}
				</span>
				<StartNow held={held} task={task} />
			</div>
		</Card>
	);
}

function Working({ tasks, current }: ColumnProps) {
	const { t } = useMessages(messages);
	const line = useTaskLine();
	return (
		<ColumnFrame
			count={tasks.length}
			current={current}
			drop={useDrop("working")}
			empty={t("nothingAtWork")}
			name="working"
		>
			{tasks.map((task) => (
				<Card key={task.id} task={task}>
					<div className={styles.cardTop}>
						<StateSign task={task} />
						<span className={styles.fact} data-chief-activity="">
							{line(task)}
						</span>
						<TaskTime task={task} />
					</div>
					<Name task={task} />
					<Owner task={task} />
					{task.branch === null ? null : <BranchChip branch={task.branch} />}
				</Card>
			))}
		</ColumnFrame>
	);
}

const ASKS = {
	needs_you: ["stateNeedsYou", "decide"],
	failed: ["stateFailed", "look"],
	ready: ["stateReady", "review"],
} as const;

function Yours({ tasks, current }: ColumnProps) {
	const { t } = useMessages(messages);
	const line = useTaskLine();
	const { show } = useBoard();
	return (
		<ColumnFrame count={tasks.length} current={current} empty={t("nothingForYou")} name="yours">
			{tasks.map((task) => {
				const [state, act] = ASKS[task.workState as keyof typeof ASKS];
				return (
					<Card drags={task.workState === "ready"} key={task.id} task={task}>
						<div className={styles.cardTop}>
							<StateSign task={task} />
							<span className={styles.fact} data-warm={task.workState === "ready" ? undefined : ""}>
								{t(state)}
							</span>
							<TaskTime task={task} />
						</div>
						<Name task={task} />
						<Owner task={task} />
						<div className={styles.cardBottom}>
							<span className={styles.asks}>{line(task)}</span>
							<Act data-chief-act={act} look="line" onClick={() => show({ kind: "task", task: task.id })}>
								{t(act)}
							</Act>
						</div>
					</Card>
				);
			})}
		</ColumnFrame>
	);
}

function Resolved({ tasks, current }: ColumnProps) {
	const { t } = useMessages(messages);
	const line = useTaskLine();
	const { held } = useBoard();
	const [all, setAll] = useState(false);
	const isRecent = ({ acceptedAt }: ChiefTask) => acceptedAt !== null && Date.now() - acceptedAt < UNDO_FOR_MS;
	return (
		<ColumnFrame
			count={tasks.length}
			current={current}
			drop={useDrop("resolved")}
			empty={t("nothingResolved")}
			name="resolved"
		>
			{(all ? tasks : tasks.slice(0, SETTLED)).map((task) => (
				<Card key={task.id} task={task}>
					<StateSign task={task} />
					<Name task={task} />
					<p className={styles.fact}>{line(task)}</p>
					{undoOf(task) === "accept" && isRecent(task) ? <UndoAct held={held} look="line" task={task} /> : null}
				</Card>
			))}
			{tasks.length <= SETTLED ? null : (
				<Act data-chief-more="" expanded={all} onClick={() => setAll(!all)}>
					{all ? t("showLess") : t("showMore", tasks.length - SETTLED)}
				</Act>
			)}
		</ColumnFrame>
	);
}

/** It stays in the page until it has slid out, and then the focus goes back to what opened it. */
function Drawer({
	saveTicket,
	workspace,
	owner,
}: {
	readonly workspace: WorkspaceId;
	readonly owner: SessionId | undefined;
	readonly saveTicket: RefObject<SaveTicket | null>;
}) {
	const { t } = useMessages(messages);
	const { held, shown, show, opener } = useBoard();
	const [drawn, setDrawn] = useState<Shown>();
	const drawer = useRef<HTMLElement>(null);
	if (shown !== undefined && drawn !== shown) setDrawn(shown);
	const isOpen = shown !== undefined;
	useEffect(() => {
		if (!isOpen) return;
		// A new ticket's title takes the focus itself.
		if (!drawer.current?.contains(document.activeElement)) drawer.current?.focus({ preventScroll: true });
		return () => opener.current?.focus({ preventScroll: true });
	}, [isOpen, opener]);
	const close = () => show(undefined);
	const content = shown ?? drawn;
	const task = content?.kind === "task" ? held.data.board.tasks[content.task] : undefined;
	return (
		<>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: the drawer's button and Escape close it with a key. */}
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
			<div
				className={styles.shade}
				data-chief-shade=""
				data-open={isOpen && shown.kind !== "new" ? "" : undefined}
				onClick={close}
			/>
			<aside
				aria-label={t("details")}
				className={styles.drawer}
				data-chief-drawer={content?.kind}
				data-open={isOpen ? "" : undefined}
				inert={!isOpen}
				onKeyDown={pickByNumber}
				onTransitionEnd={(event) => {
					if (event.target === event.currentTarget && !isOpen) setDrawn(undefined);
				}}
				ref={drawer}
				tabIndex={-1}
			>
				{content === undefined ? null : (
					<>
						<header className={styles.drawerHead}>
							{task === undefined ? (
								<h2>{t(content.kind === "new" ? "addToQueue" : "whatChiefKnows")}</h2>
							) : (
								<TaskHead task={task} />
							)}
							<button
								aria-label={t("close")}
								className={styles.iconButton}
								data-chief-drawer-close=""
								onClick={close}
								type="button"
							>
								<CloseIcon />
							</button>
						</header>
						<div className={styles.drawerBody} key={content.kind === "task" ? content.task : content.kind}>
							{content.kind === "new" ? (
								owner === undefined ? null : (
									<NewTickets owner={owner} />
								)
							) : content.kind === "shelf" ? (
								<Knowledge shelf={content.shelf} workspace={workspace} />
							) : task === undefined ? null : task.workState === "queued" ? (
								<>
									<Owner task={task} />
									<TicketEditor held={held} saveRef={saveTicket} task={task} />
									<Reassign task={task} />
								</>
							) : (
								<Thread onDone={close} task={task} workspace={workspace} />
							)}
						</div>
					</>
				)}
			</aside>
		</>
	);
}

function TaskHead({ task }: { readonly task: ChiefTask }) {
	const { t } = useMessages(messages);
	const words = useStandingWords();
	const { held } = useBoard();
	if (task.workState === "queued") {
		const standing = standingOf(held.data.board, task);
		return (
			<>
				<StandingSign standing={standing} />
				<h2>{words(standing)}</h2>
			</>
		);
	}
	return (
		<>
			<StateSign task={task} />
			<h2 data-warm={groupOf(task) === "needs" ? "" : undefined}>{t(STATE_WORDS[task.workState])}</h2>
			<TaskTime task={task} />
		</>
	);
}

/** A task that has a thread: what it asks, shows or does, and what it was told. */
function Thread({
	task,
	workspace,
	onDone,
}: {
	readonly task: ChiefTask;
	readonly workspace: WorkspaceId;
	readonly onDone: () => void;
}) {
	const { t } = useMessages(messages);
	const { held } = useBoard();
	const modelName = useModelName(workspace, "new");
	const group = groupOf(task);
	const waiting = Object.values(held.data.board.tasks)
		.filter(({ workState, dependsOn }) => workState === "queued" && dependsOn === task.id)
		.map(({ title }) => title);
	const isSettled = group === "resolved";
	// A thread at work, or one that failed, has its brief above its activity.
	const hasBrief = group === "working" || task.workState === "failed";
	return (
		<>
			<h3 className={styles.drawerTitle}>{task.title}</h3>
			<Owner task={task} />
			<div className={styles.traits}>
				{task.branch === null ? null : <BranchChip branch={task.branch} />}
				{task.model === null ? null : <span>{modelName(task.model)}</span>}
				{task.attempts.length > 1 ? <span>{t("attempts", task.attempts.length)}</span> : null}
				{task.pulledFromQueue === true ? <span>{t("pulledFromQueue")}</span> : null}
			</div>
			<div className={styles.said}>
				<TaskBody held={held} onDone={onDone} place="card" task={task} />
				{isSettled ? (
					<div className={styles.acts}>
						<OpenThread look="line" task={task} />
					</div>
				) : null}
			</div>
			{waiting.length === 0 || isSettled ? null : (
				<p className={styles.fact} data-chief-frees="">
					{t("waitOnThis", waiting.join(", "))}
				</p>
			)}
			{isSettled ? null : <Reassign task={task} />}
			{hasBrief ? null : <Brief task={task} />}
		</>
	);
}

/** Gives a task to another Chief that is on. */
function Reassign({ task }: { readonly task: ChiefTask }) {
	const { t } = useMessages(messages);
	const { held } = useBoard();
	const action = useAction(held);
	const { use } = held.can;
	const others = chiefsOn(held.data.board).filter(
		(session) => session !== task.ownerChief && session !== task.childSession,
	);
	if (use === undefined || others.length === 0) return null;
	return (
		<div className={styles.acts}>
			<Pick
				choices={others.map((id) => ({ id, name: <SessionName session={id} /> }))}
				framed
				label={t("claimFor")}
				name="claim"
				onChoose={(session) =>
					void action.run((ctx) => use.claim({ taskId: task.id, session: session as SessionId }, ctx))
				}
			>
				<span>{t("claimFor")}</span>
			</Pick>
			<ErrorLine text={action.error} />
		</div>
	);
}

const INFO = ["info"] as const;
function SessionName({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const workspace = useWorkspace(session, INFO);
	return (workspace.kind === "ready" ? workspace.held.data.info.name : "") || t("unnamedChief");
}

function NewTickets({ owner }: { readonly owner: SessionId }) {
	const { t } = useMessages(messages);
	const words = useStandingWords();
	const { held, show } = useBoard();
	const { board } = held.data;
	const [added, setAdded] = useState<readonly string[]>([]);
	const queued = added.flatMap((id) => (board.tasks[id]?.workState === "queued" ? [board.tasks[id]] : []));
	return (
		<>
			<AddTickets
				held={held}
				onAdded={(taskIds) => setAdded((before) => [...taskIds.toReversed(), ...before])}
				owner={owner}
			>
				<span className={styles.fact}>{t("staysOpen")}</span>
			</AddTickets>
			{queued.length === 0 ? null : (
				<div className={styles.justAdded}>
					{queued.map((task) => {
						const standing = standingOf(board, task);
						return (
							<button
								className={styles.agent}
								data-chief-added={task.id}
								key={task.id}
								onClick={() => show({ kind: "task", task: task.id })}
								type="button"
							>
								<StandingSign standing={standing} />
								<span>{task.title}</span>
								<span />
								<span className={styles.fact}>{words(standing)}</span>
							</button>
						);
					})}
				</div>
			)}
		</>
	);
}

function Knowledge({ shelf, workspace }: { readonly shelf: ShelfName; readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const { held, show } = useBoard();
	return (
		<>
			<div
				aria-label={t("whatChiefKnows")}
				className={styles.switch}
				data-at={SHELVES.findIndex(([name]) => name === shelf)}
				role="radiogroup"
			>
				{SHELVES.map(([name, title]) => (
					// biome-ignore lint/a11y/useSemanticElements: a segment is drawn as a button, as Pi Roam's own are.
					<button
						aria-checked={name === shelf}
						data-chief-head={name === shelf ? "" : undefined}
						data-chief-shelf-tab={name}
						key={name}
						onClick={() => show({ kind: "shelf", shelf: name })}
						role="radio"
						type="button"
					>
						{t(title)}
					</button>
				))}
			</div>
			<div className={styles.knowledge} data-chief-shelf={shelf} key={shelf}>
				{shelf === "memory" ? (
					<Memories held={held} />
				) : shelf === "decision" ? (
					<Decisions held={held} />
				) : (
					<Documents held={held} workspace={workspace} />
				)}
			</div>
		</>
	);
}

const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

/** A card slides to its new place in its column, and rises into another one. `order` names the cards of each column. */
function useMotion(root: RefObject<HTMLElement | null>, order: string) {
	const last = useRef<{ readonly order: string; readonly places: ReadonlyMap<string, readonly [Element, number]> }>(
		undefined,
	);
	useLayoutEffect(() => {
		const before = last.current;
		const places = new Map<string, readonly [Element, number]>();
		const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
		for (const card of root.current?.querySelectorAll<HTMLElement>("[data-chief-card]") ?? []) {
			const column = card.offsetParent;
			if (column === null) continue;
			const id = card.dataset.chiefCard!;
			places.set(id, [column, card.offsetTop]);
			if (before === undefined || before.order === order || calm) continue;
			const from = before.places.get(id);
			if (from?.[0] === column) {
				const by = from[1] - card.offsetTop;
				if (by !== 0)
					card.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
						duration: 240,
						easing: EASE,
					});
			} else
				card.animate(
					[
						{ opacity: 0, transform: "translateY(6px)" },
						{ opacity: 1, transform: "none" },
					],
					{
						duration: 220,
						easing: EASE,
					},
				);
		}
		last.current = { order, places };
	});
}

export function BoardSide({ session }: SidePartProps<undefined>) {
	const hold = useChiefBoard(session);
	return hold.kind === "ready" && hold.project !== undefined ? (
		<KanbanBoard held={hold.held} session={session} workspace={hold.project} />
	) : (
		<div className={styles.board} data-chief-board="">
			{hold.kind === "ready" ? <NoTasks session={session} /> : <NoBoard hold={hold} />}
		</div>
	);
}

/** Mounted in a session's area, which is what can open the pane. */
export function BoardCommands({ session, open }: SideCommandsProps<undefined>) {
	useCommand(OpenChiefBoard, () => open());
	const latest = useRef(open);
	latest.current = open;
	useEffect(() => offerBoard(session, () => latest.current()), [session]);
	return null;
}

/** The session header's button, once Chief was used in the project. */
export function BoardButton({ session }: SessionPartProps) {
	const { t } = useMessages(messages);
	const board = useHeaderBoard(session);
	const side = useSessionSide();
	if (board === undefined) return null;
	const queued = groupsOf(board).queued.length;
	return (
		<HeaderButton
			count={queued > 0 ? <span className={`${styles.fact} ${styles.headerWords}`}>{queued}</span> : null}
			data-chief-board-button=""
			label={queued > 0 ? t("boardWith", queued) : t("board")}
			onClick={() => (side === undefined ? openBoard(session) : side.open(BoardPane))}
			sign={<Sign name="board" />}
			words={t("board")}
		/>
	);
}

export function BoardHint({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const board = useHeaderBoard(session);
	const queued = board === undefined ? 0 : groupsOf(board).queued.length;
	return queued > 0 ? t("countQueued", queued) : null;
}
