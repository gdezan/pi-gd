// A project's board as the server keeps it: its one stored value, the board a project has or gets, and the rules there.
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type EpochMs,
	epochNow,
	forbidden,
	type Host,
	type IdOf,
	idOf,
	invalid,
	map,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	type Self,
	type Static,
	ThingPlace,
	ThingsList,
	union,
	until,
	uuidv7,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { listOffers } from "@earendil-works/pi-roam/v1/server/providers";
import { BaseTold } from "../gd-git/contract.ts";
import { OrchestrationKind, type SlotModels } from "../orchestrate/contract.ts";
import { STARTING_MODELS } from "../orchestrate/presets.ts";
import { OldValue } from "./board-store.ts";
import {
	type AttemptRecord,
	BOARD,
	type Board,
	ChiefKind,
	HISTORY_MAX,
	type Rules,
	type RulesChange,
	SAID_MAX,
	StoredTicket,
	type Ticket,
	type TicketEvent,
} from "./contract.ts";
import { keptFiles } from "./design-rounds.ts";
import { messages } from "./messages.ts";
import {
	type AnsweredBoard,
	EMPTY_OLD_BOARD,
	fromLevels,
	fromOld,
	type LeveledBoard,
	withComparisons,
	withDesigns,
	withQuestions,
	withResults,
	withSeveralWaits,
} from "./migrate.ts";
import { chiefPlugin } from "./plugin.ts";
import { isAtWork } from "./queue.ts";
import { changeRules, rulesOf } from "./rules.ts";
import { short } from "./short.ts";
import { openQuestions } from "./standing.ts";
import { DeployTargets } from "./targets.ts";

export type Call = Ctx<PiRoamPrincipal>;
export type ChiefThingId = IdOf<typeof ChiefKind>;

const Models = opt(map(ModelChoice));
export const ProjectValue = union([
	obj({
		...BOARD,
		tasks: map(StoredTicket),
		/** The models of the levels and helper roles from before the three slots, kept as they were. */
		before: opt(obj({ levels: Models, helpers: Models })),
		/** What each ticket's thread was told of its base last, by the ticket's id. Only the server needs it. */
		baseTold: opt(map(BaseTold)),
	}),
	nul(),
]);

/** `null` until the board's first change, and `fromOld` of `OldValue` then. */
export const BoardValue = chiefPlugin.thingValue(ChiefKind, "project", {
	version: 26,
	schema: ProjectValue,
	empty: null,
	// Version 1 lacks only a report's optional `briefing` and `visuals`, version 3 a ticket's optional `design`, and
	// version 4 a report's optional `prototype`, and version 5 a ticket's optional `history` and `untold`, and `sending`.
	// Until version 7 a ticket had one question, in its report, and until version 8 it did not keep its design's choice.
	// Version 8 lacks only a ticket's optional `answers`: the ones it has stay among the project's decisions, since
	// nothing tells which of them were meant to last. Until version 10 a check only passed or failed.
	// Version 10 lacks only a ticket's optional `designWishes`, version 11 its optional `designRounds`, version 12 the
	// optional `revision` of a report and `reportRevision` of its ticket, and version 13 the optional design rules, of a
	// place and of a ticket, and a design's optional `major`. Version 14 lacks only the optional `design` of a visual,
	// `designs` of a review, `change` of a question, and `agreed`, `change` and `withdrawn` of an answer. Until version 15 work passed review without
	// a word on its design. Version 15 lacks only the optional `baseTold`, and
	// version 16 a ticket's optional `mergeCheck`. Until version 18 a ticket waited on one other at most. Version 18 lacks
	// only the optional `outages`, and a ticket's optional `making`, version 19 a ticket's optional `claims` and `resumes`,
	// version 20 the optional `failures` and a ticket's optional `restsForRepair`, and version 21 its optional `deploy`.
	// Until version 23 the board kept the project's `decisions` and `docs`, which are dropped. Version 22 lacks only the
	// optional fields of the sync with Tickets: `migratedToTickets`, `externalDone` and a ticket's `priority`,
	// `syncedTicketAt`, `syncedToTrackerAt`, `syncedTrackerStatus`, `stoppedInTodo` and `externallyOwned`.
	// Version 23 lacks only a ticket's optional `landsOn`, and `blockedBy`, `sessions` and `decision` of its `shipProblem`.
	// Version 24 lacks only the optional `blocker` of a question: nothing tells which of them were only technical.
	// Version 25 lacks only the optional `worktree` of a merge, so what merged before keeps its worktree.
	migrate: (old, from) => {
		if (old === null) return null;
		const dropKnowledge = (value: Record<string, unknown>) => {
			const { decisions: _decisions, docs: _docs, ...rest } = value;
			return rest as Static<typeof ProjectValue>;
		};
		if (from >= 18) return dropKnowledge(old as Record<string, unknown>);
		const now =
			from >= 10
				? (old as Board)
				: withResults(
						from >= 8
							? (old as Board)
							: withDesigns(
									from >= 7
										? (old as Board)
										: withQuestions(
												from >= 3
													? (old as unknown as AnsweredBoard)
													: fromLevels(old as unknown as LeveledBoard),
											),
								),
					);
		const migrated = withSeveralWaits(from >= 15 ? now : withComparisons(now));
		return dropKnowledge(migrated as unknown as Record<string, unknown>);
	},
});

