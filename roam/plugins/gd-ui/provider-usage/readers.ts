// Each provider's limits, read as T3 Code reads them: the same addresses, headers and fields (its `cliproxyApi.ts`,
// `claudeUsageLimits.ts`, `claudeResetCredits.ts`, `antigravityUsageLimits.ts` and provider-opencode's
// `usageLimits.ts`). Every answer is untrusted JSON: a field of another shape is left out.
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { Account, Limit, ResetCredits } from "./contract.ts";
import { monthBefore } from "./limits.ts";

export type Reading = Pick<Account, "limits" | "plan" | "resetCredits" | "note" | "link">;

/** Why a provider has no limits to show, in words for people. `lasting`: there are none, rather than none read now. */
export class NoReading extends Error {
	readonly lasting: boolean;
	readonly link: string | null;
	constructor(message: string, { lasting = false, link = null }: { lasting?: boolean; link?: string | null } = {}) {
		super(message);
		this.lasting = lasting;
		this.link = link;
	}
}

const SESSION = 5 * 60;
const WEEK = 7 * 24 * 60;

export async function readAnthropic(token: string, signal: AbortSignal): Promise<Reading> {
	const headers = {
		authorization: `Bearer ${token}`,
		"anthropic-beta": "oauth-2025-04-20",
		// Without Claude Code's user agent this address can answer 429.
		"user-agent": "claude-code/2.1.273",
	};
	const address = "https://api.anthropic.com/api/oauth/usage";
	const [usage, credits] = await Promise.all([
		getJson(address, headers, signal),
		getJson(`${address}?cedar_ember=1&skip_spend=1`, headers, signal).catch(() => undefined),
	]);
	return { ...claudeLimits(usage), resetCredits: claudeCredits(credits, Date.now()), note: null, link: null };
}

export function claudeLimits(usage: unknown): Pick<Reading, "limits" | "plan"> {
	const all = record(usage);
	const limits: Limit[] = [];
	const add = (id: string, kind: Limit["kind"], label: string, used: unknown, resetsAt: unknown, minutes: number) => {
		if (isNumber(used))
			limits.push({ id, kind, label, usedPercent: percent(used), resetsAt: time(resetsAt), minutes });
	};
	const session = record(all.five_hour);
	const week = record(all.seven_day);
	add("five_hour", "session", "Session", session.utilization, session.resets_at, SESSION);
	add("seven_day", "weekly", "Weekly", week.utilization, week.resets_at, WEEK);
	for (const each of list(all.limits)) {
		const limit = record(each);
		const model = record(record(limit.scope).model).display_name;
		if (limit.kind === "weekly_scoped" && typeof model === "string")
			add(`model:${model}`, "weekly", model, limit.percent, limit.resets_at, WEEK);
	}
	const spent = claudeSpend(all);
	if (spent !== undefined)
		limits.push({
			id: "monthly_spend",
			kind: "monthly",
			label: "Spend",
			usedPercent: percent(spent),
			resetsAt: null,
			minutes: null,
		});
	return { limits, plan: "Claude subscription" };
}

function claudeSpend(usage: Record<string, unknown>): number | undefined {
	const spend = record(usage.spend);
	const used = record(spend.used);
	const limit = record(spend.limit);
	if (spend.enabled === true && used.currency === limit.currency && used.exponent === limit.exponent) {
		const exact = share(used.amount_minor, limit.amount_minor);
		if (exact !== undefined) return exact;
	}
	const extra = record(usage.extra_usage);
	if (extra.is_enabled !== true) return undefined;
	return (
		share(extra.used_credits, extra.monthly_limit) ?? (isNumber(extra.utilization) ? extra.utilization : undefined)
	);
}

export function claudeCredits(answer: unknown, now: number): ResetCredits | null {
	const block = record(record(answer).cedar_ember);
	if (block.eligible !== true) return null;
	const usable = list(block.grants)
		.map(record)
		.filter(({ paused, usable_now, ends_at }) => {
			const ends = time(ends_at);
			return paused !== true && usable_now === true && (ends === null || ends > now);
		});
	const next = usable.find(({ id }) => id === block.next_grant_id);
	const count = usable.reduce((sum, { resets_left }) => sum + (isNumber(resets_left) ? resets_left : 0), 0);
	return next === undefined || count === 0 ? null : { count, nextExpiresAt: time(next.ends_at) };
}

