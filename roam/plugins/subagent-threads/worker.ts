import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	type EpochMs,
	invalid,
	reportError,
	until,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, defineExtension } from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type KnownSettings,
	SessionHarness,
	SessionSettings,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { allWellHooks, EndQuietly } from "./all-well.ts";
import { ChecksDoc, checkInTask } from "./check-in.ts";
import { type Line, SessionLines, ThreadsKind } from "./contract.ts";
import { Follower, type Now, type Told } from "./follow.ts";
import { pause } from "./pause.ts";
import { threadsPlugin } from "./plugin.ts";
import { threadsTools } from "./tools.ts";

type Engine = {
	readonly report: (conversation: ConversationKey, at: number, ctx: Context) => Promise<string>;
	readonly reported: (entry: number, ctx: Context) => Promise<string>;
	readonly activity: (context: Context) => Promise<Line[]>;
	readonly checkIn: (name: string, minutes: number, context: Context) => Promise<number>;
};

const LinesNow = threadsPlugin.registry<Told | null, Told | null>("lines-now", { version: 1 });
const EngineNow = threadsPlugin.registry<Engine, Engine | undefined>("engine-now", { version: 1 });

export default defineFacet((host, facet) => {
	thingTools(facet, ThreadsKind, threadsTools);
	host.serve(LinesNow, { compose: (table) => table[0]?.value ?? null });
	host.serve(EngineNow, { compose: (table) => table[0]?.value });
	host.serve(
		SessionLines,
		(_params, _principal, _admitted, self) => {
			const lines = self.registry(LinesNow);
			const engines = self.registry(EngineNow);
			const engine = async (ctx: Context) => (await until(engines, (now) => now !== undefined, ctx))!;
			return {
				lines: () => self.derive([lines], ([now]) => now?.lines ?? null),
				ends: () => self.derive([lines], ([now]) => now?.ends ?? []),
				report: async ({ conversation, at }, ctx) => (await engine(ctx)).report(conversation, at, ctx),
				reported: async ({ entry }, ctx) => (await engine(ctx)).reported(entry, ctx),
				activity: async (_args, ctx) => (await engine(ctx)).activity(ctx),
				checkIn: async ({ name, minutes }, ctx) =>
					(await (await engine(ctx)).checkIn(name, minutes, ctx)) as EpochMs,
			};
		},
		{ admit: admitBySessionAccess(SessionLines) },
	);
	contribute(host, threadsPlugin.id("follow"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const lines = self.writable<Told | null>(null);
		let follower: Follower | undefined;
		const now = async (context: Context): Promise<Now> => {
			for (;;) {
				// A subagent started just now may not be followed yet.
				follower?.sync(harness.value, settings.value);
				const read = follower?.now();
				if (read !== undefined) return read;
				await pause(50, context);
			}
		};
		const readChecks = async (context: Context) => {
			const kept = await harness.value?.durable.snapshot(ChecksDoc, context);
			follower?.checks({ ...kept?.at });
		};
		const CheckIn = checkInTask({
			settings,
			line: async (to, context) =>
				(await now(context)).lines.findLast(({ conversation }) => conversation === conversationKey(to)),
			passed: () => {
				readChecks(BACKGROUND_CONTEXT).catch((error: unknown) =>
					reportError("subagent-threads: reading the checkpoints", error, BACKGROUND_CONTEXT),
				);
			},
		});
		self.contribute(HarnessPlugins, [
			defineExtension({ name: threadsPlugin.id("tasks"), tasks: [CheckIn, EndQuietly], hooks: allWellHooks }),
		]);
		self.contribute(LinesNow, lines);
		self.contribute(EngineNow, {
			report: async (conversation, at, ctx) => follower?.report(conversation, at, ctx) ?? "",
			reported: async (entry, ctx) => follower?.reported(entry, ctx) ?? "",
			activity: async (context) => (await now(context)).lines,
			checkIn: async (name, minutes, context) => {
				const open = (await until(harness, (each) => each !== undefined && !each.closing, context))!;
				const known = (await until(settings, (each) => each?.known === true, context)) as KnownSettings;
				const key = [...known.conversations].find(([, each]) => each.name === name && each.archived !== true)?.[0];
				if (key === undefined) throw invalid("args", `subagent-threads: you have no subagent ${name}`);
				const to = conversationId(key);
				const at = Date.now() + Math.round(minutes * 60_000);
				await open.durable.commit(async (tx) => {
					const checks = await tx.doc(ChecksDoc);
					checks.at[key] = at;
					await tx.createTask(
						CheckIn,
						{ to, name, minutes, at },
						{ ownership: { kind: "conversation" }, conversationId: conversationId(known.main), background: true },
					);
				}, context);
				await readChecks(context);
				return at;
			},
		});
		self.onLive(async (ctx) => {
			let told = "";
			const mine = new Follower((read) => {
				const text = JSON.stringify(read);
				if (text === told) return;
				told = text;
				lines.set(read);
			}, ctx);
			follower = mine;
			const sync = async () => {
				mine.sync(harness.value, settings.value);
			};
			const opens = async () => {
				await sync();
				if (harness.value?.closing === false) await readChecks(ctx);
			};
			const opened = await harness.watch(ctx);
			const chosen = await settings.watch(ctx);
			try {
				opened.start(opens);
				chosen.start(sync);
				await opens();
				await untilAborted(ctx);
			} finally {
				mine.close();
				await Promise.all([opened.stop(), chosen.stop()]);
			}
		});
	});
});
