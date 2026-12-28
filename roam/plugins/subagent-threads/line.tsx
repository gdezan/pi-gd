// A subagent's line in the transcript: its name, what it does or came to, and its time, rewritten in place.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { EmptyState, Tooltip } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, type MessageData, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	CheckIcon,
	CloseIcon,
	ExpandMoreIcon,
	NotAvailable,
	plugin,
	useHeld,
	useMessages,
	useMessageText,
	usePageSlot,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { FileLinks } from "@earendil-works/pi-roam/v1/web/files";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type CardArgs,
	type ItemCall,
	ToolCards,
	useOpenConversation,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactElement, useEffect, useId, useState } from "react";
import type { HeldUpSubagents, PausedSubagents } from "../orchestrate/contract.web.ts";
import type { UsageRecoverySnapshot } from "../provider-usage/contract.web.ts";
import { type Line, SessionLines } from "./contract.ts";
import { Findings, Verdict } from "./findings.tsx";
import { useGroup } from "./group.ts";
import { messages } from "./messages.ts";
import { typedName, wordsOf } from "./names.ts";
import { reviewIn } from "./review.ts";
import styles from "./threads.module.css";
import { armedKeyOf, resetTimeOf, type Wait, waitingOf } from "./usage.ts";

/** The subagent a call names. A long call keeps only its start as text, where the name comes first. */
export function nameIn(args: CardArgs): string | undefined {
	if (args.kind === "object") {
		const name = args.value.name ?? args.value.to;
		return typeof name === "string" ? name : undefined;
	}
	return /"(?:name|to)":"([^"\\]*)"/.exec(args.text)?.[1];
}

// Named here, not imported from provider-usage's web code: this plugin works with provider-usage uninstalled, and the
// slot then keeps its empty first value.
const UsageRecoverySlot = plugin("gdezan.provider-usage").pageSlot<UsageRecoverySnapshot>("recovery-state", {
	initial: { autoResumeDefault: true, armed: {}, cooldowns: {}, bySession: {} },
});

/** The recovery snapshot as provider-usage publishes it; empty while it isn't installed. */
export function useUsageRecovery(): UsageRecoverySnapshot {
	return usePageSlot(UsageRecoverySlot)[0];
}

const PausedSlot = plugin("gdezan.orchestrate").pageSlot<PausedSubagents>("paused", { initial: {} });

/** The wait of each subagent of `session` that Orchestrate paused before it asked its provider; none without it. */
export function usePaused(session: SessionId): (name: string) => Wait | undefined {
	const [paused] = usePageSlot(PausedSlot, session);
	return (name) => (paused[name] === undefined ? undefined : { resetAt: paused[name] });
}

const HeldUpSlot = plugin("gdezan.orchestrate").pageSlot<HeldUpSubagents>("held-up", { initial: {} });

/** What else holds up a subagent of `session`, as Orchestrate found it; none without it. */
export function useHeldUp(session: SessionId): (name: string) => Wait | undefined {
	const [heldUp] = usePageSlot(HeldUpSlot, session);
	return (name) => {
		const words: MessageData | undefined = heldUp[name];
		return words === undefined ? undefined : { resetAt: null, words };
	};
}

export function ClockMark() {
	return (
		<svg aria-hidden="true" viewBox="0 0 18 18">
			<circle cx="9" cy="9" fill="none" r="6.5" stroke="currentColor" strokeWidth="1.5" />
			<path
				d="M9 5.4V9l2.2 1.5"
				fill="none"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.5"
			/>
		</svg>
	);
}

const READ = ["lines"] as const;
const ENDS = ["lines", "ends"] as const;
const NAMED = ["subagents"] as const;
const NOTHING = [] as const;

export function useLines(session: SessionId) {
	const hold = useHeld(SessionLines, { session }, READ);
	return hold.kind === "ready" ? hold.held : undefined;
}

/** The lines of `session` with their reports, once they are read. */
export function useEnds(session: SessionId | undefined) {
	const hold = useHeld(SessionLines, session === undefined ? undefined : { session }, ENDS);
	return hold.kind === "ready" && hold.held.data.lines !== null ? hold.held.data : undefined;
}