export async function readOpenCodeGo(key: string, signal: AbortSignal): Promise<Reading> {
	const answer = await getJson("https://opencode.ai/zen/go/v1/usage", { authorization: `Bearer ${key}` }, signal, {
		403: "No Go subscription on this key",
	});
	return { limits: openCodeLimits(answer), plan: null, resetCredits: null, note: null, link: null };
}

export function openCodeLimits(answer: unknown): Limit[] {
	const usage = record(record(answer).usage);
	const windows = [
		["rolling", "session", "Session"],
		["weekly", "weekly", "Weekly"],
		["monthly", "monthly", "Monthly"],
	] as const;
	return windows.flatMap(([id, kind, label]): Limit[] => {
		const window = record(usage[id]);
		if (!isNumber(window.percent)) return [];
		const resetsAt = time(window.resetsAt);
		const month = resetsAt === null ? null : monthBefore(resetsAt);
		const minutes = { session: SESSION, weekly: WEEK, monthly: month }[kind];
		return [{ id, kind, label, usedPercent: percent(window.percent), resetsAt, minutes }];
	});
}

/** What Codex's `account/rateLimits/read` answers. */
export function codexReading(answer: unknown): Reading {
	const result = record(answer);
	const limits = record(record(result.rateLimitsByLimitId).codex ?? result.rateLimits);
	const monthly = limits.planType === "free" || limits.planType === "go";
	const windows = [
		["primary", limits.primary, monthly ? 30 * 24 * 60 : SESSION],
		["secondary", limits.secondary, WEEK],
	] as const;
	const read = windows.flatMap(([id, value, usual]): Limit[] => {
		const window = record(value);
		if (!isNumber(window.usedPercent)) return [];
		const minutes = isNumber(window.windowDurationMins) ? window.windowDurationMins : usual;
		const kind = minutes >= 30 * 24 * 60 ? "monthly" : minutes >= WEEK ? "weekly" : "session";
		const label = { session: "Session", weekly: "Weekly", monthly: "Monthly" }[kind];
		return [
			{ id, kind, label, usedPercent: percent(window.usedPercent), resetsAt: seconds(window.resetsAt), minutes },
		];
	});
	const own = record(limits.individualLimit);
	if (isNumber(own.remainingPercent)) {
		const resetsAt = seconds(own.resetsAt);
		read.push({
			id: "individual",
			kind: "monthly",
			label: "Credits",
			usedPercent: percent(100 - own.remainingPercent),
			resetsAt,
			minutes: resetsAt === null ? null : monthBefore(resetsAt),
		});
	}
	return {
		limits: read,
		plan: typeof limits.planType === "string" ? (CODEX_PLANS[limits.planType] ?? "ChatGPT") : null,
		resetCredits: codexCredits(result.rateLimitResetCredits),
		note: null,
		link: null,
	};
}

/**
 * What `agy usage --json` answers: model families (`groups`), each with a `bucket` per window counting what remains down
 * from 1. Listed as T3 Code lists them: Gemini first, the five hours before the week.
 */
