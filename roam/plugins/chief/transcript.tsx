// What Chief leaves in its transcript: where it was switched, the threads it started, and one card of what happened while
// the person was away, which stays true because it draws the board.
import { Marker } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { KeyboardArrowDownIcon, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type EntryRendererProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { OrchestrateIcon } from "../orchestrate/contract.web.ts";
import styles from "./chief.module.css";
import type { ChiefTask } from "./contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { HoldLine, pickByNumber, TaskBody, UndoAct, useAnswerWords } from "./overview.tsx";
import {
	type Group,
	groupOf,
	groupsOf,
	type HeldBoard,
	OverviewPane,
	openOverview,
	undoOf,
	useModelName,
	useReadyBoard,
	useUnfolded,
} from "./page-state.ts";
import { Act, BranchChip, Brief, Fold, OpenThread, StateSign, TaskTime, useOpenThread, useTaskLine } from "./parts.tsx";
import { quietTurns } from "./quiet.ts";

/** A checkpoint's news is for the agent: its row is hidden, and its turn while nothing is wrong. */
export const ChiefCheckpointRenderer = () => <span data-chief-hidden="check" hidden ref={quietTurns} />;

/** `all_well`'s row: the turn it ended is found by it where the checkpoint's own row is not drawn. */
export const Well = () => <span hidden ref={quietTurns} />;

const DAY_MS = 86_400_000;
/** Of the threads at work and of the settled ones, how many show before the rest is asked for. */
const FEW = 2;

export function ChiefSwitchedRenderer({ entry }: EntryRendererProps<{ readonly on: boolean }>) {
	const { t } = useMessages(messages);
	return (
		<Marker.Root data-chief-marker={entry.data.on ? "on" : "off"} placement="center">
			<Marker.Label>
				<ChiefIcon />
				{t(entry.data.on ? "switchedOn" : "switchedOff")}
			</Marker.Label>
		</Marker.Root>
	);
}

export function ChiefDispatchRenderer({
	entry,
	session,
}: EntryRendererProps<{ readonly taskIds: string[]; readonly note?: string }>) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [chosen, setOpen] = useState<boolean>();
	const [unfolded, setUnfolded] = useState("");
	const modelName = useModelName(session, "own");
	const board = useReadyBoard(session)?.board;
	const { taskIds, note } = entry.data;
	const tasks = taskIds.flatMap((id) => board?.tasks[id] ?? []);
	const open = chosen ?? !narrow;
	const [first] = tasks;
	return (
		<section className={styles.card} data-chief-dispatch="" data-open={open ? "" : undefined}>
			<button
				aria-expanded={open}
				className={styles.cardMain}
				data-chief-dispatch-toggle=""
				onClick={() => setOpen(!open)}
				type="button"
			>
				<ChiefIcon />
				<strong>{t("started", taskIds.length)}</strong>
				<span className={styles.fact}>{open ? null : tasks.map(({ title }) => title).join(", ")}</span>
				{first === undefined ? null : <TimeAgo at={first.createdAt} className={styles.time} />}
				<KeyboardArrowDownIcon />
			</button>
			<Fold open={open}>
				{note === undefined ? null : <p className={styles.note}>{note}</p>}
				{tasks.map((task) => {
					const shown = unfolded === task.id;
					return (
						<div
							className={styles.launched}
							data-chief-launched={task.id}
							data-chief-state={task.workState}
							data-open={shown ? "" : undefined}
							key={task.id}
						>
							<button
								aria-expanded={shown}
								className={styles.launchedMain}
								data-chief-unfold=""
								onClick={() => setUnfolded(shown ? "" : task.id)}
								type="button"
							>
								<StateSign task={task} />
								<strong>{task.title}</strong>
								<span className={styles.spec}>
									{task.branch === null ? null : <BranchChip branch={task.branch} />}
									{task.model === null ? null : <span className={styles.fact}>{modelName(task.model)}</span>}
									<span className={styles.orchestrate} data-on={task.orchestrate ? "" : undefined}>
										<OrchestrateIcon />
										{t(task.orchestrate ? "orchestrateOn" : "orchestrateOff")}
									</span>
								</span>
								<TaskTime task={task} />
								<KeyboardArrowDownIcon />
							</button>
							<OpenButton task={task} />
							<Fold open={shown}>
								<div className={styles.unfolded}>
									<Brief task={task} />
									<div className={styles.acts}>
										<OpenThread look="line" task={task} />
									</div>
								</div>
							</Fold>
						</div>
					);
				})}
			</Fold>
		</section>
	);
}

function OpenButton({ task }: { readonly task: ChiefTask }) {
	const { t } = useMessages(messages);
	const open = useOpenThread();
	const session = task.childSession;
	return session === null ? null : (
		<Act data-chief-go={task.id} onClick={() => open(session)}>
			{t("open")}
		</Act>
	);
}

