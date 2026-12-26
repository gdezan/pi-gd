// A task that waits in the queue, which the board and the overview call a ticket: where it stands, what it can be
// changed to, and how a new one is written.
import { SegmentedControl } from "@earendil-works/elanor-react";
import { invalid, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	ConfirmPopover,
	ErrorLine,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ClipboardEvent,
	type MouseEvent,
	type ReactNode,
	type Ref,
	useCallback,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
} from "react";
import styles from "./chief.module.css";
import type { ChiefBoardData, ChiefTask, TaskPriority } from "./contract.ts";
import { messages } from "./messages.ts";
import { type HeldBoard, type Standing, standingOf, type TicketChanges, useTicketDraft } from "./page-state.ts";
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
	failed = false,
	before,
}: TicketProps & { readonly solid?: boolean; readonly failed?: boolean; readonly before?: SaveTicket }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { draft } = useTicketDraft(task.id);
	const { use } = held.can;
	if (before === undefined && draft !== undefined) return <span className={styles.fact}>{t("unsaved")}</span>;
	if (use === undefined) return null;
	const isBlocked = standingOf(held.data.board, task).kind === "blocked";
	const onClick = () =>
		void action.run(async (ctx) => {
			const saved = before === undefined ? task : await before();
			if (saved !== undefined) await use.startQueued({ taskId: task.id, expectedRevision: saved.updatedAt }, ctx);
		});
	return (
		<>
			{solid ? (
				<Main data-chief-start={task.id} disabled={isBlocked || failed} onClick={onClick} pending={action.pending}>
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
		<SegmentedControl.Root<"auto" | "hold">
			aria-label={t("howItStarts")}
			className={styles.segments}
			density="compact"
			onValueChange={([next]) => {
				if (next !== undefined) onChange(next === "hold");
			}}
			value={[held ? "hold" : "auto"]}
		>
			<SegmentedControl.Item data-chief-hold-queue="auto" value="auto">
				{t("autoPull")}
			</SegmentedControl.Item>
			<SegmentedControl.Item data-chief-hold-queue="hold" value="hold">
				{t("hold")}
			</SegmentedControl.Item>
		</SegmentedControl.Root>
	);
}

/** Text that is changed where it stands, and saved once it is left. */
function Written({
	name,
	label,
	value,
	onChange,
	onSave,
	className,
	lines = 1,
}: {
	readonly name: string;
	readonly label: string;
	readonly value: string;
	readonly onChange: (text: string) => void;
	readonly onSave: SaveTicket;
	readonly className: string | undefined;
	readonly lines?: number;
}) {
	return (
		<textarea
			aria-label={label}
			className={className}
			data-chief-edit={name}
			onBlur={() => void onSave()}
			onChange={(event) => onChange(lines === 1 ? event.target.value.replace(/\n/g, " ") : event.target.value)}
			onKeyDown={(event) => {
				if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
				if (lines > 1 && !(event.metaKey || event.ctrlKey)) return;
				event.preventDefault();
				event.currentTarget.blur();
			}}
			placeholder={label}
			rows={lines}
			value={value}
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

export type SaveTicket = () => Promise<ChiefTask | undefined>;

/** Do not hide a ticket with unsaved changes, whether in a drawer or in the worklist. */
export function useTicketExit<T>(set: (next: T) => void) {
	const save = useRef<SaveTicket>(null);
	const leave = useCallback(
		async (next: T) => {
			if (save.current === null || (await save.current()) !== undefined) set(next);
		},
		[set],
	);
	return [save, leave] as const;
}

/** What was not saved while the ticket could be changed, to copy or to tell its thread. */
export function UnsavedTicket({
	task,
	why = "unsavedStarted",
}: {
	readonly task: ChiefTask;
	readonly why?: "unsavedStarted" | "unsavedNoAccess";
}) {
	const { t } = useMessages(messages);
	const { draft, setDraft } = useTicketDraft(task.id);
	if (draft === undefined) return null;
	const { title, goal } = draft.changes;
	return (
		<div className={styles.unsaved} data-chief-unsaved="">
			<ErrorLine text={t(why)} />
			{[title, goal].map((text, at) => (text ? <p key={at === 0 ? "title" : "goal"}>{text}</p> : null))}
			<div className={styles.acts}>
				<Act data-chief-discard="" onClick={() => setDraft(undefined)}>
					{t("discardChanges")}
				</Act>
			</div>
		</div>
	);
}

const NO_TITLE = { message: messages.message("errorTicketTitle") };

/** Everything a ticket can be changed to while it waits. */
export function TicketEditor({ task, held, saveRef }: TicketProps & { readonly saveRef?: Ref<SaveTicket | null> }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { draft, setDraft, read } = useTicketDraft(task.id);
	const queued = useRef<TicketChanges>(undefined);
	const saving = useRef<ReturnType<SaveTicket>>(undefined);
	const fields = draft?.changes ?? {};
	const failed = draft?.failed;
	const { board } = held.data;
	const { use } = held.can;
	const standing = standingOf(board, task);
	const worktree = fields.useWorktree ?? task.useWorktree !== false;
	const holds = fields.holdQueue ?? task.holdQueue === true;
	const orchestrate = fields.orchestrate ?? task.orchestrate;
	const edit = (patch: TicketChanges) =>
		setDraft((now = { base: task, changes: {} }) => ({ ...now, changes: { ...now.changes, ...patch } }));
	const save: SaveTicket = async () => {
		const now = read();
		if (now === undefined) return task;
		if (now.failed !== undefined || use === undefined) return undefined;
		queued.current = now.changes;
		// Each write follows the one before it, never a revision from elsewhere. Typing alone queues none.
		saving.current ??= action
			.overlap(async (ctx) => {
				let { base } = now;
				while (queued.current !== undefined) {
					const changes = queued.current;
					queued.current = undefined;
					const patch = { ...changes };
					if (patch.title !== undefined) {
						patch.title = patch.title.trim();
						if (patch.title === "") throw invalid("args", "chief: a ticket needs a title", NO_TITLE);
						if (base.title === base.goal) patch.goal ??= patch.title;
					}
					if (patch.goal !== undefined) patch.goal = patch.goal.trim() || patch.title || base.title;
					base = await use.setQueueOptions({ ...patch, taskId: task.id, expectedRevision: base.updatedAt }, ctx);
					const saved = base;
					// Leaving the field and pressing Start ask for the same save.
					if (queued.current === changes) queued.current = undefined;
					setDraft((latest) => (latest?.changes === changes ? undefined : latest && { ...latest, base: saved }));
				}
				return read() === undefined ? base : undefined;
			})
			.then((result) => {
				saving.current = undefined;
				if (result.kind === "done") return result.value;
				queued.current = undefined;
				setDraft((latest) => latest && { ...latest, failed: result.error });
				return undefined;
			});
		return saving.current;
	};
	// Who can no longer save may still leave: the draft stays.
	useImperativeHandle<SaveTicket | null, SaveTicket | null>(saveRef, () => (use === undefined ? null : save));
	if (use === undefined)
		return (
			<>
				<UnsavedTicket task={task} why="unsavedNoAccess" />
				<p className={styles.strong}>{task.title}</p>
				<Brief task={task} />
			</>
		);
	const change = (options: TicketChanges) => {
		edit(options);
		void save();
	};
	return (
		<>
			<Written
				className={styles.titleField}
				label={t("title")}
				name="title"
				onChange={(title) => edit({ title })}
				onSave={save}
				value={fields.title ?? task.title}
			/>
			<Written
				className={styles.area}
				label={t("goalHint")}
				lines={3}
				name="goal"
				onChange={(goal) => edit({ goal })}
				onSave={save}
				value={fields.goal ?? (task.goal === task.title ? "" : task.goal)}
			/>
			<Brief goal={false} task={task} />
			<div className={styles.settings}>
				<Setting title={t("priority")}>
					<PickPriority
						onChange={(priority) => change({ priority })}
						value={fields.priority ?? task.priority ?? "normal"}
					/>
				</Setting>
				<Setting title={t("dependsOn")}>
					<PickDependency
						board={board}
						onChange={(dependsOn) => change({ dependsOn })}
						task={task}
						value={fields.dependsOn === null ? undefined : (fields.dependsOn ?? task.dependsOn)}
					/>
				</Setting>
				<Setting does={t(worktree ? "worktreeOwn" : "worktreeNone")} title={t("worktree")}>
					<Toggle
						data-chief-worktree=""
						label={t("worktree")}
						on={worktree}
						onChange={(useWorktree) => change({ useWorktree })}
					/>
				</Setting>
				<Setting does={t(orchestrate ? "orchestrateOwn" : "orchestrateNone")} title={t("modeOrchestrate")}>
					<Toggle
						data-chief-orchestrate=""
						label={t("modeOrchestrate")}
						on={orchestrate}
						onChange={(orchestrate) => change({ orchestrate })}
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
					<HowItStarts held={holds} onChange={(holdQueue) => change({ holdQueue })} />
				</Setting>
			</div>
			<ErrorLine text={failed} />
			{failed === undefined ? null : (
				<>
					<p className={styles.fact}>{t("savedTicket", task.title, task.goal)}</p>
					<div className={styles.acts}>
						<Act
							data-chief-retry=""
							look="line"
							onClick={() => {
								setDraft((latest) => latest && { base: task, changes: latest.changes });
								void save();
							}}
						>
							{t("save")}
						</Act>
						<Act data-chief-discard="" onClick={() => setDraft(undefined)}>
							{t("discardChanges")}
						</Act>
					</div>
				</>
			)}
			<div className={styles.acts}>
				<StartNow before={save} failed={failed !== undefined} held={held} solid task={task} />
				<ConfirmPopover
					act={t("deleteTicket")}
					data={{ "data-chief-delete-confirm": "" }}
					onConfirm={async (ctx) => {
						await use.deleteQueued({ taskId: task.id }, ctx);
						setDraft(undefined);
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
		// What is typed in the brief meanwhile keeps the focus.
		const at = document.activeElement;
		const goesOn = at instanceof HTMLTextAreaElement && at.value !== ticket.goal;
		setTicket((now) => {
			const { dependsOn: waiting, ...kept } = now;
			return {
				...kept,
				...(waiting === undefined || waiting === dependsOn ? {} : { dependsOn: waiting }),
				title: now.title === ticket.title ? "" : now.title,
				goal: now.goal === ticket.goal ? "" : now.goal,
			};
		});
		setAdded(titles.length);
		onAdded?.(result.value.map(({ id }) => id));
		if (!goesOn) title.current?.focus({ preventScroll: true });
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