const { rules: _rules, revision: _revision, ...NOTHING_KEPT } = fromOld(EMPTY_OLD_BOARD);

export type StoredBoard = Board & Pick<NonNullable<Static<typeof ProjectValue>>, "baseTold">;

/** One board and what the server reaches its threads with. */
export type BoardSide = {
	readonly thing: ChiefThingId;
	readonly board: {
		readonly value: Watchable<Board>;
		readonly baseTold: Watchable<Readonly<Record<string, BaseTold>>>;
		setRules(change: RulesChange, ctx: Call): Promise<null>;
		/** Edits the board in one transaction. Answers a copy of what `edit` returns, as it is after the edit. */
		change<T>(edit: (board: StoredBoard) => T, ctx: Call): Promise<T>;
		/** The board once every change asked for before is through, also one whose caller went away. */
		now(ctx: Call): Promise<Board>;
		/** Each file its tickets name, once every change asked for before is through, also one whose caller went away. */
		files(ctx: Call): Promise<ReadonlySet<string>>;
	};
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	/** It is the one seeded in Pi, which holds only rules. */
	readonly isPis: Watchable<boolean>;
};

/** Without the fields that are `undefined`, which no stored value may have, and free of the transaction's draft. */
export const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The targets that other boards deploy to now. */
const takenFrom = (thing: ChiefThingId, claims: Readonly<Record<string, { readonly thing: ChiefThingId }>>): string[] =>
	Object.entries(claims).flatMap(([target, claim]) => (claim.thing === thing ? [] : [target]));

/** Only those that the board's own deployments name: what else other projects do is not for its readers. */
function takenFor({ tasks }: Pick<Board, "tasks">, taken: readonly string[]): Pick<Board, "targetsTaken"> {
	const own = taken.filter((target) => Object.values(tasks).some(({ deploy }) => deploy === target));
	return own.length === 0 ? {} : { targetsTaken: own };
}

/** In an object factory only. */
export function boardSide(self: Self<PiRoamPrincipal>, thing: ChiefThingId, isPis: BoardSide["isPis"]): BoardSide {
	const stored = BoardValue.at(self, thing);
	const old = OldValue.at(self, thing);
	const runtime = self.registry(ServerRuntime);
	const { claims } = self.get(DeployTargets, {});
	const update = (edit: (board: StoredBoard) => void, ctx: Call) =>
		stored.update((now) => {
			const board = now ?? plain(fromOld(old.value.value.board));
			const shown: StoredBoard = Object.assign(board, { targetsTaken: takenFrom(thing, claims.value ?? {}) });
			edit(shown);
			delete shown.targetsTaken;
			board.revision += 1;
			return board;
		}, ctx);
	return {
		thing,
		board: {
			// Pi's own can still hold what the Chiefs of sessions in no project left. It stays stored, and nothing acts on it.
			value: self.derive([stored.value, old.value, isPis, claims], ([now, before, only, claimed]) => {
				const {
					rules,
					revision,
					before: _levels,
					baseTold: _told,
					...kept
				} = now ?? { ...fromOld(before.board), before: undefined, baseTold: undefined };
				return {
					...(only ? NOTHING_KEPT : { ...kept, ...takenFor(kept, takenFrom(thing, claimed)) }),
					rules,
					revision,
				};
			}),
			baseTold: self.derive([stored.value], ([now]) => now?.baseTold ?? {}),
			setRules: (change, ctx) =>
				update((board) => {
					board.rules = changeRules(board.rules, change);
				}, ctx),
			change: async <T>(edit: (board: StoredBoard) => T, ctx: Call) => {
				if (isPis.value) throw refused("this board is in no project", "errorNoProject");
				let answer: T | undefined;
				await update((board) => {
					const edited = edit(board);
					for (const ticket of Object.values(board.tasks))
						if (ticket.checkAt != null && !isUnderWay(ticket)) ticket.checkAt = null;
					answer = plain(edited);
				}, ctx);
				return answer!;
			},
			now: async (ctx) => {
				let read: Board | undefined;
				await stored.update((now) => {
					read = now === null ? undefined : plain(now);
					return now;
				}, ctx);
				return read ?? fromOld(old.value.value.board);
			},
			// The stored value, not `value`: that one hides what Pi's own board still holds.
			files: async (ctx) => {
				let named: readonly string[] = [];
				await stored.update((now) => {
					named = Object.values(now?.tasks ?? {}).flatMap(keptFiles);
					return now;
				}, ctx);
				return new Set(named);
			},
		},
		host: { root: (run, context) => runtime.value.host.root(run, context) },
		isPis,
	};
}

