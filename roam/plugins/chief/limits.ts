// The server follows the optional provider-usage thing once for every board together. No session details leave this host.
import {
	EpochMs,
	type FacetHost,
	map,
	nul,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Static,
	str,
	ThingsList,
	union,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ProviderUsageKind } from "../orchestrate/usage-contract.ts";
import { chiefPlugin } from "./plugin.ts";

/** Let provider-usage continue a paused conversation first. */
export const DEFER_MS = 5_000;
const Limits = obj({ sessions: map(EpochMs), providers: map(EpochMs), names: map(str()) });
type Limits = Static<typeof Limits>;
export const ProviderLimits = chiefPlugin.local("provider-limits", {
	version: 1,
	params: {},
	members: { limits: union([Limits, nul()]) },
});

export function serveLimits(host: FacetHost<PiRoamPrincipal>) {
	host.serve(ProviderLimits, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const limits = self.writable<Limits | null>(null);
		self.onLive(async (context) => {
			for (;;)
				await runtime.value.host.root(async (root) => {
					const workspace = PI_WORKSPACE;
					const listed = await root.get(ThingsList, { workspace, kind: ProviderUsageKind.name, from: "" });
					const rowOf = ({ rows }: typeof listed.list.value) =>
						rows.find((row) => row.available && !row.hidden)?.thing;
					const thing = rowOf(await until(listed.list, () => true, root));
					const usage =
						thing === undefined
							? undefined
							: withTicks(await root.get(ProviderUsageKind.contract, { workspace, thing }), "read");
					if (usage === undefined) limits.set({ sessions: {}, providers: {}, names: {} });
					else {
						const armed = await usage.armed.watch(root);
						const cooldowns = await usage.cooldowns.watch(root);
						const accounts = await usage.usage.watch(root);
						const publish = async () => {
							const sessions: Limits["sessions"] = {};
							for (const { session, blocked, resetAt } of Object.values(armed.value))
								if (!blocked && resetAt > (sessions[session] ?? 0)) sessions[session] = resetAt;
							const providers = Object.fromEntries(
								Object.entries(cooldowns.value).map(([id, cooldown]) => [id, cooldown.resetAt]),
							);
							const names = Object.fromEntries(
								accounts.value.accounts.map((each) => [each.provider, each.name]),
							);
							limits.set({ sessions, providers, names });
						};
						armed.start(publish);
						cooldowns.start(publish);
						accounts.start(publish);
						await publish();
					}
					await until(listed.list, (list) => rowOf(list) !== thing, root);
				}, context);
		});
		return { limits: self.derive([limits], ([now]) => now) };
	});
}
