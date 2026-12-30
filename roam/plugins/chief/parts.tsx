// What Chief's parts of the page are drawn with: a ticket's signs, facts and words, and the controls.
import { Button, SegmentedControl, Stack } from "@earendil-works/elanor-react";
import { formatTime, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	CloseIcon,
	ErrorLine,
	NotAvailable,
	Popover,
	plugin,
	preHoldLocate,
	RowNote,
	useLinks,
	useMessages,
	useMessageText,
	useNames,
	usePageSlot,
	usePopup,
	usePreHold,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type MouseEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { ShipRefusal, ShipWays } from "../gd-git/worktrees/contract.ts";
import { Destination } from "../gd-ui/contract.web.ts";
import type { Condition } from "../orchestrate/condition.ts";
import type { Mode } from "../orchestrate/contract.ts";
import { conditionWords } from "../orchestrate/contract.web.ts";
import type { PausedSession, UsageRecoverySnapshot } from "../provider-usage/contract.web.ts";
import styles from "./chief.module.css";
import { isHeldUp } from "./condition.ts";
import {
	type DesignRules,
	hasDetails,
	type Outage,
	type PageTicket,
	type Ship,
	type Ticket,
	type TicketEvent,
	type TicketSlot,
} from "./contract.ts";
import { chooserOf, designRulesOf } from "./design-rules.ts";
import { messages } from "./messages.ts";
import { attemptOf, type Group, openThreadOf, questionOf, type Standing, useSeconds } from "./page-state.ts";
import { BoardProject, WhileReadable } from "./readable.tsx";
import { awaitsMergeCheck, choosesNow, isBlocked } from "./standing.ts";
import { mainOf, preholdSession, useRows } from "./warm.tsx";

// Named here, not imported from provider-usage's web code: Chief works with provider-usage uninstalled, and the slot
// then keeps its empty first value.
const UsageRecoverySlot = plugin("gdezan.provider-usage").pageSlot<UsageRecoverySnapshot>("recovery-state", {
	initial: { autoResumeDefault: true, armed: {}, cooldowns: {}, bySession: {} },
});

/** Each session's armed usage-limit wait, as provider-usage publishes it; empty while it isn't installed. */
export function usePausedSessions(): Readonly<Record<string, PausedSession>> {
	return usePageSlot(UsageRecoverySlot)[0].bySession;
}

const isOfLimit = (condition: Condition): boolean =>
	(condition.kind === "waiting" && condition.on === "provider") ||
	condition.kind === "stalled" ||
	(condition.kind === "unknown" && condition.of === "limits");

/** The active non-blocked wait of a working task whose last turn failed, if any. */
export function pausedOf(task: Ticket, bySession: Readonly<Record<string, PausedSession>>): PausedSession | undefined {
	if (task.workState !== "working" || task.execution !== "failed" || task.childSession === null) return undefined;
	const { condition } = task;
	// What the server says besides a limit is the nearer reason.
	if (condition !== undefined && isHeldUp(condition) && !isOfLimit(condition)) return undefined;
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
	decision: <path d="m9 2.4 6.6 6.6L9 15.6 2.4 9zM9 6.5v3.2M9 11.8v.01" />,
	document: <path d="M4.5 2.5h6l3 3v10h-9zM10.5 2.5v3h3M6.8 9h4.4M6.8 11.8h4.4" />,
	link: (
		<path d="M7.6 10.4 10.4 7.6M8.2 5.4l1.4-1.4a3 3 0 0 1 4.3 4.3l-1.4 1.4M9.8 12.6 8.4 14a3 3 0 0 1-4.3-4.3l1.4-1.4" />
	),
	check: <path d="m4.5 9.4 3 3 6-6.6" />,
	edit: (
		<path d="M9.5 3.5H5A1.8 1.8 0 0 0 3.2 5.3v7.9A1.8 1.8 0 0 0 5 15h7.9a1.8 1.8 0 0 0 1.8-1.8V8.6M7 11.2l.4-2.2L13 3.4l1.8 1.8L9.2 10.8z" />
	),
	rules: (
		<>
			<path d="M3 5.5h5M12 5.5h3M3 12.5h3M10 12.5h5" />
			<circle cx="10" cy="5.5" r="1.9" />
			<circle cx="8" cy="12.5" r="1.9" />
		</>
	),
	fresh: (
		<>
			<path d="M14.4 8.2A5.6 5.6 0 1 0 13 12.8" />
			<path d="M14.8 4.6v3.8H11" />
		</>
	),
	merge: (
		<>
			<circle cx="5" cy="4" r="1.8" />
			<circle cx="5" cy="14" r="1.8" />
			<circle cx="13" cy="9.5" r="1.8" />
			<path d="M5 5.8v6.4M5 5.8c.4 2.6 2.6 3.7 6.2 3.7" />
		</>
	),
	pull: (
		<>
			<circle cx="5" cy="4" r="1.8" />
			<circle cx="5" cy="14" r="1.8" />
			<circle cx="13" cy="14" r="1.8" />
			<path d="M5 5.8v6.4M13 12.2V7a2 2 0 0 0-2-2H8.6M10.4 3 8.4 5l2 2" />
		</>
	),
	back: <path d="M14 9H4M8 5 4 9l4 4" />,
	forward: <path d="M4 9h10M10 5l4 4-4 4" />,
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
} as const satisfies Readonly<Record<Ticket["execution"], SignName>>;

/** Where a ticket stands, as a sign: its thread's own work, its subagents', or what it waits for. */
export function StateSign({
	ticket,
	group,
	outage,
}: {
	readonly ticket: PageTicket;
	readonly group: Group;
	readonly outage?: Outage | undefined;
}) {
	const sessions = usePausedSessions();
	if (group === "closed" || !hasDetails(ticket)) {
		const how = ticket.shipped?.how;
		return (
			<Sign
				name={how === "merge" || how === "pull" ? how : ticket.workState === "cancelled" ? "cancelled" : "resolved"}
			/>
		);
	}
	const paused = pausedOf(ticket, sessions);
	if (outage !== undefined) return <Sign name="waiting" warm />;
	if (paused) return <Sign name="waiting" warm={paused.longWait} />;
	const { workState, execution } = ticket;
	const name = (): SignName => {
		switch (group) {
			case "needs":
				return workState === "failed" ? "failed" : "needs";
			case "asks":
				return "needs";
			case "ready":
				if (ticket.shipProblem === undefined) return "ready";
				return isBlocked(ticket) ? "needs" : "failed";
			case "queued":
				return "queued";
			case "working":
				if (isBlocked(ticket)) return "waiting";
				if (workState !== "working") return "working";
				// Its turn may still run, with a machine that is out of reach.
				return (execution === "busy" || execution === "subagents_working") &&
					ticket.condition !== undefined &&
					isHeldUp(ticket.condition)
					? "paused"
					: EXECUTION_SIGN[execution];
		}
	};
	return <Sign name={name()} warm={isStopped(ticket, group)} />;
}

/** Whether a ticket stopped short of the person's part: they have to do more than say yes to finished work. */
export const isStopped = ({ shipProblem }: Ticket, group: Group) =>
	group === "needs" || group === "asks" || (group === "ready" && shipProblem !== undefined);

const STANDING_SIGN = {
	line: "queued",
	blocked: "link",
	held: "paused",
	manual: "queued",
	machine: "waiting",
	deploying: "waiting",
} as const;
export const StandingSign = ({ standing }: { readonly standing: Standing }) => (
	<Sign name={STANDING_SIGN[standing.kind]} />
);

export function useStandingWords(): (standing: Standing) => string {
	const { t } = useMessages(messages);
	return (standing) => {
		switch (standing.kind) {
			case "line":
				return standing.place === 1 ? t("upNext") : t("placeInLine", standing.place);
			case "blocked":
				return t(standing.cancelled ? "waitsOnCancelled" : "waitsOn", standing.by, standing.more);
			case "held":
				return t("ticketOnHold");
			case "machine":
				return t("waitsForMachine", standing.name);
			case "deploying":
				return standing.by === undefined ? t("waitsForTarget", standing.target) : t("waitsForDeploy", standing.by);
			case "manual":
				return t("startsByHand");
		}
	};
}

const twoDigits = (value: number) => String(value).padStart(2, "0");
function Elapsed({ since }: { readonly since: number }) {
	const seconds = Math.max(0, Math.floor((useSeconds() - since) / 1000));
	const minutes = Math.floor(seconds / 60);
	return minutes < 60
		? `${minutes}:${twoDigits(seconds % 60)}`
		: `${Math.floor(minutes / 60)}h ${twoDigits(minutes % 60)}m`;
}

/** How long a thread has worked, or when its ticket last changed. */
export function TicketTime({ ticket, group }: { readonly ticket: Ticket; readonly group: Group }) {
	const { t } = useMessages(messages);
	const checks = group === "working" && ticket.checkAt != null ? t("checksAt", formatTime(ticket.checkAt)) : undefined;
	return (
		<span className={styles.time} title={checks}>
			{group === "working" && ticket.workState !== "ready" && ticket.workState !== "needs_you" ? (
				<Elapsed since={attemptOf(ticket)?.startedAt ?? ticket.createdAt} />
			) : (
				<TimeAgo at={ticket.shipped?.at ?? ticket.updatedAt} />
			)}
		</span>
	);
}

/** Why a ticket's work goes on or doesn't, in words. */
export function useConditionWords(): (condition: Condition) => string {
	const { locale } = useMessages(messages);
	const text = useMessageText();
	return useCallback(
		(condition) =>
			text(
				conditionWords(condition, (at) =>
					resetClock(at, locale, new Date(at).toDateString() !== new Date().toDateString()),
				),
			),
		[text, locale],
	);
}

/** Its line in an open ticket, the same value that the agents' tools give. */
export function ConditionLine({ ticket: { condition } }: { readonly ticket: Ticket }) {
	const words = useConditionWords();
	if (condition === undefined) return null;
	const isBad = condition.kind === "offline" || condition.kind === "stalled";
	return (
		<p
			aria-live="polite"
			className={isBad ? undefined : styles.quiet}
			data-chief-condition={condition.kind}
			data-selectable=""
			data-warm={isBad ? "" : undefined}
		>
			{words(condition)}
		</p>
	);
}

/** What a ticket's thread does or waits for, in one line. */
export function useTicketLine(): (ticket: Ticket, group: Group, outage: Outage | undefined) => string {
	const { t, locale } = useMessages(messages);
	const bySession = usePausedSessions();
	const conditionLine = useConditionWords();
	return useCallback(
		(ticket, group, outage) => {
			if (outage !== undefined) return t("waitsForMachine", outage.name);
			const paused = pausedOf(ticket, bySession);
			if (paused)
				return t(
					paused.longWait ? "waitingLong" : "waitingReset",
					resetClock(paused.resetAt, locale, paused.longWait),
				);
			const { workState, execution, latestReport, shipProblem, shipAs, activityLine, subagentCount } = ticket;
			if (group === "asks") return t("asksInThread");
			switch (workState) {
				case "needs_you": {
					if (group === "working") return t("chiefAnswers");
					const asked = questionOf(ticket);
					return (asked?.rest ?? asked?.words) || t("needsYou");
				}
				case "failed":
					return latestReport?.outcome ?? activityLine ?? t("errorLaunch");
				case "ready":
					if (isBlocked(ticket)) return shipProblem?.decision ?? t("waitsForChanges");
					if (shipProblem !== undefined) return t(REFUSAL_WORDS[shipProblem.reason]);
					if (awaitsMergeCheck(ticket)) return t("checksMerge");
					return t(group === "ready" ? "readyForReview" : "chiefReviews");
				case "shipping":
					return t(shipAs === "pull" ? "opensPull" : "merges");
				case "launching":
					return t("stateLaunching");
			}
			if (ticket.condition !== undefined && isHeldUp(ticket.condition)) return conditionLine(ticket.condition);
			switch (execution) {
				case "subagents_working":
					return subagentCount === undefined ? t("executionBusy") : t("executionSubagents", subagentCount);
				case "busy":
					return activityLine ?? t("executionBusy");
				case "failed":
					return t("executionFailed");
				case "stopped":
					return t("executionStopped");
				case "archived":
					return t("executionArchived");
				default:
					return activityLine ?? t("executionIdle");
			}
		},
		[t, locale, bySession, conditionLine],
	);
}

export const SLOT_WORDS = {
	lead: ["lead", "leadDoes"],
	worker: ["simple", "simpleDoes"],
} as const satisfies Readonly<Record<TicketSlot, readonly [string, string]>>;
export const TICKET_SLOTS = ["lead", "worker"] as const satisfies readonly TicketSlot[];

/** How a thread works, as a ticket's sentence says it. */
export const MODE_SAYS = {
	solo: "alone",
	team: "withTeam",
	relay: "inRelay",
} as const satisfies Readonly<Record<Mode, string>>;

/** Whether a thread explores the design before it builds: the choice's name, what it means, and what the sentence says. */
export const DESIGN_WORDS = {
	first: ["designFirst", "designFirstDoes", "saysDesignFirst"],
	settled: ["designSettled", "designSettledDoes", "saysDesignSettled"],
} as const;

/** When a design is prototyped, and who chooses it: the choice's name, what it means, and what the sentence says. */
export const WHEN_WORDS = {
	auto: ["designAuto", "designAutoDoes", "saysDesignAuto"],
	ui: ["designUi", "designUiDoes", "saysDesignUi"],
	asked: ["designAsked", "designAskedDoes", "saysDesignAsked"],
	never: ["designNever", "designNeverDoes", "saysDesignNever"],
} as const satisfies Readonly<Record<DesignRules["when"], readonly [string, string, string]>>;
export const APPROVER_WORDS = {
	person: ["approverPerson", "approverPersonDoes", "saysApproverPerson"],
	chief: ["approverChief", "approverChiefDoes", "saysApproverChief"],
	major: ["approverMajor", "approverMajorDoes", "saysApproverMajor"],
} as const satisfies Readonly<Record<DesignRules["approver"], readonly [string, string, string]>>;
export const VARIANTS = ["2", "3", "4", "5"] as const;

/** Who chooses the design of this very ticket, in the words of its sentence. */
export const chooserWords = (ticket: Ticket, project?: DesignRules) => {
	if (chooserOf(ticket, project) === "chief" && choosesNow(ticket, project) === "person") return "saysYoursNow";
	const { approver } = designRulesOf(ticket, project);
	if (approver !== "major" || ticket.design === undefined) return APPROVER_WORDS[approver][2];
	return chooserOf(ticket, project) === "chief" ? "saysMajorChief" : "saysMajorYou";
};

/** The choices of the design rules, as every place names them. */
export function useDesignChoices() {
	const { t } = useMessages(messages);
	return {
		whens: (["auto", "ui", "asked", "never"] as const).map((id) => ({
			id,
			name: t(WHEN_WORDS[id][0]),
			does: t(WHEN_WORDS[id][1]),
		})),
		approvers: (["person", "chief", "major"] as const).map((id) => ({
			id,
			name: t(APPROVER_WORDS[id][0]),
			does: t(APPROVER_WORDS[id][1]),
		})),
	};
}

/** Each way to ship: its name, what it means, and what a ticket's sentence says of it. */
export const SHIP_WORDS = {
	ask: ["shipAsk", "shipAskDoes", "saysAsk"],
	pull: ["shipPull", "shipPullDoes", "saysPull"],
	merge: ["shipMerge", "shipMergeDoes", "saysMerge"],
} as const satisfies Readonly<Record<Ship, readonly [string, string, string]>>;

export const REFUSAL_WORDS = {
	dirty: "refusalDirty",
	moved: "refusalMoved",
	protected: "refusalProtected",
	"no-remote": "refusalNoRemote",
	"no-github": "refusalNoGithub",
	"old-git": "refusalOldGit",
	"base-in-use": "refusalBaseInUse",
	failed: "refusalFailed",
} as const satisfies Readonly<Record<ShipRefusal, string>>;

export const EVENT_WORDS = {
	started: "eventStarted",
	reminded: "eventReminded",
	stalled: "eventStalled",
	told: "eventTold",
	asked: "eventAsked",
	blocked: "eventBlocked",
	answered: "eventAnswered",
	answerTakenBack: "eventAnswerTakenBack",
	reported: "eventReported",
	failed: "eventFailed",
	returned: "eventReturned",
	notPassed: "eventNotPassed",
	passed: "eventPassed",
	accepted: "eventAccepted",
	conflict: "eventConflict",
	mergeUnknown: "eventMergeUnknown",
	refused: "eventRefused",
	shipped: "shipped",
	takenBack: "takenBack",
	closed: "closed",
} as const satisfies Readonly<Record<TicketEvent["kind"], string>>;

/** The ways to ship, with why one can't work here. */
export function useShipChoices(ways: ShipWays | undefined): readonly Choice<Ship>[] {
	const { t } = useMessages(messages);
	return (["ask", "pull", "merge"] as const).map((id) => {
		const reason = id === "ask" ? null : (ways?.[id] ?? null);
		return {
			id,
			name: t(SHIP_WORDS[id][0]),
			does: t(SHIP_WORDS[id][1]),
			refused: reason === null ? undefined : t(REFUSAL_WORDS[reason]),
		};
	});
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
	const box = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		// With no motion, no transition ends.
		if (!open && box.current!.getAnimations().length === 0) setDrawn(false);
	}, [open]);
	return (
		<div
			className={styles.fold}
			data-open={open ? "" : undefined}
			inert={!open}
			onTransitionEnd={(event) => {
				// The shorter fade ends before it has folded.
				if (event.target === event.currentTarget && event.propertyName === "grid-template-rows" && !open)
					setDrawn(false);
			}}
			ref={box}
		>
			<div>{drawn ? children : null}</div>
		</div>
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

/**
 * At a press on a way to `session`, asks for what its screen draws first and says where the press goes, which the page
 * shows meanwhile. A way to one message says the conversation it is in and the name on it.
 */
export function usePressThread() {
	const preHold = usePreHold();
	const names = useNames();
	const project = useContext(BoardProject);
	const rows = useRows(project);
	const [, setDestination] = usePageSlot(Destination);
	return (session: SessionId, message?: { readonly conversation: ConversationKey; readonly name: string }) => {
		const row = rows?.find(({ workspace }) => workspace === session);
		preHoldLocate(preHold, { kind: "workspace", workspace: session });
		preholdSession(
			preHold,
			session,
			message?.conversation ?? (row?.presence.kind === "present" ? mainOf(row.presence) : undefined),
		);
		const name = message?.name ?? (row && names.place(row.kind, row.name));
		if (name !== undefined) setDestination({ session, name, project: row && project });
	};
}

export function useOpenThread() {
	const links = useLinks();
	const press = usePressThread();
	return (session: SessionId) => {
		press(session);
		links.open({ kind: "workspace", workspace: session });
	};
}

/** Whether a click on a link is followed here: one with a key held opens elsewhere. */
export const followsHere = ({ metaKey, ctrlKey, shiftKey, altKey }: MouseEvent) =>
	!(metaKey || ctrlKey || shiftKey || altKey);

export function OpenThread({ ticket, look }: { readonly ticket: Ticket; readonly look?: "line" }) {
	const { t } = useMessages(messages);
	const open = useOpenThread();
	const session = openThreadOf(ticket);
	return session === null ? null : (
		<WhileReadable session={session}>
			<Act data-chief-open={ticket.id} look={look ?? "plain"} onClick={() => open(session)}>
				{t("openThread")}
			</Act>
		</WhileReadable>
	);
}

/** A field for words, in the draft a ticket's question shares wherever it is open. */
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

/** What a thread is told to do. `goal: false` where the goal stands beside it. */
export function Brief({ ticket, goal = true }: { readonly ticket: Ticket; readonly goal?: boolean }) {
	const { t } = useMessages(messages);
	const lines = [
		["goal", goal ? ticket.goal : undefined],
		["context", ticket.context],
		["constraints", ticket.constraints],
		["claims", ticket.claims?.join(", ")],
		["doneWhen", ticket.done],
		["proof", ticket.proof],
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

const mainButton = (row: Element | null, rows: string) =>
	row?.matches(rows) === true ? row.querySelector<HTMLElement>("button") : null;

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

export type Choice<Id extends string> = {
	readonly id: Id;
	readonly name: ReactNode;
	readonly does?: string;
	/** Why it can't be chosen. */
	readonly refused?: string | undefined;
};

/** One of a few, each with what it means. */
export function Radios<Id extends string>({
	name,
	label,
	choices,
	chosen,
	onChoose,
}: {
	readonly name: string;
	readonly label: string;
	readonly choices: readonly Choice<Id>[];
	readonly chosen: Id | undefined;
	readonly onChoose: ((id: Id) => void) | undefined;
}) {
	const group = useId();
	return (
		<div aria-label={label} className={styles.radios} data-chief-radios={name} role="radiogroup">
			{choices.map(({ id, name: title, does, refused }) => (
				<label className={styles.radio} data-chief-choice={id} key={id}>
					<input
						checked={id === chosen}
						disabled={onChoose === undefined || refused !== undefined}
						name={group}
						onChange={() => onChoose?.(id)}
						type="radio"
					/>
					<span>
						{title}
						{does === undefined && refused === undefined ? null : <small>{refused ?? does}</small>}
					</span>
				</label>
			))}
		</div>
	);
}

/** Any of several. */
export function Checks<Id extends string>({
	name,
	label,
	choices,
	chosen,
	onChoose,
}: {
	readonly name: string;
	readonly label: string;
	readonly choices: readonly Choice<Id>[];
	readonly chosen: readonly Id[];
	readonly onChoose: (chosen: readonly Id[]) => void;
}) {
	return (
		<fieldset aria-label={label} className={styles.radios} data-chief-checks={name}>
			{choices.map(({ id, name: title, does }) => (
				<label className={styles.radio} data-chief-choice={id} key={id}>
					<input
						checked={chosen.includes(id)}
						onChange={({ target }) =>
							onChoose(target.checked ? [...chosen, id] : chosen.filter((each) => each !== id))
						}
						type="checkbox"
					/>
					<span>
						{title}
						{does === undefined ? null : <small>{does}</small>}
					</span>
				</label>
			))}
		</fieldset>
	);
}

/** One of a few short ones. */
export function Segments<Id extends string>({
	name,
	label,
	choices,
	chosen,
	onChoose,
}: {
	readonly name: string;
	readonly label: string;
	readonly choices: readonly Choice<Id>[];
	readonly chosen: Id;
	readonly onChoose: ((id: Id) => void) | undefined;
}) {
	return (
		<SegmentedControl.Root<Id>
			aria-label={label}
			className={styles.segments}
			data-chief-segments={name}
			density="compact"
			disabled={onChoose === undefined}
			onValueChange={([next]) => {
				if (next !== undefined) onChoose?.(next);
			}}
			value={[chosen]}
		>
			{choices.map((choice) => (
				<SegmentedControl.Item data-chief-choice={choice.id} key={choice.id} value={choice.id}>
					{choice.name}
				</SegmentedControl.Item>
			))}
		</SegmentedControl.Root>
	);
}

/** A small panel at its button: a word of a sentence that can change, or a question of the header. */
export function Pop({
	name,
	label,
	trigger,
	className,
	own = false,
	onClose,
	children,
}: {
	readonly name: string;
	readonly label: string;
	readonly trigger: ReactNode;
	readonly className?: string | undefined;
	/** What it says holds only here. */
	readonly own?: boolean;
	/** Also when it goes away while it is open. */
	readonly onClose?: () => void;
	readonly children: ReactNode | ((close: () => void) => ReactNode);
}) {
	const popup = usePopup();
	const closed = useEffectEvent(() => onClose?.());
	useEffect(() => (popup.open ? () => closed() : undefined), [popup.open]);
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={
					<button
						className={className ?? styles.word}
						data-chief-pop={name}
						data-own={own ? "" : undefined}
						title={label}
						type="button"
					/>
				}
			>
				{trigger}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" sideOffset={6}>
					<Popover.Popup aria-label={label} className={styles.pop} data-chief-popup={name}>
						{typeof children === "function" ? children(() => popup.onOpenChange(false)) : children}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** What opens over the page's end; the page closes it with Escape. The focus goes in, and back to `opener`, or to `main` where that is gone. */
export function Drawer({
	name,
	title,
	wide = false,
	opener,
	main,
	onClose,
	children,
}: {
	readonly name: string;
	readonly title: string;
	/** For what needs more room than a list of settings. */
	readonly wide?: boolean;
	readonly opener: RefObject<HTMLElement | null>;
	readonly main: RefObject<HTMLElement | null>;
	readonly onClose: () => void;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const at = useRef<HTMLElement>(null);
	useEffect(() => {
		const first = at.current?.querySelector<HTMLElement>('[data-chief-segments="shelf"] button');
		(first ?? at.current)?.focus({ preventScroll: true });
		return () => {
			const back = opener.current?.isConnected === true ? opener.current : main.current;
			back?.focus({ preventScroll: true });
		};
	}, [opener, main]);
	return (
		<aside
			aria-label={title}
			className={styles.drawer}
			data-chief-drawer={name}
			data-wide={wide ? "" : undefined}
			ref={at}
			tabIndex={-1}
		>
			<header>
				<h2>{title}</h2>
				<button
					aria-label={t("close")}
					className={styles.iconButton}
					data-chief-close=""
					onClick={onClose}
					type="button"
				>
					<CloseIcon />
				</button>
			</header>
			{children}
		</aside>
	);
}
