// What the page reads of a project's Chief, of the rules every project shares and of what the project's git can do.
import { idOf, PI_WORKSPACE, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type Held,
	inEffectOf,
	slotOf,
	type Target,
	useAction,
	useHost,
	usePageSlot,
	useThing,
	useThings,
	useWorkspace,
	plugin as webPlugin,
} from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { type SessionModelsHold, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ShipWays } from "../gd-git/worktrees/contract.ts";
import { useDefaults } from "../orchestrate/contract.web.ts";
import {
	type AttemptRecord,
	ChiefKind,
	type ClosedTicket,
	hasDetails,
	type Lead,
	type Outage,
	type OwnRules,
	type PageBoard,
	type PageTicket,
	type Rules,
	type Ticket,
	type TicketChange,
} from "./contract.ts";
import { blockersOf, deployBefore, isHeld, outageOf, queuedIn, startableIn } from "./queue.ts";
import { rulesOf } from "./rules.ts";
import { openQuestions, waitsForYou } from "./standing.ts";

const page = webPlugin("gdezan.chief");

export const READ = ["overview", "lead"] as const;
export type HeldChief = Held<typeof ChiefKind.contract, typeof READ>;

const INFO = ["info"] as const;
const BOARD_READ = ["overview"] as const;

/** Pi's own id, which a thing's params need in place of `PI_WORKSPACE`. */
export function usePi(): WorkspaceId | undefined {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	return pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
}

/** A project's name; none while it loads. */
export function useProjectName(project: WorkspaceId): string | undefined {
	const place = useWorkspace(project, INFO);
	return place.kind === "ready" ? place.held.data.info.name : undefined;
}

/** The Chief thing in effect at a workspace or in a session: the project's own, or Pi's where Chief was never used. */
export function useThingInEffect(workspace: WorkspaceId) {
	const listed = useThings(workspace, { kind: ChiefKind });
	const row = listed.kind === "ready" ? inEffectOf(listed.rows, ChiefKind.name) : undefined;
	return row === undefined ? undefined : idOf(ChiefKind, row);
}

/** The Chief whose page the conversation stands in, so that its cards are there from the start. */
export const ChiefHere = createContext<HeldChief | undefined>(undefined);

/** The Chief of a session's project, for what its transcript shows. */
export function useChief(session: SessionId): HeldChief | undefined {
	const here = useContext(ChiefHere);
	const inEffect = useThingInEffect(session);
	const hold = useThing(ChiefKind, session, here === undefined ? inEffect : undefined, READ);
	return here ?? (hold.kind === "ready" ? hold.held : undefined);
}

