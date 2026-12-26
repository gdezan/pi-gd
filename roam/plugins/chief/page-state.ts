// What the page reads of Chief and of Orchestrate, and what the transcript's cards and the overview share about a thread.
import { idOf, PI_WORKSPACE, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	inEffectOf,
	type Read,
	slotOf,
	useHeld,
	useHost,
	useMe,
	usePageSlot,
	useThing,
	useThings,
	useWorkspace,
	plugin as webPlugin,
} from "@earendil-works/pi-roam/v1/web";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo, useSyncExternalStore } from "react";
import { NOTHING_CHOSEN, OrchestrationKind, SessionOrchestration } from "../orchestrate/contract.ts";
import {
	type AttemptRecord,
	type ChiefBoardData,
	ChiefKind,
	type ChiefTask,
	type NextChiefChoice,
	type QueueOptions,
} from "./contract.ts";
import { autoPulls, blockerOf, pullableIn, queuedIn } from "./queue.ts";

const page = webPlugin("gdezan.chief");

const INFO = ["info"] as const;
const BOARD = ["board"] as const;
const NEXT = ["next"] as const;
const ROLES_READ = ["roles"] as const;
const CHOSEN = ["chosen"] as const;

export const NOTHING_NEXT: NextChiefChoice = { on: false, childLeadModel: null };

/** Pi's own id, which a thing's params need in place of `PI_WORKSPACE`. */
function usePi(): WorkspaceId | undefined {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	return pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
}

/** The board in effect at a workspace or in a session, or why there is none to show. */
export function useChiefBoard(workspace: WorkspaceId) {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const top = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(workspace, { kind: ChiefKind });
	const row = listed.kind === "ready" ? inEffectOf(listed.rows, ChiefKind.name) : undefined;
	const thing = row === undefined ? undefined : idOf(ChiefKind, row);
	const hold = useThing(ChiefKind, workspace, thing, BOARD);
	const board = hold.kind === "ready" ? hold.held.data.board : undefined;
	for (const each of [pi, listed]) if (each.kind !== "ready") return each;
	if (thing === undefined) return { kind: "unavailable", why: undefined } as const;
	if (hold.kind !== "ready") return hold;
	const { held } = hold;
	const home = row?.from ?? workspace;
	/** `project`: where its thing is; none for Pi's own board, which applies where Chief was never used. */
	const project = home === top ? undefined : home;
	return { kind: "ready", held, board: board!, can: held.can, project } as const;
}
type BoardHold = ReturnType<typeof useChiefBoard>;
export type ChiefBoard = Extract<BoardHold, { kind: "ready" }>;
export type HeldBoard = ChiefBoard["held"];

/** The board for what draws nothing without one. */
export function useReadyBoard(workspace: WorkspaceId): ChiefBoard | undefined {
	const hold = useChiefBoard(workspace);
	return hold.kind === "ready" ? hold : undefined;
}

/** Whether a session stands in Pi itself, where Chief has no project to work in. */
export function useOutsideProject(session: SessionId): boolean {
	const pi = usePi();
	const place = useWorkspace(session, INFO);
	return place.kind === "ready" && place.held.data.info.parent === pi;
}

/** The board a session's header speaks of: none until Chief is used in the project or in the session. */
export function useHeaderBoard(session: SessionId): ChiefBoardData | undefined {
	const found = useReadyBoard(session);
	return found && (found.project !== undefined || isOn(found.board, session)) ? found.board : undefined;
}