/** The conversation a call reached: kept with the call, else the one that has its name now. */
function useConversation(call: ItemCall, name: string | undefined): ConversationKey | undefined {
	const kept =
		call.subject?.conversation ?? (call.details as { readonly conversation?: unknown } | null)?.conversation;
	const known = typeof kept === "string";
	const hold = useSessionAgent(call.session, known ? NOTHING : NAMED);
	if (known) return kept as ConversationKey;
	const rows = hold.kind === "ready" && "subagents" in hold.held.data ? hold.held.data.subagents.rows : [];
	return rows.find((row) => row.name === name)?.conversation;
}

export function SpawnLine({ call }: { readonly call: ItemCall }) {
	const name = nameIn(call.args);
	const conversation = useConversation(call, name);
	const held = useLines(call.session);
	if (name === undefined) return null;
	const all = held?.data.lines ?? [];
	const line = all.find((each) => each.conversation === conversation && each.at === 0);
	return (
		<LineView
			all={all}
			conversation={conversation}
			line={line}
			name={name}
			session={call.session}
			toolCall={idOf(call)}
		/>
	);
}

/** A message that put a subagent back to work has a line of its own; one it got while working is a note of its line. */
export function SendLine({ call }: { readonly call: ItemCall }) {
	const name = nameIn(call.args);
	const conversation = useConversation(call, name);
	const held = useLines(call.session);
	const said = messageIn(call.args);
	const all = held?.data.lines ?? [];
	const line = all.find(
		(each) => each.conversation === conversation && each.at > 0 && said !== "" && sameStart(each.asked, said),
	);
	if (name === undefined || line === undefined) return <span data-subagent-hidden="message" hidden />;
	return (
		<LineView
			all={all}
			conversation={conversation}
			line={line}
			name={name}
			session={call.session}
			toolCall={idOf(call)}
		/>
	);
}

function messageIn(args: CardArgs): string {
	if (args.kind === "object") return typeof args.value.message === "string" ? args.value.message : "";
	const cut = /"message":"((?:[^"\\]|\\.)*)/.exec(args.text)?.[1] ?? "";
	try {
		return JSON.parse(`"${cut}"`) as string;
	} catch {
		return cut;
	}
}

/** Both may be cut, and a line's has no Markdown: the words they share decide. */
function sameStart(asked: string, said: string): boolean {
	const plain = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
	const [one, other] = [plain(asked), plain(said)];
	const length = Math.min(one.length, other.length, 80);
	return length > 0 && one.slice(0, length) === other.slice(0, length);
}

/** A script's calls have an id of their own, which Pi Roam's type of a card leaves out. */
const idOf = (call: ItemCall) => (call as { readonly toolCall?: string }).toolCall;

type View = {
	readonly session: SessionId;
	readonly name: string;
	readonly conversation: ConversationKey | undefined;
	/** `undefined` until its first message arrived. */
	readonly line: Line | undefined;
	readonly all?: readonly Line[];
	/** The call that started it. */
	readonly toolCall?: string | undefined;
	/** The report of the main conversation it stands for. */
	readonly entry?: number;
};

