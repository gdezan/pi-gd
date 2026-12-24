// Stand-ins for the providers: logins living in Pi, and the answers of their usage addresses. The answers' shapes are
// those T3 Code's readers decode; its Codex CLI has none here, as a test must not start the real one.
import { join } from "node:path";
import type { Context, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import type { TestServer } from "@earendil-works/pi-roam/v1/testing";
import { TestLogin } from "../../../../test/logins/contract.ts";

export const TEST_LOGINS = join(import.meta.dirname, "../../../../test/logins");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const within = (ms: number) => new Date(Date.now() + ms).toISOString();

export const LOGINS = [
	{ name: "Anthropic", type: "anthropic", method: "oauth", token: "claude-token" },
	{ name: "Work key", type: "anthropic", method: "api_key", token: "claude-key" },
	{ name: "OpenCode Go", type: "opencode-go", method: "api_key", token: "go-key" },
	{ name: "Radius", type: "radius", method: "oauth", token: "radius-token" },
] as const;

export async function signIn(
	server: Pick<TestServer, "host">,
	by: Extract<PiRoamPrincipal, { kind: "person" }>,
	context: Context,
): Promise<void> {
	await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const workspace = await things.pi({}, ctx);
		for (const { name, ...input } of LOGINS) {
			const made = {
				workspace,
				name,
				input: input,
				by: { kind: "person" as const, person: by.person },
			};
			await makeThing(things, TestLogin, made, ctx);
		}
	}, context);
}

export type Answers = { claude: { status: number; session: number }; asked: string[] };

/** Answers the usage addresses until `restore`; every other request goes on. */
export function answerUsage(): Answers & { restore: () => void } {
	const real = globalThis.fetch;
	const answers: Answers = { claude: { status: 200, session: 42 }, asked: [] };
	globalThis.fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input);
		const token = new Headers(init?.headers).get("authorization");
		if (url.href.startsWith("https://api.anthropic.com/")) {
			answers.asked.push(`${token} ${url.pathname}`);
			if (answers.claude.status !== 200) return new Response("", { status: answers.claude.status });
			if (url.searchParams.has("cedar_ember")) return Response.json(CLAUDE_CREDITS());
			return Response.json(claudeUsage(answers.claude.session));
		}
		if (url.href === "https://opencode.ai/zen/go/v1/usage") {
			answers.asked.push(`${token} ${url.pathname}`);
			return Response.json(OPENCODE_USAGE());
		}
		return real(input, init);
	};
	return Object.assign(answers, {
		restore: () => {
			globalThis.fetch = real;
		},
	});
}

const claudeUsage = (session: number) => ({
	five_hour: { utilization: session, resets_at: within(2.25 * HOUR) },
	seven_day: { utilization: 61, resets_at: within(2.25 * DAY) },
	limits: [
		{
			kind: "weekly_scoped",
			percent: 88,
			resets_at: within(2.25 * DAY),
			scope: { model: { display_name: "Fable" } },
		},
	],
	extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null },
});
const CLAUDE_CREDITS = () => ({
	cedar_ember: {
		eligible: true,
		next_grant_id: "g1",
		grants: [{ id: "g1", resets_left: 1, usable_now: true, ends_at: within(9.2 * DAY) }],
	},
});
const OPENCODE_USAGE = () => ({
	usage: {
		rolling: { percent: 5, resetsAt: within(4.2 * HOUR) },
		weekly: { percent: 22, resetsAt: within(5.1 * DAY) },
		monthly: { percent: 47, resetsAt: within(11.4 * DAY) },
	},
});
