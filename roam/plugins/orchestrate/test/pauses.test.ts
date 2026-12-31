// Subagents whose provider is at its usage limit: a real cooldown of Provider usage, which a failed request of a
// provider made for these tests starts, and every request that provider gets.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { inspect } from "node:util";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	builtInPlugin,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { requests, scripted } from "../../../test/limited/contract.ts";
import { answerUsage } from "../../provider-usage/test/stand-ins.ts";
import { hitLimit, limitedProvider } from "./limit.ts";

const PLUGINS = join(import.meta.dirname, "../..");
const ORCHESTRATE = join(PLUGINS, "orchestrate");
const USAGE = [join(PLUGINS, "provider-usage"), join(PLUGINS, "../test/limited")];
/** Chief reads the same limits, and needs Questions. */
const CHIEF = ["chief", "tickets", "questions"].map((name) => join(PLUGINS, name));
const MODEL = "claude-haiku-4-5";
const RESETS_IN = 12_000;

type Step = Exclude<Parameters<TestHarness["respond"]>[0][number], { role: string }>;

let answers: ReturnType<typeof answerUsage>;
let t: TestServer;
let h: TestHarness;
let limited: ProviderId;
async function open(more: readonly string[] = []): Promise<void> {
	answers = answerUsage();
	requests().length = 0;
	const beside = ["gd-git", "text-generator"].map((name) => join(PLUGINS, name));
	t = await testServer({ plugins: [ORCHESTRATE, ...more, ...beside, ...USAGE, TEST_MODEL_PROVIDER] }, context);
	const inPlace = ["docs", "subagents", "providers", "tools", "environments"].map(builtInPlugin);
	h = await testHarness(
		t,
		{ plugins: [ORCHESTRATE, ...more, ...USAGE, ...inPlace], settings: "agent thing" },
		context,
	);
	limited = await limitedProvider(t, context);
}
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		answers.restore();
	}
});

const says = (text: string) => fauxAssistantMessage([fauxText(text)]);

/** What `code` returned to the main agent, on a provider without a limit. Its subagents there answer with `free`. */
async function lead<T>(code: string, free: () => Promise<void> = async () => {}): Promise<T> {
	let isAsked = false;
	const step: Step = async ({ messages }) => {
		if (JSON.stringify(messages.filter(({ role }) => role === "user")).includes("[free]")) {
			await free();
			return says("Read it.");
		}
		if (isAsked) return says("Done.");
		isAsked = true;
		return fauxAssistantMessage([fauxToolCall("codemode", { code: `${SETUP}\n${code}` })], { stopReason: "toolUse" });
	};
	h.respond(Array.from({ length: 40 }, () => step));
	assert.equal((await h.ask("Go on.", context)).status, "done");
	const { text } = h.results().findLast(({ tool }) => tool === "codemode")!;
	assert.match(text, /^Script completed/, text);
	return JSON.parse(text.slice(text.indexOf("Output:") + 7)) as T;
}
const SETUP = `const mine = tools.gdezan.orchestrate.mode;
	const { spawn, send, stop, answer } = Object.fromEntries(["spawn", "send", "stop", "answer"].map((name) => [name, tools["pi__subagents__tools__" + name]]));
	const failed = (call) => call.then(() => "done", String);
	const nap = () => tools.bash({ command: "sleep 0.1" });
	const providers = await tools.pi__providers__model_provider__models({});
	const modelOf = (wanted) => { const { provider, models } = providers.find(wanted); return { provider, model: models[0].model, thinking: "off" }; };`;

const GIT = `await tools.bash({ command: "git init -q && git -c user.name=Ann -c user.email=ann@example.com commit -q --allow-empty -m Start" });`;
const RESET_AT = `for (;;) {
	const [cooldown] = (await tools.gdezan__provider_usage__usage__recovery_status({})).cooldowns;
	if (cooldown) return { resetAt: cooldown.resetAt };
	await nap();
}`;

/**
 * Turns orchestration on with `read-` subagents on the provider whose limit another session just hit. All others stay
 * on the main agent's provider, which has none.
 */
