// Follows why the agents of a session go on or don't, from what holds them up itself: the reservations, the usage limits,
// a connection to their machine that was tried now, and their own runs. What can't be read is unknown, never a guess.
import {
	type Admit,
	allow,
	arr,
	type Context,
	type Ctx,
	constant,
	deny,
	epochNow,
	type FacetHost,
	isChordError,
	type KindName,
	map,
	nul,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	type Self,
	SessionId,
	sleep,
	str,
	ThingsList,
	union,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { AgentConversation, type ConversationInfo } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView } from "@earendil-works/pi-roam/v1/worker";
import { SessionConditions, SessionNow, sessionNow } from "./condition.ts";
import { type Paused, SessionOrchestration } from "./contract.ts";
import { MachineHealth } from "./machines.server.ts";
import { orchestratePlugin } from "./plugin.ts";
import { Reservation, ResourcesKind } from "./resources-contract.ts";
import { agentOf, callsOf, questionOf, slotsOf } from "./session-agent.ts";
import { ArmedResume, ProviderUsageKind } from "./usage-contract.ts";

/** How often what nobody announces is looked at. */
const LOOK_MS = 10_000;
/** How long a session may take to say what it does. */
const ANSWER_WITHIN = 10_000;
const RETRY_MS = 30_000;

type Call = Ctx<PiRoamPrincipal>;

/** Pi's reservations and usage limits, followed once for every session. */
const WaitSources = orchestratePlugin.local("wait-sources", {
	version: 1,
	params: {},
	members: {
		/** `null`: not read yet, or they can't be read. None where the plugin isn't installed. */
		reservations: union([arr(Reservation), nul()]),
		/** As `reservations`. */
		armed: union([map(ArmedResume), nul()]),
		providerNames: map(str()),
	},
});

const Conditions = orchestratePlugin.local("session-conditions", {
	version: 1,
	params: { session: SessionId },
	members: { now: union([SessionNow, nul()]) },
});

export function serveConditions(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(WaitSources, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const reservations = self.writable<Reservation[] | null>(null);
		const armed = self.writable<Record<string, ArmedResume> | null>(null);
		const providerNames = self.writable<Record<string, string>>({});

		/** Runs `follow` with Pi's thing of `kind` for as long as it is that one, `undefined` where there is none. */
		const followThing = async (
			kind: KindName,
			follow: (thing: string | undefined, root: Call) => Promise<void>,
			lost: () => void,
			context: Context,
		) => {
			for (;;) {
				try {
					await runtime.value.host.root(async (root) => {
						const { list } = await root.get(ThingsList, { workspace: PI_WORKSPACE, kind, from: "" });
						const thingIn = ({ rows }: typeof list.value) =>
							rows.find((row) => row.available && !row.hidden)?.thing;
						const thing = thingIn(await until(list, () => true, root));
						await follow(thing, root);
						await until(list, (now) => thingIn(now) !== thing, root);
					}, context);
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					lost();
					reportError(`orchestrate: following ${kind}`, error, context);
					await sleep(RETRY_MS, context);
				}
			}
		};
		self.onLive((context) =>
			followThing(
				ResourcesKind.name,
				async (thing, root) => {
					if (thing === undefined) return void reservations.set([]);
					const at = { workspace: PI_WORKSPACE, thing: thing as never };
					const read = withTicks(await root.get(ResourcesKind.contract, at), "read")!;
					const watched = await read.reservations.watch(root);
					const publish = async () => reservations.set([...watched.value]);
					watched.start(publish);
					await publish();
				},
				() => reservations.set(null),
				context,
			),
		);
		self.onLive((context) =>
			followThing(
				ProviderUsageKind.name,
				async (thing, root) => {
					if (thing === undefined) return void armed.set({});
					const at = { workspace: PI_WORKSPACE, thing: thing as never };
					const read = withTicks(await root.get(ProviderUsageKind.contract, at), "read")!;
					const waits = await read.armed.watch(root);
					const usage = await read.usage.watch(root);
					const publish = async () => {
						armed.set({ ...waits.value });
						providerNames.set(
							Object.fromEntries(usage.value.accounts.map(({ provider, name }) => [provider, name])),
						);
					};
					waits.start(publish);
					usage.start(publish);
					await publish();
				},
				() => armed.set(null),
				context,
			),
		);
		return {
			reservations: self.derive([reservations], ([now]) => now),
			armed: self.derive([armed], ([now]) => now),
			providerNames: self.derive([providerNames], ([now]) => now),
		};
	});
	host.serve(Conditions, ({ session }, self) => ({ now: follow(session, self) }));
	host.serve(
		SessionConditions,
		({ session }, _principal, _admitted, self) => {
			const { now } = self.get(Conditions, { session });
			return { now: self.derive([now], ([each]) => each) };
		},
		{ admit },
	);
}

