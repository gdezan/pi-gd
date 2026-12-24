// What is used of each model provider's limits: one reading for the whole Pi, checked on the server while someone looks.
import {
	arr,
	EpochMs,
	int,
	type KindName,
	method,
	nul,
	num,
	obj,
	oneOf,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { providerUsagePlugin } from "./plugin.ts";

export const Limit = obj({
	id: str(),
	kind: oneOf("session", "weekly", "monthly"),
	/** Its kind's name, or what it is a limit on: a model, the month's spend. */
	label: str(),
	usedPercent: num({ min: 0, max: 100 }),
	resetsAt: union([EpochMs, nul()]),
	/** How long the limit's period is, for its pace; `null`: the provider doesn't say. */
	minutes: union([num(), nul()]),
});
export type Limit = Static<typeof Limit>;

export const ResetCredits = obj({ count: int(), nextExpiresAt: union([EpochMs, nul()]) });
export type ResetCredits = Static<typeof ResetCredits>;

export const Account = obj({
	provider: ProviderId,
	kind: str<KindName>(),
	name: str(),
	plan: union([str(), nul()]),
	limits: arr(Limit),
	resetCredits: union([ResetCredits, nul()]),
	/** Why there are no limits, or why those here are the last ones read. */
	note: union([str(), nul()]),
	/** The provider's own page about its usage, where its limits can't be read here. */
	link: union([str(), nul()]),
});
export type Account = Static<typeof Account>;

/** `checkedAt` is 0 until the first check ends. */
export const Usage = obj({ accounts: arr(Account), checkedAt: EpochMs });
export type Usage = Static<typeof Usage>;

export const ProviderUsageKind = providerUsagePlugin.thing("usage", {
	version: 1,
	state: { usage: Usage },
	methods: { refresh: method(obj({})) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["usage", "refresh"], atLeast: viewer },
	},
	seed: { name: "Provider usage", input: {} },
});
