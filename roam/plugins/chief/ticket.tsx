// A task that waits in the queue, which the board and the overview call a ticket: where it stands, what it can be
// changed to, and how a new one is written.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	ConfirmPopover,
	ErrorLine,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ClipboardEvent, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import styles from "./chief.module.css";
import type { ChiefBoardData, ChiefTask, QueueOptions, TaskPriority } from "./contract.ts";
import { messages } from "./messages.ts";
import { type HeldBoard, type Standing, standingOf } from "./page-state.ts";
import { Act, Brief, type Choice, Main, Pick, PrioritySign, Sign, Toggle, usePriorityName } from "./parts.tsx";
import { autoPulls, queuedIn, wouldCycle } from "./queue.ts";

export function useStandingWords(): (standing: Standing) => string {
	const { t } = useMessages(messages);
	return (standing) => {
		switch (standing.kind) {
			case "line":
				return standing.place === 1 ? t("upNext") : t("placeInLine", standing.place);
			case "blocked":
				return t("blocked");
			case "held":
				return t("ticketOnHold");
			case "manual":
				return t("manualStart");
		}
	};
}

const STANDING_SIGN = { line: "queued", blocked: "link", held: "paused", manual: "queued" } as const;
export const StandingSign = ({ standing }: { readonly standing: Standing }) => (
	<Sign name={STANDING_SIGN[standing.kind]} />
);

type TicketProps = { readonly task: ChiefTask; readonly held: HeldBoard };

export function StartNow({
	task,
	held,
	solid = false,
	before,
}: TicketProps & { readonly solid?: boolean; readonly before?: () => Promise<unknown> }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { use } = held.can;
	if (use === undefined) return null;
	const isBlocked = standingOf(held.data.board, task).kind === "blocked";
	const onClick = () =>
		void action.run(async (ctx) => {
			await before?.();
			await use.startQueued({ taskId: task.id }, ctx);
		});
	return (
		<>
			{solid ? (
				<Main data-chief-start={task.id} disabled={isBlocked} onClick={onClick} pending={action.pending}>
					{t("startNow")}
				</Main>
			) : isBlocked ? null : (
				<Act data-chief-start={task.id} disabled={action.pending} look="line" onClick={onClick}>
					{t("startNow")}
				</Act>
			)}
			<ErrorLine text={action.error} />
		</>
	);
}

/** Moves a ticket one place, or to where `to` says, among all that wait. */
export function useMoveTicket(held: HeldBoard) {
	const action = useAction(held);
	const { use } = held.can;
	const queue = queuedIn(held.data.board).map(({ id }) => id);
	return {
		queue,
		error: action.error,
		move:
			use === undefined
				? undefined
				: (id: string, to: number) => {
						const others = queue.filter((each) => each !== id);
						const taskIds = others.toSpliced(to, 0, id);
						return action.overlap((ctx) => use.reorderQueue({ taskIds }, ctx));
					},
	};
}

export function MoveActs({ task, held }: TicketProps) {
	const { t } = useMessages(messages);
	const { queue, move } = useMoveTicket(held);
	const at = queue.indexOf(task.id);
	if (move === undefined) return null;
	/** A card that moves in the page loses the focus. */
	const step = (by: -1 | 1) => async (event: MouseEvent<HTMLButtonElement>) => {
		const button = event.currentTarget;
		await move(task.id, at + by);
		requestAnimationFrame(() => button.focus({ preventScroll: true }));
	};
	return (
		<span className={styles.moves}>
			<button
				aria-label={t("moveUp")}
				className={styles.iconButton}
				data-chief-up=""
				disabled={at <= 0}
				onClick={step(-1)}
				title={t("moveUp")}
				type="button"
			>
				<ArrowUpwardIcon />
			</button>
			<button
				aria-label={t("moveDown")}
				className={styles.iconButton}
				data-chief-down=""
				disabled={at === queue.length - 1}
				onClick={step(1)}
				title={t("moveDown")}
				type="button"
			>
				<ArrowDownwardIcon />
			</button>
		</span>
	);
}

const PRIORITIES = ["high", "normal", "low"] as const satisfies readonly TaskPriority[];