async function coolingDown(before = ""): Promise<number> {
	await lead(`
		${GIT}
		await mine.configure({ on: true, reader: modelOf(({ provider }) => provider === ${JSON.stringify(limited)}) });
		${before}
		return {};`);
	await hitLimit(t, limited, RESETS_IN, context);
	const { resetAt } = await lead<{ resetAt: number }>(RESET_AT);
	return resetAt;
}
const requestsOf = (name: string) => requests().filter(({ said }) => said.includes(`[${name}]`));
/** A task that the limited model does with one tool call: two requests. */
const task = (name: string) => JSON.stringify(`[${name}] ${scripted({ code: "return 1;" })}`);
async function eventually(done: () => boolean, what: string): Promise<void> {
	for (const end = Date.now() + 20_000; !done(); ) {
		assert.ok(Date.now() < end, what);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}
const section = () => h.sections().get("orchestration-paused");

it("pauses starts and wake-ups until the reset, and no others, also beside Chief", async () => {
	await open(CHIEF);
	const resetAt = await coolingDown(`await spawn({ name: "read-old", task: ${task("old")}, wait: true });`);
	const old = requestsOf("old").length;
	assert.equal(old, 2);
	const result = await lead<Record<string, unknown>>(`
		const refused = await failed(spawn({ name: "read-waits", task: ${task("waits")}, wait: true }));
		await spawn({ name: "read-new", task: ${task("new")} });
		await spawn({ name: "read-gone", task: ${task("gone")} });
		await send({ to: "read-old", message: "Look again." });
		const free = await spawn({ name: "review-free", task: "[free]", wait: true });
		await stop({ name: "read-gone", archive: true });
		while ((await mine.status({})).paused.length > 2) await nap();
		return { refused, free, at: Date.now(), paused: (await mine.status({})).paused};`);
	assert.ok((result.at as number) < resetAt, "all of it happened during the pause");
	assert.match(String(result.refused), /read-waits was not started.*Claude.*Call again without `wait`/);
	assert.deepEqual(result.free, { text: "Read it." }, "another provider goes on");
	assert.deepEqual(
		result.paused,
		["read-new", "read-old"].map((name) => ({ name, provider: limited, providerName: "Claude", resetAt })),
	);
	assert.match(
		section()!,
		new RegExp(`read-old waits for the usage limit of Claude.*${new Date(resetAt).toISOString()}`),
	);
	assert.doesNotMatch(section()!, /read-gone|read-waits/);

	await eventually(() => requestsOf("new").length === 2 && requestsOf("old").length === old + 1, "both go on");
	const { paused, states } = await lead<{ paused: unknown; states: Record<string, string> }>(`
		const states = {};
		for (const name of ["read-new", "read-old"]) {
			while ((await answer({ name })).state === "working") await nap();
			states[name] = (await answer({ name })).text;
		}
		return { paused: (await mine.status({})).paused, states };`);
	assert.deepEqual(paused, []);
	assert.deepEqual(states, { "read-new": "Done.", "read-old": "Noted." });
	assert.equal(section(), undefined);
	const after = [...requestsOf("new"), ...requestsOf("old").slice(old)];
	assert.equal(after.length, 3, "each went on once");
	for (const { at, model } of after) {
		assert.ok(at >= resetAt, "nothing was asked before the reset");
		assert.equal(model, MODEL);
	}
	assert.deepEqual([requestsOf("gone"), requestsOf("waits")], [[], []]);
	assert.doesNotMatch(inspect(h.errors, { depth: 5 }), /registry_conflict/);
});

it("pauses a builder that inherits the main agent's model while that provider cools down", async () => {
	await open();
	// The mark lets the limited provider, which the main agent moves to, answer the rest of this conversation.
	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code: `${SETUP}\n${GIT}
				await mine.configure({ on: true });
				await tools.pi__sessions__session__configure({ model: modelOf(({ provider }) => provider === ${JSON.stringify(limited)}) });`,
				}),
			],
			{ stopReason: "toolUse" },
		),
	]);
	assert.equal((await h.ask(`${scripted({ code: "return 1;" })} Go on.`, context)).status, "done");
	await hitLimit(t, limited, RESETS_IN, context);
	const code = `${SETUP}
		await (async () => { ${RESET_AT} })();
		await spawn({ name: "build-inherit", task: ${task("inherit")} });
		return (await mine.status({})).paused;`;
	assert.equal((await h.ask(scripted({ code }), context)).status, "done");
	// The limited provider answered it, so the test model saw no result.
	const root = await (await h.harness(context)).durable.root(context);
	const { items } = await root.entries({ order: "descending" }, 5, undefined, context);
	const result = items.flatMap(({ model }) => model ?? []).find(({ role }) => role === "toolResult")!;
	const paused = JSON.parse((result.content as { text: string }[])[1]!.text) as { name: string; resetAt: number }[];
	assert.deepEqual(
		paused.map(({ name }) => name),
		["build-inherit"],
	);
	// The main agent's history repeats the builder's task, so its own requests are told apart by who sent the task.
	const asked = () => requests().filter(({ said }) => said.includes('<sender kind=\\"conversation\\"'));
	assert.deepEqual(asked(), []);
	await eventually(() => asked().length === 2, "it goes on");
	for (const { at, model } of asked()) {
		assert.ok(at >= paused[0]!.resetAt);
		assert.equal(model, MODEL);
	}
});

