// Tells a limit that waiting mends from every other failure, and reads when it resets. The rules are T3 Code's
// (`AntigravityTurnOutcome.ts`, `codexUsageLimits.ts`, provider-opencode's `adapter.ts`, `usageLimitRecovery.ts`), over
// the words of Pi's providers, which hand on a failure as text alone.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import type { Account, ProviderCooldown } from "./contract.ts";
import { limitsForModel } from "./limits.ts";

export const MAX_OVERDUE_ARM_MS = 24 * 60 * 60 * 1000;

/** Waits longer than this (e.g. multi-day weekly limits) are still armed, and gently flagged. */
export const LONG_WAIT_MS = 6 * 60 * 60 * 1000;

/** T3 Code's refused-continuation backoff steps (2m, 5m, 15m) before escalating to the person. */
export const REFUSED_BACKOFF_MS = [2 * 60_000, 5 * 60_000, 15 * 60_000] as const;

export const AUTO_RESUME_PROMPT =
	"Your previous turn paused because the model provider hit a usage limit. The limit has now reset. Continue where you left off.";

/** Strips per-request IDs and timestamps so retries of the same limit error compare equal. */
export function normalizeLimitDetail(detail: string): string {
	return detail
		.trim()
		.replace(/"request_id"\s*:\s*"[^"]*"/gi, '"request_id":""')
		.replace(/\breq_[a-z0-9_-]+/gi, "req_")
		.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
		.replace(/\s+/g, " ");
}

export function isLongWait(resetAt: EpochMs, failedAt: EpochMs): boolean {
	return resetAt - failedAt > LONG_WAIT_MS;
}

export type LimitFailure = {
	readonly kind: "usage_limit" | "rate_limit";
	readonly resetAt: EpochMs | null;
	/** Whether `resetAt` is from the failure's own words or from the last usage reading. */
	readonly resetSource: "error" | "usage" | "none";
	readonly provider: ProviderId | null;
	readonly detail: string;
};

/** A limit with this much used or more stops requests. */
const SPENT = 99;

// Money, a model outside the plan, or a limit only an admin raises.
const LASTING =
	/insufficient_quota|usage_not_included|credit balance|insufficient (?:credits?|balance|funds)|billing_error|billing hard limit|out of budget|payment required|(?:^|\b(?:HTTP|status|error|code)[ :=]*)402\b|is not available on the Google AI Ultra plan|subscription_sharing_workplace_individual_usage_limit_exceeded|workspace's usage limit/i;

// Words that only a spent allowance says.
const USAGE =
	/usage.?limit|You(?:'ve| have) (?:hit|reached) your [^\n·]*?\blimit\b|reached (?:your monthly|today's) .*?(?:allowance|limit)|allowance reached|QUOTA_EXHAUSTED|quota (?:reached|will reset)|exhausted your (?:capacity|quota)|quota in Antigravity is used up|"code"\s*:\s*"?1308(?![0-9])/i;

// Words that a passing refusal says too: a limit only with a reset time or a spent limit to show for it.
const PLAIN =
	/(?<![\w.-])429(?![\w.])|rate.?limit|too many requests|RESOURCE_?EXHAUSTED|quota exceeded|exceeded your (?:current )?quota|retry delay|overloaded|^throttling|Google limits how often/i;

/** Whether `detail` may be of a limit that waiting mends; a usage reading may then tell what its words don't. */
export function mayBeLimit(detail: string | undefined): boolean {
	return detail !== undefined && !LASTING.test(detail) && (USAGE.test(detail) || PLAIN.test(detail));
}

