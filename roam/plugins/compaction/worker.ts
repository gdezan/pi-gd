import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	reportError,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ModelInfo, ModelProvider, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	HarnessSettings,
	type InterfaceHeld,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CompactionKind, DEFAULT_SETTINGS } from "./contract.ts";
import { compactionPlugin } from "./plugin.ts";
import { overridesFor } from "./policy.ts";
import { compactionTools } from "./tools.ts";

type Provider = InterfaceHeld<typeof ModelProvider>;

export default defineFacet((host, facet) => {
	thingTools(facet, CompactionKind, compactionTools);
	contribute(host, compactionPlugin.id("policy"), (self) => {
		const offered = self.writable<ReadonlyMap<ProviderId, readonly ModelInfo[]>>(new Map());
		let settings = () => DEFAULT_SETTINGS;
		const follow = async ({ thing, ref }: Provider, context: Context) => {
			const watch = await ref.models.watch(context);
			if (context.abortSignal?.aborted) return;
			const seen = () => offered.set(new Map(offered.value).set(thing, ref.models.value.rows));
			seen();
			watch.start(async () => seen());
		};
		thingHarness(self, ModelProvider, (things) => ({
			effect: async (_harness, context) => {
				for (const held of things)
					follow(held, context).catch((error: unknown) => {
						if (!context.abortSignal?.aborted)
							reportError("compaction: following a provider's models", error, BACKGROUND_CONTEXT);
					});
			},
			ready: async (context) => {
				await until(offered, (now) => things.every(({ thing }) => now.has(thing)), context);
			},
		}));
		thingHarness(self, CompactionKind, (things) => {
			const held = things.at(-1);
			const reads = held === undefined ? undefined : withTicks(held.ref, "read");
			settings = () => reads?.settings.value ?? DEFAULT_SETTINGS;
			return {};
		});
		self.contribute(HarnessSettings, {
			compaction: {
				// Durable reads this at every request, so a change needs no new contribution.
				get modelOverrides() {
					return overridesFor(settings(), offered.value);
				},
			},
		});
	});
});