const DENIED = deny("orchestrate: no access to this session");

/** For whoever may read the session. */
const admit: Admit<typeof SessionConditions, PiRoamPrincipal> = ({ session }, principal, self) => {
	switch (principal.kind) {
		case "server":
			return constant(allow({}));
		case "worker":
			return constant(principal.session === session ? allow({}) : DENIED);
		case "person": {
			const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
			return self.derive([answer], ([given]) => (given?.ticks.includes("read") ? allow({}) : DENIED));
		}
	}
};

function follow(session: SessionId, self: Self<PiRoamPrincipal>) {
	const runtime = self.registry(ServerRuntime);
	const connections = self.registry(MachineConnections);
	const sources = self.get(WaitSources, {});
	const now = self.writable<SessionNow | null>(null);

	const read = async (root: Call) => {
		const agent = await agentOf(session, root);
		const health = await root.get(MachineHealth, {});
		const [main, conversations, subagents] = await Promise.all([
			agent.main!.watch(root),
			agent.conversations!.watch(root),
			agent.subagents!.watch(root),
		]);

		let paused: readonly Paused[] = [];
		/** The round of the conversations that ask a person: the next round ends the question. */
		const asking = new Map<ConversationKey, string>();
		let before: ReadonlySet<string> | undefined;
		/** Until everything was looked at once, a wait would read as work. */
		let looked = false;

		const leadOf = () => conversations.value.rows.find(({ conversation }) => conversation === main.value);
		const all = (): readonly ConversationInfo[] => {
			const lead = leadOf();
			return lead === undefined ? [] : [lead, ...subagents.value.rows];
		};
		const isOffline = (machine: MachineId) => health.out.value[machine] !== undefined;
		const tell = async () => {
			if (!looked) return;
			const lead = leadOf();
			const asks = all().flatMap((each) =>
				asking.get(each.conversation) === callsOf([each]) ? [each.conversation] : [],
			);
			const next =
				lead === undefined
					? null
					: sessionNow(lead, subagents.value.rows, {
							session,
							reservations: sources.reservations.value,
							armed: sources.armed.value,
							providerNames: sources.providerNames.value,
							paused,
							asking: new Set(asks),
							isOffline,
							machineName: (machine) => health.out.value[machine]?.name ?? machine,
						});
			if (JSON.stringify(next) !== JSON.stringify(now.value)) now.set(next);
		};

		const tryMachines = async () => {
			const rows = all();
			const waits = (sources.reservations.value ?? []).filter(
				(each) => each.session === session && (each.state === "waiting" || each.state === "checking"),
			);
			const used = new Set([
				...rows.flatMap(({ run, location }) => (run.kind === "busy" && location ? [location.machine] : [])),
				...waits.map(({ machine }) => machine),
				...rows.flatMap(({ location }) => (location && isOffline(location.machine) ? [location.machine] : [])),
			]);
			await Promise.all(
				[...used].map((machine) => {
					// An older yes says nothing once a connection was lost.
					const lost = connections.value.status(machine) === "unavailable" ? { after: epochNow() } : {};
					return health.check({ workspace: session, machine, ...lost }, root);
				}),
			);
		};

		const isWorking = ({ rows }: typeof subagents.value) => rows.some(({ run }) => run.kind === "busy");
		/** Only the worker knows which subagents Orchestrate holds back. None is asked while no subagent runs. */
		const readPaused = async () => {
			if (!isWorking(subagents.value)) return;
			paused = await runtime.value.host.root(
				async (own) => {
					const at = withTicks(await own.get(SessionOrchestration, { session }), "read")!;
					return [...(await until(at.paused, () => true, own))];
				},
				withAbortSignal(AbortSignal.timeout(ANSWER_WITHIN), root),
			);
		};
		/** The end of a pause shows at once, as it does on the page. */
		const followPaused = async () => {
			for (;;) {
				await until(agent.subagents!, isWorking, root);
				try {
					await runtime.value.host.root(async (own) => {
						const at = withTicks(await own.get(SessionOrchestration, { session }), "read")!;
						const watched = await at.paused.watch(own);
						const hear = async () => {
							paused = [...watched.value];
							await tell();
						};
						watched.start(hear);
						await hear();
						await Promise.race([
							until(agent.subagents!, (now) => !isWorking(now), own),
							until(at.state, ({ kind }) => kind === "failed" || kind === "ended", own),
						]);
					}, root);
				} catch (error) {
					root.abortSignal?.throwIfAborted();
					reportError("orchestrate: following a session's pauses", error, root);
				}
				if (isWorking(subagents.value)) await sleep(LOOK_MS, root);
				else paused = [];
			}
		};
		/** A call that goes on is read for a question: each time is a whole read. */
		const readQuestions = async () => {
			const calls = all().flatMap((each) => {
				const key = callsOf([each]);
				return key === "" ? [] : [{ conversation: each.conversation, key }];
			});
			for (const { conversation, key } of calls.filter((each) => before?.has(each.key) ?? true)) {
				const asks = await runtime.value.host.root(
					async (own) => {
						const held = withTicks(await own.get(AgentConversation, { session, conversation }), "read")!;
						const view = await until(held.view, (each) => each !== null, own);
						return slotsOf(view as ConversationView).some((slot) => questionOf(slot) !== undefined);
					},
					withAbortSignal(AbortSignal.timeout(ANSWER_WITHIN), root),
				);
				if (asks) asking.set(conversation, key);
				else asking.delete(conversation);
			}
			before = new Set(calls.map(({ key }) => key));
		};

		for (const watched of [
			main,
			conversations,
			subagents,
			await sources.reservations.watch(root),
			await sources.armed.watch(root),
			await sources.providerNames.watch(root),
			await connections.watch(root),
			await health.out.watch(root),
		])
			watched.start(tell);
		const looking = async () => {
			for (;;) {
				await Promise.all(
					[tryMachines, readQuestions, ...(looked ? [] : [readPaused])].map((look) =>
						look().catch((error: unknown) => {
							root.abortSignal?.throwIfAborted();
							reportError("orchestrate: looking at a session", error, root);
						}),
					),
				);
				looked = true;
				await tell();
				await sleep(LOOK_MS, root);
			}
		};
		await Promise.race([
			looking(),
			followPaused(),
			until(agent.state, ({ kind }) => kind === "failed" || kind === "ended", root),
		]);
	};

	self.onLive(async (context) => {
		for (;;) {
			try {
				await runtime.value.host.root(read, context);
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				// An archived session is given to nobody, the server neither.
				if (!isChordError(error, "forbidden")) reportError("orchestrate: reading a session", error, context);
			}
			now.set(null);
			await sleep(RETRY_MS, context);
		}
	});
	return self.derive([now], ([each]) => each);
}