export function classifyLimitFailure(input: {
	readonly detail: string | undefined;
	readonly failedAt: EpochMs;
	readonly provider: ProviderId | null;
	/** The model that failed: only the limits that apply to it count. */
	readonly model?: string | null;
	readonly accounts: readonly Account[];
	/** Shared active provider cooldowns from earlier confirmed limits. */
	readonly cooldowns?: Readonly<Record<string, ProviderCooldown>>;
}): LimitFailure | null {
	const { failedAt, provider, model, accounts, cooldowns } = input;
	const detail = input.detail?.trim();
	if (!detail || !mayBeLimit(detail)) return null;
	const usage = USAGE.test(detail);
	// JSON quoted inside a JSON message keeps its backslashes.
	const stated = statedReset(detail.replaceAll('\\"', '"'), failedAt);
	const providerAccounts = accounts.filter((account) => account.provider === provider);
	const modelLimits = providerAccounts.flatMap((account) => limitsForModel(account, model));
	const spent = modelLimits.filter((limit) => limit.usedPercent >= SPENT);
	const cooldown = provider !== null ? cooldowns?.[provider] : undefined;
	const supersededByUsage =
		cooldown?.source === "usage" &&
		modelLimits.length > 0 &&
		spent.length === 0 &&
		providerAccounts.some((account) => (account.sampledAt ?? 0) >= cooldown.detectedAt);
	const activeCooldown =
		cooldown !== undefined && cooldown.resetAt > failedAt && !supersededByUsage ? cooldown : undefined;
	if (!usage && stated === null && spent.length === 0 && activeCooldown === undefined) return null;
	const kind = usage || spent.length > 0 || activeCooldown !== undefined ? "usage_limit" : "rate_limit";
	if (stated !== null) return { kind, resetAt: stated, resetSource: "error", provider, detail };
	// Every spent limit has to reset before the conversation can go on.
	const last = Math.max(
		0,
		...spent.map((limit) => limit.resetsAt ?? 0).filter((at) => at > failedAt),
		activeCooldown?.resetAt ?? 0,
	);
	const resetAt = last === 0 ? null : (last as EpochMs);
	return { kind, resetAt, resetSource: resetAt === null ? "none" : "usage", provider, detail };
}

/**
 * Whether a resume may be set for `resetAt`. A reset that had passed when the failure was reported would start a retry
 * loop; with `now`, one that passed more than `MAX_OVERDUE_ARM_MS` ago is too old to resume unasked.
 */
export function canScheduleResume(resetAt: EpochMs | null, failedAt: EpochMs, now?: number): boolean {
	return resetAt !== null && resetAt > failedAt && (now === undefined || now - resetAt <= MAX_OVERDUE_ARM_MS);
}

const MINUTE = 60_000;

const UNIT = "(?:ns|us|µs|μs|ms|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])";
/** "4m42s", "5h 18m", "3 days", "32.5s". */
const DURATION = `((?:\\d+(?:\\.\\d+)?\\s*${UNIT}[\\s,]*(?:and\\s+)?)+)`;
const DURATION_PART = /(\d+(?:\.\d+)?)\s*([a-zµμ]+)/gi;

function durationMs(text: string): number {
	let ms = 0;
	for (const [, amount, written] of text.matchAll(DURATION_PART)) {
		const unit = written!.toLowerCase();
		const size =
			unit === "ms"
				? 1
				: unit === "ns"
					? 1e-6
					: unit === "us" || unit === "µs" || unit === "μs"
						? 1e-3
						: unit.startsWith("d")
							? 24 * 60 * MINUTE
							: unit.startsWith("h")
								? 60 * MINUTE
								: unit.startsWith("m")
									? MINUTE
									: unit.startsWith("s")
										? 1000
										: 0;
		ms += Number(amount) * size;
	}
	return ms;
}

