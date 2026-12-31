// The guardrails as agents meet them: a real session worker, real shell commands and real subagents, with the limits
// shortened to milliseconds.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, type InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	builtInPlugin,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { answerUsage } from "../../provider-usage/test/stand-ins.ts";
import type { GuardAlert } from "../contract.ts";
import { GUARD_OVERRIDE, type GuardConfig } from "../guard.ts";
import { hitLimit, limitedProvider } from "./limit.ts";

const PLUGINS = join(import.meta.dirname, "../..");
const UNDER_TEST = [
	...["orchestrate", "questions", "provider-usage"].map((name) => join(PLUGINS, name)),
	join(PLUGINS, "../test/limited"),
];
const BESIDE = ["gd-git", "text-generator"].map((name) => join(PLUGINS, name));
const FAR: Partial<GuardConfig> = {
	pollIntervalMs: 50,
	modelSilenceMs: 60_000,
	shellSilenceMs: 60_000,
	runtimeNoticesMs: [],
};

type Step = Exclude<Parameters<TestHarness["respond"]>[0][number], { role: string }>;
type Said = ReturnType<typeof says>;
type Seen = Parameters<Step>[0]["messages"];

let t: TestServer;
let h: TestHarness;
let usage: ReturnType<typeof answerUsage>;
const releases: (() => void)[] = [];

async function open(config: Partial<GuardConfig> = {}): Promise<void> {
	(globalThis as { [GUARD_OVERRIDE]?: Partial<GuardConfig> })[GUARD_OVERRIDE] = config;
	usage = answerUsage();
	t = await testServer({ plugins: [...UNDER_TEST, ...BESIDE, TEST_MODEL_PROVIDER] }, context);
	const inPlace = ["docs", "subagents", "providers", "tools", "environments"].map(builtInPlugin);
	h = await testHarness(t, { plugins: [...UNDER_TEST, ...inPlace], settings: "agent thing" }, context);
}
afterEach(async () => {
	for (const release of releases.splice(0)) release();
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		usage.restore();
	}
});

const says = (text: string) => fauxAssistantMessage([fauxText(text)]);
const calls = (tool: string, args: Record<string, unknown>) =>
	fauxAssistantMessage([fauxToolCall(tool, args as never)], { stopReason: "toolUse" });
const bash = (command: string, more: Record<string, unknown> = {}) => calls("bash", { command, ...more });
const script = (code: string) => calls("codemode", { code });
const write = (content: string) => calls("write", { path: "/tmp/guard-test.txt", content });

/** A model that never answers, until the test ends it. */
function stalled(): { readonly step: () => Promise<Said>; readonly release: () => void } {
	const held = Promise.withResolvers<Said>();
	const release = () => held.resolve(says("Released."));
	releases.push(release);
	return { step: () => held.promise, release };
}

/** A subagent that makes `moves`, one a turn, then answers. Each sees what it has had so far. */
const doing = (...moves: (Said | (() => Said | Promise<Said>))[]) => {
	let at = 0;
	return () => {
		const move = moves[at++] ?? says("All done.");
		return typeof move === "function" ? move() : move;
	};
};

const textOf = ({ content }: Seen[number]) =>
	typeof content === "string"
		? content
		: content.map((each) => ("text" in each && typeof each.text === "string" ? each.text : "")).join("");

/** The main agent makes `moves`; a subagent whose task names `[key]` answers as `agents[key]` says. */
async function run(moves: Said[], agents: Record<string, () => Said | Promise<Said>> = {}): Promise<void> {
	const step: Step = ({ messages }) => {
		const key = Object.keys(agents).find((each) =>
			messages.some((message) => message.role === "user" && textOf(message).includes(`[${each}]`)),
		);
		return key === undefined ? (moves.shift() ?? says("Done.")) : agents[key]!();
	};
	h.respond(Array.from({ length: 100 }, () => step));
	assert.equal((await h.ask("Go on.", context)).status, "done");
}

const spawning = (...names: string[]) =>
	script(
		names
			.map((name) => `await tools.pi__subagents__tools__spawn({ name: "${name}", task: "[${name}]" });`)
			.join("\n"),
	);

