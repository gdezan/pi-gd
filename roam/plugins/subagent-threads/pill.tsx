// The subagents above the message box: how many work and for how long. It speaks up when one ends, asks or fails, and
// grows into their list.
import { type EpochMs, NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	KeyboardArrowDownIcon,
	Popover,
	useAction,
	useHeldEach,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type OpenConversation, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Line } from "./contract.ts";
import { ClockMark, Mark, Model, Now, Took, useHeldUp, useLines, usePaused, useUsageRecovery } from "./line.tsx";
import { messages } from "./messages.ts";
import { typedName, wordsOf } from "./names.ts";
import styles from "./pill.module.css";
import { armedKeyOf, ORDER, resetTimeOf, type State, stateOf, type Wait } from "./usage.ts";

/** How long the pill says what a subagent came to. */
const SAID_MS = 3_600;
const DOTS_MAX = 8;
const OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

type Subagent = {
	readonly row: SubagentRow;
	readonly state: State;
	/** Its newest line; `undefined` until the session's worker told it. */
	readonly line: Line | undefined;
	/** Its wait for a usage limit, if any. */
	readonly wait: Wait | undefined;
};

const ROWS = ["subagents"] as const;
const NOTHING = [] as const;

/** In place of Pi Roam's own summary: nothing once every subagent is done. */
export function Pill({ session }: { readonly session: SessionId }) {
	const agent = useSessionAgent(session, ROWS);
	const open = useOpenConversation();
	if (agent.kind !== "ready" || open === undefined || agent.held.data.subagents.rows.length === 0) return null;
	const archive = agent.held.can.archive;
	return (
		<Subagents
			archive={
				archive &&
				(async (conversation, ctx) => void (await archive.archiveAgent({ conversation, archived: true }, ctx)))
			}
			open={open}
			rows={agent.held.data.subagents.rows}
			session={session}
		/>
	);
}

type SubagentsProps = {
	readonly session: SessionId;
	readonly rows: readonly SubagentRow[];
	readonly open: OpenConversation;
	/** Left out where the reader may not archive. */
	readonly archive: Archive | undefined;
};
type Call = Parameters<ReturnType<typeof useAction>["run"]>[0];
type Archive = (conversation: ConversationKey, ctx: Parameters<Call>[0]) => Promise<void>;

function Subagents({ session, rows, open, archive }: SubagentsProps) {
	const { t, locale } = useMessages(messages);
	const popup = usePopup();
	const recovery = useUsageRecovery();
	const pausedOf = usePaused(session);
	const heldUpBy = useHeldUp(session);
	const lines = useLines(session)?.data.lines ?? [];
	const all = rows
		.map((row): Subagent => {
			const line = lines.findLast(({ conversation }) => conversation === row.conversation);
			const armed = recovery.armed[armedKeyOf(session, row.conversation)];
			const paused = heldUpBy(row.name) ?? (row.run.kind === "busy" ? pausedOf(row.name) : undefined);
			return {
				row,
				line,
				wait: paused ?? armed,
				state: stateOf(row, line, armed, paused),
			};
		})
		.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || startOf(a) - startOf(b));
	const ended = useEnded(all);
	const popupElement = useRef<HTMLDivElement>(null);
	const toTab = useRef(false);
	const bar = useRef<HTMLDivElement>(null);
	if (!popup.open && ended === undefined && all.every(({ state }) => state === "done")) return null;

	const working = all.filter(({ state }) => state === "working");
	const waiting = all.filter(({ state }) => state === "waiting");
	const calls = all.find(({ state }) => state === "asks" || state === "failed");
	// Its question is all there is to see: the list would only stand in the way.
	const straight = ended ?? (all.length === 1 && calls?.state === "asks" ? calls : undefined);
	const show = (conversation: ConversationKey) => {
		toTab.current = true;
		popup.onOpenChange(false);
		open(conversation);
	};
	const says =
		ended !== undefined
			? `ended ${ended.row.conversation}`
			: (calls?.row.conversation ?? (working.length === 0 && waiting.length > 0 ? "waiting" : "working"));
	const nextReset = Math.min(...waiting.map(({ wait }) => wait?.resetAt ?? Number.POSITIVE_INFINITY));
	const waitingLong = waiting.some(({ wait }) => wait?.longWait === true);
	const waitingTime = Number.isFinite(nextReset) ? resetTimeOf(nextReset, locale, waitingLong) : "";
	return (
		<div className={styles.bar} data-subagents-bar="" ref={bar}>
			<Popover.Root popup={popup}>
				<Popover.Trigger
					onClick={(event) => {
						toTab.current = false;
						if (straight === undefined) return;
						event.preventBaseUIHandler();
						open(straight.row.conversation);
					}}
					render={<PillButton says={says} />}
				>
					{ended !== undefined ? (
						<Says of={ended} />
					) : calls !== undefined ? (
						<>
							<Mark state={calls.state} />
							<Named name={calls.row.name} />
							<span className={styles.call} data-state={calls.state}>
								{t(calls.state === "asks" ? "needsYou" : "hasFailed")}
							</span>
							{working.length > 0 ? (
								<span className={styles.quiet}>· {t("workingCount", working.length)}</span>
							) : null}
						</>
					) : working.length > 0 ? (
						<>
							<Dots all={all} />
							<b>{t("workingCount", working.length)}</b>
							{waiting.length > 0 ? (
								<span className={styles.quiet}>· {t("waitingCount", waiting.length)}</span>
							) : null}
							<Since all={working} />
						</>
					) : waiting.length > 0 ? (
						<>
							<ClockMark />
							<b>{t("waitingCount", waiting.length)}</b>
							{waitingTime === "" ? null : <span className={styles.quiet}>· {waitingTime}</span>}
						</>
					) : (
						<>
							<Dots all={all} />
							<b>{t("workingCount", working.length)}</b>
							<Since all={working} />
						</>
					)}
				</Popover.Trigger>
				<Popover.Portal>
					<Popover.Positioner
						collisionAvoidance={{ side: "none" }}
						side="top"
						// Over the pill, which grows into it.
						sideOffset={({ anchor }) => -anchor.height}
					>
						<Popover.Popup
							className={styles.list}
							data-subagents-list=""
							finalFocus={() => {
								if (toTab.current) return false;
								if (bar.current) return true;
								return document.querySelector<HTMLElement>(
									`[data-coding-session="${session}"] [data-main-foot] [data-composer] [data-message]`,
								);
							}}
							initialFocus={popupElement}
							ref={popupElement}
						>
							<List
								all={all}
								archive={archive}
								onClose={() => popup.onOpenChange(false)}
								onOpen={show}
								session={session}
							/>
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		</div>
	);
}

