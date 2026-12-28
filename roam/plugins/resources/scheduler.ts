// The server's side of the queue: it reserves, wakes whoever's turn came, keeps `heavy`'s slot for its holder, and takes
// back what a session left behind.
import {
	arr,
	bool,
	type Context,
	type Ctx,
	contribute,
	epochNow,
	type FacetHost,
	forbidden,
	type IdOf,
	idOf,
	invalid,
	map,
	method,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	sleep,
	str,
	ThingsList,
	until,
	untilAborted,
	uuidv7,
	type WorkspaceId,
	withAbortSignal,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { Machine, MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { effectsOpen, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	machineAnswer,
	machineAvailable,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import { AgentKind, type ConversationInfo, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { LimitsChange, Minutes, Reservation, Resource, ResourcesKind } from "./contract.ts";
import { HEAVY_GONE_MS, heavyStatus, KEEP_MS, keepHeavy, releaseHeavy, waitForHeavy } from "./heavy.ts";
import { resourcesPlugin } from "./plugin.ts";
import { heldFrom, nextOf, takesHeavy } from "./queue.ts";
import { endedWords, grantedWords, overWords } from "./words.ts";

const MINUTE = 60_000;
/** How long a call waits for `heavy`, which mostly answers at once, before a message tells the rest. */
const HEAVY_WITHIN = 5_000;
const RETRY_MS = 30_000;
/** How long a new conversation may be missing from what its session reports. */
const REPORTED_WITHIN = MINUTE;
/** One session or machine that doesn't answer must not hold up the queue of the others. */
const ANSWER_WITHIN = 30_000;

type ResourcesThingId = IdOf<typeof ResourcesKind>;
type Call = Ctx<PiRoamPrincipal>;

export const Reservations = resourcesPlugin.thingValue(ResourcesKind, "reservations", {
	version: 1,
	schema: arr(Reservation),
	empty: [],
});
export const MachineLimits = resourcesPlugin.thingValue(ResourcesKind, "limits", {
	version: 1,
	schema: map(LimitsChange),
	empty: {},
});

const Holder = { session: SessionId, conversation: ConversationKey };

/** Server code of this plugin only: it checks no caller. */
export const Scheduler = resourcesPlugin.local("scheduler", {
	version: 1,
	params: { thing: str<ResourcesThingId>() },
	members: {
		reserve: method(
			obj({ ...Holder, machine: MachineId, resources: arr(Resource), minutes: Minutes, why: str() }),
			Reservation,
		),
		renew: method(obj({ ...Holder, minutes: Minutes }), Reservation),
		giveBack: method(obj(Holder), bool()),
		setLimits: method(obj({ machine: MachineId, change: LimitsChange })),
		/** Returns once the grants of an earlier run no longer read as held. */
		ready: method(obj({})),
	},
});

const isOf =
	({ session, conversation }: Pick<Reservation, "session" | "conversation">) =>
	(each: Reservation) =>
		each.state !== "ended" && each.session === session && each.conversation === conversation;

/** An ended reservation leaves the list once nothing is left to do for it. */
const isKept = ({ state, releasing, notice }: Reservation) => state !== "ended" || releasing || notice !== null;

type Runs = ReadonlyMap<ConversationKey, ConversationInfo["run"]["kind"] | "archived">;

export function serveScheduler(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Scheduler, ({ thing }, self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		const open = effectsOpen(self, ResourcesKind.name);
		const reservations = Reservations.at(self, thing);
		const limits = MachineLimits.at(self, thing);
		const schedule = new CheckSchedule();
		const ready = Promise.withResolvers<void>();
		const list = () => reservations.value.value;
		const byId = (id: string) => list().find((each) => each.id === id);
		const asServer = <T>(work: (ctx: Call) => Promise<T>, context: Context) => runtime.value.host.root(work, context);
		const soon = (context: Context, ms = ANSWER_WITHIN) => withAbortSignal(AbortSignal.timeout(ms), context);

		let wakes = 0;
		const wake = () => {
			wakes++;
			schedule.dueAt(0);
		};

		const change = (next: (now: readonly Reservation[]) => readonly Reservation[], ctx: Call) =>
			reservations.update((now) => next(now).filter(isKept), ctx);
		const edit = (id: string, fields: Partial<Reservation>, ctx: Call) =>
			change((now) => now.map((each) => (each.id === id ? { ...each, ...fields } : each)), ctx);
		const ended = (each: Reservation, notice: Reservation["notice"]): Reservation => ({
			...each,
			state: "ended",
			endedAt: epochNow(),
			releasing: each.heavy,
			notice,
		});
		/** Ends `of` as it was read: not one that was renewed, got its turn or asked to be told something meanwhile. */
		const endAsRead = (of: Reservation, notice: Reservation["notice"], ctx: Call) =>
			change(
				(now) =>
					now.map((each) =>
						each.id === of.id &&
						each.state === of.state &&
						each.until === of.until &&
						each.heldAt === of.heldAt &&
						each.tell === of.tell
							? ended(each, notice)
							: each,
					),
				ctx,
			);
		/** Ends a reservation whatever became of it meanwhile: a renewal brings back no slot and no access. */
		const end = (id: string, notice: Reservation["notice"], ctx: Call) =>
			change(
				(now) => now.map((each) => (each.id === id && each.state !== "ended" ? ended(each, notice) : each)),
				ctx,
			);
		/** Gives a reservation its turn, unless it is no longer next as this is written. Answers whether it has it. */
		const grant = async (id: string, ctx: Call) => {
			await change(
				(now) =>
					nextOf(now, limits.value.value).some((each) => each.id === id)
						? now.map((each) => (each.id === id ? heldFrom(Date.now(), each) : each))
						: now,
				ctx,
			);
			return byId(id)?.state === "held";
		};
		const isNext = (id: string) => nextOf(list(), limits.value.value).some((each) => each.id === id);
		/** Moves a grant from one state to the other, if `may` allows it as this is written. */
		const mark = (
			id: string,
			from: "held" | "checking",
			state: "held" | "checking",
			ctx: Call,
			may: (each: Reservation) => boolean = () => true,
		) =>
			change(
				(now) =>
					now.map((each) => (each.id === id && each.state === from && may(each) ? { ...each, state } : each)),
				ctx,
			);

		const reach = async (workspace: WorkspaceId, machine: MachineId, ctx: Call) =>
			reachMachine(await ctx.get(Things, {}), connections.value, workspace, machine, ctx);
		const reachFor = async ({ session, machine }: Pick<Reservation, "session" | "machine">, ctx: Call) => {
			const at = await reach(session, machine, ctx);
			if (at === undefined) throw invalid("args", "resources: that machine is not available here");
			return at;
		};
		/** Asked again before anything is done for a reservation: the server itself may use every machine. */
		const mayWork = async ({ session, machine }: Reservation, ctx: Call) => {
			const agent = { kind: "agent", session } as const;
			return machineAvailable(agent, await machineAnswer(await ctx.get(Things, {}), session, machine, agent, ctx));
		};

		const send = async ({ session, conversation }: Reservation, text: string, requestId: string, ctx: Call) => {
			const control = await ctx.get(SessionControl, { session });
			const author = { kind: "plugin", plugin: resourcesPlugin.name, name: "Machine resources" } as const;
			await control.send({ conversation, text, author, requestId, whenBusy: "steer" }, ctx);
		};

		/** Reservations whose own call still waits: it tells the turn itself, and its agent works. */
		const inCall = new Set<string>();

		/** What `session`'s conversations do now; `null`: it was archived or removed. */
		const runsOf = async (session: SessionId, ctx: Call): Promise<Runs | null> => {
			const [place] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx);
			if (place?.archived !== false) return null;
			const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const { rows } = await until(things.list, (now) => now.rows.length > 0, ctx);
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
			const [all, archived] = await Promise.all([
				until(agent.conversations!, () => true, ctx),
				until(agent.archivedSubagents!, () => true, ctx),
			]);
			return new Map([
				...all.rows.map(({ conversation, run }) => [conversation, run.kind] as const),
				...archived.rows.map(({ conversation }) => [conversation, "archived"] as const),
			]);
		};

		const isGone = ({ conversation }: Reservation, runs: Runs | null) =>
			runs === null || runs.get(conversation) === "archived";
		/** Whether a message would start an agent that someone stopped or put away. */
		const isSilent = (each: Reservation, runs: Runs | null) =>
			isGone(each, runs) || runs?.get(each.conversation) === "stopped";
		/** Whether nobody will use or release it any more. An idle agent that waits, or was not stopped, still will. */
		const isAbandoned = (each: Reservation, runs: Runs | null) => {
			if (isGone(each, runs)) return true;
			const run = runs?.get(each.conversation);
			if (inCall.has(each.id)) return false;
			if (run === undefined) return Date.now() - each.askedAt > REPORTED_WITHIN;
			if (run === "stopped" && (each.state === "waiting" || each.tell)) return true;
			return each.until !== null && each.until <= Date.now() && run !== "busy";
		};

		/** Ends a reservation that may not go on. Answers whether it did. */
		const endUnfit = async (each: Reservation, runs: Runs | null, ctx: Call) => {
			if (isAbandoned(each, runs)) {
				// Its minutes are over. An agent that ended its turn to wait for a message still gets one.
				const isAwaited = each.tell && runs?.has(each.conversation) === true && !isSilent(each, runs);
				await endAsRead(each, isAwaited ? "expired" : null, ctx);
			} else if (!(await mayWork(each, ctx))) await end(each.id, "refused", ctx);
			else return false;
			return true;
		};

		const sweep = async (context: Context) => {
			for (const session of new Set(list().map((each) => each.session)))
				try {
					await asServer(async (ctx) => {
						const runs = await runsOf(session, ctx);
						for (const each of list().filter((one) => one.session === session))
							if (each.state !== "ended") await endUnfit(each, runs, ctx);
					}, soon(context));
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					reportError("resources: looking after a session's reservations", error, context);
				}
		};

		/** Gives whoever is next what it waits for, each looked at right before. `heavy`'s slot comes from `holdSlot`. */
		const promote = async (context: Context) => {
			const unknown = new Set<string>();
			for (;;) {
				const next = nextOf(list(), limits.value.value).find(({ id, heavy }) => !heavy && !unknown.has(id));
				if (next === undefined) return;
				try {
					await asServer(async (ctx) => {
						if (await endUnfit(next, await runsOf(next.session, ctx), ctx)) return;
						await grant(next.id, ctx);
					}, soon(context));
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					// It keeps its place, and is looked at again.
					unknown.add(next.id);
					reportError("resources: looking at who is next", error, context);
				}
			}
		};

		/** Tells one agent what it has to know now, if anything. */
		const tell = async (each: Reservation, ctx: Call) => {
			const isOver = each.until !== null && each.until <= Date.now();
			if (each.state === "ended") {
				if (each.notice === null) return false;
				if (!isSilent(each, await runsOf(each.session, ctx)))
					await send(each, endedWords(each), `ended:${each.id}`, ctx);
				await edit(each.id, { notice: null }, ctx);
			} else if (each.state === "held" && each.tell && !isOver && !inCall.has(each.id)) {
				await send(each, grantedWords(each), `turn:${each.id}:${each.heldAt}`, ctx);
				// Not what it asked to be told since.
				await change(
					(now) =>
						now.map((one) => (one.id === each.id && one.heldAt === each.heldAt ? { ...one, tell: false } : one)),
					ctx,
				);
			} else if (each.state === "held" && isOver && !each.warned) {
				await send(each, overWords(each), `over:${each.id}:${each.until}`, ctx);
				await change(
					(now) =>
						now.map((one) => (one.id === each.id && one.until === each.until ? { ...one, warned: true } : one)),
					ctx,
				);
			} else return false;
			return true;
		};
		const telling = new Set<string>();
		/** Beside the queue: an agent whose session is slow to start holds up nobody else. One that failed is told later. */
		const tellAll = (context: Context) => {
			for (const each of list()) {
				if (telling.has(each.id)) continue;
				telling.add(each.id);
				void asServer((ctx) => tell(each, ctx), soon(context))
					.finally(() => telling.delete(each.id))
					.then((isTold) => {
						if (isTold) wake();
					})
					.catch((error: unknown) => {
						if (context.abortSignal?.aborted !== true) reportError("resources: telling an agent", error, context);
					});
			}
		};

		/**
		 * One step for `heavy`'s slot: gets it, or makes sure of it. Answers when to look again, in milliseconds; `null`: not
		 * before its next turn.
		 */
		const stepSlot = async (each: Reservation, ctx: Call) => {
			/** What its session does, if the reservation may go on as it is now; `undefined`: look again. */
			const fitRuns = () =>
				asServer(async (now) => {
					const runs = await runsOf(each.session, now);
					const current = byId(each.id);
					if (current === undefined || current.state === "ended") return undefined;
					return (await endUnfit(current, runs, now)) ? undefined : { runs };
				}, soon(ctx));
			if ((await fitRuns()) === undefined) return 0;
			const at = await reachFor(each, ctx);
			if (each.state !== "waiting") {
				if (!(await keepHeavy(at, each.id, ctx))) {
					await end(each.id, "lost", ctx);
					return 0;
				}
				// The answer may have taken long: a grant whose minutes ended meanwhile is held only by one that works.
				const fit = await fitRuns();
				if (fit === undefined) return 0;
				await mark(each.id, "checking", "held", ctx, (now) => !isAbandoned(now, fit.runs));
				return byId(each.id)?.state === "held" ? KEEP_MS : 0;
			}
			if (isNext(each.id)) {
				if (!(await waitForHeavy(at, each.id, ctx))) return 1_000;
				// The wait may have been long: its agent, its access and the limits are looked at again.
				if ((await fitRuns()) === undefined) return 0;
				if (await grant(each.id, ctx)) return KEEP_MS;
			}
			// It waits for something else too. It keeps its place here, and others outside Pi may use the slot.
			await releaseHeavy(at, each.id, ctx);
			return null;
		};

		/** Gets `heavy`'s slot for a reservation and keeps it, until that ends or `context` does. */
		const holdSlot = async (id: string, context: Context) => {
			let told = false;
			for (;;) {
				const each = byId(id);
				if (each === undefined || each.state === "ended") return;
				let pause: number | null = RETRY_MS;
				try {
					pause = await asServer((ctx) => stepSlot(each, ctx), context);
					told = false;
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					if (!told) reportError("resources: holding heavy's slot", error, context);
					told = true;
					await asServer((ctx) => mark(id, "held", "checking", ctx), context);
				}
				if (pause === null) return;
				await sleep(pause, context);
			}
		};

		type Slot = { readonly end: () => void; readonly ended: Promise<void> };
		const slots = new Map<string, Slot>();

		/** Gives `heavy`'s slot back, and says so only once it is: whoever is next may ask for it then. */
		const freeSlot = async (of: Reservation, context: Context) => {
			const slot = slots.get(of.id);
			slot?.end();
			// Nothing that could still start a wait may be left.
			await slot?.ended;
			slots.delete(of.id);
			let told = false;
			for (;;) {
				try {
					await asServer(async (ctx) => {
						// The slot is given back also where the session is gone, or may not work there any more.
						const pi = await (await ctx.get(Things, {})).pi({}, ctx);
						const at = (await reach(of.session, of.machine, ctx)) ?? (await reach(pi, of.machine, ctx));
						if (at === undefined) throw new Error(`resources: ${of.machineName} can't be reached`);
						await releaseHeavy(at, of.id, ctx);
					}, context);
					break;
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					if (!told) reportError("resources: releasing heavy's slot", error, context);
					told = true;
					if (Date.now() - (of.endedAt ?? 0) > HEAVY_GONE_MS) break;
					await sleep(RETRY_MS, context);
				}
			}
			await asServer((ctx) => edit(of.id, { releasing: false }, ctx), context);
		};

		const freeing = new Set<string>();
		const followSlots = (life: Context) => {
			const next = new Set(nextOf(list(), limits.value.value).map(({ id }) => id));
			for (const each of list()) {
				if (!each.heavy) continue;
				const { id } = each;
				if (each.state === "ended") {
					if (!each.releasing || freeing.has(id)) continue;
					freeing.add(id);
					void freeSlot(each, life)
						.catch((error: unknown) => {
							if (life.abortSignal?.aborted !== true)
								reportError("resources: ending a reservation", error, life);
						})
						.finally(() => {
							freeing.delete(id);
							wake();
						});
				} else if ((each.state !== "waiting" || next.has(id)) && !slots.has(id)) {
					const { context, cancel } = withCancel(life);
					const ended = holdSlot(id, context)
						.catch((error: unknown) => {
							if (context.abortSignal?.aborted !== true) reportError("resources: heavy's slot", error, context);
						})
						.finally(() => {
							if (byId(id)?.state === "ended") return;
							slots.delete(id);
							// Its turn may have come while this ended.
							wake();
						});
					slots.set(id, { end: cancel, ended });
				}
			}
		};

		self.onLive(async (life) => {
			// Whoever held `heavy`'s slot before may have lost it since.
			await asServer(
				(ctx) =>
					change(
						(now) =>
							now.map((each) => (each.heavy && each.state === "held" ? { ...each, state: "checking" } : each)),
						ctx,
					),
				life,
			);
			ready.resolve();
			for (const value of [reservations.value, limits.value]) (await value.watch(life)).start(async () => wake());
			wake();
			await schedule.run(async (context) => {
				const seen = wakes;
				schedule.dueAt(Number.POSITIVE_INFINITY);
				if (open.value) {
					await sweep(context);
					await promote(context);
					followSlots(life);
					tellAll(life);
				}
				// What came while this looked is looked at now.
				if (wakes !== seen) return schedule.dueAt(0);
				if (list().length === 0) return;
				// Never more than a minute ahead: a session that is archived changes nothing here.
				const ends = list().map((each) => (each.until !== null && !each.warned ? each.until : epochNow() + MINUTE));
				schedule.dueIn(Math.min(MINUTE, Math.max(1_000, Math.min(...ends) - Date.now())));
			}, life);
		});

		/** The reservation once `is` holds for it or `HEAVY_WITHIN` passed; `undefined`: it ended. */
		const afterHeavy = async (id: string, is: (state: Reservation["state"]) => boolean, ctx: Call) => {
			const isDone = (now: readonly Reservation[]) => {
				const state = now.find((each) => each.id === id)?.state;
				return state === undefined || is(state);
			};
			await until(reservations.value, isDone, soon(ctx, HEAVY_WITHIN)).catch(() =>
				ctx.abortSignal?.throwIfAborted(),
			);
			const now = byId(id);
			return now?.state === "ended" ? undefined : now;
		};
		const isChecked = (state: Reservation["state"]) => state !== "checking";
		/** The caller's reservation, its slot made sure of if Pi was away. */
		const mineOf = async (holder: Pick<Reservation, "session" | "conversation">, ctx: Call) => {
			await ready.promise;
			const mine = list().find(isOf(holder));
			return mine?.state === "checking" ? afterHeavy(mine.id, isChecked, ctx) : mine;
		};
		/** Has the caller told what the check of its grant finds, also if it was told its turn before. */
		const tellResult = async (id: string, ctx: Call) => {
			await change(
				(now) =>
					now.map((each) =>
						each.id === id && each.state === "checking" ? { ...each, tell: true, heldAt: epochNow() } : each,
					),
				ctx,
			);
			wake();
			return byId(id);
		};

		return {
			ready: async () => {
				await ready.promise;
				return null;
			},
			reserve: async ({ machine, resources, minutes, why, ...holder }, ctx) => {
				const wanted = [...new Set(resources)].sort();
				if (wanted.length === 0) throw invalid("args", "resources: name at least one resource");
				const before = await mineOf(holder, ctx);
				if (before !== undefined && before.machine === machine && `${before.resources}` === `${wanted}`) {
					const now = before.state === "checking" ? await tellResult(before.id, ctx) : before;
					// One that ended meanwhile promises nothing: this asks anew.
					if (now !== undefined && now.state !== "ended") return now;
				}
				const names = await ctx.get(ThingsList, { workspace: holder.session, kind: Machine.name, from: "" });
				const { rows } = await until(names.list, (now) => now.rows.length > 0, ctx);
				const heavy =
					takesHeavy(wanted) && (await heavyStatus(await reachFor({ ...holder, machine }, ctx), ctx)) !== null;
				const id = uuidv7();
				inCall.add(id);
				try {
					await change((now) => {
						const open = now.find(isOf(holder));
						if (open !== undefined)
							throw invalid(
								"args",
								`resources: you already ${open.state === "waiting" ? "wait for" : "hold"} ${open.resources.join(" and ")} on ` +
									`${open.machineName}. Release that first, and ask in one call for all you need: two agents that each ` +
									"hold what the other waits for would never go on.",
							);
						const fresh: Reservation = {
							...holder,
							id,
							machine,
							machineName: rows.find((row) => row.thing === machine)?.name ?? machine,
							resources: wanted,
							why,
							minutes,
							heavy,
							state: "waiting",
							askedAt: epochNow(),
							heldAt: null,
							until: null,
							tell: true,
							warned: false,
							endedAt: null,
							releasing: false,
							notice: null,
						};
						return [...now, fresh];
					}, ctx);
					if (!heavy) await promote(ctx);
					else if (isNext(id)) await afterHeavy(id, (state) => state !== "waiting", ctx);
					if (byId(id)?.state === "held") await edit(id, { tell: false }, ctx);
					const mine = byId(id);
					if (mine === undefined || mine.state === "ended")
						throw invalid("args", "resources: the reservation was released meanwhile");
					return mine;
				} finally {
					inCall.delete(id);
					wake();
				}
			},
			renew: async ({ minutes, ...holder }, ctx) => {
				let mine = await mineOf(holder, ctx);
				if (mine?.state === "checking") mine = await tellResult(mine.id, ctx);
				if (mine?.state === "checking")
					throw invalid(
						"args",
						"resources: Pi is still checking whether this is yours; a message tells you the result",
					);
				if (mine?.state !== "held") throw invalid("args", "resources: you hold nothing to renew; reserve it again");
				if (!(await asServer((root) => mayWork(mine, root), ctx))) {
					await end(mine.id, null, ctx);
					throw forbidden(
						"resources: you may no longer work on that machine, so your reservation ended. Stop what you run there",
					);
				}
				await change(
					(now) =>
						now.map((each) =>
							each.id === mine.id && each.state === "held"
								? { ...heldFrom(Date.now(), { ...each, minutes }), heldAt: each.heldAt, warned: false }
								: each,
						),
					ctx,
				);
				const renewed = byId(mine.id);
				if (renewed?.state !== "held")
					throw invalid("args", "resources: the reservation ended meanwhile; reserve it again");
				return renewed;
			},
			giveBack: async (holder, ctx) => {
				await ready.promise;
				const mine = list().find(isOf(holder));
				if (mine === undefined) return false;
				await end(mine.id, null, ctx);
				return true;
			},
			setLimits: async ({ machine, change: fields }, ctx) => {
				await limits.update((now) => ({ ...now, [machine]: { ...now[machine], ...fields } }), ctx);
				return null;
			},
		};
	});

	contribute(host, resourcesPlugin.id("keeper"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive((life) =>
			runtime.value.host.root(async (root) => {
				const things = await root.get(ThingsList, { workspace: PI_WORKSPACE, kind: ResourcesKind.name, from: "" });
				const { rows } = await until(things.list, (now) => now.rows.length > 0, root);
				await root.get(Scheduler, { thing: idOf(ResourcesKind, rows[0]!)! });
				await untilAborted(root);
			}, life),
		);
	});
}