function PickPriority({
	value,
	onChange,
	framed,
}: {
	readonly value: TaskPriority;
	readonly onChange: (priority: TaskPriority) => void;
	readonly framed?: boolean;
}) {
	const { t } = useMessages(messages);
	const nameOf = usePriorityName();
	return (
		<Pick
			choices={PRIORITIES.map((id) => ({ id, name: nameOf(id), sign: <PrioritySign priority={id} /> }))}
			chosen={value}
			label={`${t("priority")}: ${nameOf(value)}`}
			name="priority"
			onChoose={(id) => onChange(id as TaskPriority)}
			{...(framed === undefined ? {} : { framed })}
		>
			<PrioritySign priority={value} />
			<span>{nameOf(value)}</span>
		</Pick>
	);
}

/** `task`: the ticket that waits, which can't wait on itself; none for a new one. */
function PickDependency({
	board,
	task,
	value,
	onChange,
	framed = false,
}: {
	readonly board: ChiefBoardData;
	readonly task?: ChiefTask;
	readonly value: string | undefined;
	readonly onChange: (dependsOn: string | null) => void;
	readonly framed?: boolean;
}) {
	const { t } = useMessages(messages);
	const open = Object.values(board.tasks).filter(
		({ id, workState }) =>
			id === value ||
			(workState !== "resolved" &&
				workState !== "cancelled" &&
				(task === undefined || !wouldCycle(board, task.id, id))),
	);
	const choices: readonly Choice[] = [
		{ id: "", name: t("none") },
		...open.map(({ id, title }) => ({ id, name: title })),
	];
	const chosen = value === undefined ? undefined : board.tasks[value]?.title;
	return (
		<Pick
			choices={choices}
			chosen={value ?? ""}
			framed={framed}
			label={`${t("dependsOn")}: ${chosen ?? t("none")}`}
			name="depends-on"
			onChoose={(id) => onChange(id === "" ? null : id)}
		>
			{framed ? (
				<>
					<Sign name="link" />
					<span>{chosen === undefined ? t("dependsOn") : t("waitsOn", chosen)}</span>
				</>
			) : (
				<span>{chosen ?? t("none")}</span>
			)}
		</Pick>
	);
}

function HowItStarts({ held, onChange }: { readonly held: boolean; readonly onChange: (hold: boolean) => void }) {
	const { t } = useMessages(messages);
	return (
		<span aria-label={t("howItStarts")} className={styles.halves} data-at={held ? 1 : 0} role="radiogroup">
			{([false, true] as const).map((hold) => (
				// biome-ignore lint/a11y/useSemanticElements: a segment is drawn as a button, as Pi Roam's own are.
				<button
					aria-checked={held === hold}
					data-chief-hold-queue={hold ? "hold" : "auto"}
					key={String(hold)}
					onClick={() => onChange(hold)}
					role="radio"
					type="button"
				>
					{t(hold ? "hold" : "autoPull")}
				</button>
			))}
		</span>
	);
}

/** Text that is changed where it stands, and saved once it is left. */
function Written({
	name,
	label,
	value,
	onSave,
	className,
	lines = 1,
}: {
	readonly name: string;
	readonly label: string;
	readonly value: string;
	readonly onSave: (text: string) => Promise<unknown>;
	readonly className: string | undefined;
	readonly lines?: number;
}) {
	const [draft, setDraft] = useState<string>();
	return (
		<textarea
			aria-label={label}
			className={className}
			data-chief-edit={name}
			onBlur={async () => {
				if (draft === undefined) return;
				if (draft.trim() !== value) await onSave(draft.trim());
				setDraft(undefined);
			}}
			onChange={(event) => setDraft(lines === 1 ? event.target.value.replace(/\n/g, " ") : event.target.value)}
			onKeyDown={(event) => {
				if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
				if (lines > 1 && !(event.metaKey || event.ctrlKey)) return;
				event.preventDefault();
				event.currentTarget.blur();
			}}
			placeholder={label}
			rows={lines}
			value={draft ?? value}
		/>
	);
}