/** Where a subagent started: what it does until its report is in the transcript, which is where it ended. */
export function LineView({ session, name, conversation, line, all = [], toolCall, entry }: View) {
	const { t } = useMessages(messages);
	const recovery = useUsageRecovery();
	const pausedOf = usePaused(session);
	const heldUpBy = useHeldUp(session);
	const open = useOpenConversation();
	const [shown, show] = useState(false);
	const body = useId();
	const armed = conversation === undefined ? undefined : recovery.armed[armedKeyOf(session, conversation)];
	const working = line === undefined || line.state === "working" || line.state === "asks";
	const paused =
		working && entry === undefined && line?.state !== "asks" ? (heldUpBy(name) ?? pausedOf(name)) : undefined;
	const waiting: Wait | undefined =
		paused ?? (line?.state === "failed" ? (heldUpBy(name) ?? waitingOf(armed)) : undefined);
	const begun = entry === undefined && !working && line.reported;
	const state = waiting !== undefined ? "waiting" : begun ? "begun" : (line?.state ?? "working");
	const { hidden, more } = useGroup(toolCall, begun ? "done" : (line?.state ?? "working"));
	const notes = line?.notes ?? [];
	// What happened on the way matters until something newer ended.
	const recent = line !== undefined && (working || !all.some(({ endedAt }) => endedAt > line.endedAt));
	const says = !begun && line?.more === true;
	const folds = !working && (says || (notes.length > 0 && !recent));
	const whole = wordsOf(name);
	const { type, words } = typedName(name);
	const report = shown && says ? <Report entry={entry} line={line} session={session} /> : null;
	if (hidden) return <span data-subagent-hidden="more" hidden />;
	return (
		<div className={styles.line} data-subagent-line={state} data-typed={type === undefined ? undefined : ""}>
			<Mark state={state} />
			{type === undefined ? null : (
				<span className={styles.type} data-subagent-type="">
					{type}
				</span>
			)}
			<div className={styles.words}>
				<div className={styles.first} data-state={state}>
					<Model of={line}>
						{open === undefined || conversation === undefined ? (
							<strong>{words}</strong>
						) : (
							<button
								aria-label={t("open", whole)}
								className={styles.name}
								data-subagent-open={name}
								onClick={() => open(conversation)}
								type="button"
							>
								{words}
							</button>
						)}
					</Model>{" "}
					<span className={styles.said} data-state={state}>
						{begun ? t(line.at === 0 ? "begun" : "begunAgain") : <Now line={line} waiting={waiting} />}
					</span>
					{folds ? (
						<button
							aria-controls={body}
							aria-expanded={shown}
							aria-label={t(shown ? "less" : "more", whole)}
							className={styles.fold}
							data-subagent-more={name}
							onClick={() => show(!shown)}
							type="button"
						>
							<ExpandMoreIcon />
						</button>
					) : null}
				</div>
				{notes.length > 0 && (recent || shown) ? (
					<ul className={styles.notes}>
						{notes.map(({ by, text }, at) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: a note never moves.
							<li key={at}>{by === "" ? t("fromMain", text) : t("from", by, text)}</li>
						))}
					</ul>
				) : null}
			</div>
			{line === undefined || begun ? null : (
				<Took checkAt={line.checkAt} endedAt={line.endedAt} startedAt={line.startedAt} />
			)}
			{report === null ? null : (
				<div className={line?.review ? styles.review : styles.report} id={body}>
					{report}
				</div>
			)}
			{more === undefined ? null : (
				<button
					aria-expanded={more.open}
					className={styles.others}
					data-subagent-others=""
					onClick={more.turn}
					type="button"
				>
					{more.open ? t("showLess") : t("showMore", more.count)}
					<ExpandMoreIcon />
				</button>
			)}
		</div>
	);
}

export type MarkState = Line["state"] | "begun" | "waiting";

export function Mark({ state }: { readonly state: MarkState }) {
	return (
		<span className={styles.mark} data-state={state}>
			{state === "waiting" ? (
				<ClockMark />
			) : state === "done" ? (
				<CheckIcon />
			) : state === "failed" || state === "stopped" ? (
				<CloseIcon />
			) : state === "begun" ? (
				<span className={styles.dot} />
			) : (
				<span className={styles.ring} data-state={state} />
			)}
		</span>
	);
}

