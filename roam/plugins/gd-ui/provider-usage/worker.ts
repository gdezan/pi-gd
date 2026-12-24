// The agents' tools: what the usage card shows, and its Check again.
import {
	arr,
	bool,
	type Ctx,
	type FacetSelf,
	forbidden,
	nul,
	num,
	obj,
	type PiRoamPrincipal,
	type Static,
	str,
	union,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	ROLE_FIX,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ProviderUsageKind, type Usage } from "./contract.ts";
import { evenUsedOf, HIGH, usedOf } from "./limits.ts";

type Here = SessionObjects["here"];

const Text = union([str(), nul()]);

const Row = obj({
	provider: ProviderId,
	name: str(),
	plan: Text,
	limits: arr(
		obj({
			limit: str(),
			usedPercent: num(),
			high: bool(),
			evenPacePercent: union([num(), nul()]),
			resetsAt: Text,
		}),
	),
	resetCredits: union([obj({ count: num(), nextExpiresAt: Text }), nul()]),
	note: Text,
	link: Text,
});
const Answer = obj({ checkedAt: str(), providers: arr(Row) });

const FIELDS =
	"Each provider's `limits`: `usedPercent`, `high` (85 or more), `evenPacePercent` (what even spending would have used " +
	"now: less than `usedPercent` means it runs out before `resetsAt`; `null`: unknown). `note`: why there are no limits, " +
	"or why these are the last ones read; `link`: the provider's own usage page; `resetCredits`: banked resets a person may use there.";

export function providerUsageWorker(self: FacetSelf) {
	thingTools(self, ProviderUsageKind, {
		description:
			"Provider usage: how much is used of this Pi's model providers' subscription limits; read, check again.",
		tools: ({ here }) => [limits(here), refresh(here)],
	});
}

function limits(here: Here) {
	return defineTool({
		name: "limits",
		description: `Reads how much is used of the limits of the model providers in this Pi that have any, checked every 5 minutes while in use. ${FIELDS}`,
		parameters: obj({}),
		structuredOutputSchema: Answer,
		replay: "safe",
		execute: async (_args, _api, context) => answered(await chord((ctx) => read(here, false, ctx), context)),
	});
}

function refresh(here: Here) {
	return defineTool({
		name: "refresh",
		description: `Checks every provider's limits now (a check under 10 seconds old is answered as it is) and answers them. ${FIELDS}`,
		parameters: obj({}),
		structuredOutputSchema: Answer,
		replay: "safe",
		execute: async (_args, _api, context) => answered(await chord((ctx) => read(here, true, ctx), context)),
	});
}

async function read(here: Here, again: boolean, ctx: Ctx<PiRoamPrincipal>): Promise<Static<typeof Answer>> {
	const thing = await inEffectAt(here, undefined, ProviderUsageKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, "read");
	if (given === undefined) throw forbidden(`provider-usage: you may not read the providers' usage (${ROLE_FIX})`);
	const checked = ({ checkedAt }: Usage) => checkedAt > 0;
	await until(given.usage, checked, ctx);
	if (again) await given.refresh({}, ctx);
	const { accounts, checkedAt } = given.usage.value;
	const now = Date.now();
	return {
		checkedAt: iso(checkedAt)!,
		providers: accounts.map(({ provider, name, plan, limits, resetCredits, note, link }) => ({
			provider,
			name,
			plan,
			limits: limits.map((limit) => ({
				limit: limit.label,
				usedPercent: usedOf(limit),
				high: usedOf(limit) >= HIGH,
				evenPacePercent: evenUsedOf(limit, now),
				resetsAt: iso(limit.resetsAt),
			})),
			resetCredits:
				resetCredits === null
					? null
					: { count: resetCredits.count, nextExpiresAt: iso(resetCredits.nextExpiresAt) },
			note,
			link,
		})),
	};
}

const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());