/** Pi's own Chief thing, whose rules every project shares. */
export function useShared() {
	const at = usePi();
	const listed = useThings(PI_WORKSPACE, { kind: ChiefKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(ChiefKind, row);
	const hold = useThing(ChiefKind, at ?? PI_WORKSPACE, thing, BOARD_READ);
	return hold.kind === "ready" && thing !== undefined ? { thing, held: hold.held } : undefined;
}

/** What applies in a project whose own rules are `own`; `undefined` while the shared ones load. */
export function useRules(own: OwnRules): Rules | undefined {
	const shared = useShared()?.held.data.overview.rules;
	const defaults = useDefaults()?.data.overrides;
	return useMemo(
		() => (shared === undefined || defaults === undefined ? undefined : rulesOf(defaults, shared, own)),
		[defaults, shared, own],
	);
}

/** Which ways to ship can't work in a project, and why; `undefined` while its machine has not answered. */
export function useShipWays(held: HeldChief): ShipWays | undefined {
	const { read } = held.can;
	const out = Object.keys(held.data.overview.outages ?? {}).join();
	const { overlap } = useAction(held);
	const [ways, setWays] = useState<ShipWays>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: a machine that comes back is asked anew.
	useEffect(() => {
		if (read === undefined) return;
		let current = true;
		void overlap((ctx) => read.shipWays({}, ctx)).then((answer) => {
			if (current && answer.kind === "done") setWays(answer.value ?? undefined);
		});
		return () => {
			current = false;
		};
	}, [read, out, overlap]);
	return ways;
}

/** The models a project's threads may use, and what each is called, also where only another provider offers it. */
export function useModels(place: WorkspaceId): {
	readonly offered: SessionModelsHold;
	readonly nameOf: (choice: ModelChoice) => string;
} {
	const offered = useSessionModels(place, "new");
	const rows = offered.kind === "ready" ? offered.rows : undefined;
	const nameOf = useCallback(
		({ provider, model }: ModelChoice) => {
			const same = rows?.flatMap((row) =>
				row.models.filter((each) => each.model === model).map((each) => ({ row, each })),
			);
			return (same?.find(({ row }) => row.provider === provider) ?? same?.[0])?.each.name ?? model;
		},
		[rows],
	);
	return { offered, nameOf };
}

/** `asks`: its thread waits for an answer to a question of its own, asked there. */
export type Group = "needs" | "asks" | "ready" | "working" | "queued" | "closed";
export function groupOf(ticket: PageTicket, { threads }: Lead): Group {
	if (!hasDetails(ticket)) return "closed";
	switch (ticket.workState) {
		case "queued":
			return "queued";
		case "resolved":
		case "cancelled":
			return "closed";
	}
	if (waitsForYou(ticket)) return ticket.workState === "ready" ? "ready" : "needs";
	return threads.some(({ taskId, waits }) => taskId === ticket.id && waits) ? "asks" : "working";
}

/** The tickets by where they stand: what waits longest first, what was closed last first, the queue in its order. */
export function groupsOf(board: PageBoard, lead: Lead) {
	const groups: Record<Exclude<Group, "closed">, Ticket[]> & { closed: ClosedTicket[] } = {
		needs: [],
		asks: [],
		ready: [],
		working: [],
		queued: queuedIn(board).filter(hasDetails),
		closed: [],
	};
	for (const ticket of Object.values(board.tasks)) {
		if (!hasDetails(ticket)) groups.closed.push(ticket);
		else {
			const group = groupOf(ticket, lead);
			if (group !== "closed" && group !== "queued") groups[group].push(ticket);
		}
	}
	for (const group of [groups.needs, groups.asks, groups.ready]) group.sort((a, b) => a.updatedAt - b.updatedAt);
	groups.working.sort((a, b) => a.createdAt - b.createdAt);
	groups.closed.sort((a, b) => b.updatedAt - a.updatedAt);
	return groups;
}

/** What a ticket asks. `rest`: what that says after the ticket's title, where it starts with it. */
export function questionOf(ticket: Ticket) {
	const { title } = ticket;
	const words = openQuestions(ticket)[0]?.question;
	if (words === undefined) return undefined;
	const after = words.slice(title.length);
	if (!words.toLowerCase().startsWith(title.toLowerCase()) || /^[\p{L}\p{N}]/u.test(after)) return { words };
	const rest = after.replace(/^[\s\p{P}]+/u, "");
	return { words, rest: rest.charAt(0).toUpperCase() + rest.slice(1) };
}

/** The session of a ticket's thread, while it can be read: a closed ticket's is archived. */
export const openThreadOf = ({ workState, execution, childSession }: Ticket) =>
	workState === "resolved" || workState === "cancelled" || execution === "archived" ? null : childSession;

export const attemptOf = (ticket: Ticket): AttemptRecord | undefined => ticket.attempts.at(-1);

/** Where a queued ticket stands: the first in `line` starts next, a `manual` one starts only by hand. */
/** The outage that a ticket's line tells of. What it asks a person comes first. */
export const outageShown = (board: PageBoard, { id }: Ticket, group: Group): Outage | undefined =>
	group === "needs" || group === "asks" ? undefined : outageOf(board, id);

export type Standing =
	| { readonly kind: "line"; readonly place: number }
	/** `by`: the one that was cancelled, if any, which only a change of the ticket settles. `more`: how many besides. */
	| { readonly kind: "blocked"; readonly by: string; readonly more: number; readonly cancelled: boolean }
	| { readonly kind: "machine"; readonly name: string }
	/** Another deployment is in progress: `by` of this project, or one of another project to the same `target`. */
	| { readonly kind: "deploying"; readonly by?: string; readonly target: string }
	| { readonly kind: "held" | "manual" };
/** Not even by hand. */
export const cantStart = ({ kind }: Standing) => kind === "blocked" || kind === "deploying";
export function standingOf(board: PageBoard, ticket: Ticket, start: Rules["start"]): Standing {
	const blockers = blockersOf(board, ticket);
	const gone = blockers.find((id) => board.tasks[id]?.workState === "cancelled");
	const by = gone ?? blockers[0];
	if (by !== undefined)
		// One that waits in Tickets and is not on this board has only its id here.
		return {
			kind: "blocked",
			by: board.tasks[by]?.title ?? by,
			more: blockers.length - 1,
			cancelled: gone !== undefined,
		};
	const before = deployBefore(board, ticket);
	if (before !== undefined)
		return {
			kind: "deploying",
			target: before.target,
			...(before.other === undefined ? {} : { by: before.other.title }),
		};
	if (ticket.holdQueue === true) return { kind: "held" };
	if (start === "hand" || isHeld(ticket)) return { kind: "manual" };
	const outage = outageOf(board, ticket.id);
	if (outage !== undefined) return { kind: "machine", name: outage.name };
	// Deployments and the other tickets wait for places of their own.
	const line = startableIn(board).filter(({ deploy }) => (deploy === undefined) === (ticket.deploy === undefined));
	return { kind: "line", place: line.findIndex(({ id }) => id === ticket.id) + 1 };
}

export type Draft = {
	/** `answer`: in words instead of a choice; `return`: what to fix. */
	readonly mode?: "answer" | "return";
	readonly text: string;
};
/** By question or finished ticket, so one open in the conversation and in the column is one question. */
const DraftOf = page.pageSlot<Draft>("draft", { initial: { text: "" } });
export const useDraft = (of: string) => usePageSlot(DraftOf, of);

export type TicketChanges = Omit<TicketChange, "taskId" | "expectedRevision">;
export type TicketDraft = {
	/** The ticket as the changes were made to it. */
	readonly base: Ticket;
	readonly changes: TicketChanges;
	/** Why the last save failed. */
	readonly failed?: string;
};
/** By ticket, so what is not saved outlives the page, and the ticket's time in the queue. */
const TicketDraftOf = page.pageSlot<TicketDraft | undefined>("ticket-draft", { initial: undefined });
/** `read`: as it is now, also in a call that outlives the component. */
export function useTicketDraft(ticket: string) {
	const { read } = slotOf(useHost(), TicketDraftOf, ticket);
	const [draft, setDraft] = usePageSlot(TicketDraftOf, ticket);
	return { draft, setDraft, read };
}

/** The `decisionId` of the answer last given on this page, which the page offers to undo. */
const LastAnswered = page.pageSlot<string | undefined>("answered", { initial: undefined });
export const useLastAnswered = () => usePageSlot(LastAnswered);

/** The ticket that is open in a project's column, kept while the page is away. */
const Opened = page.pageSlot<string>("opened", { initial: "" });
export const useOpened = (project: WorkspaceId) => usePageSlot(Opened, project);

let last: Target | undefined;
/** Held by the page from its start: the last session or start screen shown, which Chief's Back leads to. */
export function RememberLast() {
	const route = useRoute();
	useEffect(() => {
		if (route.kind === "target" && route.target.kind === "workspace" && route.face.kind !== "settings")
			last = route.target;
	}, [route]);
	return null;
}
export const lastShown = () => last;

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