/** What it runs on, for whoever points at its name: a line has no room for it. */
export function Model({ of: line, children }: { readonly of: Line | undefined; readonly children: ReactElement }) {
	if (line === undefined || line.model === null) return children;
	const { model, thinking } = line.model;
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={children} />
			<Tooltip.Portal>
				<Tooltip.Positioner side="top">
					<Tooltip.Popup>{thinking === "off" ? model : `${model} · ${thinking}`}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

export function Now({ line, waiting }: { readonly line: Line | undefined; readonly waiting?: Wait | undefined }) {
	const { t, locale } = useMessages(messages);
	const text = useMessageText();
	const cards = useRegistry(ToolCards);
	if (waiting?.words !== undefined) return text(waiting.words);
	if (waiting?.resetAt === null) return t("waitingPlace");
	if (waiting !== undefined)
		return t(
			waiting.longWait === true ? "waitingLong" : "waitingReset",
			resetTimeOf(waiting.resetAt, locale, waiting.longWait === true),
		);
	if (line === undefined) return t("beginning");
	switch (line.state) {
		case "asks":
			return t("asks", line.question);
		case "done":
			return line.review ? <Verdict of={line.review} /> : line.said === "" ? t("done") : line.said;
		case "failed":
			return line.said === "" ? t("failed") : line.said;
		case "stopped":
			return t("stopped");
		case "working": {
			const { activity } = line;
			if (activity === null || activity.kind !== "tool") return t(activity?.kind ?? "thinking");
			// The tool's own words, as the subagent's own transcript has them.
			const card = cards?.get(activity.tool)?.value.card;
			const label = (card?.running ?? card?.describe)?.({
				name: activity.tool,
				args: { kind: "object", value: activity.args },
				status: "running",
				session: undefined as never,
			});
			if (label === undefined) return t("using", activity.tool);
			const words = text(label.verb);
			return label.object === undefined || words.includes(label.object) ? words : `${words} ${label.object}`;
		}
	}
}

type ReportProps = { readonly session: SessionId; readonly line: Line; readonly entry: number | undefined };

/** The whole answer, asked for once it is shown: a session's page holds only the first lines. */
function Report({ session, line: { conversation, at }, entry }: ReportProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionLines, { session }, NOTHING);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	const [report, setReport] = useState<string>();
	const [failed, fail] = useState(false);
	useEffect(() => {
		if (read === undefined || report !== undefined) return;
		let here = true;
		const whole =
			entry === undefined
				? read.report({ conversation, at }, BACKGROUND_CONTEXT)
				: read.reported({ entry }, BACKGROUND_CONTEXT);
		whole.then(
			(text) => here && setReport(text),
			() => here && fail(true),
		);
		return () => {
			here = false;
		};
	}, [read, report, conversation, at, entry]);
	if (hold.kind === "unavailable" || (hold.kind === "ready" && read === undefined)) return <NotAvailable />;
	if (hold.kind === "failed" || failed) return t("reportFailed");
	if (hold.kind === "loading" || report === undefined) return <output>{t("reportLoading")}</output>;
	if (report.trim() === "")
		return (
			<EmptyState.Root>
				<EmptyState.Body>
					<EmptyState.Copy>
						<EmptyState.Description>{t("nothing")}</EmptyState.Description>
					</EmptyState.Copy>
				</EmptyState.Body>
			</EmptyState.Root>
		);
	const review = reviewIn(report);
	if (review !== undefined && review.findings.length > 0)
		return (
			<FileLinks session={session}>
				<Findings of={review} />
			</FileLinks>
		);
	return <Markdown text={report} />;
}

export function Took({ startedAt, endedAt, checkAt }: Pick<Line, "startedAt" | "endedAt" | "checkAt">) {
	const { t, locale } = useMessages(messages);
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (endedAt !== 0) return;
		const timer = setInterval(() => setNow(Date.now()), 1_000);
		return () => clearInterval(timer);
	}, [endedAt]);
	const seconds = Math.max(0, Math.round(((endedAt === 0 ? now : endedAt) - startedAt) / 1_000));
	const hours = Math.floor(seconds / 3_600);
	const minutes = Math.floor(seconds / 60) % 60;
	const two = (count: number) => String(count).padStart(2, "0");
	return (
		<time
			className={styles.took}
			title={
				checkAt === 0
					? undefined
					: t("checksAt", new Date(checkAt).toLocaleTimeString(locale, { timeStyle: "short" }))
			}
		>
			{hours > 0 ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`}
		</time>
	);
}