function useSeeded<const R extends Read<typeof ChiefKind.contract>>(read: R) {
	const at = usePi();
	const listed = useThings(PI_WORKSPACE, { kind: ChiefKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(ChiefKind, row);
	const hold = useThing(ChiefKind, at ?? PI_WORKSPACE, thing, read);
	return hold.kind === "ready" ? hold.held : undefined;
}

/** What the person chose on the start screen, for the session they start next. */
export function useChiefNext() {
	const me = useMe();
	const held = useSeeded(NEXT);
	const start = held?.can.start;
	if (me?.kind !== "person" || held === undefined || start === undefined) return undefined;
	return { held, chosen: held.data.next[me.person] ?? NOTHING_NEXT, start };
}

/** Whose models are offered: a session's `own`, and elsewhere those of a `new` one. */
export type Agents = "own" | "new";

/** The model a new thread starts with where neither the session nor the project's board chose one. */
export function useDefaultLead(workspace: WorkspaceId, agents: Agents): ModelChoice | null {
	const seeded = useSeeded(BOARD)?.data.board.childLeadModel ?? null;
	const nearest = useNearestDefaults(workspace);
	const offered = useSessionModels(workspace, agents);
	const session = nearest.kind === "ready" ? (nearest.defaults?.model ?? null) : null;
	return seeded ?? session ?? firstOffered(offered.kind === "ready" ? offered.rows : undefined);
}

function useOrchestration<const R extends Read<typeof OrchestrationKind.contract>>(read: R, wanted = true) {
	const at = usePi();
	const listed = useThings(PI_WORKSPACE, { kind: OrchestrationKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined || !wanted ? undefined : idOf(OrchestrationKind, row);
	const hold = useThing(OrchestrationKind, at ?? PI_WORKSPACE, thing, read);
	return hold.kind === "ready" ? hold.held : undefined;
}

/** Orchestrate's default models; `undefined` while they load. */
export function useOrchestrateDefaults() {
	const held = useOrchestration(ROLES_READ);
	return held === undefined ? undefined : { roles: held.data.roles, edit: held.can.edit };
}

/**
 * What a session chose of Orchestrate or, with no session, what the person chose for the one they start next. `chosen`
 * is `undefined` while it loads, `null` without Orchestrate.
 */
export function useOrchestrateState(session: SessionId | undefined) {
	const seeded = useOrchestration(NEXT, session === undefined);
	const me = useMe();
	const hold = useHeld(SessionOrchestration, session === undefined ? undefined : { session }, CHOSEN);
	if (session === undefined) {
		const start = seeded?.can.start;
		const known = me?.kind === "person" && seeded !== undefined && start !== undefined;
		return {
			chosen: known ? (seeded.data.next[me.person] ?? NOTHING_CHOSEN) : undefined,
			send: undefined,
			start,
		};
	}
	const held = hold.kind === "ready" ? hold.held : undefined;
	const chosen = held === undefined ? (hold.kind === "loading" ? undefined : null) : (held.data.chosen ?? undefined);
	return { chosen, send: held?.can.send, start: undefined };
}

/** A model's name as its provider gives it. */
export function useModelName(workspace: WorkspaceId, agents: Agents): (choice: ModelChoice) => string {
	const offered = useSessionModels(workspace, agents);
	const rows = offered.kind === "ready" ? offered.rows : undefined;
	return useMemo(
		() =>
			({ provider, model }) =>
				rows?.find((each) => each.provider === provider)?.models.find((each) => each.model === model)?.name ??
				model,
		[rows],
	);
}

export type Group = "needs" | "ready" | "working" | "queued" | "resolved";
const GROUP: Readonly<Record<ChiefTask["workState"], Group>> = {
	queued: "queued",
	launching: "working",
	working: "working",
	needs_you: "needs",
	// It goes on only once somebody writes to it or cancels it.
	failed: "needs",
	ready: "ready",
	resolved: "resolved",
	cancelled: "resolved",
};
export const groupOf = (task: ChiefTask): Group => GROUP[task.workState];

export type Groups = Readonly<Record<Group, readonly ChiefTask[]>>;

/** The tasks by where they stand: what waits longest first, what was settled last first, the queue in its order. */
export function groupsOf(board: ChiefBoardData, owner?: SessionId): Groups {
	const groups: Record<Group, ChiefTask[]> = { needs: [], ready: [], working: [], queued: [], resolved: [] };
	const isTheirs = ({ ownerChief }: ChiefTask) => owner === undefined || ownerChief === owner;
	for (const task of Object.values(board.tasks)) if (isTheirs(task)) groups[groupOf(task)].push(task);
	groups.queued = queuedIn(board).filter(isTheirs);
	for (const group of [groups.needs, groups.ready]) group.sort((a, b) => a.updatedAt - b.updatedAt);
	groups.working.sort((a, b) => a.createdAt - b.createdAt);
	groups.resolved.sort((a, b) => b.updatedAt - a.updatedAt);
	return groups;
}

export const waitingIn = ({ needs, ready }: Groups) => needs.length + ready.length;
/** A Chief's threads that go on or wait for an answer; a queued task has none yet. */
export const activeOf = ({ working, needs }: Groups) => [...working, ...needs];

export const attemptOf = (task: ChiefTask): AttemptRecord | undefined => task.attempts.at(-1);

/** What can still be undone of the person's last word on a task. */
export function undoOf(task: ChiefTask): "accept" | "answer" | undefined {
	if (task.previousWorkState === undefined) return undefined;
	if (task.acceptedAt !== null) return "accept";
	return task.decisionAnswer === null ? undefined : "answer";
}

export const isOn = (board: ChiefBoardData, session: SessionId) => board.chiefs[session]?.on === true;

/** The Chiefs that are on, the one switched last first. */
export const chiefsOn = ({ chiefs }: ChiefBoardData): SessionId[] =>
	(Object.keys(chiefs) as SessionId[])
		.filter((session) => chiefs[session]!.on)
		.sort((a, b) => chiefs[b]!.updatedAt - chiefs[a]!.updatedAt);

/** Whose a ticket added here is: the session's own Chief, else (on a project's own board) one that is on, else any. */
export const queueOwner = (board: ChiefBoardData, session?: SessionId, allowOther = true): SessionId | undefined =>
	session !== undefined && isOn(board, session)
		? session
		: allowOther
			? (chiefsOn(board)[0] ?? (Object.keys(board.chiefs)[0] as SessionId | undefined))
			: undefined;

export const nextAutoPullId = (board: ChiefBoardData): string | undefined => pullableIn(board)[0]?.id;

/** Where a queued task stands: auto-pull starts the first `line`, a `manual` one starts only by hand. */
export type Standing =
	| { readonly kind: "line"; readonly place: number }
	| { readonly kind: "blocked"; readonly by: string }
	| { readonly kind: "held" | "manual" };
export function standingOf(board: ChiefBoardData, task: ChiefTask): Standing {
	const by = blockerOf(board, task);
	if (by !== undefined) return { kind: "blocked", by: board.tasks[by]?.title ?? "" };
	if (task.holdQueue === true) return { kind: "held" };
	if (!autoPulls(board)) return { kind: "manual" };
	return { kind: "line", place: pullableIn(board).findIndex(({ id }) => id === task.id) + 1 };
}

export type Draft = {
	readonly picked?: string;
	/** `answer`: in words instead of a choice; `return`: what to fix. */
	readonly mode?: "answer" | "return";
	readonly text: string;
};
/** By task, so a question open in the transcript and in the overview is one question. */
const DraftOf = page.pageSlot<Draft>("draft", { initial: { text: "" } });
export const useDraft = (task: string) => usePageSlot(DraftOf, task);

export type TicketChanges = Omit<QueueOptions, "taskId" | "expectedRevision">;
export type TicketDraft = {
	/** The ticket as the changes were made to it. */
	readonly base: ChiefTask;
	readonly changes: TicketChanges;
	/** Why the last save failed. */
	readonly failed?: string;
};
/** By task, so what is not saved outlives its pane, and the ticket's time in the queue. */
const TicketDraftOf = page.pageSlot<TicketDraft | undefined>("ticket-draft", { initial: undefined });
/** `read`: as it is now, also in a call that outlives the component. */
export function useTicketDraft(task: string) {
	const { read } = slotOf(useHost(), TicketDraftOf, task);
	const [draft, setDraft] = usePageSlot(TicketDraftOf, task);
	return { draft, setDraft, read };
}

export type Done = { readonly task: string; readonly at: number };
/** The task last answered or accepted on this page, which the overview offers to undo. */
const LastDone = page.pageSlot<Done | undefined>("done", { initial: undefined });
export const useLastDone = () => usePageSlot(LastDone);

/** What is unfolded in one overview or card, kept while its pane is behind another. */
const Unfolded = page.pageSlot<string>("unfolded", { initial: "" });
export const useUnfolded = (place: string) => usePageSlot(Unfolded, place);

/** A header may stand outside its session's area, which alone can open a pane: the area leaves its opener here. */
function paneOpeners() {
	const openers = new Map<SessionId, () => void>();
	return {
		offer: (session: SessionId, open: () => void) => {
			openers.set(session, open);
			return () => {
				if (openers.get(session) === open) openers.delete(session);
			};
		},
		open: (session: SessionId) => openers.get(session)?.(),
	};
}

export const OverviewPane = page.sidePart<undefined>("overview");
export const { offer: offerOverview, open: openOverview } = paneOpeners();
export const BoardPane = page.sidePart<undefined>("board");
export const { offer: offerBoard, open: openBoard } = paneOpeners();

const clockListeners = new Set<() => void>();
let now = Date.now();
let ticking: ReturnType<typeof setInterval> | undefined;
/** The time, each second. */
export const useSeconds = () =>
	useSyncExternalStore(
		(listener) => {
			clockListeners.add(listener);
			if (ticking === undefined) {
				now = Date.now();
				ticking = setInterval(() => {
					now = Date.now();
					for (const each of clockListeners) each();
				}, 1000);
			}
			return () => {
				clockListeners.delete(listener);
				if (clockListeners.size > 0) return;
				clearInterval(ticking);
				ticking = undefined;
			};
		},
		() => (ticking === undefined ? Math.floor(Date.now() / 1000) * 1000 : now),
	);