it("keeps a paused subagent paused through a restart, and starts it once", async () => {
	await open();
	const resetAt = await coolingDown();
	await lead(`await spawn({ name: "read-first", task: ${task("leg")} }); return {};`);
	assert.match(section()!, /read-first waits for the usage limit of Claude/);
	await h.restart(context);
	const { free, paused, at } = await lead<{ free: unknown; paused: { name: string }[]; at: number }>(`
		const free = await spawn({ name: "review-free", task: "[free]", wait: true });
		while ((await mine.status({})).paused.length === 0) await nap();
		return { free, paused: (await mine.status({})).paused, at: Date.now() };`);
	assert.ok(at < resetAt, "all of it happened during the pause");
	assert.deepEqual(free, { text: "Read it." });
	assert.deepEqual(
		paused.map(({ name }) => name),
		["read-first"],
	);
	assert.deepEqual(requestsOf("leg"), []);
	await eventually(() => requestsOf("leg").length === 2, "it goes on");
	const { text } = await lead<{ text: string }>(`
		while ((await answer({ name: "read-first" })).state === "working") await nap();
		return answer({ name: "read-first" });`);
	assert.equal(text, "Done.");
	assert.equal(requestsOf("leg").length, 2);
	for (const { at: asked, model } of requestsOf("leg")) {
		assert.ok(asked >= resetAt);
		assert.equal(model, MODEL);
	}
});

it("counts a subagent at work whose name a refused start uses again", async () => {
	await open();
	const held = Promise.withResolvers<void>();
	try {
		await lead(
			`
			await mine.configure({ on: true });
			for (const name of ["read-a", "review-b", "review-c"]) await spawn({ name, task: "[free]" });
			await mine.configure({ reader: modelOf(({ provider }) => provider === ${JSON.stringify(limited)}) });
			return {};`,
			() => held.promise,
		);
		await hitLimit(t, limited, 60_000, context);
		const { again, fourth, paused } = await lead<{ again: string; fourth: string; paused: unknown }>(
			`while ((await tools.gdezan__provider_usage__usage__recovery_status({})).cooldowns.length === 0) await nap();
			const [again, fourth] = await Promise.all([
				failed(spawn({ name: "read-a", task: ${task("again")} })),
				failed(spawn({ name: "review-d", task: "[free]" })),
			]);
			return { again, fourth, paused: (await mine.status({})).paused };`,
			() => held.promise,
		);
		assert.match(again, /read-a exists already/);
		assert.match(fourth, /3 subagents work already/);
		assert.deepEqual(paused, []);
	} finally {
		held.resolve();
	}
});

it("pauses a new subagent that has the name of an archived one, also beside three at work", async () => {
	await open();
	const resetAt = await coolingDown(`await spawn({ name: "read-again", task: ${task("before")}, once: true });`);
	const held = Promise.withResolvers<void>();
	try {
		const { refused, paused, at } = await lead<{ refused: string[]; paused: unknown; at: number }>(
			`for (const name of ["a", "b", "c"]) await spawn({ name: "review-" + name, task: "[free]" });
			const refused = [];
			for (const how of [{ wait: true }, { once: true }])
				refused.push(await failed(spawn({ name: "read-again", task: ${task("again")}, ...how })));
			await spawn({ name: "read-again", task: ${task("again")} });
			return { refused, paused: (await mine.status({})).paused, at: Date.now() };`,
			() => held.promise,
		);
		assert.ok(at < resetAt, "all of it happened during the pause");
		for (const each of refused) assert.match(each, /read-again was not started.*Claude.*Call again without `wait`/);
		assert.deepEqual(paused, [{ name: "read-again", provider: limited, providerName: "Claude", resetAt }]);
		assert.deepEqual(requestsOf("again"), []);
	} finally {
		held.resolve();
	}
	await eventually(() => requestsOf("again").length === 2, "it goes on");
	for (const { at, model } of requestsOf("again")) {
		assert.ok(at >= resetAt);
		assert.equal(model, MODEL);
	}
	assert.equal(requestsOf("before").length, 2, "the archived one was not asked again");
});

it("gives paused subagents no place among the three at work, before the reset and after it", async () => {
	await open();
	const resetAt = await coolingDown();
	const held = Promise.withResolvers<void>();
	try {
		const { fourth } = await lead<{ fourth: string }>(
			`for (const name of ["a", "b"]) await spawn({ name: "read-" + name, task: "[" + name + "] " + ${task("each")} });
			for (const name of ["a", "b", "c"]) await spawn({ name: "review-" + name, task: "[free]" });
			return { fourth: await failed(spawn({ name: "review-d", task: "[free]" })) };`,
			() => held.promise,
		);
		assert.match(fourth, /3 subagents work already/);
		await new Promise((resolve) => setTimeout(resolve, resetAt + 6_500 - Date.now()));
		const { paused } = await lead<{ paused: { resetAt: number | null }[] }>(
			"return { paused: (await mine.status({})).paused };",
			() => held.promise,
		);
		assert.deepEqual(
			paused.map((each) => each.resetAt),
			[null, null],
		);
		assert.deepEqual(requestsOf("each"), []);
		assert.match(section()!, /read-a waits for one of the subagents at work to end/);
	} finally {
		held.resolve();
	}
	await eventually(() => requestsOf("each").length === 4, "both go on");
});