export function ChiefDigestRenderer({
	entry,
	session,
}: EntryRendererProps<{ readonly batchId: string; readonly summary?: string }>) {
	const { t } = useMessages(messages);
	const board = useReadyBoard(session);
	const side = useSessionSide();
	const { batchId, summary } = entry.data;
	if (board === undefined) return null;
	const last = board.board.chiefs[session]?.lastDigestBatchId ?? null;
	return last === null || last === batchId ? (
		<LiveDigest batch={batchId} held={board.held} session={session} />
	) : (
		<button
			className={styles.past}
			data-chief-digest="past"
			onClick={() => (side === undefined ? openOverview(session) : side.open(OverviewPane))}
			type="button"
		>
			<ChiefIcon />
			<span>{summary || t("whileYouWereOut")}</span>
		</button>
	);
}

const COUNTS = [
	["needs", "countNeedsYou"],
	["ready", "countReady"],
	["working", "countAtWork"],
	["resolved", "countDone"],
] as const satisfies readonly (readonly [Group, string])[];

function LiveDigest({
	batch,
	held,
	session,
}: {
	readonly batch: string;
	readonly held: HeldBoard;
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	const [unfolded, unfold] = useUnfolded(`digest/${batch}`);
	const [all, setAll] = useState(false);
	const { board } = held.data;
	const woke = board.chiefs[session]?.lastWakeAt ?? null;
	const { needs, ready, working, resolved } = groupsOf(board, session);
	const done = resolved.filter(({ updatedAt }) => updatedAt > (woke ?? Date.now()) - DAY_MS);
	const counts = { needs, ready, working, resolved: done };
	const byInterest = working.toSorted(
		(a, b) => Number(b.execution === "subagents_working") - Number(a.execution === "subagents_working"),
	);
	const atWork = byInterest.filter(
		(task, at) => all || at < FEW || undoOf(task) !== undefined || task.id === unfolded,
	);
	const settled = done.filter((_, at) => all || at < FEW);
	const hidden = working.length - atWork.length;
	const more = hidden + done.length - settled.length;
	return (
		<section className={styles.card} data-chief-digest="live" data-raised="">
			<header className={styles.cardHead}>
				<h3>{t("whileYouWereOut")}</h3>
				{woke === null ? null : <TimeAgo at={woke} className={styles.fact} />}
				<span className={styles.counts}>
					{COUNTS.map(([group, words]) =>
						counts[group].length === 0 ? null : (
							<span data-chief-count={group} key={group}>
								<i className={styles.dot} data-state={group} />
								{t(words, counts[group].length)}
							</span>
						),
					)}
				</span>
			</header>
			<HoldLine held={held} session={session} />
			<div className={styles.rows}>
				{[...needs, ...ready, ...atWork, ...settled].map((task) => (
					<DigestRow
						held={held}
						key={task.id}
						open={unfolded === task.id}
						task={task}
						unfold={(open) => unfold(open ? task.id : "")}
					/>
				))}
			</div>
			{more > 0 || all ? (
				<footer className={styles.cardFoot}>
					<Act data-chief-more="" expanded={all} onClick={() => setAll(!all)}>
						{all ? t("showLess") : hidden === more ? t("showMoreAtWork", more) : t("showMore", more)}
					</Act>
				</footer>
			) : null}
		</section>
	);
}

function DigestRow({
	task,
	held,
	open,
	unfold,
}: {
	readonly task: ChiefTask;
	readonly held: HeldBoard;
	readonly open: boolean;
	readonly unfold: (open: boolean) => void;
}) {
	const { t } = useMessages(messages);
	const line = useTaskLine();
	const said = useAnswerWords()(task);
	const group = groupOf(task);
	const act = group === "needs" ? "decide" : group === "ready" ? "review" : undefined;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: it hears the keys pressed on the buttons inside it.
		<div
			className={styles.digestRow}
			data-chief-row={task.id}
			data-chief-state={task.workState}
			data-open={open ? "" : undefined}
			onKeyDown={open ? pickByNumber : undefined}
		>
			<button
				aria-expanded={open}
				className={styles.digestMain}
				data-chief-unfold=""
				onClick={() => unfold(!open)}
				type="button"
			>
				<StateSign task={task} />
				<span className={styles.names}>
					<strong>{task.title}</strong>
					<span className={styles.fact}>{said ?? line(task)}</span>
				</span>
				{group === "working" ? <TaskTime task={task} /> : null}
			</button>
			<span className={styles.digestActs}>
				{said === undefined ? null : <UndoAct held={held} task={task} />}
				{open ? (
					<Act data-chief-close="" onClick={() => unfold(false)}>
						{t("close")}
					</Act>
				) : act === undefined ? (
					<OpenButton task={task} />
				) : (
					<Act data-chief-act={act} look="line" onClick={() => unfold(true)}>
						{t(act)}
					</Act>
				)}
			</span>
			<Fold open={open}>
				<div className={styles.unfolded}>
					<TaskBody held={held} onDone={() => unfold(false)} place="card" task={task} />
				</div>
			</Fold>
		</div>
	);
}
