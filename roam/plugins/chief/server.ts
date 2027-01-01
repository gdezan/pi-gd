// Chief on the server: the board's methods and who may call them. `home.ts` keeps the conversation, `launch.ts` starts
// threads, `shipping.ts` gets their work out, and `reconcile.ts` does what the board says and follows what happens.

import { isDeepStrictEqual } from "node:util";
import {
	BACKGROUND_CONTEXT,
	type Caller,
	constant,
	contribute,
	defineFacet,
	type EpochMs,
	epochNow,
	type FacetHost,
	forbidden,
	invalid,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	SelectionList,
	type Self,
	type SessionId,
	type Source,
	until,
	untilAborted,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { WidgetId } from "@earendil-works/pi-roam/v1/html-widgets";
import { ServerRuntime, serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { directionsIn } from "../orchestrate/prototype-page.ts";
import { refusal } from "../questions/contract.ts";
import { PRIORITY_RANK, type TicketPriority } from "../tickets/contract.ts";
import { askOfBlocked } from "./blocked.ts";
import { BoardStore, type StoredBoard, serveBoards } from "./board-document.ts";
import { OldValue } from "./board-store.ts";
import { applyChecks, keptChecks, linkChecks } from "./checks.ts";
import { applyAnswer, checkClaims, claimAgain, claimState, freeClaims, gaveUp, setClaims } from "./claim-order.ts";
import { claimLines } from "./claims.ts";
import {
	type Board,
	CHIEF,
	ChiefKind,
	type ClosedTicket,
	type DesignChange,
	type DesignRound,
	type Live,
	type PageBoard,
	ProjectChiefThings,
	ProjectSessions,
	type ReportTask,
	type SessionBoard,
	type Ticket,
	type TicketEvent,
	type TicketState,
	type VisualAsked,
} from "./contract.ts";
import { answerOf, approvedRounds, isCurrent, pageOf } from "./design-rounds.ts";
import { changeDesignRules, comesFirst, designRulesOf } from "./design-rules.ts";
import { failuresLine, ownedBy } from "./failures.ts";
import { mismatches } from "./fidelity.ts";
import { PageStore, pageFor, readConversation, searchHistory, servePages, sourcesFor } from "./history.ts";
import { conversationOf, startFresh } from "./home.ts";
import {
	addTicket,
	branchOf,
	checkDeploy,
	checkDeploysAlone,
	checkedWaits,
	checkRevision,
	take,
	takeReady,
} from "./launch.ts";
import { ProviderLimits, serveLimits } from "./limits.ts";
import { MachineHealth, shipWaysAt } from "./machines.ts";
import { machineOf } from "./places.ts";
import { chiefPlugin } from "./plugin.ts";
import {
	boardOf,
	boardSide,
	type Call,
	type ChiefThingId,
	checkOffered,
	holdDesign,
	infoOf,
	isClosed,
	isUnderWay,
	latestAttempt,
	log,
	nextRevision,
	plain,
	projectOf,
	putToWork,
	refused,
	rulesAt,
	tellOf,
	ticketIn,
	touch,
} from "./project-board.ts";
import { COPY_WITHIN, closeUpload, fileOf, openUpload, ProofStore, serveProof, urlsOf } from "./proof.ts";
import {
	answer,
	askInReport,
	callState,
	checkDirections,
	checkRound,
	endChanges,
	guardDesign,
	inCall,
	keepAsked,
	keepRound,
	leaveToPerson,
	refineDesign,
	reopenDesign,
	settleDesign,
	takeBackAnswer,
} from "./questions.ts";
import { buildsOnPull, isDeploying, isNotStarted, queuedIn, renumber } from "./queue.ts";
import { Reconciler, serveReconciler } from "./reconcile.ts";
import { claimFailure, followRuns, settleFailure } from "./repairs.ts";
import { checkReviewed } from "./reviews.ts";
import { checkNothingLeft, checkVerdict, inReview, ship, shipIfCleared, takeBack } from "./shipping.ts";
import {
	awaitsMergeCheck,
	isBlocked,
	isFullId,
	isStalled,
	isUndecided,
	lacksDesign,
	leadOf,
	openQuestions,
	waitsForYou,
} from "./standing.ts";
import { DeployTargets, needsTarget, serveTargets } from "./targets.ts";
import { ASIDE_WITHIN, agentOf, isArchived, pageHtml, SEND_WITHIN, sendTo, versionOf, within } from "./thread.ts";
import { deleteInTracker, dropDeleted, isOwnedInTracker, syncQueueOrderToTracker } from "./tickets-sync.ts";

export default defineFacet((host) => {
	thingServer(host, ChiefKind, {
		values: [OldValue],
		implement: ({ thing, workspace, caller, self }) => boardMembers(self, thing, workspace, caller),
		deleted: async (thing, ctx) => {
			await (await ctx.get(BoardStore, {})).clear({ thing }, ctx);
			await (await ctx.get(ProofStore, {})).clear({ thing }, ctx);
			await (await ctx.get(PageStore, {})).clear({ thing }, ctx);
			await (await ctx.get(DeployTargets, {})).clear({ thing }, ctx);
		},
	});
	serveBoards(host);
	serveProof(host);
	servePages(host);
	serveLimits(host);
	serveTargets(host);
	serveReconciler(host);
	keepBoards(host);
});

function closedRow(ticket: Ticket & ClosedTicket): ClosedTicket {
	const { id, title, createdAt, updatedAt, workState, execution, childSession, shipped, deploy } = ticket;
	return {
		id,
		title,
		createdAt,
		updatedAt,
		workState,
		execution,
		childSession,
		...(shipped && { shipped }),
		...(deploy !== undefined && { deploy }),
	};
}

function closedRows({ tasks }: Board, select?: { ids: string[] } | { since: number }) {
	const rows: Record<string, ClosedTicket> = {};
	const candidates = select && "ids" in select ? select.ids.map((id) => tasks[id]) : Object.values(tasks);
	for (const ticket of candidates) {
		if (!ticket || !isClosed(ticket) || (select && "since" in select && ticket.updatedAt <= select.since)) continue;
		rows[ticket.id] = closedRow(ticket);
	}
	return rows;
}

function pageBoard({ chief, rules, tasks, outages, externalDone, targetsTaken }: Board): PageBoard {
	const rows: PageBoard["tasks"] = {};
	const tickets = Object.values(tasks);
	for (const ticket of tickets) {
		if (isClosed(ticket)) {
			if (isDeploying(ticket)) rows[ticket.id] = closedRow(ticket);
			continue;
		}
		rows[ticket.id] = ticket;
		for (const id of ticket.dependsOn ?? []) {
			const dependency = tasks[id];
			if (dependency && isClosed(dependency)) rows[id] = closedRow(dependency);
		}
	}
	const { sending: _sending, ...current } = chief;
	return {
		chief: current,
		rules,
		tasks: rows,
		ticketCount: tickets.length,
		...(outages && { outages }),
		...(externalDone && { externalDone }),
		...(targetsTaken && { targetsTaken }),
	};
}

/** Worker hooks need a synchronous view. The overview tool follows the full project only when called. */
function sessionBoard(board: Board, session: SessionId): SessionBoard {
	const { sending: _sending, ...chief } = board.chief;
	const { rules } = board;
	const tickets = Object.values(board.tasks);
	const own = chief.session === session;
	const tasks: Board["tasks"] = {};
	const current: SessionBoard = { chief, rules, tasks };
	if (own || chief.past.some((each) => each.session === session))
		current.threads = tickets.flatMap((ticket) => ticket.childSession ?? []);
	if (!own) {
		const ticket = tickets.find((ticket) => ticket.childSession === session && !isClosed(ticket));
		if (ticket) {
			tasks[ticket.id] = ticket;
			current.threadContext = { claims: claimLines(board, ticket), failures: failuresLine(board, ticket) };
		}
		return current;
	}
	const needed = new Set<string>();
	for (const ticket of tickets) {
		if (!isClosed(ticket)) for (const id of ticket.dependsOn ?? []) needed.add(id);
	}
	for (const outage of Object.values(board.outages ?? {})) for (const id of outage.waiting) needed.add(id);
	for (const failure of board.failures ?? []) {
		if (failure.fix !== undefined) continue;
		if (failure.owner !== null) needed.add(failure.owner);
		for (const member of failure.members) needed.add(member.taskId);
	}
	for (const ticket of tickets)
		if (!isClosed(ticket) || needed.has(ticket.id) || isDeploying(ticket)) tasks[ticket.id] = ticket;
	return { ...board, ...current, started: tickets.flatMap((ticket) => (ticket.attempts.length ? [ticket.id] : [])) };
}

function boardMembers(self: Self<PiRoamPrincipal>, thing: ChiefThingId, workspace: WorkspaceId, caller: Caller) {
	const reconciler = self.get(Reconciler, { thing });
	const { isPis, live } = reconciler;
	const side = boardSide(self, thing, isPis);
	const { board, host } = side;

	const isChief = () => caller.kind === "agent" && caller.session === board.value.value.chief.session;
	/** A person may do these too, but of the agents only Chief. */
	const checkSteers = () => {
		if (caller.kind === "agent" && !isChief())
			throw forbidden("chief: of the agents, only the project's Chief may do this");
	};
	const isPersons = ({ asked }: { readonly asked?: boolean | undefined }) =>
		caller.kind === "person" || asked === true;
	const notAsked = () =>
		refused(
			"a ticket gets design rules of its own only by the person's word: give `asked: true` with it",
			"errorDesign",
		);
	const checkNotOwn = ({ childSession }: Ticket) => {
		if (caller.kind === "agent" && caller.session === childSession)
			throw forbidden("chief: a thread can't direct or review its own ticket");
	};
	/** A person's own words reach a session as theirs, and so do another session's. */
	const authorOf = async (ctx: Call): Promise<InputAuthor> => {
		const { principal } = ctx;
		if (principal?.kind === "person") return { kind: "person", person: principal.person, name: principal.name };
		if (caller.kind !== "agent" || isChief()) return CHIEF;
		const { session } = caller;
		return { kind: "agent", session, name: (await host.root((root) => infoOf(session, root), ctx)).name };
	};
	/** The version that the prototype of a question has now, where the ticket's thread is still here. */
	const newestOf = (ticket: Ticket, questionId: string, ctx: Call) => {
		const session = threadOf(ticket);
		const prototype = ticket.questions.find(({ id }) => id === questionId)?.prototype;
		return host.root(async (root) => {
			if (await isArchived(session, root))
				throw invalid("args", "chief: the ticket's thread is archived or removed");
			return prototype && versionOf(session, prototype, root);
		}, ctx);
	};
	/** Changes a ticket for whoever directs it, which its own thread never does. An edit that leaves it as it was is no new revision. */
	const direct = (taskId: string, ctx: Call, edit: (ticket: Ticket, board: StoredBoard) => void) =>
		board.change((draft) => {
			const ticket = ticketIn(draft, taskId);
			checkNotOwn(ticket);
			const before = plain(ticket);
			edit(ticket, draft);
			if (!isDeepStrictEqual(plain(ticket), before)) touch(ticket);
			return ticket;
		}, ctx);
	/** Tells a ticket's thread, and takes the change back when that fails. */
	const relay = async (
		ticket: Ticket,
		input: { readonly text: string; readonly author?: InputAuthor },
		undo: (ticket: Ticket, board: Board) => void,
		ctx: Call,
	) => {
		try {
			await needsTarget(side, ticket, ctx);
			await sendTo(side, threadOf(ticket), { ...input, requestId: uuidv7() }, ctx);
			return ticket;
		} catch (error) {
			await direct(ticket.id, ctx, undo);
			throw error;
		}
	};
	const mirrorQueue = (
		ids: readonly string[],
		promoted: { id: string; priority: TicketPriority } | undefined,
		ctx: Call,
	) => host.root((root) => syncQueueOrderToTracker(side, ids, promoted, root), ctx);
	/** Also after a caller that went away. Where a reload cuts it off, the next reconciler does it as it starts. */
	const reclaim = () => host.root((root) => reconciler.reclaim({}, root), BACKGROUND_CONTEXT).catch(() => undefined);
	/** The server's copy of a prototype's version, made for `upload` where the ticket has none. */
	const keepPage = async (
		ticket: Ticket,
		asked: { prototype: WidgetId; version: number },
		upload: string,
		ctx: Call,
	): Promise<DesignRound["page"]> =>
		pageOf(ticket, asked) ??
		(await host.root(async (root) => {
			const html = await pageHtml(threadOf(ticket), asked.prototype, asked.version, root);
			const kept = await (await root.get(ProofStore, {})).keepPage({ thing, upload, html }, root);
			return { ...kept, directions: directionsIn(html) };
		}, ctx));
	/** Runs `edit` with the page of what a question showed, for a round that has no copy of it yet. */
	const withPage = async (
		ticket: Ticket,
		questionId: string,
		newest: number | undefined,
		ctx: Call,
		edit: (page: DesignRound["page"]) => Promise<Ticket>,
	): Promise<Ticket> => {
		const { prototype, version } = ticket.questions.find(({ id }) => id === questionId) ?? {};
		if (prototype === undefined || version === undefined || newest === undefined) return edit(undefined);
		const upload = openUpload();
		try {
			return await edit(await keepPage(ticket, { prototype, version }, upload, ctx));
		} finally {
			closeUpload(upload);
			await reclaim();
		}
	};
	/** The reconciler stops and archives the thread. */
	const close = (taskId: string, workState: "resolved" | "cancelled", reason: string | undefined, ctx: Call) =>
		direct(taskId, ctx, (ticket, draft) => {
			checkOpen(ticket);
			closeAs(ticket, workState, reason);
			freeClaims(draft, ticket);
		});

	return {
		project: () => reconciler.shown,
		sessionBoard: () =>
			caller.kind === "agent"
				? self.derive([reconciler.shown], ([now]) => sessionBoard(now, caller.session))
				: constant(null),
		overview: () => self.derive([reconciler.shown], ([now]) => pageBoard(now)),
		closed: () => self.derive([reconciler.shown], ([now]) => closedRows(now)),
		mentioned: async (select, ctx) => closedRows(await until(reconciler.shown, () => true, ctx), select),
		receipt: async ({ taskId }, ctx) => ticketIn(await until(reconciler.shown, () => true, ctx), taskId),
		lead: () =>
			self.derive([reconciler.shown, live], ([now, states]) =>
				leadOf(now, new Map(Object.entries(states) as [SessionId, Live][])),
			),

		open: async (_args, ctx) => {
			const own = await boardOf(side, workspace, ctx);
			if (own !== undefined) return own.open({}, ctx);
			return { thing, session: await conversationOf(side, makerOf(ctx)) };
		},
		shipWays: (_args, ctx) => shipWaysAt(host, workspace, ctx),
		startFresh: (_args, ctx) => startFresh(side, ctx),
		tell: async ({ text }, ctx) => {
			const own = await boardOf(side, workspace, ctx);
			if (own !== undefined) return own.tell({ text }, ctx);
			if (isChief()) throw forbidden("chief: Chief sends itself no messages");
			const author = await authorOf(ctx);
			const session = await conversationOf(side, makerOf(ctx));
			await sendTo(side, session, { text, author, requestId: uuidv7() }, ctx);
			return { session };
		},
		setRules: async (change, ctx) => {
			const { chiefModel, defaultModel, worker, reader, reviewer } = change;
			// `worker`, `reader` and `reviewer` can also be `null`, `"shared"`, or a thinking level, which name no model.
			const models = [chiefModel, defaultModel, worker, reviewer, reader].filter(
				(choice): choice is ModelChoice => typeof choice === "object" && choice !== null && "model" in choice,
			);
			await host.root((root) => checkOffered(side, models, root), ctx);
			await board.setRules(change, ctx);
			return host.root(async (root) => {
				const rules = await rulesAt(side, root);
				const { session } = board.value.value.chief;
				// An agent may not configure another session, so the board does it for whoever changes the rule.
				if (chiefModel !== undefined && session !== null && !(await isArchived(session, root))) {
					const agent = withTicks(await agentOf(session, root), "configure")!;
					const conversation = (await until(agent.main, (main) => main !== null, root))!;
					await agent.setModel({ conversation, model: rules.chiefModel }, root);
				}
				return rules;
			}, ctx);
		},
		add: async ({ tickets }, ctx) => {
			const own = await boardOf(side, workspace, ctx);
			if (own !== undefined) return own.add({ tickets }, ctx);
			if (tickets.some(({ designRules }) => designRules !== undefined && !isPersons(designRules))) throw notAsked();
			const models = tickets.map(({ model }) => model);
			const { rules, providers, isOut } = await host.root(async (root) => {
				await projectOf(side, root);
				await checkOffered(side, models, root);
				const { limits } = await root.get(ProviderLimits, {});
				await until(limits, (now) => now !== null, root);
				const machine = await machineOf(side, undefined, root);
				const { out } = await root.get(MachineHealth, {});
				const isOut = machine !== undefined && (await until(out, () => true, root))[machine] !== undefined;
				return { rules: await rulesAt(side, root), providers: limits.value!.providers, isOut };
			}, ctx);
			return board.change((draft) => {
				const added = tickets.map((asked) => addTicket(draft, asked).id);
				// They stay queued, and start once the project's machine is back.
				if (!isOut) takeReady(draft, rules, providers);
				return added.map((id) => ticketIn(draft, id));
			}, ctx);
		},
		setTicket: async (
			{
				taskId,
				expectedRevision,
				orchestrate,
				design,
				designRules,
				model,
				ship,
				dependsOn,
				claims,
				holdQueue,
				deploy,
				...brief
			},
			ctx,
		) => {
			if (designRules !== undefined && !isPersons(designRules)) throw notAsked();
			const project = await host.root(async (root) => {
				await checkOffered(side, [model], root);
				return designRules && (await rulesAt(side, root)).designRules;
			}, ctx);
			const plan = plain({ orchestrate, model, holdQueue, deploy: deploy ?? undefined });
			const changesPlan =
				Object.keys(plan).length > 0 || deploy === null || ship !== undefined || dependsOn !== undefined;
			return direct(taskId, ctx, (ticket, draft) => {
				checkRevision(ticket, expectedRevision);
				if (changesPlan && (!isNotStarted(ticket) || ticket.halt !== undefined))
					throw refused(
						"a thread has the ticket, so only its title, brief, design, design rules and claims can change",
						"errorStarted",
					);
				Object.assign(ticket, plain(brief), plan);
				if (deploy === null) delete ticket.deploy;
				if (design !== undefined || designRules !== undefined) {
					const byPerson = caller.kind === "person";
					const wasFirst = comesFirst(ticket);
					const before = designRulesOf(ticket);
					if (design !== undefined) {
						const asked = isPersons(design);
						if (ticket.design?.asked === true && !asked)
							throw refused(
								"the person chose this ticket's design step, so only their word changes it",
								"errorDesign",
							);
						const { first, why, major } = design;
						ticket.design = plain({ first, why, major, ...(asked ? { asked } : {}) });
					}
					if (project !== undefined) {
						setDesignRules(ticket, designRules!);
						if (ticket.designAs !== undefined || ticket.childSession !== null) {
							const { when, variants, approver } = designRules!;
							// Only what was changed: the rest stays as it was when the thread started.
							const isExact = variants === undefined ? before.exact : variants !== null || project.exact;
							ticket.designAs = {
								when: when === undefined ? before.when : (when ?? project.when),
								variants: variants === undefined ? before.variants : (variants ?? project.variants),
								approver: approver === undefined ? before.approver : (approver ?? project.approver),
								...(isExact ? { exact: true } : {}),
							};
						}
					}
					// The person's newest word on this very ticket counts, over a rule it had of its own.
					if (ticket.design?.asked === true && design !== undefined && designRules?.when === undefined)
						if (comesFirst(ticket) !== design.first) setDesignRules(ticket, { when: null });
					const isFirst = comesFirst(ticket);
					const decidesStep = design !== undefined || designRules?.when !== undefined;
					const shown = ticket.questions.filter(isUndecided);
					// An agent that says they asked for it is no choice of theirs.
					if (decidesStep && !isFirst && !byPerson && shown.some(({ waitsFor }) => waitsFor === "person"))
						throw refused(
							"the person was shown this design's directions, so only they settle it, on the ticket",
							"errorDesignChoice",
						);
					if (ticket.childSession !== null && !isClosed(ticket)) {
						if (isFirst && !wasFirst) {
							checkOpen(ticket);
							reopenDesign(ticket);
						} else if (decidesStep && !isFirst && shown.length > 0) settleDesign(ticket, byPerson);
						guardDesign(ticket);
					}
				}
				if (model !== undefined) delete ticket.heavy;
				if (ship === null) delete ticket.ship;
				else if (ship !== undefined) ticket.ship = ship;
				const waitedOn = ticket.dependsOn;
				if (dependsOn !== undefined) {
					const waitsOn = checkedWaits(draft, ticket, dependsOn ?? []);
					if (waitsOn === undefined) delete ticket.dependsOn;
					else ticket.dependsOn = waitsOn;
				}
				if (claims !== undefined || dependsOn !== undefined) {
					if (claims !== undefined) checkOpen(ticket);
					setClaims(draft, ticket, claims === undefined ? ticket.claims : (claims ?? []), {
						tells: true,
						...(dependsOn === undefined ? {} : { waitedOn: waitedOn ?? [] }),
					});
				}
				checkDeploy(ticket);
			});
		},
		review: async ({ taskId, revision, ...verdict }, ctx) => {
			if (!isChief()) throw forbidden("chief: only the project's Chief reviews");
			const reported = ticketIn(board.value.value, taskId);
			const { commit, pass, note } = verdict;
			checkVerdict(reported, { revision, ...verdict });
			if (pass && commit === null)
				await host.root((root) => checkNothingLeft(side, reported, root), within(SEND_WITHIN, ctx));
			await until(board.value, ({ tasks }) => !tasks[taskId] || !awaitsMergeCheck(tasks[taskId]), ctx);
			return direct(taskId, ctx, (ticket) => {
				checkVerdict(ticket, { revision, ...verdict });
				ticket.review = plain({ ...verdict, at: epochNow() });
				log(ticket, pass ? "passed" : "notPassed", note);
				delete ticket.shipProblem;
				shipIfCleared(ticket);
			});
		},
		askAboutMerge: async ({ taskId, question }, ctx) => {
			checkSteers();
			const by = (await authorOf(ctx)).name;
			return direct(taskId, ctx, (ticket) => {
				askOfBlocked(ticket, question);
				log(ticket, question === null ? "answered" : "asked", question ?? undefined, by);
			});
		},
		shipAs: ({ taskId, how }, ctx) =>
			direct(taskId, ctx, (ticket, draft) => {
				inReview(ticket);
				if (ticket.shipProblem === undefined) throw refused("the ticket has no shipping problem", "errorNotReady");
				if (isBlocked(ticket))
					throw refused("it ships by itself once the changes in its way are gone", "errorNotReady");
				if (how === "merge" && buildsOnPull(draft, ticket))
					throw refused("it builds on a pull request, so it ships as one too", "errorOnPull");
				// Under `ask` it merges already.
				if (how === "pull" || ticket.shipAs === "pull") ticket.shipAs = how;
				delete ticket.landsOn;
				ship(ticket);
			}),
		takeBack: async ({ taskId }, ctx) => {
			checkNotOwn(ticketIn(board.value.value, taskId));
			return host.root((root) => takeBack(side, taskId, root), ctx);
		},
		// The reconciler tells of what was held as soon as the hold ends.
		hold: async ({ until, reason }, ctx) => {
			checkSteers();
			return board.change(({ chief }) => {
				chief.holdUntil = until;
				if (until === null || reason === undefined) delete chief.holdReason;
				else chief.holdReason = reason;
				return null;
			}, ctx);
		},

		startQueued: async ({ taskId, expectedRevision }, ctx) => {
			if (await host.root((root) => isOwnedInTracker(side, taskId, root), ctx))
				throw refused("a person or a session has the ticket in Tickets; unassign it there first", "errorTaken");
			const rules = await host.root((root) => rulesAt(side, root), ctx);
			const ticket = await direct(taskId, ctx, (ticket, draft) => {
				checkRevision(ticket, expectedRevision);
				take(draft, ticket, rules);
			});
			await reclaim();
			return ticket;
		},
		reorderQueue: async ({ taskIds }, ctx) => {
			const order = await board.change((draft) => {
				const queue = queuedIn(draft);
				// One that started or was deleted since the caller looked has no place any more.
				const first = [...new Set(taskIds)].flatMap((id) => queue.find((ticket) => ticket.id === id) ?? []);
				const all = [...first, ...queue.filter(({ id }) => !taskIds.includes(id))];
				renumber(all);
				return all.map(({ id }) => id);
			}, ctx);
			await mirrorQueue(order, undefined, ctx);
			return queuedIn(await board.now(ctx)).map(({ id }) => id);
		},
		// Not a change of the ticket itself: its `updatedAt` stays, so words being written on it can still be saved.
		expedite: async ({ taskId }, ctx) => {
			let promoted: { id: string; priority: TicketPriority } | undefined;
			const { ticket, order } = await board.change((draft) => {
				const ticket = ticketIn(draft, taskId);
				if (ticket.workState !== "queued") throw refused("the ticket is not queued", "errorNotQueued");
				const queue = queuedIn(draft);
				// Priority comes before the place in the queue, so the first one's is what puts it first.
				const top = queue[0]!.priority ?? "none";
				if (PRIORITY_RANK[top] < PRIORITY_RANK[ticket.priority ?? "none"]) {
					ticket.priority = top;
					promoted = { id: taskId, priority: top };
				}
				const all = [ticket, ...queue.filter(({ id }) => id !== taskId)];
				renumber(all);
				return { ticket, order: all.map(({ id }) => id) };
			}, ctx);
			await mirrorQueue(order, promoted, ctx);
			return ticket;
		},
		deleteQueued: async ({ taskId }, ctx) => {
			const queuedTicket = (board: Pick<Board, "tasks">) => {
				const ticket = ticketIn(board, taskId);
				if (ticket.workState !== "queued") throw refused("the ticket is not queued", "errorNotQueued");
				return ticket;
			};
			const isWaitedOn = ({ tasks }: Pick<Board, "tasks">) =>
				Object.values(tasks).some((each) => isNotStarted(each) && each.dependsOn?.includes(taskId));
			queuedTicket(board.value.value);
			// Tickets first: a pass in between would otherwise bring it back.
			if (!isWaitedOn(board.value.value)) await host.root((root) => deleteInTracker(side, taskId, root), ctx);
			return board.change((draft) => {
				// That pass may have taken it off or cancelled it already.
				if (![undefined, "cancelled"].includes(draft.tasks[taskId]?.workState))
					dropDeleted(draft, queuedTicket(draft), { isWaitedOn: isWaitedOn(draft) });
				return queuedIn(draft).map(({ id }) => id);
			}, ctx);
		},
		sendToChild: async ({ taskId, text, steer = false }, ctx) => {
			checkSteers();
			const ticket = ticketIn(board.value.value, taskId);
			checkOpen(ticket);
			const author = await authorOf(ctx);
			const input = { text, author, requestId: uuidv7(), whenBusy: steer ? "steer" : "followUp" } as const;
			const resumesDeploy = ticket.deploy !== undefined && ticket.workState === "failed";
			// Before its thread hears anything, so that no other deployment starts meanwhile.
			if (resumesDeploy)
				await direct(taskId, ctx, (now, draft) => {
					checkDeploysAlone(draft, now);
					putToWork(now);
				});
			try {
				await needsTarget(side, ticket, ctx);
				await sendTo(side, threadOf(ticket), input, ctx);
			} catch (error) {
				if (resumesDeploy) await direct(taskId, ctx, failAgain);
				throw error;
			}
			return direct(taskId, ctx, (now) => {
				if (now.workState === "failed") putToWork(now);
				Object.assign(now, { execution: "busy", stalledNudges: 0 });
				log(now, "told", text, author.name);
			});
		},
		// Not a change of the ticket itself: its `updatedAt` stays, by which a thread that stopped is found.
		checkIn: async ({ taskId, minutes }, ctx) => {
			checkSteers();
			return board.change((draft) => {
				const ticket = ticketIn(draft, taskId);
				if (!isUnderWay(ticket)) throw refused("the ticket is not at work", "errorNotAtWork");
				const now = epochNow();
				const at = (now + Math.round(minutes * 60_000)) as EpochMs;
				Object.assign(ticket, { checkAt: at, checkSetAt: now });
				return { at };
			}, ctx);
		},
		inspectThread: async ({ taskId }, ctx) => {
			checkSteers();
			const ticket = ticketIn(board.value.value, taskId);
			return host.root((root) => reconciler.inspect({ taskId: ticket.id }, root), within(ASIDE_WITHIN, ctx));
		},
		search: (args, ctx) => searchHistory(side, caller, args, ctx),
		readConversation: (args, ctx) =>
			host.root((root) => readConversation(side, { caller, ctx }, args, root), within(SEND_WITHIN, ctx)),
		conversationPage: (args, ctx) =>
			host.root((root) => pageFor(side, { caller, ctx }, args, root), within(ASIDE_WITHIN, ctx)),
		sources: ({ messages }, ctx) =>
			host.root((root) => sourcesFor(side, { caller, ctx }, messages, root), within(ASIDE_WITHIN, ctx)),
		owed: async ({ taskIds, since }) => {
			const tickets = Object.values(board.value.value.tasks);
			return {
				waits: tickets
					.filter((ticket) => taskIds.includes(ticket.id) || (ticket.review?.at ?? 0) >= since)
					.filter((ticket) => waitsForYou(ticket) || isStalled(ticket) || ticket.workState === "needs_you")
					.map(({ title }) => title),
				untold: tickets.flatMap(({ title, untold }) =>
					untold?.batchId === undefined ? [] : [{ batchId: untold.batchId, title }],
				),
			};
		},
		outcomesTold: async ({ batchIds }, ctx) => {
			// Its answer can come in just as the person starts fresh.
			const { session, past } = board.value.value.chief;
			if (caller.kind !== "agent" || ![session, ...past.map((each) => each.session)].includes(caller.session))
				throw forbidden("chief: only the project's Chief tells the person of its outcomes");
			return board.change(({ tasks }) => {
				for (const ticket of Object.values(tasks))
					if (ticket.untold?.batchId !== undefined && batchIds.includes(ticket.untold.batchId))
						delete ticket.untold;
				return null;
			}, ctx);
		},
		report: async (
			{ taskId, visuals: asked = [], checks: ran, stillApplies = [], approval = false, designChange, ...report },
			ctx,
		) => {
			/** Whether its attempt ended, so that it changes nothing. */
			const isObsolete = (ticket: Ticket) => {
				if (caller.kind === "agent" && caller.session !== ticket.childSession)
					throw forbidden("chief: a thread reports on its own ticket only");
				checkOpen(ticket);
				threadOf(ticket);
				if (report.attemptId === latestAttempt(ticket).id) return false;
				if (ticket.attempts.some(({ id }) => id === report.attemptId)) return true;
				throw invalid("args", "chief: the ticket has no such attempt");
			};
			const now = ticketIn(board.value.value, taskId);
			if (isObsolete(now)) return now;
			// Each of the merge check, the review and the shipping reads it, in folders where a name can mean another commit.
			if (report.commit !== undefined && !isFullId(report.commit))
				throw invalid(
					"args",
					"chief: `commit` is the full id of your commit, as `git rev-parse HEAD` prints it in your worktree, never a name or a short id",
				);
			if (now.deploy !== undefined && report.commit !== undefined)
				throw refused(
					"this ticket is a deployment, which changes no code: report `blocked` and say what has to change, so that Chief makes a ticket for it",
					"errorDeployCommit",
				);
			// An answer names its option by the label alone.
			const { question = report.outcome, options = [] } = report;
			const labels = options.map(({ label }) => label);
			const wrong = refusal({ questions: [{ question, options }] });
			if (wrong !== undefined) throw invalid("args", wrong);
			if (asked.length > 0 && caller.kind !== "agent")
				throw forbidden("chief: only the ticket's thread attaches files of its machine");
			const views = asked.map((visual) => besideDesign(now, visual));
			checkDesign(now, report);
			checkSettled(board.value.value, now, report);
			checkClaims(board.value.value, now, report.status);
			const change = changeIn(now, report, designChange);
			// Before anything is waited for: of two reports at once, the one sent last stays, however long its files take.
			// Not a change of the ticket itself, so its `updatedAt` stays.
			const { at, revision } = await board.change((draft) => {
				const at = epochNow();
				return { at, revision: nextRevision(ticketIn(draft, taskId)) };
			}, ctx);
			await host.root(
				(root) => checkReviewed(now, { checks: ran, commit: report.commit }, root),
				within(ASIDE_WITHIN, ctx),
			);
			const { prototype } = report;
			const version = prototype && (await host.root((root) => versionOf(threadOf(now), prototype, root), ctx));
			if (prototype !== undefined && version === undefined)
				throw invalid("args", "chief: `prototype` is no widget in the thread's session");
			if (prototype !== undefined) {
				checkRound(now, prototype, version!);
				checkDirections(now, { prototype, version }, labels);
			}
			const [rules, branch] = await Promise.all([
				host.root((root) => rulesAt(side, root), ctx),
				host
					.root((root) => branchOf(side, now, root), within(ASIDE_WITHIN, ctx))
					.catch((error: unknown) => reportError("chief: reading a thread's branch", error, ctx)),
			]);
			const upload = openUpload();
			try {
				const visuals =
					asked.length === 0
						? undefined
						: await host.root(
								async (root) =>
									(await root.get(ProofStore, {})).keep(
										{ thing, upload, session: threadOf(now), caller, visuals: views },
										root,
									),
								within(COPY_WITHIN, ctx),
							);
				const page = prototype && version ? await keepPage(now, { prototype, version }, upload, ctx) : undefined;
				return await board.change((draft) => {
					const ticket = ticketIn(draft, taskId);
					if (isObsolete(ticket) || (ticket.latestReport?.revision ?? 0) > revision) return ticket;
					checkDesign(ticket, report);
					checkSettled(draft, ticket, report);
					checkClaims(draft, ticket, report.status);
					// Its thread proposed it for the choice that counted then, also where the same round has another one now.
					if (change !== undefined && !isCurrent(ticket, change))
						throw refused(
							"the design was chosen anew while this report came in; propose the change again if the new choice needs it",
							"errorChangeEnded",
						);
					if (prototype !== undefined) {
						checkRound(ticket, prototype, version!);
						checkDirections(ticket, { prototype, version }, labels, page?.directions.length);
					}
					const { status } = report;
					const { attemptId, commit } = report;
					followRuns(draft, ticket);
					const earlier = keptChecks(ticket);
					const checks = ran && linkChecks(earlier, ran, { attemptId, commit, at });
					applyChecks(earlier, stillApplies, { attemptId, commit, at });
					if (earlier.length > 0) ticket.earlierChecks = earlier;
					ticket.latestReport = plain({ ...report, checks, visuals, revision, at });
					const wasPersons = keepAsked(ticket, prototype && plain({ prototype, version }));
					if (REPORTED[status] === "needs_you") {
						const question = askInReport(ticket, { approval, wasPersons }, at, { version, change });
						keepRound(ticket, question, { page, visuals });
					}
					if (prototype !== undefined) {
						holdDesign(ticket, "helpers");
						endChanges(ticket);
					}
					ticket.workState = openQuestions(ticket).length > 0 ? "needs_you" : REPORTED[status];
					ticket.stalledNudges = 0;
					delete ticket.resumes;
					delete ticket.review;
					delete ticket.mergeCheck;
					delete ticket.shipProblem;
					// A merge would bring the open pull request's work along.
					if (status === "done")
						ticket.shipAs = buildsOnPull(draft, ticket) ? "pull" : (ticket.ship ?? rules.ship);
					if (branch) ticket.branch = branch;
					const { outcome, briefing = outcome, question = outcome } = report;
					log(
						ticket,
						REPORTED_AS[status],
						status === "done" ? briefing : status === "needs_decision" ? question : outcome,
					);
					Object.assign(latestAttempt(ticket), {
						status: status === "failed" ? "failed" : "reported",
						endedAt: at,
					});
					tellOf(draft, ticket);
					touch(ticket);
					return ticket;
				}, ctx);
			} finally {
				closeUpload(upload);
				await reclaim();
			}
		},
		claim: async ({ taskId, claims }, ctx) =>
			board.change((draft) => {
				const ticket = ticketIn(draft, taskId);
				if (caller.kind !== "agent" || caller.session !== ticket.childSession)
					throw forbidden("chief: a thread claims for its own ticket only");
				checkOpen(ticket);
				setClaims(draft, ticket, claims);
				touch(ticket);
				return claimState(draft, ticket);
			}, ctx),
		claimFailure: async ({ taskId, ...asked }, ctx) => {
			if (caller.kind !== "agent" || caller.session !== ticketIn(board.value.value, taskId).childSession)
				throw forbidden("chief: a thread claims a failure for its own ticket only");
			return board.change((draft) => claimFailure(draft, ticketIn(draft, taskId), asked), ctx);
		},
		settleFailure: async ({ taskId, ...settled }, ctx) => {
			const isOwn = caller.kind === "agent" && caller.session === ticketIn(board.value.value, taskId).childSession;
			if (!isOwn) checkSteers();
			if (!isOwn && settled.outcome !== "passed_on")
				throw forbidden("chief: only its own thread says what came of a failure; anyone else may pass it on");
			return board.change(
				(draft) => ({ failure: settleFailure(draft, ticketIn(draft, taskId), settled, isOwn) }),
				ctx,
			);
		},
		proofUrls: ({ taskId }, ctx) => urlsOf(ticketIn(board.value.value, taskId), workspace, thing, ctx),
		proofFile: ({ taskId, file }, ctx) => fileOf(ticketIn(board.value.value, taskId), thing, file, ctx),
		askPerson: async ({ taskId, questionId, technical }, ctx) => {
			checkSteers();
			return direct(taskId, ctx, (ticket) => leaveToPerson(ticket, questionId, technical));
		},
		askInCall: async ({ taskId, ...asked }, ctx) => {
			const own = (ticket: Ticket) => {
				if (caller.kind !== "agent" || caller.session !== ticket.childSession)
					throw forbidden("chief: a thread asks on its own ticket only");
				checkOpen(ticket);
				return ticket;
			};
			// A call that wakes and still waits writes nothing.
			const known = callState(own(ticketIn(board.value.value, taskId)), asked.call);
			if (known !== undefined) return known;
			return board.change((draft) => {
				const ticket = own(ticketIn(draft, taskId));
				const state = inCall(draft, ticket, asked);
				touch(ticket);
				return state;
			}, ctx);
		},
		answerDecision: async ({ taskId, questionId, choice, customText }, ctx) => {
			checkSteers();
			const words = customText?.trim() ? customText : undefined;
			if (choice === "" && words === undefined) throw refused("the answer is empty", "errorNoAnswer");
			const by = (await authorOf(ctx)).name;
			const asked = ticketIn(board.value.value, taskId);
			const newest = await newestOf(asked, questionId, ctx);
			const given = { choice, customText: words, by, byPerson: caller.kind === "person" };
			return withPage(asked, questionId, newest, ctx, (page) =>
				direct(taskId, ctx, (ticket, draft) => {
					answer(ticket, questionId, given, newest, page);
					applyAnswer(draft, ticket, questionId);
				}),
			);
		},
		refineDesign: async ({ taskId, questionId, words, ...wished }, ctx) => {
			checkSteers();
			if (words.trim() === "") throw refused("the wish is empty", "errorNoAnswer");
			const by = (await authorOf(ctx)).name;
			const now = ticketIn(board.value.value, taskId);
			checkOpen(now);
			const newest = await newestOf(now, questionId, ctx);
			const given = { ...wished, words, by, byPerson: caller.kind === "person" };
			return withPage(now, questionId, newest, ctx, (page) =>
				direct(taskId, ctx, (ticket) => {
					checkOpen(ticket);
					refineDesign(ticket, questionId, given, newest, page);
				}),
			);
		},
		mayBuild: async () => {
			if (caller.kind !== "agent") throw forbidden("chief: only a session's own agents ask this");
			return !Object.values(board.value.value.tasks).some(
				(ticket) => ticket.childSession === caller.session && !isClosed(ticket) && lacksDesign(ticket),
			);
		},
		undoDecision: async ({ taskId, ...undone }, ctx) => {
			checkSteers();
			return direct(taskId, ctx, (ticket, draft) => {
				const hadGivenUp = gaveUp(ticket.questions.find(({ id }) => id === undone.questionId));
				takeBackAnswer(ticket, undone, caller.kind === "person");
				if (hadGivenUp) claimAgain(draft, ticket, undone.questionId);
			});
		},
		accept: async ({ taskId, words }, ctx) => {
			if (caller.kind === "agent" && words === undefined)
				throw refused("an agent accepts only with the words the person said", "errorNoWords");
			const by = (await authorOf(ctx)).name;
			return direct(taskId, ctx, (ticket) => {
				inReview(ticket);
				ticket.approval = plain({ by, words, at: epochNow() });
				log(ticket, "accepted", words, by);
				shipIfCleared(ticket);
			});
		},
		returnForFixes: async ({ taskId, note: said }, ctx) => {
			let note = said;
			const author = await authorOf(ctx);
			let before: Partial<Ticket> = {};
			const returned = await direct(taskId, ctx, (ticket) => {
				inReview(ticket);
				threadOf(ticket);
				const { reviewNote, review, approval, shipProblem, history } = ticket;
				before = plain({ reviewNote, review, approval, shipProblem, history: history ?? [] });
				// The verdict goes with the work's return, and what it found has to stay.
				const found = review?.pass === false ? mismatches(ticket, review.designs) : undefined;
				note = found === undefined ? said : `${said}\n\nChief compared the work with ${found}`;
				putToWork(ticket);
				ticket.reviewNote = note;
				log(ticket, "returned", note, author.name);
				// They looked again and want something else.
				if (caller.kind === "person") delete ticket.approval;
			});
			const undo = (ticket: Ticket) => {
				delete ticket.reviewNote;
				Object.assign(ticket, before);
				waitAgain(ticket);
			};
			return relay(returned, { text: note, author }, undo, ctx);
		},
		resolve: ({ taskId, reason }, ctx) => close(taskId, "resolved", reason, ctx),
		cancel: ({ taskId, reason }, ctx) => close(taskId, "cancelled", reason, ctx),
	} satisfies Members;
}

type Members = ReturnType<Parameters<typeof thingServer<(typeof ChiefKind)["contract"], unknown>>[2]["implement"]>;

const REPORTED = {
	done: "ready",
	needs_decision: "needs_you",
	blocked: "needs_you",
	failed: "failed",
} as const satisfies Record<string, TicketState>;

const REPORTED_AS = {
	done: "reported",
	needs_decision: "asked",
	blocked: "blocked",
	failed: "failed",
} as const satisfies Record<string, TicketEvent["kind"]>;

function threadOf({ childSession }: Ticket): SessionId {
	if (childSession === null) throw invalid("args", "chief: the ticket has no thread");
	return childSession;
}

function closeAs(ticket: Ticket, workState: "resolved" | "cancelled", reason: string | undefined) {
	ticket.workState = workState;
	if (reason !== undefined) ticket.resolvedReason = reason;
	log(ticket, "closed", reason);
	delete ticket.shipProblem;
	const attempt = ticket.attempts.at(-1);
	if (attempt?.endedAt === null)
		Object.assign(attempt, { status: workState === "cancelled" ? "cancelled" : "stopped", endedAt: epochNow() });
}

function checkOpen(ticket: Ticket) {
	if (isClosed(ticket)) throw refused("the ticket is closed", "errorClosed");
	if (ticket.workState === "shipping") throw refused("the ticket is being shipped", "errorShipping");
}

/** Holds a thread to the design step and to its design rules, whatever it was told: nobody's silence lets it finish a build. */
function checkDesign(
	ticket: Ticket,
	{ status, prototype, options = [] }: Pick<ReportTask, "status" | "prototype" | "options">,
) {
	if (prototype !== undefined && (status !== "needs_decision" || options.length === 0))
		throw invalid("args", "chief: a `prototype` needs `needs_decision` and its directions as `options`");
	const { when } = designRulesOf(ticket);
	if (prototype !== undefined && (when === "asked" || when === "never") && !lacksDesign(ticket) && !comesFirst(ticket))
		throw refused(
			"this ticket's design rules want no prototype, so choose the design yourself and build it. If the person asked for " +
				"one, tell Chief so in a report with `blocked`",
			"errorNoPrototype",
		);
	if (status === "done" && lacksDesign(ticket))
		throw refused(
			"this ticket's design is not chosen yet. Report `needs_decision` with a `prototype` and wait for the choice; " +
				"if an answer on the ticket already settles it, report `blocked` and say which",
			"errorDesignChoice",
		);
}

/** Others may wait for what the thread was to repair, and nobody works on it once this one is done. */
function checkSettled(board: Board, ticket: Ticket, { status }: Pick<ReportTask, "status">) {
	const [failure] = status === "done" ? ownedBy(board, ticket) : [];
	if (failure !== undefined)
		throw refused(
			`this ticket's thread still owns the failure of "${failure.test}" (${failure.id}); say what came of it with settle_failure first`,
			"errorOwnsFailure",
		);
}

function setDesignRules(ticket: Ticket, change: Parameters<typeof changeDesignRules>[1]) {
	const own = changeDesignRules(ticket.designRules, change);
	if (own === undefined) delete ticket.designRules;
	else ticket.designRules = own;
}

/** `visual` with the round whose design it shows beside the work. */
function besideDesign(ticket: Ticket, visual: VisualAsked): VisualAsked {
	const { design, before } = visual;
	if (design === undefined) return visual;
	if (before !== undefined)
		throw invalid("args", "chief: a visual has `before` or `design`: show the two comparisons as two visuals");
	return { ...visual, design: { ...design, round: approvedRound(ticket, design.round) } };
}

/** The approved round that `asked` names; left out: the only one. */
function approvedRound(ticket: Ticket, asked: string | undefined): string {
	const approved = approvedRounds(ticket).map(({ id }) => id);
	const round = asked ?? (approved.length === 1 ? approved[0] : undefined);
	if (round === undefined || !approved.includes(round))
		throw invalid(
			"args",
			approved.length === 0
				? "chief: no design is approved on this ticket, so nothing is compared with one or changes it"
				: `chief: \`round\` is one of the approved ones: ${approved.join(", ")}`,
		);
	return round;
}

/** The change of an approved design that a report asks the person to agree to. The two answers to it are Pi's own. */
function changeIn(
	ticket: Ticket,
	{ status, prototype, options, recommendedOption }: Partial<ReportTask>,
	asked: ReportTask["designChange"],
): DesignChange | undefined {
	if (asked === undefined) return undefined;
	if (
		status !== "needs_decision" ||
		prototype !== undefined ||
		options !== undefined ||
		recommendedOption !== undefined
	)
		throw invalid(
			"args",
			"chief: a `designChange` needs `needs_decision`, and has no `prototype`, `options` or `recommendedOption`: Pi asks the person to agree or to keep the design",
		);
	const id = approvedRound(ticket, asked.round);
	const round = ticket.designRounds!.find((each) => each.id === id)!;
	return { ...asked, round: id, decisionId: answerOf(round)!.decisionId };
}

/** The ticket is as failed as it was before a word to its thread that could not be sent. */
function failAgain(ticket: Ticket) {
	Object.assign(ticket, { workState: "failed", execution: "failed" });
	Object.assign(latestAttempt(ticket), { status: "failed", endedAt: epochNow() });
}

/** The ticket waits on its last report again. */
function waitAgain(ticket: Ticket) {
	ticket.workState = "ready";
	Object.assign(latestAttempt(ticket), { status: "reported", endedAt: epochNow() });
}

const makerOf = ({ principal }: Call): Source =>
	principal?.kind === "person"
		? { kind: "person", person: principal.person }
		: { kind: "plugin", plugin: chiefPlugin.name };

/** Each board's reconciler, held for as long as the server runs. */
function keepBoards(host: FacetHost<PiRoamPrincipal>) {
	serveSelections(host, [ProjectChiefThings, ProjectSessions]);
	contribute(host, chiefPlugin.id("keeper"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const held = new Map<ChiefThingId, Reference<typeof Reconciler>>();

		self.contribute(SessionRemoved, async (session, ctx) => {
			for (const reconciler of held.values()) await reconciler.forget({ session }, ctx);
		});

		self.onLive(async (life) => {
			await runtime.value.host
				.root(async (ctx) => {
					const list = await ctx.get(SelectionList, {
						screen: chiefPlugin.id("boards"),
						selection: ProjectChiefThings.name,
						workspace: PI_WORKSPACE,
					});
					const watched = await list.list.watch(ctx);
					const keep = async ({ rows, moreAfter }: typeof watched.value) => {
						if (moreAfter) return void (await list.more(ctx));
						const listed = new Set(rows.map(({ row }) => row as ChiefThingId));
						for (const [thing, reconciler] of held)
							if (!listed.has(thing)) {
								held.delete(thing);
								reconciler.release();
							}
						for (const thing of listed)
							if (!held.has(thing)) held.set(thing, await ctx.get(Reconciler, { thing }));
					};
					await keep(watched.value);
					watched.start(async (call) => {
						if (call.kind === "value") await keep(call.value);
					});
					try {
						await untilAborted(ctx);
					} finally {
						held.clear();
					}
				}, life)
				.catch((error: unknown) => {
					if (life.abortSignal?.aborted !== true) throw error;
				});
		});
	});
}