type Refusal = Extract<Parameters<typeof messages.message>[0], `error${string}`>;
export const refused = (why: string, message: Refusal) =>
	invalid("args", `chief: ${why}`, { message: messages.message(message) });

export function ticketIn(board: Pick<Board, "tasks">, id: string): Ticket {
	const ticket = board.tasks[id];
	if (ticket === undefined) throw refused("there is no such ticket on this board", "errorNoTask");
	return ticket;
}

/** A ticket's `updatedAt` doubles as its revision, even for two changes in the same millisecond. */
export function touch(ticket: Ticket): void {
	ticket.updatedAt = Math.max(epochNow(), ticket.updatedAt + 1) as EpochMs;
}

/** The number of the ticket's next report. A time can't order them: two can come in the same millisecond. */
export function nextRevision(ticket: Ticket): number {
	ticket.reportRevision = (ticket.reportRevision ?? 0) + 1;
	return ticket.reportRevision;
}

/** Keeps a step of a ticket's work on the ticket. */
export function log(ticket: Ticket, kind: TicketEvent["kind"], said?: string, by?: string): void {
	const event = plain({ kind, at: epochNow(), by, said: said?.trim() ? short(said, SAID_MAX) : undefined });
	ticket.history = [...(ticket.history ?? []), event].slice(-HISTORY_MAX);
}

/** Holds a ticket's thread to the design step: from the commit on it can't build, and what builds already is stopped. */
export function holdDesign(ticket: Ticket, who: NonNullable<Ticket["halt"]>["who"]): void {
	delete ticket.designChoice;
	// They accepted work of a design that is open again.
	delete ticket.approval;
	ticket.halt = { id: uuidv7(), who: ticket.halt?.who === "all" ? "all" : who };
}

/** Has the next conversation told of what the last one leaves: work to review, questions to settle, outcomes to tell. */
export function handOver(board: Board): void {
	delete board.chief.sending;
	for (const ticket of Object.values(board.tasks))
		if (
			ticket.untold !== undefined ||
			(ticket.workState === "ready" && ticket.review === undefined) ||
			openQuestions(ticket).some(({ waitsFor }) => waitsFor === "chief")
		)
			tellOf(board, ticket);
}

/** Puts a ticket among those Chief is to be told of; the reconciler does so as soon as no hold is in the way. */
export function tellOf({ chief }: Board, { id }: Pick<Ticket, "id">): void {
	if (!chief.heldTaskIds.includes(id)) chief.heldTaskIds.push(id);
}

export const latestAttempt = ({ attempts }: Ticket): AttemptRecord => attempts[attempts.length - 1]!;
export const isClosed = ({ workState }: Ticket) => workState === "resolved" || workState === "cancelled";
/** Started and not reported yet, whatever its thread does. */
export const isUnderWay = ({ workState }: Ticket) => workState === "working" || workState === "launching";

/** When Chief looks at a thread that has not reported, unless it chose another time. */
export const CHECK_MS = 12 * 60_000;

/** The thread goes on with its latest attempt. */
export function putToWork(ticket: Ticket): void {
	if (ticket.checkAt == null) {
		const now = epochNow();
		Object.assign(ticket, { checkAt: now + CHECK_MS, checkSetAt: now });
	}
	Object.assign(ticket, { workState: "working", execution: "busy", stalledNudges: 0 });
	Object.assign(latestAttempt(ticket), { status: "running", endedAt: null });
	delete ticket.resumes;
	delete ticket.restsForRepair;
	forgetVerdict(ticket);
}
function forgetVerdict(ticket: Ticket): void {
	delete ticket.review;
	delete ticket.mergeCheck;
	delete ticket.shipProblem;
	delete ticket.landsOn;
}

/** Takes up reported work again once there is room for its thread, which is at rest. Until then it gets no message. */
export function reopen(ticket: Ticket): void {
	forgetVerdict(ticket);
	Object.assign(ticket, { workState: "working", stalledNudges: 0 });
	ticket.resumes ??= epochNow();
}

/**
 * Has a thread that rested for a claim or a repair go on once there is room for it: until then it gets no message, so nothing wakes
 * it. One that works already has its place.
 */
export function resume(ticket: Ticket): void {
	if (ticket.workState !== "working" && ticket.workState !== "needs_you") return;
	const isAsked = openQuestions(ticket).length > 0;
	if (isAtWork(ticket)) {
		if (!isAsked) putToWork(ticket);
		return;
	}
	ticket.resumes ??= epochNow();
	delete ticket.restsForRepair;
	if (!isAsked) Object.assign(ticket, { workState: "working", stalledNudges: 0 });
}