export function antigravityReading(answer: unknown): Reading {
	const root = record(answer);
	const command = record(root.command);
	const { groups } = record(command.data);
	if (root.status !== "SUCCESS" || command.name !== "usage" || !Array.isArray(groups))
		throw new NoReading("Antigravity usage output was not a successful quota report");
	const read = groups.map(record).flatMap((group) =>
		list(group.buckets)
			.map(record)
			.flatMap((bucket): Limit[] => {
				const id = text(bucket.id);
				const remaining = bucket.remaining_fraction;
				if (!isNumber(remaining)) return [];
				const [name, kind, minutes] =
					bucket.window === "5h"
						? (["5h", "session", SESSION] as const)
						: bucket.window === "weekly"
							? (["wk", "weekly", WEEK] as const)
							: ([text(bucket.name) || "quota", "weekly", null] as const);
				const family = antigravityFamily(text(group.name), id);
				// A window not yet used has no reset time, or the Unix epoch.
				const resetsAt = time(bucket.reset_time);
				return [
					{
						id,
						kind,
						label: `${family} ${name}`,
						usedPercent: percent((1 - remaining) * 100),
						resetsAt: resetsAt !== null && resetsAt > 0 ? resetsAt : null,
						minutes,
					},
				];
			}),
	);
	if (read.length === 0) throw new NoReading("Antigravity usage output contained no recognized windows");
	const rank = ({ id }: Limit) => (id.startsWith("gemini-") ? 0 : id.startsWith("3p-") ? 1 : 2);
	const limits = read.sort((a, b) => rank(a) - rank(b) || Number(a.kind === "weekly") - Number(b.kind === "weekly"));
	return { limits, plan: null, resetCredits: null, note: null, link: null };
}

/** "Gemini Models" is "Gemini", "Claude and GPT models" is "Claude+GPT". */
function antigravityFamily(group: string, bucket: string): string {
	if (group) return group.replace(/\s*models?$/i, "").replace(/\s+and\s+/gi, "+");
	if (bucket.startsWith("gemini-")) return "Gemini";
	return bucket.startsWith("3p-") ? "Claude+GPT" : "Antigravity";
}

function codexCredits(value: unknown): ResetCredits | null {
	const { availableCount, credits } = record(value);
	if (!isNumber(availableCount) || availableCount <= 0) return null;
	const expiries = list(credits)
		.map(record)
		.filter(({ status }) => status === "available")
		.flatMap(({ expiresAt }) => seconds(expiresAt) ?? []);
	return { count: availableCount, nextExpiresAt: expiries.length === 0 ? null : (Math.min(...expiries) as EpochMs) };
}

const CODEX_PLANS: Readonly<Record<string, string>> = {
	free: "ChatGPT Free",
	go: "ChatGPT Go",
	plus: "ChatGPT Plus",
	pro: "ChatGPT Pro 200",
	prolite: "ChatGPT Pro 100",
	promax: "ChatGPT Pro 500",
	team: "ChatGPT Business",
	business: "ChatGPT Business",
	self_serve_business_usage_based: "ChatGPT Business",
	self_serve_business_prolite: "ChatGPT Business Premium",
	enterprise: "ChatGPT Enterprise",
	ent26: "ChatGPT Enterprise",
	enterprise_cbp_automation: "ChatGPT Enterprise",
	enterprise_cbp_usage_based: "ChatGPT Enterprise",
	edu: "ChatGPT Edu",
	edu_plus: "ChatGPT Edu",
	edu_pro: "ChatGPT Edu",
};

async function getJson(
	address: string,
	headers: Record<string, string>,
	signal: AbortSignal,
	none: Readonly<Record<number, string>> = {},
): Promise<unknown> {
	const response = await fetch(address, { headers, signal, redirect: "error" }).catch(() => {
		throw new NoReading("Could not be reached");
	});
	const lasting = none[response.status];
	if (lasting !== undefined) throw new NoReading(lasting, { lasting: true });
	if (response.status === 429) throw new NoReading("Its usage checks are limited for now");
	if (!response.ok) throw new NoReading(`It refused the check (HTTP ${response.status})`);
	return response.json().catch(() => {
		throw new NoReading("Could not read its answer");
	});
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const percent = (value: number) => Math.max(0, Math.min(100, value));
const share = (used: unknown, limit: unknown) =>
	isNumber(used) && isNumber(limit) && used >= 0 && limit > 0 ? (used / limit) * 100 : undefined;
const seconds = (value: unknown) => (isNumber(value) && value > 0 ? (Math.round(value * 1000) as EpochMs) : null);
function time(value: unknown): EpochMs | null {
	const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isNaN(at) ? null : (at as EpochMs);
}