/** Also one that is paused: a stop cancels it. */
const isAtWork = ({ state, row }: Subagent) =>
	state === "asks" || state === "working" || (state === "waiting" && row.run.kind === "busy");

function startOf({ row, line }: Subagent): EpochMs {
	return row.run.kind === "busy" && row.run.work !== undefined
		? row.run.work.startedAt
		: (line?.startedAt ?? row.lastActivityAt);
}

/** The subagent that ended a moment ago, its answer still to be said. */
function useEnded(all: readonly Subagent[]): Subagent | undefined {
	const [ended, setEnded] = useState<ConversationKey>();
	const before = useRef<readonly ConversationKey[]>([]);
	const at = (states: readonly State[]) =>
		all.filter(({ state }) => states.includes(state)).map(({ row }) => row.conversation);
	const atWork = at(["asks", "working"]);
	const done = at(["done"]);
	const key = atWork.join();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key`: `atWork` by value; who is done changes with it.
	useEffect(() => {
		const now = before.current.findLast((conversation) => done.includes(conversation));
		before.current = atWork;
		if (now !== undefined) setEnded(now);
	}, [key]);
	useEffect(() => {
		if (ended === undefined) return;
		const timer = setTimeout(() => setEnded(undefined), SAID_MS);
		return () => clearTimeout(timer);
	}, [ended]);
	return all.find(({ row, state }) => state === "done" && row.conversation === ended);
}

/** The pill, its width moving to what it says now. */
function PillButton({ says, children, ref, ...props }: { readonly says: string } & React.ComponentProps<"button">) {
	const button = useRef<HTMLButtonElement>(null);
	const width = useRef(0);
	useLayoutEffect(() => {
		const from = width.current;
		const to = button.current!.offsetWidth;
		width.current = to;
		if (from === 0 || Math.abs(from - to) < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		button.current!.animate([{ width: `${from}px` }, { width: `${to}px` }], { duration: 240, easing: OUT });
	});
	return (
		<button
			{...props}
			className={styles.pill}
			data-subagents-pill={says.split(" ")[0] === "ended" ? "ended" : ""}
			ref={(element) => {
				button.current = element;
				if (typeof ref === "function") return ref(element);
				if (ref) ref.current = element;
			}}
			type="button"
		>
			<span className={styles.says} key={says}>
				{children}
			</span>
		</button>
	);
}

function Named({ name }: { readonly name: string }) {
	const { type, words } = typedName(name);
	return (
		<>
			{type === undefined ? null : <span className={styles.type}>{type}</span>}
			<b>{words}</b>
		</>
	);
}

function Says({ of: { row, line } }: { readonly of: Subagent }) {
	return (
		<>
			<Mark state={line?.state === "stopped" ? "stopped" : "done"} />
			<Named name={row.name} />
			<span className={styles.quiet}>
				<Now line={line} />
			</span>
		</>
	);
}

/** One for each at work, and for each that ended since the first of them started. */
function Dots({ all }: { readonly all: readonly Subagent[] }) {
	const first = Math.min(...all.filter(({ state }) => state !== "done").map(startOf));
	return (
		<span aria-hidden className={styles.dots}>
			{all
				.filter(({ state, row }) => state !== "done" || row.lastActivityAt > first)
				.slice(0, DOTS_MAX)
				.map(({ row, state }) => (
					<i data-state={state} key={row.conversation} />
				))}
		</span>
	);
}

function Since({ all }: { readonly all: readonly Subagent[] }) {
	const first = Math.min(...all.map(startOf).filter((at) => at !== NO_TIME));
	return Number.isFinite(first) ? <Took checkAt={NO_TIME} endedAt={NO_TIME} startedAt={first as EpochMs} /> : null;
}

type ListProps = {
	readonly session: SessionId;
	readonly all: readonly Subagent[];
	readonly archive: Archive | undefined;
	readonly onOpen: (conversation: ConversationKey) => void;
	readonly onClose: () => void;
};

function List({ session, all, archive, onOpen, onClose }: ListProps) {
	const { t } = useMessages(messages);
	const action = useAction();
	const head = useRef<HTMLButtonElement>(null);
	const keepRowFocus = useCallback(
		(row: HTMLLIElement) => () => {
			if (!row.contains(document.activeElement)) return;
			const next = row.nextElementSibling?.querySelector("button");
			queueMicrotask(() => (next?.isConnected ? next : head.current)?.focus());
		},
		[],
	);
	const atWork = all.filter(isAtWork);
	const typed = all.some(({ row }) => typedName(row.name).type !== undefined);
	const over = all.filter(({ state }) => state === "failed" || state === "done");
	const count = (of: State) => all.filter(({ state }) => state === of).length;
	const holds = useHeldEach(
		AgentConversation,
		atWork.map(({ row }) => ({ session, conversation: row.conversation })),
		NOTHING,
	);
	const stops = new Map(
		atWork.map(({ row }, at) => {
			const hold = holds[at];
			return [row.conversation, hold?.kind === "ready" ? hold.held.can.stop?.abort : undefined] as const;
		}),
	);
	const stop = ({ row }: Subagent): Call | undefined => {
		const abort = stops.get(row.conversation);
		return abort && ((ctx) => abort(ctx));
	};
	const canStop = atWork.some((each) => stop(each) !== undefined);
	return (
		<>
			<Popover.Close className={styles.head} data-subagents-close="" ref={head}>
				<Dots all={all} />
				<Popover.Title className={styles.title}>
					{(["asks", "failed", "working", "waiting"] as const)
						.filter((state) => count(state) > 0)
						.map((state) => t(`${state}Count`, count(state)))
						.join(", ") || t("allDone")}
				</Popover.Title>
				<KeyboardArrowDownIcon aria-hidden />
			</Popover.Close>
			<ul className={styles.rows}>
				{all.map((each) => {
					const { row, state, line, wait } = each;
					const whole = wordsOf(row.name);
					const { type, words } = typedName(row.name);
					const ends = isAtWork(each);
					const act = ends
						? stop(each)
						: archive && ((ctx: Parameters<Call>[0]) => archive(row.conversation, ctx));
					return (
						<li
							className={styles.row}
							data-subagents-row={row.name}
							data-subagents-state={state}
							key={row.conversation}
							ref={keepRowFocus}
						>
							<button
								aria-label={t("open", whole)}
								className={styles.open}
								onClick={() => onOpen(row.conversation)}
								type="button"
							>
								<Mark state={state === "done" && line?.state === "stopped" ? "stopped" : state} />
								{typed ? <span className={styles.type}>{type}</span> : null}
								<Model of={line}>
									<b>{words}</b>
								</Model>
								<span className={styles.now} data-state={state}>
									{state === "waiting" ? (
										<Now line={line} waiting={wait} />
									) : row.run.kind === "failed" && line?.state !== "failed" ? (
										row.run.reason
									) : (
										<Now line={line} />
									)}
								</span>
								{line === undefined ? null : (
									<Took checkAt={line.checkAt} endedAt={line.endedAt} startedAt={line.startedAt} />
								)}
							</button>
							{act === undefined ? null : (
								<button
									aria-label={t(ends ? "stopOne" : "clearOne", whole)}
									className={styles.act}
									data-subagents-act={ends ? "stop" : "clear"}
									onClick={() => void action.overlap(act)}
									type="button"
								>
									{t(ends ? "stop" : "clear")}
								</button>
							)}
						</li>
					);
				})}
			</ul>
			<ErrorLine text={action.error} />
			<footer className={styles.foot}>
				<button
					className={styles.act}
					data-subagents-stop-all=""
					disabled={!canStop || action.pending}
					onClick={async () => {
						const stopped = await action.run((ctx) => Promise.all(atWork.map((each) => stop(each)?.(ctx))));
						if (stopped.kind === "done") onClose();
					}}
					type="button"
				>
					{t("stopAll")}
				</button>
				<button
					className={styles.act}
					data-subagents-clear-all=""
					disabled={archive === undefined || over.length === 0 || action.pending}
					onClick={() => {
						head.current?.focus();
						void action.run(async (ctx) => {
							for (const { row } of over) await archive!(row.conversation, ctx);
						});
					}}
					type="button"
				>
					{t("clearAll")}
				</button>
			</footer>
		</>
	);
}
