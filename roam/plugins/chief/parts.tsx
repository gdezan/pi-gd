// What Chief's parts of the page are drawn with: a thread's signs, facts and words, and the buttons.
import { Button, Stack } from "@earendil-works/elanor-react";
import { formatTime, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	ErrorLine,
	KeyboardArrowDownIcon,
	Menu,
	NotAvailable,
	plugin,
	RowNote,
	useLinks,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { PausedSession, UsageRecoverySnapshot } from "../provider-usage/contract.web.ts";
import styles from "./chief.module.css";
import type { ChiefTask, TaskPriority } from "./contract.ts";
import { messages } from "./messages.ts";
import { attemptOf, groupOf, useOutsideProject, useSeconds } from "./page-state.ts";

// Named here, not imported from provider-usage's web code: Chief works with provider-usage uninstalled, and the slot
// then keeps its empty first value.
const UsageRecoverySlot = plugin("gdezan.provider-usage").pageSlot<UsageRecoverySnapshot>("recovery-state", {
	initial: { autoResumeDefault: true, armed: {}, cooldowns: {}, bySession: {} },
});

/** Each session's armed usage-limit wait, as provider-usage publishes it; empty while it isn't installed. */
export function usePausedSessions(): Readonly<Record<string, PausedSession>> {
	return usePageSlot(UsageRecoverySlot)[0].bySession;
}

/** The active non-blocked wait of a working task whose last turn failed, if any. */
export function pausedOf(
	task: ChiefTask,
	bySession: Readonly<Record<string, PausedSession>>,
): PausedSession | undefined {
	if (task.workState !== "working" || task.execution !== "failed" || task.childSession === null) return undefined;
	const paused = bySession[task.childSession];
	return paused !== undefined && !paused.blocked ? paused : undefined;
}

function resetClock(at: number, locale: string | undefined, longWait: boolean): string {
	const date = new Date(at);
	const time = date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
	if (!longWait && date.toDateString() === new Date().toDateString()) return time;
	return `${date.toLocaleDateString(locale, { weekday: "short" })} ${time}`;
}

const SIGNS = {
	needs: (
		<>
			<circle cx="9" cy="9" r="7" strokeDasharray="3 2.5" />
			<path d="M7.2 7.2a1.9 1.9 0 1 1 2.6 1.9c-.5.2-.8.6-.8 1.1" />
			<path d="M9 12.4v.01" strokeWidth="1.7" />
		</>
	),
	failed: (
		<>
			<circle cx="9" cy="9" r="7" />
			<path d="M9 5.6v4" />
			<path d="M9 12.3v.01" strokeWidth="1.7" />
		</>
	),
	ready: (
		<>
			<circle cx="9" cy="9" r="7" />
			<path d="m6.2 9.2 1.9 1.9 3.7-4" />
		</>
	),
	working: (
		<>
			<circle cx="9" cy="9" opacity=".28" r="7" />
			<path className={styles.spin} d="M9 2a7 7 0 0 1 7 7" />
		</>
	),
	delegated: (
		<>
			<circle cx="9" cy="9" opacity=".45" r="7" />
			<g className={styles.beat} fill="currentColor" stroke="none">
				<circle cx="6.8" cy="9" r="1.4" />
				<circle cx="11.2" cy="9" r="1.4" />
			</g>
		</>
	),
	queued: (
		<>
			<circle cx="9" cy="9" opacity=".45" r="7" />
			<path d="M9 5.4V9l2.2 1.5" />
		</>
	),
	paused: (
		<>
			<circle cx="9" cy="9" r="7" strokeDasharray="1.5 2.6" />
			<path d="M7.4 6.9v4.2M10.6 6.9v4.2" />
		</>
	),
	waiting: (
		<>
			<circle cx="9" cy="9" r="7" />
			<path d="M9 5.4V9l2.2 1.5" />
		</>
	),
	resolved: <path d="m4.5 9.4 3 3 6-6.6" />,
	cancelled: <path d="M5 9h8" />,
	branch: (
		<>
			<circle cx="5" cy="4" r="1.8" />
			<circle cx="5" cy="14" r="1.8" />
			<circle cx="13" cy="6" r="1.8" />
			<path d="M5 5.8v6.4M13 7.8c0 2.6-8 1.4-8 4.4" />
		</>
	),
	commit: (
		<>
			<circle cx="9" cy="9" r="2.9" />
			<path d="M1.8 9h4.3M11.9 9h4.3" />
		</>
	),
	test: <path d="M7 2.5h4M7.8 2.5v4.6L3.6 14a1 1 0 0 0 .9 1.5h9a1 1 0 0 0 .9-1.5l-4.2-6.9V2.5M5.8 11h6.4" />,
	memory: (
		<path d="M4 3.2h8.4A1.6 1.6 0 0 1 14 4.8v10H5.4A1.4 1.4 0 0 1 4 13.4zM4 13.4A1.4 1.4 0 0 1 5.4 12H14M7 6.2h4" />
	),
	decision: <path d="m9 2.4 6.6 6.6L9 15.6 2.4 9zM9 6.5v3.2M9 11.8v.01" />,
	document: <path d="M4.5 2.5h6l3 3v10h-9zM10.5 2.5v3h3M6.8 9h4.4M6.8 11.8h4.4" />,
	link: (
		<path d="M7.6 10.4 10.4 7.6M8.2 5.4l1.4-1.4a3 3 0 0 1 4.3 4.3l-1.4 1.4M9.8 12.6 8.4 14a3 3 0 0 1-4.3-4.3l1.4-1.4" />
	),
	orchestrate: (
		<>
			<circle cx="9" cy="4" r="1.8" />
			<circle cx="4" cy="14" r="1.8" />
			<circle cx="14" cy="14" r="1.8" />
			<path d="M9 5.8V9M4 12.2V11a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.2" />
		</>
	),
	pane: (
		<>
			<rect height="11" rx="2" width="13" x="2.5" y="3.5" />
			<path d="M10.5 3.5v11" />
		</>
	),
	board: (
		<>
			<rect height="11" rx="2" width="13" x="2.5" y="3.5" />
			<path d="M6 6.5v5M9 6.5v2.5M12 6.5v3.8" />
		</>
	),
} satisfies Readonly<Record<string, ReactNode>>;

export type SignName = keyof typeof SIGNS;

export function Sign({ name, warm = false }: { readonly name: SignName; readonly warm?: boolean }) {
	return (
		<svg
			aria-hidden="true"
			className={styles.icon}
			data-chief-sign={name}
			data-warm={warm ? "" : undefined}
			viewBox="0 0 18 18"
		>
			{SIGNS[name]}
		</svg>
	);
}

const EXECUTION_SIGN = {
	busy: "working",
	subagents_working: "delegated",
	idle: "paused",
	stopped: "paused",
	archived: "paused",
	failed: "failed",
} as const satisfies Readonly<Record<ChiefTask["execution"], SignName>>;

/** Where a thread stands, as a sign: its own work, its subagents', or what it waits for. */
export function signOf(task: ChiefTask, paused?: PausedSession): SignName {
	if (paused !== undefined) return "waiting";
	switch (task.workState) {
		case "needs_you":
			return "needs";
		case "launching":
			return "queued";
		case "working":
			return EXECUTION_SIGN[task.execution];
		default:
			return task.workState;
	}
}

export const StateSign = ({ task }: { readonly task: ChiefTask }) => {
	const paused = pausedOf(task, usePausedSessions());
	return <Sign name={signOf(task, paused)} warm={paused?.longWait === true || groupOf(task) === "needs"} />;
};

/** What a task's state is called. */
export const STATE_WORDS = {
	queued: "stateQueued",
	launching: "stateLaunching",
	working: "stateWorking",
	needs_you: "stateNeedsYou",
	ready: "stateReady",
	resolved: "stateResolved",
	failed: "stateFailed",
	cancelled: "stateCancelled",
} as const satisfies Readonly<Record<ChiefTask["workState"], string>>;

const twoDigits = (value: number) => String(value).padStart(2, "0");
function Elapsed({ since }: { readonly since: number }) {
	const seconds = Math.max(0, Math.floor((useSeconds() - since) / 1000));
	const minutes = Math.floor(seconds / 60);
	return minutes < 60
		? `${minutes}:${twoDigits(seconds % 60)}`
		: `${Math.floor(minutes / 60)}h ${twoDigits(minutes % 60)}m`;
}

/** How long a thread has worked, or when it last changed. */
export function TaskTime({ task }: { readonly task: ChiefTask }) {
	const { t } = useMessages(messages);
	const isWorking = groupOf(task) === "working";
	const checks = isWorking && task.checkAt != null ? t("checksAt", formatTime(task.checkAt)) : undefined;
	return (
		<span className={styles.time} title={checks}>
			{isWorking ? (
				<Elapsed since={attemptOf(task)?.startedAt ?? task.createdAt} />
			) : (
				<TimeAgo at={task.updatedAt} />
			)}
		</span>
	);
}

/** What a thread does or waits for, in one line. */
export function useTaskLine(): (task: ChiefTask) => string {
	const { t, locale } = useMessages(messages);
	const bySession = usePausedSessions();
	return useCallback(
		(task) => {
			const paused = pausedOf(task, bySession);
			if (paused !== undefined)
				return t(
					paused.longWait ? "waitingLong" : "waitingReset",
					resetClock(paused.resetAt, locale, paused.longWait),
				);
			const report = task.latestReport;
			switch (task.workState) {
				case "needs_you":
					return report?.question ?? report?.outcome ?? t("stateNeedsYou");
				case "failed":
					return report?.outcome ?? t("errorLaunch");
				case "ready": {
					const proof = [
						report?.commits ? t("commits", report.commits) : "",
						report?.testsPassed ? t("testsPassed", report.testsPassed) : "",
					].filter(Boolean);
					return proof.length > 0 ? proof.join(" · ") : (report?.outcome ?? t("stateReady"));
				}
				case "queued":
					return t("stateQueued");
				case "launching":
					return t("stateLaunching");
				case "working":
					switch (task.execution) {
						case "subagents_working":
							return t("executionSubagents", task.subagentCount);
						case "busy":
							return task.activityLine ?? t("executionBusy");
						case "failed":
							return t("executionFailed");
						case "stopped":
							return t("executionStopped");
						case "archived":
							return t("executionArchived");
						default:
							return task.activityLine ?? t("executionIdle");
					}
				case "cancelled":
					return task.resolvedReason ?? t("stateCancelled");
				case "resolved":
					return task.resolvedReason ?? report?.outcome ?? t("accepted");
			}
		},
		[t, locale, bySession],
	);
}

export function BranchChip({ branch }: { readonly branch: string }) {
	return (
		<span className={styles.chip} title={branch}>
			<Sign name="branch" />
			<code>{branch}</code>
		</span>
	);
}

/** What unfolds in place; it stays in the page until it has folded again. */
export function Fold({ open, children }: { readonly open: boolean; readonly children: ReactNode }) {
	const [drawn, setDrawn] = useState(open);
	if (open && !drawn) setDrawn(true);
	return (
		<div
			className={styles.fold}
			data-open={open ? "" : undefined}
			inert={!open}
			onTransitionEnd={(event) => {
				if (event.target === event.currentTarget && !open) setDrawn(false);
			}}
		>
			<div>{drawn ? children : null}</div>
		</div>
	);
}

/** A button of the session's header. */
export function HeaderButton({
	label,
	sign,
	words,
	count,
	...props
}: {
	readonly label: string;
	readonly sign: ReactNode;
	readonly words: string;
	readonly count?: ReactNode;
	readonly onClick: () => void;
} & { readonly [data: `data-${string}`]: string | undefined }) {
	return (
		<button aria-label={label} className={styles.headerButton} title={label} type="button" {...props}>
			{sign}
			<span className={styles.headerWords}>{words}</span>
			{count}
		</button>
	);
}

type ActProps = {
	readonly children: ReactNode;
	readonly onClick: () => void;
	readonly look?: "line" | "plain";
	readonly disabled?: boolean;
	readonly expanded?: boolean;
} & { readonly [data: `data-${string}`]: string | undefined };

export function Act({ look = "plain", expanded, ...props }: ActProps) {
	return <button aria-expanded={expanded} className={styles.act} data-look={look} type="button" {...props} />;
}

export function Main({
	pending,
	...props
}: {
	readonly children: ReactNode;
	readonly onClick: () => void;
	readonly disabled?: boolean;
	readonly pending: boolean;
	readonly "aria-label"?: string;
} & { readonly [data: `data-${string}`]: string | undefined }) {
	return (
		<Button
			className={styles.solid}
			data-gd-solid=""
			density="compact"
			hierarchy="primary"
			pending={pending}
			{...props}
		/>
	);
}

export function useOpenThread() {
	const links = useLinks();
	return (session: SessionId) => links.open({ kind: "workspace", workspace: session });
}

export function OpenThread({ task, look }: { readonly task: ChiefTask; readonly look?: "line" | "plain" }) {
	const { t } = useMessages(messages);
	const open = useOpenThread();
	const session = task.childSession;
	return session === null ? null : (
		<Act data-chief-open={task.id} look={look ?? "plain"} onClick={() => open(session)}>
			{t("openThread")}
		</Act>
	);
}

/** A field for words, in the draft a task's question shares wherever it is open. */
export function Words({
	hint,
	value,
	onChange,
	onSubmit,
	focus = false,
}: {
	readonly hint: string;
	readonly value: string;
	readonly onChange: (text: string) => void;
	readonly onSubmit: () => void;
	readonly focus?: boolean;
}) {
	const field = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		if (focus) field.current?.focus({ preventScroll: true });
	}, [focus]);
	return (
		<textarea
			aria-label={hint}
			className={styles.area}
			data-chief-words=""
			onChange={(event) => onChange(event.target.value)}
			onKeyDown={(event) => {
				if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
				event.preventDefault();
				onSubmit();
			}}
			placeholder={hint}
			ref={field}
			rows={2}
			value={value}
		/>
	);
}

