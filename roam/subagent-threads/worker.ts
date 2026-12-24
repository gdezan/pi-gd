import { type Context, contribute, defineFacet, until, untilAborted } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, SessionSettings, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Line, SessionLines, ThreadsKind } from "./contract.ts";
import { Follower, type Now } from "./follow.ts";
import { threadsPlugin } from "./plugin.ts";
import { threadsTools } from "./tools.ts";
import { pause, untilNews } from "./wait.ts";

type Engine = {
	readonly report: (conversation: ConversationKey, at: number) => string;
	readonly activity: (until: number, context: Context) => Promise<Line[]>;
};

const LinesNow = threadsPlugin.registry<Line[] | null, Line[] | null>("lines-now", { version: 1 });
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
				lines: () => self.derive([lines], ([now]) => now),
				report: async ({ conversation, at }, ctx) => (await engine(ctx)).report(conversation, at),
				activity: async ({ until: time }, ctx) => (await engine(ctx)).activity(time, ctx),
			};
		},
		{ admit: admitBySessionAccess(SessionLines) },
	);
	contribute(host, threadsPlugin.id("follow"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const lines = self.writable<Line[] | null>(null);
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
		self.contribute(LinesNow, lines);
		self.contribute(EngineNow, {
			report: (conversation, at) => follower?.report(conversation, at) ?? "",
			activity: async (time, context) => {
				const main = () => {
					const [open, known] = [harness.value, settings.value];
					return open === undefined || known?.known !== true
						? undefined
						: { open, main: conversationId(known.main) };
				};
				await untilNews(time, () => now(context), main, context);
				return (await now(context)).lines;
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
			const sync = async () => mine.sync(harness.value, settings.value);
			const opened = await harness.watch(ctx);
			const chosen = await settings.watch(ctx);
			try {
				opened.start(sync);
				chosen.start(sync);
				await sync();
				await untilAborted(ctx);
			} finally {
				mine.close();
				await Promise.all([opened.stop(), chosen.stop()]);
			}
		});
	});
});
