import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { ArmedResume, ProviderCooldown } from "./contract.ts";

/** Summary of a session's armed usage-limit wait, for sidebar, Chief, and subagent pills. */
export type PausedSession = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly provider: ProviderId | null;
	readonly failedAt: EpochMs;
	readonly resetAt: EpochMs;
	readonly longWait: boolean;
	readonly blocked: boolean;
};

export type UsageRecoverySnapshot = {
	readonly autoResumeDefault: boolean;
	readonly armed: Readonly<Record<string, ArmedResume>>;
	readonly cooldowns: Readonly<Record<string, ProviderCooldown>>;
	/** Main (or earliest non-subagent, else earliest) armed wait per session, for O(1) sidebar lookup. */
	readonly bySession: Readonly<Record<string, PausedSession>>;
};

export const EMPTY_RECOVERY_SNAPSHOT: UsageRecoverySnapshot = {
	autoResumeDefault: true,
	armed: {},
	cooldowns: {},
	bySession: {},
};

/** Published by provider-usage on the page; other plugins subscribe without hard-requiring provider-usage. */
export const UsageRecoverySlot = plugin("gdezan.provider-usage").pageSlot<UsageRecoverySnapshot>("recovery-state", {
	initial: EMPTY_RECOVERY_SNAPSHOT,
});