/** What the guard told the main agent. */
async function wakes(): Promise<string[]> {
	const { durable } = await h.harness(context);
	const main = await durable.root(context);
	const { items } = await main.entries({ order: "ascending" }, 500, undefined, context);
	return items.flatMap(({ kind, data, model }) =>
		kind === INPUT_ENTRY && (data as { author?: InputAuthor }).author?.name === "Guardrail"
			? [textOf(model![0] as Seen[number])]
			: [],
	);
}

/** The alerts as the main agent reads them. */
async function alerts(): Promise<readonly GuardAlert[]> {
	await run([script("return (await tools.gdezan.orchestrate.mode.status({})).alerts;")]);
	const text = results().at(-1)!;
	return JSON.parse(text.slice(text.indexOf("Output:") + 7)) as GuardAlert[];
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(done: () => boolean | Promise<boolean>, what: string): Promise<void> {
	for (const end = Date.now() + 20_000; !(await done()); ) {
		assert.ok(Date.now() < end, what);
		await pause(50);
	}
}

const results = () => h.results().map(({ text }) => text);

it("limits a shell command that brings no limit, also with Orchestrate off", async () => {
	const bin = mkdtempSync(join(tmpdir(), "guard-heavy-"));
	const heavy = join(bin, "heavy");
	writeFileSync(heavy, '#!/bin/sh\nshift\nexec "$@"\n');
	chmodSync(heavy, 0o755);
	releases.push(() => rmSync(bin, { recursive: true, force: true }));
	await open({ ...FAR, defaultShellTimeoutSec: 1 });
	await run([
		bash("sleep 3"),
		bash("sleep 1.5", { timeout: 30 }),
		bash("timeout 30 sleep 1.5"),
		bash(`PATH=${bin}:$PATH heavy run sleep 1.5`),
		bash("echo heavy run; sleep 1.5"),
		bash("timeout 30 echo hi; sleep 1.5"),
		bash("timeout 30 echo hi | sleep 1.5"),
		bash("sleep 30"),
		script(`await tools.bash({ command: "sleep 3" }).catch(() => {}); return "went on";`),
	]);
	const [cut, explicit, wrapped, realHeavy, fakeHeavy, trailing, piped, polling, scripted] = results();
	assert.match(cut!, /timed out after 1 seconds/);
	assert.match(cut!, /Stopped after 1 second \(default limit\).*explicit `timeout`/);
	for (const kept of [explicit, wrapped, realHeavy]) assert.doesNotMatch(kept!, /timed out/);
	for (const unwrapped of [fakeHeavy, trailing, piped]) {
		assert.match(unwrapped!, /timed out after 1 seconds/);
		assert.match(unwrapped!, /Stopped after 1 second \(default limit\)/);
	}
	assert.match(polling!, /blocked: Don't sleep 20 seconds or more/);
	assert.match(scripted!, /went on/);
	assert.match(scripted!, /Stopped after 1 second \(default limit\)/);
});

it("does not flag changing measurements, byte counts or temp paths as a loop", async () => {
	const dir = mkdtempSync(join(tmpdir(), "guard-measure-"));
	const step = (name: string, format: string) => {
		const counter = join(dir, name);
		writeFileSync(counter, "0");
		return () => bash(`n=$(( $(cat ${counter}) + 1 )); echo $n > ${counter}; echo "${format}"`);
	};
	releases.push(() => rmSync(dir, { recursive: true, force: true }));
	await open(FAR);
	const latency = step("latency", "$((130 - n * 10)) ms");
	const bytes = step("bytes", "bytes=$((1700000000 + n))");
	const tempPath = step("path", "/tmp/run-$n");
	await run([
		...Array.from({ length: 6 }, latency),
		...Array.from({ length: 6 }, bytes),
		...Array.from({ length: 6 }, tempPath),
	]);
	for (const each of results()) assert.doesNotMatch(each, /exact call|blocked|failed the same way/);
});

it("does not snapshot idle subagents on later watchdog ticks", async () => {
	await open({ ...FAR, pollIntervalMs: 50 });
	await run([spawning("build-quick")], { "build-quick": doing(bash("echo quick")) });
	await pause(150);
	const { durable } = await h.harness(context);
	let reads = 0;
	const orig = durable.snapshot.bind(durable);
	durable.snapshot = ((...args: Parameters<typeof orig>) => {
		reads++;
		return orig(...args);
	}) as typeof orig;
	await pause(260);
	assert.equal(reads, 0, `expected zero snapshots while idle, got ${reads}`);
});

it("warns at the third repeat and blocks the fifth, also in a cycle of two, until work succeeds", async () => {
	await open(FAR);
	const a = () => bash("echo a");
	const b = () => bash("echo b");
	await run([a(), b(), a(), b(), a(), b(), a(), b(), a(), a(), write("changed"), a()]);
	const texts = results();
	const warned = (count: number) => new RegExp(`exact call ${count} times and got the same result`);
	for (const early of texts.slice(0, 4)) assert.doesNotMatch(early, /exact call/);
	assert.match(texts[4]!, warned(3));
	assert.match(texts[5]!, warned(3));
	assert.match(texts[6]!, warned(4));
	for (const blocked of [texts[8]!, texts[9]!]) assert.match(blocked, /blocked: You repeated this exact call 4 times/);
	assert.doesNotMatch(texts[11]!, /exact call|blocked/);
});

it("warns of the same failure despite edits between, and never blocks it", async () => {
	await open(FAR);
	const fails = () => bash("echo broken at 2026-01-02T03:04:05Z; exit 1");
	await run([1, 2, 3, 4, 5, 6].flatMap((round) => [fails(), write(`fix ${round}`)]));
	const texts = results().filter((_, at) => at % 2 === 0);
	for (const early of texts.slice(0, 3)) assert.doesNotMatch(early, /failed the same way/);
	assert.match(texts[3]!, /failed the same way 4 times/);
	assert.match(texts[5]!, /failed the same way 6 times/);
	for (const each of texts) assert.doesNotMatch(each, /blocked/);
});

it("counts a script once, on the script's own result, and its writes as progress", async () => {
	await open(FAR);
	const same = () => script(`return (await tools.bash({ command: "echo a" })).output;`);
	const edits = () => script(`await tools.write({ path: "/tmp/guard-test.txt", content: "x" }); return 1;`);
	await run([same(), same(), same(), edits(), same(), same()]);
	const [first, second, third, , after] = results();
	for (const early of [first, second]) assert.doesNotMatch(early!, /exact call/);
	assert.match(third!, /exact call 3 times/);
	assert.doesNotMatch(after!, /exact call/);
});

it("tells the main agent once of a subagent it blocked, and drops the alert when its run ends", async () => {
	await open(FAR);
	const end = stalled();
	const again = () => bash("echo same");
	await run([spawning("build-loop")], {
		"build-loop": doing(again(), again(), again(), again(), again(), again(), end.step),
	});
	await eventually(async () => (await wakes()).length > 0, "the main agent is told");
	await pause(200);
	const told = await wakes();
	assert.equal(told.length, 1);
	assert.match(told[0]!, /subagent `build-loop` repeated bash `echo same` without progress.*blocked/);
	const alert = (await alerts()).find(({ kind }) => kind === "loop-block")!;
	assert.equal(alert.name, "build-loop");
	end.release();
	await eventually(async () => (await alerts()).length === 0, "the run's end clears the alerts");
});

it("wakes once for a silent command and once for one past its limit, and not for one that prints", async () => {
	// The grace takes all but a second of a 30 s limit, as a command does that its limit could not stop.
	await open({ ...FAR, shellSilenceMs: 1_200, timeoutGraceMs: -29_000 });
	const answered = new Set<string>();
	const ran = (name: string, command: string, more?: Record<string, unknown>) =>
		doing(bash(command, more), () => {
			answered.add(name);
			return says("Ran it.");
		});
	const prints = "for i in 1 2 3 4 5 6 7 8 9 10 11 12; do echo $i; sleep 0.3; done";
	await run([spawning("build-quiet", "build-chatty", "build-over")], {
		"build-quiet": ran("build-quiet", "sleep 3.5"),
		"build-chatty": ran("build-chatty", prints),
		"build-over": ran("build-over", prints, { timeout: 30 }),
	});
	await eventually(() => answered.size === 3, "the commands end");
	await pause(200);
	const told = (await wakes()).toSorted((a, b) => Number(a.includes("build-over")) - Number(b.includes("build-over")));
	assert.equal(told.length, 2, told.join("\n\n"));
	const [quiet, over] = told;
	assert.match(quiet!, /subagent `build-quiet` has printed no new output for 1 second/);
	assert.match(quiet!, /Running: bash `sleep 3.5`/);
	assert.match(quiet!, /Tool rounds: \d+\./);
	assert.match(quiet!, /pi__subagents__tools__stop/);
	assert.match(over!, /subagent `build-over` runs a command past its time limit of 30 seconds/);
});

it("wakes once for a stalled model, and never for a short healthy run", async () => {
	await open({ ...FAR, modelSilenceMs: 700 });
	const end = stalled();
	await run([spawning("build-stall", "build-quick")], {
		"build-stall": end.step,
		"build-quick": doing(bash("echo quick")),
	});
	await eventually(async () => (await wakes()).length > 0, "the main agent is told");
	await pause(1_200);
	const told = await wakes();
	assert.equal(told.length, 1, told.join("\n\n"));
	assert.match(told[0]!, /subagent `build-stall` has shown no activity/);
	const [alert] = await alerts();
	assert.deepEqual([alert?.kind, alert?.name], ["silent", "build-stall"]);
	end.release();
	await eventually(async () => (await alerts()).length === 0, "the run's end clears the alerts");
});

it("gives notice once that a subagent runs long, and stops nothing", async () => {
	await open({ ...FAR, runtimeNoticesMs: [700] });
	let answered = false;
	await run([spawning("build-long")], {
		"build-long": doing(bash("sleep 2"), () => {
			answered = true;
			return says("Ran it.");
		}),
	});
	await eventually(() => answered, "the command runs to its end");
	await pause(200);
	const told = await wakes();
	assert.equal(told.length, 1, told.join("\n\n"));
	assert.match(told[0]!, /subagent `build-long` has been working for 1 second/);
	assert.match(told[0]!, /nothing was stopped/);
});

it("leaves alone a subagent that waits for a person or for its provider's limit", async () => {
	await open({ ...FAR, modelSilenceMs: 700, shellSilenceMs: 700 });
	const limited = await limitedProvider(t, context);
	await run([
		// Builders that work at once each get a worktree, which needs a commit.
		script(`
			await tools.bash({ command: "git init -q && git -c user.name=Ann -c user.email=ann@example.com commit -q --allow-empty -m Start" });
			const providers = await tools.pi__providers__model_provider__models({});
			const { provider, models } = providers.find((each) => each.provider === ${JSON.stringify(limited)});
			await tools.gdezan.orchestrate.mode.configure({ on: true, reviewer: { provider, model: models[0].model, thinking: "off" } });
			return 1;`),
	]);
	await hitLimit(t, limited, 60_000, context);
	const end = stalled();
	await run(
		[
			script(`
				while ((await tools.gdezan__provider_usage__usage__recovery_status({})).cooldowns.length === 0)
					await tools.bash({ command: "sleep 0.1" });
				for (const name of ["review-limited", "build-asks", "build-stall"])
					await tools.pi__subagents__tools__spawn({ name, task: "[" + name + "]" });
				return (await tools.gdezan.orchestrate.mode.status({})).paused.map((each) => each.name);`),
		],
		{
			"review-limited": () => says("Read it."),
			"build-asks": () =>
				calls("ask_user_question", { context: "Two queues would do.", questions: [{ question: "Which?" }] }),
			"build-stall": end.step,
		},
	);
	assert.match(results().at(-1)!, /review-limited/);
	await eventually(async () => (await wakes()).length > 0, "the watch is running");
	await pause(1_500);
	const told = await wakes();
	assert.equal(told.length, 1, told.join("\n\n"));
	assert.match(told[0]!, /build-stall/);
});
