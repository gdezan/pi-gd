// A read-only copy of gdezan.provider-usage's kind declaration. It is never served here: its types describe the usage
// state the chief server reads, and its declaration lets a chief worker bind the usage thing when that plugin is
// installed, without importing a file from another plugin's folder.
import {
	arr,
	bool,
	EpochMs,
	editor,
	int,
	type KindName,
	type MessageData,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	participant,
	plugin,
	SessionId,
	type Static,
	str,
	ThingId,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";

export const Limit = obj({
	id: str(),
	kind: oneOf("session", "weekly", "monthly"),
	label: str(),
	usedPercent: num({ min: 0, max: 100 }),
	resetsAt: union([EpochMs, nul()]),
	minutes: union([num(), nul()]),
});
export type Limit = Static<typeof Limit>;

export const ResetCredits = obj({ count: int(), nextExpiresAt: union([EpochMs, nul()]) });
export type ResetCredits = Static<typeof ResetCredits>;

export const Account = obj({
	provider: ProviderId,
	kind: str<KindName>(),
	name: str(),
	sampledAt: union([EpochMs, nul()]),
	plan: union([str(), nul()]),
	limits: arr(Limit),
	resetCredits: union([ResetCredits, nul()]),
	note: union([str(), nul()]),
	link: union([str(), nul()]),
});
export type Account = Static<typeof Account>;

export const Usage = obj({ accounts: arr(Account), checkedAt: EpochMs });
export type Usage = Static<typeof Usage>;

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
	longWait: opt(bool()),
	attempts: opt(int()),
	blocked: opt(bool()),
});
export type ArmedResume = Static<typeof ArmedResume>;

export const ProviderCooldown = obj({
	provider: ProviderId,
	resetAt: EpochMs,
	detectedAt: EpochMs,
	source: oneOf("error", "usage"),
	attempts: int(),
});
export type ProviderCooldown = Static<typeof ProviderCooldown>;

export const armedKey = (session: SessionId, conversation: ConversationKey) => `${session}:${conversation}`;

const label = (key: string): MessageData => ({ namespace: "gdezan.provider-usage", key, params: [] });

export const ProviderUsageKind = plugin("gdezan.provider-usage").thing("usage", {
	version: 3,
	state: {
		usage: Usage,
		autoResumeDefault: bool(),
		armed: map(ArmedResume),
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
		disarm: method(obj({ session: SessionId, conversation: ConversationKey, failedAt: opt(EpochMs) })),
		resumeNow: method(
			obj({
				session: SessionId,
				conversation: ConversationKey,
				model: opt(ModelChoice),
			}),
		),
		resumeAll: method(
			obj({
				provider: opt(ProviderId),
				model: opt(ModelChoice),
			}),
			obj({ resumed: int(), skipped: int() }),
		),
		disarmAll: method(
			obj({
				provider: opt(ProviderId),
			}),
			obj({ cancelled: int() }),
		),
	},
	ticks: {
		read: {
			label: label("tickRead"),
			gives: ["usage", "autoResumeDefault", "armed", "cooldowns", "refresh"],
			atLeast: viewer,
		},
		edit: {
			label: label("tickEdit"),
			gives: ["setAutoResumeDefault", "arm", "disarm", "resumeNow", "resumeAll", "disarmAll"],
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Provider usage", input: {} },
});
