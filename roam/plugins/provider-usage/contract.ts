// What is used of each model provider's limits: one reading for the whole Pi, checked on the server while someone looks.
import {
	arr,
	bool,
	EpochMs,
	editor,
	int,
	type KindName,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	ThingId,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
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
	/** Last successful read of these figures, not the time of the latest check. */
	sampledAt: union([EpochMs, nul()]),
	plan: union([str(), nul()]),
	limits: arr(Limit),
	resetCredits: union([ResetCredits, nul()]),
	/** Why there are no limits, or why those here are the last ones read. */
	note: union([str(), nul()]),
	/** The provider's own page about its usage, where its limits can't be read here. */
	link: union([str(), nul()]),
});
export type Account = Static<typeof Account>;

/** `checkedAt` is when the latest check ended, even on failure. It is 0 before the first check ends. */
export const Usage = obj({ accounts: arr(Account), checkedAt: EpochMs });
export type Usage = Static<typeof Usage>;

/** A conversation stopped by a limit, to be continued once the limit resets. */
export const ArmedResume = obj({
	session: SessionId,
	conversation: ConversationKey,
	agentThing: ThingId,
	provider: union([ProviderId, nul()]),
	model: opt(union([str(), nul()])),
	failedAt: EpochMs,
	resetAt: EpochMs,
	armedAt: EpochMs,
	armedBy: oneOf("person", "agent", "auto"),
	isSubagent: opt(bool()),
	/** True when the wait exceeds the silent threshold (e.g. a multi-day weekly limit). */
	longWait: opt(bool()),
	/** How many post-reset continuation attempts already hit a limit again. */
	attempts: opt(int()),
	/** True once post-reset backoff retries were exhausted and recovery needs a person. */
	blocked: opt(bool()),
});
export type ArmedResume = Static<typeof ArmedResume>;

/** An active usage-limit cooldown shared across conversations using the same provider. */
export const ProviderCooldown = obj({
	provider: ProviderId,
	resetAt: EpochMs,
	detectedAt: EpochMs,
	source: oneOf("error", "usage"),
	attempts: int(),
});
export type ProviderCooldown = Static<typeof ProviderCooldown>;

export const armedKey = (session: SessionId, conversation: ConversationKey) => `${session}:${conversation}`;

export const ProviderUsageKind = providerUsagePlugin.thing("usage", {
	version: 3,
	state: {
		usage: Usage,
		/** Whether a conversation that a limit stops is armed without being asked. */
		autoResumeDefault: bool(),
		/** By `armedKey`. */
		armed: map(ArmedResume),
		/** Active provider-level cooldowns, by `ProviderId`. */
		cooldowns: map(ProviderCooldown),
	},
	methods: {
		refresh: method(obj({})),
		setAutoResumeDefault: method(obj({ enabled: bool() })),
		arm: method(
			obj({
				session: SessionId,
				conversation: ConversationKey,
				failedAt: EpochMs,
				resetAt: EpochMs,
			}),
		),
		/** With `failedAt`, only what was armed for that failure. */
		disarm: method(obj({ session: SessionId, conversation: ConversationKey, failedAt: opt(EpochMs) })),
		/** Continues a stopped conversation now, optionally switching its model first. */
		resumeNow: method(
			obj({
				session: SessionId,
				conversation: ConversationKey,
				model: opt(ModelChoice),
			}),
		),
		/** Continues all currently armed conversations (optionally filtered to one provider), optionally switching model first. */
		resumeAll: method(
			obj({
				provider: opt(ProviderId),
				model: opt(ModelChoice),
			}),
			obj({ resumed: int(), skipped: int() }),
		),
		/** Cancels auto-resume for all currently armed conversations (optionally filtered to one provider). */
		disarmAll: method(
			obj({
				provider: opt(ProviderId),
			}),
			obj({ cancelled: int() }),
		),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["usage", "autoResumeDefault", "armed", "cooldowns", "refresh"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["setAutoResumeDefault", "arm", "disarm", "resumeNow", "resumeAll", "disarmAll"],
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Provider usage", input: {} },
});