/** What a thread was told to do. `goal: false` where the goal stands beside it. */
export function Brief({ task, goal = true }: { readonly task: ChiefTask; readonly goal?: boolean }) {
	const { t } = useMessages(messages);
	const lines = [
		["goal", goal ? task.goal : undefined],
		["context", goal ? undefined : task.context],
		["constraints", goal ? undefined : task.constraints],
		["doneWhen", task.done],
		["proof", task.proof],
	] as const;
	return lines.every(([, words]) => !words) ? null : (
		<dl className={styles.brief} data-chief-brief="">
			{lines.map(([name, words]) =>
				words ? (
					<div key={name}>
						<dt>{t(name)}</dt>
						<dd>{words}</dd>
					</div>
				) : null,
			)}
		</dl>
	);
}

const BARS = [
	[2.5, 5],
	[7.5, 8.5],
	[12.5, 12],
] as const;
const LEVEL: Readonly<Record<TaskPriority, number>> = { low: 1, normal: 2, high: 3 };
const PRIORITY_WORDS = { high: "priorityHigh", normal: "priorityNormal", low: "priorityLow" } as const;

export function usePriorityName(): (priority: TaskPriority) => string {
	const { t } = useMessages(messages);
	return (priority) => t(PRIORITY_WORDS[priority]);
}