function Setting({
	title,
	does,
	children,
}: {
	readonly title: string;
	readonly does?: string;
	readonly children: ReactNode;
}) {
	return (
		<div>
			<span>
				{title}
				{does === undefined ? null : <small>{does}</small>}
			</span>
			{children}
		</div>
	);
}

/** Everything a ticket can be changed to while it waits. */
export function TicketEditor({ task, held, onDone }: TicketProps & { readonly onDone: () => void }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const saved = useRef<Promise<unknown>>(undefined);
	const { board } = held.data;
	const { use } = held.can;
	const standing = standingOf(board, task);
	const worktree = task.useWorktree !== false;
	const holds = task.holdQueue === true;
	const unbriefed = task.goal === task.title;
	if (use === undefined)
		return (
			<>
				<p className={styles.strong}>{task.title}</p>
				<Brief task={task} />
			</>
		);
	const change = (options: Omit<QueueOptions, "taskId">) => {
		saved.current = action.overlap((ctx) => use.setQueueOptions({ taskId: task.id, ...options }, ctx));
		return saved.current;
	};
	return (
		<>
			<Written
				className={styles.titleField}
				label={t("title")}
				name="title"
				onSave={async (title) => {
					if (title !== "") await change({ title, ...(unbriefed ? { goal: title } : {}) });
				}}
				value={task.title}
			/>
			<Written
				className={styles.area}
				label={t("goalHint")}
				lines={3}
				name="goal"
				onSave={(goal) => change({ goal: goal || task.title })}
				value={unbriefed ? "" : task.goal}
			/>
			<Brief goal={false} task={task} />
			<div className={styles.settings}>
				<Setting title={t("priority")}>
					<PickPriority onChange={(priority) => void change({ priority })} value={task.priority ?? "normal"} />
				</Setting>
				<Setting title={t("dependsOn")}>
					<PickDependency
						board={board}
						onChange={(dependsOn) => void change({ dependsOn })}
						task={task}
						value={task.dependsOn}
					/>
				</Setting>
				<Setting does={t(worktree ? "worktreeOwn" : "worktreeNone")} title={t("worktree")}>
					<Toggle
						data-chief-worktree=""
						label={t("worktree")}
						on={worktree}
						onChange={(useWorktree) => void change({ useWorktree })}
					/>
				</Setting>
				<Setting does={t(task.orchestrate ? "orchestrateOwn" : "orchestrateNone")} title={t("modeOrchestrate")}>
					<Toggle
						data-chief-orchestrate=""
						label={t("modeOrchestrate")}
						on={task.orchestrate}
						onChange={(orchestrate) => void change({ orchestrate })}
					/>
				</Setting>
				<Setting
					does={
						holds
							? t("startsByHand")
							: !autoPulls(board)
								? t("autoPullOff")
								: standing.kind === "blocked"
									? t("startsAfter", standing.by)
									: t("startsInTurn")
					}
					title={t("howItStarts")}
				>
					<HowItStarts held={holds} onChange={(holdQueue) => void change({ holdQueue })} />
				</Setting>
			</div>
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				<StartNow before={async () => saved.current} held={held} solid task={task} />
				<ConfirmPopover
					act={t("deleteTicket")}
					data={{ "data-chief-delete-confirm": "" }}
					onConfirm={async (ctx) => {
						await use.deleteQueued({ taskId: task.id }, ctx);
						onDone();
					}}
					text={task.title}
					title={t("deleteTicket")}
					trigger={
						<button className={styles.act} data-chief-delete-ticket="" data-look="plain" type="button">
							{t("delete")}
						</button>
					}
				/>
				<MoveActs held={held} task={task} />
			</div>
		</>
	);
}

type NewTicket = {
	readonly title: string;
	readonly goal: string;
	readonly priority: TaskPriority;
	readonly dependsOn?: string;
	readonly useWorktree: boolean;
	/** Left out: as the worktree is, as for a launch. */
	readonly orchestrate?: boolean;
	readonly holdQueue: boolean;
};
const NEW: NewTicket = { title: "", goal: "", priority: "normal", useWorktree: true, holdQueue: false };

const lineTitles = (text: string) =>
	text
		.split(/\r?\n/)
		.map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
		.filter(Boolean);

