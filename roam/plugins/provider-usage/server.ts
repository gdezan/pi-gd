import {
	type Context,
	defineFacet,
	epochNow,
	type FacetHost,
	NO_TIME,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type ThingListRow,
	ThingsList,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, thingAs, thingServer } from "@earendil-works/pi-roam/v1/server";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import { checkUsage } from "./check.ts";
import { ProviderUsageKind, type Usage } from "./contract.ts";
import { UsageReadings } from "./own.server.ts";
import { recoveryMembers, recoveryValues, serveRecovery } from "./recovery-server.ts";

const MINUTE = 60_000;
/** As often as T3 Code checks. */
const EVERY = 5 * MINUTE;
/** A check asked for sooner than this after the last one answers with that one. */
const FRESH = 10_000;
/** How long the readings outlive their last reader: an agent's calls and a page's reload need no new check. */
const LINGER = 10 * MINUTE;

export default defineFacet((host) => providerUsageServer(host));

function providerUsageServer(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		UsageReadings,
		(_params, self) => {
			const runtime = self.registry(ServerRuntime);
			const providers = self.get(ThingsList, { workspace: PI_WORKSPACE, kind: ModelProvider.name, from: "" });
			const open = thingAs(self, ModelProvider);
			const usage = self.writable<Usage>({ accounts: [], checkedAt: NO_TIME });
			const schedule = new CheckSchedule();
			let rows: readonly ThingListRow[] = [];
			let life: Context | undefined;
			let running: Promise<void> | undefined;
			const check = (context: Context) => {
				schedule.dueIn(EVERY);
				running ??= checkUsage(runtime.value.host, open, rows, usage.value.accounts, context)
					.then((accounts) => usage.set({ accounts, checkedAt: epochNow() }))
					.finally(() => {
						running = undefined;
					});
				return running;
			};
			self.onLive(async (context) => {
				const listed = await providers.list.watch(context);
				rows = listed.value.rows;
				life = context;
				listed.start(async (call) => {
					if (call.kind !== "value") return;
					const same = namesOf(call.value.rows) === namesOf(rows);
					rows = call.value.rows;
					if (!same) schedule.dueAt(0);
				});
				schedule.dueAt(0);
				await schedule.run(check, context);
			});
			return {
				usage: self.derive([usage], ([now]) => now),
				// Under the readings' life: others may wait for the same check once this caller left.
				refresh: async () => {
					if (life !== undefined && Date.now() - usage.value.checkedAt > FRESH) await check(life);
					return null;
				},
			};
		},
		{ linger: LINGER },
	);
	thingServer(host, ProviderUsageKind, {
		values: recoveryValues,
		implement: ({ thing, caller, self }) => {
			const readings = self.get(UsageReadings, {});
			return {
				usage: () => self.derive([readings.usage], ([usage]) => usage),
				refresh: (_args, ctx) => readings.refresh({}, ctx),
				...recoveryMembers({ thing, caller, self }),
			};
		},
	});
	serveRecovery(host);
}

const namesOf = (rows: readonly ThingListRow[]) => rows.map(({ thing, name }) => `${thing} ${name}`).join("\n");
