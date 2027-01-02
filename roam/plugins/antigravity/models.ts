// What `agy models` offers, as Pi's model definitions. agy lists a row for each thinking level; Pi and ACP choose the
// level apart. Parsing after davidgasquez's Antigravity plugin (MIT), see the README.
import { stripVTControlCharacters } from "node:util";
import type { Model } from "@earendil-works/pi-roam/v1";
import type { ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { runAgy } from "./acp.ts";
import { MODEL_API, PROVIDER_TYPE } from "./contract.ts";
import type { Target } from "./target.ts";
import type { Refusal } from "./verdict.ts";

export type AntigravityModel = Model<typeof MODEL_API>;
type Level = "low" | "medium" | "high" | "xhigh";

/** The models the signed-in agy offers; none when it has no sign-in, or is missing. */
export async function readModels(signal: AbortSignal): Promise<AntigravityModel[]> {
	return parseModels((await runAgy(["models"], signal)) ?? "");
}

export function parseModels(output: string): AntigravityModel[] {
	const families = new Map<string, { name: string; levels: Set<Level> }>();
	for (const line of stripVTControlCharacters(output).split(/\r?\n/)) {
		const [slug, label, extra] = line.split("\t");
		const name = label?.trim();
		if (!slug || !/^[a-z0-9][a-z0-9._-]*$/.test(slug) || !name || extra !== undefined) continue;
		const [, base = slug, level] = /^(.+)-(low|medium|high|xhigh)$/.exec(slug) ?? [];
		const family = families.get(base) ?? { name, levels: new Set() };
		if (level !== undefined) {
			family.levels.add(level as Level);
			family.name = name.replace(/\s*\((?:low|medium|high|xhigh)\)$/i, "");
		}
		families.set(base, family);
	}
	return [...families].map(([id, { name, levels }]) => ({
		id,
		name,
		provider: PROVIDER_TYPE as ProviderTypeId,
		api: MODEL_API,
		baseUrl: "acp://antigravity",
		input: ["text", "image"],
		reasoning: levels.size > 0,
		...(levels.size > 0 && {
			thinkingLevelMap: {
				off: null,
				minimal: null,
				max: null,
				...Object.fromEntries(
					(["low", "medium", "high", "xhigh"] as const).map((at) => [at, levels.has(at) ? at : null]),
				),
			},
		}),
		contextWindow: 1_048_576,
		maxTokens: 64_000,
		// Paid by the Google plan, not by use.
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	}));
}

export const isGemini = (model: string) => model.startsWith("gemini");

/** What to say after Google refused `model` for a limit, with the time it resets where agy knows it. */
export async function limitWords(refusal: Exclude<Refusal, "policy">, model: string, target: Target): Promise<string> {
	const [family, buckets] = isGemini(model) ? ["Gemini", "gemini-"] : ["Claude", "3p-"];
	const at = await limitReset(buckets, target);
	const when = at?.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
	if (when !== undefined) return `Your ${family} quota in Antigravity is used up. It resets on ${when}.`;
	return refusal === "quota"
		? `Your ${family} quota in Antigravity is used up.`
		: "Google limits how often Antigravity may ask right now. Wait a little before the next message.";
}

/** When the used-up limit among those whose id begins with `family` resets; `undefined`: none is used up. */
async function limitReset(family: string, target: Target): Promise<Date | undefined> {
	try {
		const { stdout, exitCode } = await target.runCommand(
			[...(await target.resolveAgy()), "--log-file", target.nullDevice, "usage", "--json"],
			{ timeout: 30 },
		);
		if (exitCode !== 0) return undefined;
		const usage = JSON.parse(stdout) as {
			command: {
				data: { groups: { buckets?: { id: string; remaining_fraction?: number; reset_time?: string }[] }[] };
			};
		};
		return usage.command.data.groups
			.flatMap(({ buckets = [] }) => buckets)
			.filter(({ id, remaining_fraction: left = 1 }) => id.startsWith(family) && left <= 0.001)
			.map(({ reset_time }) => new Date(reset_time ?? ""))
			.filter((at) => at.getTime() > Date.now())
			.sort((a, b) => b.getTime() - a.getTime())[0];
	} catch {
		return undefined;
	}
}