/** Writes tickets, one after another. A list pasted as the title makes one of each line. */
export function AddTickets({
	held,
	owner,
	onAdded,
	children,
}: {
	readonly held: HeldBoard;
	/** The Chief they go to. */
	readonly owner: SessionId;
	readonly onAdded?: (taskIds: readonly string[]) => void;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const [ticket, setTicket] = useState(NEW);
	const [added, setAdded] = useState(0);
	const action = useAction(held);
	const title = useRef<HTMLInputElement>(null);
	useEffect(() => title.current?.focus({ preventScroll: true }), []);
	const { use } = held.can;
	const { dependsOn, orchestrate = ticket.useWorktree } = ticket;
	const change = (fields: Partial<NewTicket>) => setTicket((now) => ({ ...now, ...fields }));
	const add = async (titles: readonly string[], goal: string) => {
		if (titles.length === 0 || use === undefined) return;
		const { priority, useWorktree, holdQueue } = ticket;
		const waits = dependsOn === undefined || held.data.board.tasks[dependsOn] === undefined ? {} : { dependsOn };
		const tasks = titles.map((each) => ({
			title: each,
			goal: goal || each,
			priority,
			useWorktree,
			orchestrate,
			holdQueue,
			...waits,
		}));
		const result = await action.run((ctx) => use.queue({ ownerChief: owner, tasks }, ctx));
		if (result.kind !== "done") return;
		setTicket(({ dependsOn: _before, ...kept }) => ({ ...kept, title: "", goal: "" }));
		setAdded(titles.length);
		onAdded?.(result.value.map(({ id }) => id));
		title.current?.focus({ preventScroll: true });
	};
	const submit = () => void add([ticket.title.trim()].filter(Boolean), ticket.goal.trim());
	const paste = (event: ClipboardEvent) => {
		const titles = lineTitles(event.clipboardData.getData("text"));
		if (titles.length < 2) return;
		event.preventDefault();
		void add(titles, "");
	};
	return (
		<form
			className={styles.newTicket}
			data-chief-new=""
			onSubmit={(event) => {
				event.preventDefault();
				submit();
			}}
		>
			<input
				aria-label={t("title")}
				autoComplete="off"
				className={styles.newTitle}
				data-chief-new-title=""
				onChange={(event) => change({ title: event.target.value })}
				onPaste={paste}
				placeholder={t("pasteListHint")}
				ref={title}
				value={ticket.title}
			/>
			<textarea
				aria-label={t("brief")}
				className={styles.area}
				data-chief-new-goal=""
				onChange={(event) => change({ goal: event.target.value })}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
					event.preventDefault();
					submit();
				}}
				placeholder={t("briefHint")}
				rows={2}
				value={ticket.goal}
			/>
			<div className={styles.chips}>
				<PickPriority framed onChange={(priority) => change({ priority })} value={ticket.priority} />
				<PickDependency
					board={held.data.board}
					framed
					onChange={(next) =>
						setTicket(({ dependsOn: _before, ...kept }) => (next === null ? kept : { ...kept, dependsOn: next }))
					}
					value={dependsOn}
				/>
				<button
					aria-pressed={ticket.useWorktree}
					className={styles.press}
					data-chief-new-worktree=""
					onClick={() => change({ useWorktree: !ticket.useWorktree })}
					type="button"
				>
					<Sign name="branch" />
					{t("worktree")}
				</button>
				<button
					aria-pressed={orchestrate}
					className={styles.press}
					data-chief-new-orchestrate=""
					onClick={() => change({ orchestrate: !orchestrate })}
					type="button"
				>
					<Sign name="orchestrate" />
					{t("modeOrchestrate")}
				</button>
				<HowItStarts held={ticket.holdQueue} onChange={(holdQueue) => change({ holdQueue })} />
			</div>
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				<Main data-chief-new-add="" disabled={ticket.title.trim() === ""} onClick={submit} pending={action.pending}>
					{t("addToQueue")}
				</Main>
				{children}
				<output className={styles.fact}>{added === 0 ? null : t("added", added)}</output>
			</div>
		</form>
	);
}