export async function infoOf(workspace: WorkspaceId, root: Call) {
	return until((await root.get(Workspace, { workspace })).info, () => true, root);
}

export const placeOf = async (thing: ChiefThingId, root: Call) =>
	until((await root.get(ThingPlace, { thing })).workspace, () => true, root);

export async function projectOf(side: Pick<BoardSide, "thing">, root: Call): Promise<WorkspaceId> {
	const project = await projectIfAny(side, root);
	if (project === undefined) throw refused("this board is in no project", "errorNoProject");
	return project;
}

/** `undefined` where the board is in no project. */
export async function projectIfAny({ thing }: Pick<BoardSide, "thing">, root: Call): Promise<WorkspaceId | undefined> {
	const place = await placeOf(thing, root);
	return (await infoOf(place, root)).kind === Project.name ? place : undefined;
}

/**
 * The own board of `workspace`'s project as the caller holds it, where the call reached Pi's instead; made when there is
 * none. `undefined`: the call stays here.
 */
export async function boardOf(side: BoardSide, workspace: WorkspaceId, ctx: Call) {
	if (!side.isPis.value) return undefined;
	const found = await side.host.root(async (root) => {
		for (let at: WorkspaceId | null = workspace; at !== null; ) {
			const { kind, parent }: Awaited<ReturnType<typeof infoOf>> = await infoOf(at, root);
			if (kind === Project.name) return boardMadeIn(at, side);
			at = parent;
		}
		throw refused("this is in no project", "errorNoProject");
	}, ctx);
	const own = withTicks(await ctx.get(ChiefKind.contract, { workspace, thing: found }), "use");
	if (own === undefined) throw forbidden("chief: you may not use this project's board");
	return own;
}

/** By project, so that calls side by side make one board. */
const making = new Map<WorkspaceId, Promise<ChiefThingId>>();

function boardMadeIn(project: WorkspaceId, { host }: BoardSide): Promise<ChiefThingId> {
	const made =
		making.get(project) ??
		host
			.root(async (root) => {
				const things = await root.get(ThingsList, { workspace: project, kind: ChiefKind.name, from: "here" });
				const { rows } = await until(things.list, () => true, root);
				const row = rows.find(({ from }) => from === null);
				if (row !== undefined) return idOf(ChiefKind, row)!;
				const by = { kind: "plugin", plugin: chiefPlugin.name } as const;
				const args = { workspace: project, name: "Chief", input: {}, by };
				return (await makeThing(await root.get(Things, {}), ChiefKind, args, root)).thing;
			}, BACKGROUND_CONTEXT)
			.finally(() => making.delete(project));
	making.set(project, made);
	return made;
}

/** What applies at a board's place, now. */
export async function rulesAt({ thing, board }: BoardSide, root: Call): Promise<Rules> {
	const workspace = await placeOf(thing, root);
	const things = await root.get(ThingsList, { workspace, kind: ChiefKind.name, from: "" });
	const { rows } = await until(things.list, () => true, root);
	const above = rows.findLast(({ from }) => from !== null);
	const own = board.value.value.rules;
	const defaults = await defaultModels(workspace, root);
	if (above === undefined) return rulesOf(defaults, own);
	const shared = await root.get(ChiefKind.contract, { workspace, thing: idOf(ChiefKind, above)! });
	return rulesOf(defaults, (await until(withTicks(shared, "read")!.project, () => true, root)).rules, own);
}

async function defaultModels(workspace: WorkspaceId, root: Call): Promise<SlotModels> {
	const things = await root.get(ThingsList, { workspace, kind: OrchestrationKind.name, from: "" });
	const nearest = (await until(things.list, () => true, root)).rows.at(-1);
	if (nearest === undefined) return STARTING_MODELS;
	const held = await root.get(OrchestrationKind.contract, { workspace, thing: idOf(OrchestrationKind, nearest)! });
	return until(withTicks(held, "read")!.models, () => true, root);
}

/** Refuses a model that no new session at the board's place could use. */
export async function checkOffered(
	{ thing }: Pick<BoardSide, "thing">,
	models: readonly (ModelChoice | null | undefined)[],
	root: Call,
): Promise<void> {
	const asked = models.filter((model) => model != null);
	if (asked.length === 0) return;
	const workspace = await placeOf(thing, root);
	const offers = await root.get(SessionModels, { workspace, agents: "new" });
	for (const model of asked)
		if (!(await listOffers(offers, model, root)))
			throw refused(
				`the model ${model.model} is not available here; choose another one for the ticket or in the rules`,
				"errorNoModel",
			);
}