/** How soon a ticket is wanted, as filled bars. */
export function PrioritySign({ priority }: { readonly priority: TaskPriority }) {
	return (
		<svg aria-hidden="true" className={styles.priority} data-priority={priority} viewBox="0 0 18 18">
			{BARS.map(([x, height], at) => (
				<rect
					height={height}
					key={x}
					opacity={at < LEVEL[priority] ? 1 : 0.3}
					rx="1"
					width="3.4"
					x={x}
					y={15 - height}
				/>
			))}
		</svg>
	);
}

/** A switch, its label beside it where `children` say it. */
export function Toggle({
	on,
	label,
	onChange,
	children,
	...data
}: {
	readonly on: boolean;
	readonly label: string;
	readonly onChange: ((on: boolean) => void) | undefined;
	readonly children?: ReactNode;
	readonly title?: string;
} & { readonly [data: `data-${string}`]: string | undefined }) {
	return (
		<button
			aria-checked={on}
			aria-label={label}
			className={styles.toggle}
			disabled={onChange === undefined}
			onClick={() => onChange?.(!on)}
			role="switch"
			type="button"
			{...data}
		>
			<i />
			{children}
		</button>
	);
}

type Refused =
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "unavailable"; readonly why: string | undefined };

/** Why something can't be shown. */
export const Refusal = ({ hold }: { readonly hold: Refused }) =>
	hold.kind === "failed" ? (
		<ErrorLine text={hold.error} />
	) : (
		<Stack align="center" gap="xxSmall">
			<NotAvailable />
			{hold.why === undefined ? null : <RowNote>{hold.why}</RowNote>}
		</Stack>
	);