// In T3 Code's order: a quota's own reset outranks a request's retry delay, which outranks the words.
const DELAYS: readonly (readonly [RegExp, (value: string) => number])[] = [
	[new RegExp(`\\bquotaResetDelay"?\\s*[:=]\\s*"?${DURATION}`, "i"), durationMs],
	[new RegExp(`\\bretryDelay"?\\s*[:=]\\s*"?${DURATION}`, "i"), durationMs],
	[new RegExp(`\\bresets in\\s+${DURATION}`, "i"), durationMs],
	[/\bresets_in_seconds"?\s*:\s*(\d+)/i, (seconds) => Number(seconds) * 1000],
	// "~N min" is rounded to the nearest minute, so a minute more is surely past the reset.
	[/\btry again in ~(\d+) min/i, (minutes) => (Number(minutes) + 1) * MINUTE],
	[new RegExp(`\\b(?:try again|retry) (?:in|after)\\s+${DURATION}`, "i"), durationMs],
	[/\bserver requested (\d+)s retry delay/i, (seconds) => Number(seconds) * 1000],
	[/\bretry-after-ms"?\s*[:=]\s*"?(\d+)/i, Number],
	[/\bretry-after"?\s*[:=]\s*"?(\d+)\b/i, (seconds) => Number(seconds) * 1000],
];

/** The reset the failure names, as a time or as a wait from `failedAt`. */
function statedReset(text: string, failedAt: EpochMs): EpochMs | null {
	const at = statedTime(text, failedAt);
	if (at !== null) return Math.round(at) as EpochMs;
	for (const [pattern, ms] of DELAYS) {
		const value = pattern.exec(text)?.[1];
		if (value === undefined) continue;
		const wait = ms(value);
		if (wait > 0) return Math.round(failedAt + wait) as EpochMs;
	}
	return null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase());

// Codex writes "try again at 3:37 PM." for today, else "try again at Nov 11th, 2026 3:37 PM.", in its local time.
const CODEX_AT = /try again at (?:([A-Z][a-z]{2}) (\d{1,2})(?:st|nd|rd|th), (\d{4}) )?(\d{1,2}):(\d{2}) ([AP]M)\./i;
// Pi Roam's Antigravity plugin writes "It resets on 2 Jan 2027, 14:05.", in Pi's local time.
const ANTIGRAVITY_ON = /\bresets on (\d{1,2}) ([A-Z][a-z]{2,3}) (\d{4})(?:,| at) (\d{1,2}):(\d{2})/i;

function statedTime(text: string, failedAt: EpochMs): number | null {
	const iso =
		/\bquotaResetTimeStamp"?\s*[:=]\s*"?([^\s\]",}]+)/i.exec(text)?.[1] ??
		/\bresets at (\d{4}-\d\d-\d\dT[\d:.]+Z)/i.exec(text)?.[1] ??
		/\bresets_at"?\s*:\s*"(\d{4}-\d\d-\d\dT[^"]+)"/i.exec(text)?.[1];
	const parsed = iso === undefined ? Number.NaN : Date.parse(iso);
	if (!Number.isNaN(parsed)) return parsed;
	const unix = /\bresets_at"?\s*:\s*"?(\d{10}(?:\.\d+)?)(?!\d)/i.exec(text)?.[1];
	if (unix !== undefined) return Number(unix) * 1000;
	// Both clock forms drop the seconds, so the next minute is the first one past the reset.
	const antigravity = ANTIGRAVITY_ON.exec(text);
	if (antigravity !== null) {
		const [, day, name, year, hour, minute] = antigravity;
		if (month(name!) >= 0)
			return new Date(Number(year), month(name!), Number(day), Number(hour), Number(minute) + 1).getTime();
	}
	const codex = CODEX_AT.exec(text);
	if (codex === null) return null;
	const [, name, day, year, hour, minute, meridiem] = codex;
	if (name !== undefined && month(name) < 0) return null;
	const today = new Date(failedAt);
	const reset = new Date(
		name === undefined ? today.getFullYear() : Number(year),
		name === undefined ? today.getMonth() : month(name),
		name === undefined ? today.getDate() : Number(day),
		(Number(hour) % 12) + (meridiem!.toUpperCase() === "PM" ? 12 : 0),
		Number(minute) + 1,
	).getTime();
	return reset > failedAt ? reset : null;
}
