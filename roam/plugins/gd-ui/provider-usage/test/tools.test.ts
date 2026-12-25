// The agents' tools through a real session worker, as a script calls them, over logins living in Pi.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { answerUsage, signIn, TEST_LOGINS } from "./stand-ins.ts";

const PLUGIN = join(import.meta.dirname, "../..");
let answers: ReturnType<typeof answerUsage>;
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	answers = answerUsage();
	t = await testServer({ plugins: [PLUGIN, TEST_LOGINS, TEST_MODEL_PROVIDER] }, context);
	await signIn(t, await owner(t, context), context);
	h = await testHarness(t, { plugins: [PLUGIN] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		answers.restore();
	}
});

/** What `code` returns, run by the agent. */
async function script<T>(code: string): Promise<T> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go.", context)).status, "done");
	const { text } = h.results().at(-1)!;
	const at = text.search(/[[{]/);
	assert.notEqual(at, -1, text);
	return JSON.parse(text.slice(at)) as T;
}

type Answer = {
	checkedAt: string;
	providers: {
		name: string;
		plan: string | null;
		limits: { limit: string; usedPercent: number; high: boolean; evenPacePercent: number | null }[];
		resetCredits: { count: number } | null;
		note: string | null;
	}[];
};
const LIMITS = "return tools.gdezan.provider_usage.usage.limits({})";
const REFRESH = "return tools.gdezan.provider_usage.usage.refresh({})";
const named = ({ providers }: Answer, name: string) => providers.find((each) => each.name === name)!;
const used = (answer: Answer, name: string) =>
	named(answer, name).limits.map(({ limit, usedPercent }) => [limit, usedPercent]);

it("reads each provider's limits with its own sign-in, and keeps the last ones while a check fails", async (test) => {
	const first = await script<Answer>(LIMITS);
	assert.deepEqual(used(first, "Anthropic"), [
		["Session", 42],
		["Weekly", 61],
		["Fable", 88],
	]);
	assert.deepEqual(
		named(first, "Anthropic").limits.map(({ high }) => high),
		[false, false, true],
	);
	assert.equal(named(first, "Anthropic").resetCredits?.count, 1);
	assert.deepEqual(used(first, "OpenCode Go"), [
		["Session", 5],
		["Weekly", 22],
		["Monthly", 47],
	]);
	const paces = named(first, "OpenCode Go").limits.map(({ evenPacePercent }) => evenPacePercent);
	assert.ok(
		paces.every((pace) => pace !== null && pace > 0 && pace < 100),
		`every limit has a pace: ${paces}`,
	);
	assert.deepEqual(used(first, "Work key"), []);
	assert.match(named(first, "Work key").note ?? "", /API key/);
	assert.equal(named(first, "Radius"), undefined, "a provider without limits is left out");
	assert.deepEqual([...new Set(answers.asked)].sort(), [
		"Bearer claude-token /api/oauth/usage",
		"Bearer go-key /zen/go/v1/usage",
	]);

	const { now } = Date;
	test.mock.method(Date, "now", () => now() + 30_000);
	answers.claude.session = 70;
	assert.deepEqual(used(await script<Answer>(REFRESH), "Anthropic")[0], ["Session", 70]);

	test.mock.method(Date, "now", () => now() + 60_000);
	answers.claude.status = 429;
	const failed = await script<Answer>(REFRESH);
	assert.deepEqual(used(failed, "Anthropic")[0], ["Session", 70], "the last limits stay");
	assert.match(named(failed, "Anthropic").note ?? "", /limited for now/);
});

it("reads Antigravity's limits from agy, and says when agy asks for a sign-in or is missing", async (test) => {
	const first = await script<Answer>(LIMITS);
	assert.deepEqual(used(first, "Antigravity"), [
		["Gemini 5h", 5],
		["Gemini wk", 3],
		["Claude+GPT 5h", 0],
		["Claude+GPT wk", 76],
	]);
	const [fiveHours] = named(first, "Antigravity").limits;
	assert.ok(fiveHours!.evenPacePercent! > 0, "the window's length gives it a pace");

	const { now } = Date;
	test.mock.method(Date, "now", () => now() + 30_000);
	answers.agy("signedOut");
	const signedOut = named(await script<Answer>(REFRESH), "Antigravity");
	assert.equal(signedOut.note, "Antigravity credentials are not configured; run `agy` to sign in");
	assert.equal(signedOut.limits.length, 4, "the last limits stay");

	test.mock.method(Date, "now", () => now() + 60_000);
	answers.agy("missing");
	const missing = named(await script<Answer>(REFRESH), "Antigravity");
	assert.equal(missing.note, "Antigravity is not configured; install the `agy` CLI and sign in");
});
