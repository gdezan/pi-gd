// T3 Code's arithmetic (`packages/shared/src/usageLimits.ts`): what is used, and what even spending would have used.
import type { Account, Limit } from "./contract.ts";

const MINUTE = 60_000;

/** A limit with this much used or more is nearly gone. */
export const HIGH = 85;

export const staleSampleOf = ({ sampledAt, note }: Account) => (note === null ? null : sampledAt);

export const usedOf = ({ usedPercent }: Limit) => Math.round(usedPercent);

export const remainingOf = (limit: Limit): number => Math.max(0, 100 - usedOf(limit));

/** What would be used now with even spending; `null` where the limit's period isn't known. */
export function evenUsedOf({ resetsAt, minutes }: Limit, now: number): number | null {
	if (resetsAt === null || minutes === null || minutes <= 0) return null;
	const left = (resetsAt - now) / (minutes * MINUTE);
	return Math.round((1 - Math.max(0, Math.min(1, left))) * 100);
}

export const mostUsedOf = ({ limits }: Account): Limit | undefined =>
	limits.reduce<Limit | undefined>(
		(most, limit) => (most === undefined || usedOf(limit) > usedOf(most) ? limit : most),
		undefined,
	);

/**
 * The limits of `account` that apply to `modelId` (all of them when `modelId` is unknown).
 * Handles provider-scoped buckets such as Antigravity's `gemini:*` vs `claude_gpt:*` and Anthropic's `model:*`.
 */
export function limitsForModel(account: Account, modelId: string | null | undefined): readonly Limit[] {
	const name = modelId?.trim().toLowerCase();
	if (!name) return account.limits;
	return account.limits.filter((limit) => limitAppliesToModel(limit, name));
}

function limitAppliesToModel(limit: Limit, model: string): boolean {
	const id = limit.id.toLowerCase();
	// Antigravity groups quotas into `gemini` vs `claude_gpt` pools.
	if (id.startsWith("gemini") || limit.label.toLowerCase().startsWith("gemini")) {
		return model.includes("gemini");
	}
	if (
		id.startsWith("claude_gpt") ||
		id.startsWith("claude-gpt") ||
		limit.label.toLowerCase().startsWith("claude+gpt")
	) {
		return !model.includes("gemini");
	}
	// Anthropic model-scoped weekly buckets: `model:<display name>` (e.g. `model:Sonnet` or `model:Opus`).
	if (id.startsWith("model:")) {
		const scope = id.slice("model:".length).trim();
		const tokens = scope.split(/[^a-z0-9]+/).filter((part) => part.length >= 3);
		if (tokens.length === 0) return true;
		return tokens.some((token) => model.includes(token));
	}
	return true;
}

/** The month that ends at `end`, in minutes: calendar months differ in length. */
export function monthBefore(end: number): number {
	const start = new Date(end);
	const day = start.getUTCDate();
	start.setUTCDate(1);
	start.setUTCMonth(start.getUTCMonth() - 1);
	const days = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
	start.setUTCDate(Math.min(day, days));
	return (end - start.getTime()) / MINUTE;
}