/** What a pane shows while it has no board. */
export function NoBoard({ hold }: { readonly hold: Refused | { readonly kind: "loading" } }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.empty} data-chief-no-board={hold.kind}>
			{hold.kind === "loading" ? <output className={styles.quiet}>{t("loading")}</output> : <Refusal hold={hold} />}
		</div>
	);
}

/** Says that no thread was started yet, and what it takes to start one from `session`. */
export function NoTasks({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const outside = useOutsideProject(session);
	return (
		<div className={styles.empty} data-chief-empty={outside ? "no-project" : ""}>
			<p className={styles.strong}>{t("noTasks")}</p>
			<p className={styles.quiet}>{t(outside ? "errorNoProject" : "noTasksNote")}</p>
		</div>
	);
}

const mainButton = (row: Element | null, rows: string) =>
	row?.matches(rows) === true
		? (row.querySelector<HTMLElement>("[data-chief-card-open]") ?? row.querySelector<HTMLElement>("button"))
		: null;

/** Where the focus goes from a row that leaves: the next one like it, the one before, else the nearest heading in sight. */
export function besideRow(row: HTMLElement, rows: string): HTMLElement | undefined {
	const beside = mainButton(row.nextElementSibling, rows) ?? mainButton(row.previousElementSibling, rows);
	if (beside !== null) return beside;
	for (let at = row.parentElement; at !== null; at = at.parentElement) {
		const heads = [...at.querySelectorAll<HTMLElement>("[data-chief-head]")];
		const head = heads.find((each) => !row.contains(each) && each.checkVisibility());
		if (head !== undefined) return head;
	}
	return undefined;
}

/** A ref for the rows of a list, by their selector: a row that leaves with the focus or its open question passes it on. */
export const passesFocus = (rows: string) => (row: HTMLElement | null) => {
	if (row === null) return undefined;
	return () => {
		if (!row.contains(document.activeElement) && row.querySelector("[data-popup-open]") === null) return;
		const beside = besideRow(row, rows);
		queueMicrotask(() => beside?.focus());
	};
};

export type Choice = { readonly id: string; readonly name: ReactNode; readonly sign?: ReactNode };

/** One of a few, in a menu of its own. */
export function Pick({
	name,
	label,
	choices,
	chosen,
	onChoose,
	children,
	framed = false,
}: {
	readonly name: string;
	readonly label: string;
	readonly choices: readonly Choice[];
	readonly chosen?: string;
	readonly onChoose: (id: string) => void;
	readonly children: ReactNode;
	readonly framed?: boolean;
}) {
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<button
						aria-label={label}
						className={styles.pickButton}
						data-chief-pick={name}
						data-framed={framed ? "" : undefined}
						disabled={choices.length === 0}
						type="button"
					/>
				}
			>
				{children}
				<KeyboardArrowDownIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={4}>
					<Menu.Popup className={styles.menu} data-chief-menu={name}>
						{choices.map((choice) => (
							<Menu.Item
								data-chief-choice={choice.id}
								endAdornment={choice.id === chosen ? <CheckIcon /> : undefined}
								key={choice.id}
								onClick={() => onChoose(choice.id)}
							>
								<span className={styles.menuItem}>
									{choice.sign}
									<span>{choice.name}</span>
								</span>
							</Menu.Item>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
