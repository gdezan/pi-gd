// What orchestration changes for the session's agent, called as the agent does: its prompt, its rules, its tools.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, it, type TestContext } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type JsonObject,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { defineDoc, fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { ARCHITECTURE, SHALLOW } from "../architecture.ts";
import { type Chosen, type Mode, OrchestrationKind } from "../contract.ts";
import { Switched } from "../entry.ts";
import { INSTRUCTIONS } from "../instructions.ts";
import { orchestratePlugin } from "../plugin.ts";

const PLUGIN = join(import.meta.dirname, "..");
/** The worker code imports the contract of Git, which needs the text generator. */
const GIT = ["gd-git", "text-generator"].map((name) => join(PLUGIN, "..", name));
/** A plugin of a folder of its own, as no plugin lies inside another: a spawn whose name ends in `-slow` starts late. */
const SLOW_SPAWN = mkdtempSync(join(tmpdir(), "slow-spawn-"));
writeFileSync(
	join(SLOW_SPAWN, "plugin.json"),
	JSON.stringify({ name: "zz.test-slow-spawn", version: "0.1.0", title: "Slow spawn", description: "Starts late." }),
);
writeFileSync(
	join(SLOW_SPAWN, "worker.ts"),
	`import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
const beforeTool = async ({ name, arguments: args }) => {
	if (name === "pi__subagents__tools__spawn" && String(args.name).endsWith("-slow"))
		await new Promise((resolve) => setTimeout(resolve, 6_500));
};
export default defineFacet((host) => {
	contribute(host, "zz.test-slow-spawn.hooks", (self) => {
		self.contribute(HarnessPlugins, [
			defineExtension({ name: "zz.test-slow-spawn.hooks", hooks: [hook(ToolTask, { beforeTool })] }),
		]);
	});
});
`,
);
after(() => rmSync(SLOW_SPAWN, { recursive: true }));

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, ...GIT, SLOW_SPAWN, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(
		t,
		{
			plugins: [
				PLUGIN,
				SLOW_SPAWN,
				builtInPlugin("docs"),
				builtInPlugin("subagents"),
				builtInPlugin("providers"),
				builtInPlugin("tools"),
				builtInPlugin("environments"),
			],
			settings: "agent thing",
		},
		context,
	);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

const calls = (tool: string, args: Record<string, unknown>) =>
	fauxAssistantMessage([fauxToolCall(tool, args as never)], { stopReason: "toolUse" });
const says = (text: string) => fauxAssistantMessage([fauxText(text)]);
const last = () => h.results().at(-1)!.text;
/** What a script of the agent's returned. */
async function script(code: string, ...then: Parameters<TestHarness["respond"]>[0]): Promise<Record<string, unknown>> {
	h.respond([calls("codemode", { code }), ...then, says("Done.")]);
	assert.equal((await h.ask("Go on.", context)).status, "done");
	const text = last();
	assert.match(text, /^Script completed/);
	return JSON.parse(text.slice(text.indexOf("Output:") + 7)) as Record<string, unknown>;
}
const instructed = () => h.sections().get("orchestration");
const tagged = (mode: Mode) => `<orchestration>\n${INSTRUCTIONS[mode]}\n</orchestration>`;
/** Text as it stands in a request written as JSON. */
const inJson = (text: string) => JSON.stringify(text).slice(1, -1);
const MINE =
	"const mine = tools.gdezan.orchestrate.mode; const spawn = tools.pi__subagents__tools__spawn; const failed = (call) => call.then(() => 'done', String);";
const OFFERED =
	"const [provider] = await tools.pi__providers__model_provider__models({}); const model = { provider: provider.provider, model: provider.models[0].model, thinking: 'off' };";

it("delegates by role in a team, and gives it only the architecture standard while it works solo", async () => {
	const before = await script(`${MINE}
		const { mode, preset, presets, models, defaults } = await mine.status({});
		return { mode, preset, presets: presets.map(({ name }) => name), same: JSON.stringify(models) === JSON.stringify(defaults), worker: models.worker.model };`);
	assert.deepEqual(before, {
		mode: "solo",
		preset: "Tiered",
		presets: ["Tiered", "DeepSeek"],
		same: true,
		worker: "deepseek-v4.1-flash",
	});
	assert.equal(instructed(), tagged("solo"));

	const refused = await script(`${MINE}
		await mine.configure({ mode: "team" });
		return { unnamed: await failed(spawn({ name: "csv-writer", task: "Write it." })), missing: await failed(spawn({ name: "worker-csv-writer", task: "Write it." })) };`);
	assert.match(String(refused.unnamed), /begin the subagent's name with its role/);
	assert.match(String(refused.missing), /deepseek-v4\.1-flash/);
	const team = instructed()!;
	assert.match(team, /Team mode is on/, "they come with the next request");

	const made = await script(
		`${MINE} ${OFFERED}
		const other = await failed(mine.configure({ models: { worker: { ...model, model: "none" } } }));
		const status = await mine.configure({ models: { worker: model } });
		const answer = await spawn({ name: "worker-csv-writer", task: "Write it.", model: { ...model, model: "wrong" }, wait: true });
		const reset = await mine.configure({ reset: true });
		return { other, set: status.models.worker.model === model.model, preset: status.preset, kept: status.defaults.worker.model, answer, reset: reset.models.worker.model };`,
		says("Wrote it."),
	);
	assert.match(String(made.other), /none is not offered here/);
	assert.deepEqual(
		{ ...made, other: "" },
		{
			other: "",
			set: true,
			preset: null,
			kept: "deepseek-v4.1-flash",
			answer: { text: "Wrote it." },
			reset: "deepseek-v4.1-flash",
		},
	);

	await h.restart(context);
	const after = await script(
		`${MINE} const { mode } = await mine.status({}); await mine.configure({ mode: "relay" }); return { mode };`,
	);
	assert.deepEqual(after, { mode: "team" }, "the mode outlives the worker");
	h.respond([says("Hello.")]);
	await h.ask("Hello?", context);
	const relay = instructed()!;
	assert.match(relay, /Relay mode is on/);
	for (const lead of [team, relay]) {
		assert.equal(lead.split(ARCHITECTURE).length, 2, "the standard, once");
		assert.match(lead, /changed-file lint, format and typecheck commands before review round 1/);
		assert.ok(lead.includes(`Flag ${SHALLOW}.`), "its reviewers look for it too");
	}
	await script(`${MINE} await mine.configure({ mode: "solo" }); return {};`);
	assert.equal(instructed(), tagged("solo"));
});

it("saves, uses and deletes a preset, for the session or as the default", async () => {
	const { saved, used, removed, ...failures } = await script(`${MINE} ${OFFERED}
		const names = ({ presets }) => presets.map(({ name }) => name);
		const saved = await mine.save_preset({ name: " Mine ", models: { lead: model, worker: model, reviewer: model } });
		const used = await mine.configure({ preset: "mine", for: "default" });
		const result = {
			saved: names(saved),
			used: [used.preset, used.defaults.lead.model === model.model],
			taken: await failed(mine.save_preset({ name: "tiered" })),
			again: await failed(mine.save_preset({ name: "MINE", models: { worker: { ...model, thinking: "high" } } })),
			unchanged: JSON.stringify((await mine.status({})).presets.at(-1)) === JSON.stringify(saved.presets.at(-1)),
			unknown: await failed(mine.configure({ preset: "none" })),
			missing: await failed(mine.configure({ preset: "DeepSeek" })),
			builtIn: await failed(mine.remove_preset({ name: "Tiered" })),
		};
		const removed = await mine.remove_preset({ name: "Mine" });
		return { ...result, removed: [names(removed), removed.preset, removed.models.lead.model === model.model] };`);
	assert.deepEqual(saved, ["Tiered", "DeepSeek", "Mine"]);
	assert.deepEqual(used, ["Mine", true]);
	assert.deepEqual(removed, [["Tiered", "DeepSeek"], null, true], "its models stay");
	assert.match(String(failures.taken), /there is a preset tiered already/);
	assert.match(String(failures.again), /there is a preset MINE already/);
	assert.equal(failures.unchanged, true);
	assert.match(String(failures.unknown), /there are Tiered, DeepSeek, Mine/);
	assert.match(String(failures.missing), /deepseek-v4\.1-flash is not offered here/);
	assert.match(String(failures.builtIn), /no saved preset Tiered/);
});

it("gives one that reads only no way to write, lets three work at once, and refuses to poll", async () => {
	const held = Promise.withResolvers<void>();
	const waits = async () => {
		await held.promise;
		return says("Read it.");
	};
	const result = await script(
		`${MINE} ${OFFERED}
		await mine.configure({ mode: "team", models: { lead: model, worker: model, reviewer: model } });
		const made = {};
		for (const role of ["researcher", "specialist", "reviewer"])
			made[role] = (await spawn({ name: role + "-notes", task: "Read it.", tools: ["bash", "write"], context: "fork" })).tools;
		await tools.pi__subagents__tools__update({ name: "reviewer-notes", tools: null });
		const { agents } = await tools.pi__subagents__tools__list({});
		return {
			made,
			updated: agents.find(({ name }) => name === "reviewer-notes").tools,
			more: await failed(tools.pi__subagents__tools__send({ to: "reviewer-notes", message: "Also the tests." })),
			fourth: await failed(spawn({ name: "worker-notes", task: "Write it." })),
			poll: await failed(tools.bash({ command: "sleep 60; tail -5 build.log" })),
			nested: await failed(tools.bash({ command: "bash -c 'sleep 60'" })),
			quoted: await failed(tools.bash({ command: '"sleep" 60' })),
			short: await failed(tools.bash({ command: "sleep 0.1" })),
		};`,
		waits,
		waits,
		waits,
	).finally(held.resolve);
	const made = result.made as Record<string, readonly string[]>;
	for (const given of [...Object.values(made), result.updated as readonly string[]]) {
		assert.ok(given.includes("read") && given.includes("gdezan__orchestrate__mode"), String(given));
		for (const writes of ["bash", "write", "edit"]) assert.equal(given.includes(writes), false, writes);
	}
	assert.equal(result.more, "done", "one at work can be told more");
	assert.match(String(result.fourth), /3 subagents work already/);
	assert.match(String(result.quoted), /Don't sleep 20 seconds or more/);
	assert.match(String(result.nested), /Don't sleep 20 seconds or more/);
	assert.match(String(result.poll), /Don't sleep 20 seconds or more/);
	assert.doesNotMatch(String(result.short), /Don't sleep/);
});

it("counts the work a message starts, and not what has ended", async () => {
	const held = Promise.withResolvers<void>();
	const asked: string[] = [];
	const waits: Exclude<Parameters<TestHarness["respond"]>[0][number], { role: string }> = async (
		_context,
		_options,
		_state,
		{ id },
	) => {
		asked.push(id);
		await held.promise;
		return says("Read it.");
	};
	const result = await script(
		`${MINE} ${OFFERED}
		const worker = { ...model, model: "faux-thinking" };
		await mine.configure({ mode: "team", models: { lead: model, worker, reviewer: model } });
		await mine.save_preset({ name: "Mine", models: { lead: model, worker: model, reviewer: model } });
		for (const name of ["researcher-a", "researcher-b", "researcher-c", "researcher-d"])
			await spawn({ name, task: "Read it.", wait: true });
		await mine.configure({ preset: "Mine" });
		for (const name of ["researcher-a", "researcher-b", "researcher-c"])
			await tools.pi__subagents__tools__stop({ name, archive: true });
		for (const other of [model, null]) await tools.pi__subagents__tools__update({ name: "researcher-a", model: other });
		const send = (to) => failed(tools.pi__subagents__tools__send({ to, message: "Read on." }));
		return { sent: [await send("researcher-a"), await send("researcher-b"), await send("researcher-c")], fourth: await send("researcher-d") };`,
		says("Read it."),
		says("Read it."),
		says("Read it."),
		says("Read it."),
		waits,
		waits,
		waits,
	).finally(held.resolve);
	assert.deepEqual(asked, ["faux-thinking", "faux-thinking", "faux-thinking"], "each keeps the model it started with");
	assert.deepEqual(result.sent, ["done", "done", "done"]);
	assert.match(String(result.fourth), /3 subagents work already/);
});

it("has room again as soon as what it started has ended", async () => {
	const { fourth } = await script(
		`${MINE} ${OFFERED}
		await mine.configure({ mode: "team", models: { lead: model, worker: model, reviewer: model } });
		const names = ["researcher-a", "researcher-b", "researcher-c"];
		for (const name of names) await spawn({ name, task: "Read it." });
		for (const name of names)
			while ((await tools.pi__subagents__tools__answer({ name })).text === undefined) await tools.bash({ command: "sleep 0.05" });
		return { fourth: await failed(spawn({ name: "researcher-d", task: "Read it." })) };`,
		...Array.from({ length: 6 }, () => says("Read it.")),
	);
	assert.equal(fourth, "done");
});

it("counts a start that takes long for as long as it takes, and one that failed not at all", async () => {
	const result = await script(
		`${MINE} ${OFFERED}
		await mine.configure({ mode: "team", models: { lead: model, worker: model, reviewer: model } });
		const missing = [];
		for (const name of ["researcher-x", "researcher-y", "researcher-z"])
			missing.push(await failed(spawn({ name, task: "Read it.", location: { machine: "none", folder: "/" } })));
		const slow = ["a", "b", "c"].map((name) => failed(spawn({ name: "researcher-" + name + "-slow", task: "Read it.", wait: true })));
		await tools.bash({ command: "sleep 5.5" });
		const fourth = await failed(spawn({ name: "researcher-d", task: "Read it.", wait: true }));
		return { missing, fourth, slow: await Promise.all(slow), after: await failed(spawn({ name: "researcher-d", task: "Read it.", wait: true })) };`,
		...Array.from({ length: 4 }, () => says("Read it.")),
	);
	for (const each of result.missing as string[]) assert.doesNotMatch(each, /^done|3 subagents work already/);
	assert.match(String(result.fourth), /3 subagents work already/);
	assert.deepEqual(result.slow, ["done", "done", "done"]);
	assert.equal(result.after, "done");
});

it("holds subagents from before the team to their roles, whoever wakes them", async () => {
	const heard: Record<string, unknown>[] = [];
	const hears = (messages: readonly { readonly role: string; readonly content: unknown }[]) => {
		const text = (messages.at(-1)!.content as { readonly text: string }[]).map((each) => each.text).join("");
		heard.push(JSON.parse(text.slice(text.indexOf("Output:") + 7)) as Record<string, unknown>);
		return says("Read it.");
	};
	const tries = calls("codemode", {
		code: `const mine = tools.gdezan.orchestrate.mode;
		const attempts = {
			write: () => tools.write({ path: ${JSON.stringify(join(SLOW_SPAWN, "never"))}, content: "x" }),
			bash: () => tools.bash({ command: "true" }),
			docs_make: () => tools.pi__docs__tools__make({}),
			docs_switch: () => tools.pi__docs__tools__switch({ thing: "docs", tool: "read", on: false }),
			configure: () => mine.configure({ mode: "solo" }),
			save_preset: () => mine.save_preset({ name: "Never" }),
		};
		const done = {};
		for (const [name, attempt] of Object.entries(attempts)) {
			try { await attempt(); done[name] = "done"; } catch (error) { done[name] = String(error); }
		}
		const given = (await tools.pi__subagents__tools__list({})).agents.find(({ name }) => name === "reviewer-old").tools;
		return { done, given, git: (await mine.read_git({ args: ["--version"] }).catch(String)), log: (await mine.read_git({ args: ["log", "-n1"], folder: ${JSON.stringify(PLUGIN)} })).exitCode };`,
	});
	const made = await script(
		`${MINE} ${OFFERED}
		await spawn({ name: "reviewer-old", task: "Read it.", wait: true });
		const { conversation } = await spawn({ name: "reviewer-other", task: "Read it." });
		while ((await tools.pi__subagents__tools__answer({ name: "reviewer-other" })).text === undefined) await tools.bash({ command: "sleep 0.05" });
		await spawn({ name: "worker-old", task: "Read it.", wait: true });
		const twin = async () => (await tools.pi__subagents__tools__list({ archived: true })).agents.filter(({ name }) => name === "reviewer-twin");
		await spawn({ name: "reviewer-twin", task: "Read it.", wait: true });
		await tools.pi__subagents__tools__stop({ name: "reviewer-twin", archive: true });
		const [first] = await twin();
		await spawn({ name: "reviewer-twin", task: "Read it.", wait: true });
		await tools.pi__subagents__tools__stop({ name: "reviewer-old", archive: true });
		await mine.configure({ mode: "team", models: { lead: model, worker: model, reviewer: model } });
		await tools.pi__subagents__tools__send({ to: "reviewer-old", message: "Look again.", wait: true });
		await tools.pi__subagents__tools__send({ to: "reviewer-twin", message: "Look again.", wait: true });
		const twins = (await twin()).map((each) => [each.conversation === first.conversation, each.tools === null || each.tools.includes("write")]).sort();
		return { conversation, twins, sent: await tools.pi__subagents__tools__send({ to: "worker-old", message: "Wake it.", wait: true }) };`,
		...Array.from({ length: 5 }, () => says("Read it.")),
		tries,
		({ messages }) => hears(messages),
		says("Read it."),
		calls("codemode", {
			code: `const failed = (call) => call.then(() => "done", String);
			await tools.pi__subagents__tools__send({ to: "reviewer-old", message: "And again.", wait: true });
			return { shell: await failed(tools.bash({ command: "true" })) };`,
		}),
		tries,
		({ messages }) => hears(messages),
		({ messages }) => hears(messages),
	);
	assert.deepEqual(
		made.twins,
		[
			[false, false],
			[true, true],
		],
		"the archived one of that name stays as it was",
	);
	const [fromMain, fromSibling, worker] = heard;
	for (const each of [fromMain, fromSibling]) {
		for (const [name, answer] of Object.entries(each!.done as object)) assert.notEqual(answer, "done", name);
		assert.deepEqual([...(each!.given as string[])].sort(), [
			"codemode",
			"gdezan__orchestrate__mode",
			"pi__subagents__tools__answer",
			"pi__subagents__tools__list",
			"pi__subagents__tools__send",
			"read",
			"web_fetch",
			"web_search",
		]);
		assert.equal(each!.log, 0, "git can be read");
	}
	assert.doesNotMatch(String(worker!.shell), /role|only read/);

	// A person can write to one directly, and then nothing took its tools before.
	h.respond([tries, ({ messages }) => hears(messages)]);
	const harness = await h.harness(context);
	const { person, name } = await owner(t, context);
	const id = await harness.submit(
		made.conversation as ReturnType<typeof conversationKey>,
		{ text: "Look again.", requestId: "again", author: { kind: "person", person, name } },
		context,
	);
	await (await harness.durable.submission(id, context))!.wait(context);
	const { configure, save_preset, ...called } = heard[3]!.done as Record<string, string>;
	for (const [name, answer] of Object.entries(called)) assert.match(answer, /You only read/, name);
	for (const answer of [configure, save_preset]) assert.match(answer!, /does not exist/, "the main agent's alone");
	assert.equal(heard[3]!.log, 0);
});

it("keeps what a session chose while each of four roles had a model", async () => {
	const model = (name: string) => ({ provider: "p", model: name, thinking: "high" });
	const roles = { designer: model("designer"), worker: model("worker"), reviewer: model("reviewer") };
	const kind = orchestratePlugin.id("chosen");
	const kept = { scope: "session", checkpointWhen: () => true } as const;
	const Old = defineDoc({ kind, version: 1, ...kept, initial: (): JsonObject => ({ on: false, roles: {} }) });
	const { durable } = await h.harness(context);
	await durable.commit(async (tx) => {
		Object.assign(await tx.doc(Old), { on: true, roles });
	}, context);
	await h.restart(context);
	const { mode, models } = await script(`${MINE} return mine.status({});`);
	assert.deepEqual(
		{ mode, models },
		{ mode: "team", models: { lead: roles.designer, worker: roles.worker, reviewer: roles.reviewer } },
	);
	await script(`${MINE} await mine.configure({ mode: "relay" }); return {};`);
	const New = defineDoc({ kind, version: 2, ...kept, initial: (): JsonObject => ({}) });
	assert.deepEqual(await (await h.harness(context)).durable.snapshot(New, context), {
		mode: "relay",
		models: { lead: roles.designer, worker: roles.worker, reviewer: roles.reviewer },
		before: roles,
	});
});

it("reads git without a way to change anything", async () => {
	const folder = mkdtempSync(join(tmpdir(), "read-git-"));
	try {
		const git = (...args: readonly string[]) =>
			execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: folder });
		git("init", "-q");
		writeFileSync(join(folder, "notes.txt"), "one\n");
		git("add", ".");
		git("commit", "-qm", "First note");
		// Programs that a repository can make git start.
		for (const [key, name] of [
			["filter.f=x.clean", "clean"],
			["filter.f=x.process", "process"],
			["diff.d.textconv", "textconv"],
			["diff.d.command", "external"],
			["core.fsmonitor", "fsmonitor"],
			["gpg.program", "gpg"],
		] as const)
			git("config", key, `touch ${join(folder, name)}; cat`);
		git("config", "filter.f=x.required", "true");
		git("config", "log.showSignature", "true");
		writeFileSync(join(folder, ".git", "info", "attributes"), "notes.txt filter=f=x diff=d\n");
		writeFileSync(join(folder, "notes.txt"), "one\ntwo\n");
		const result = await script(`${MINE}
			const read = (...args) => mine.read_git({ args, folder: ${JSON.stringify(folder)} });
			return {
				log: await read("log", "--format=%s"),
				grep: await read("grep", "-n", "one"),
				diff: await read("diff"),
				status: await read("status", "--short"),
				blame: await read("blame", "-s", "notes.txt"),
				patch: await read("log", "-p", "-n1", "--format=%G?"),
				commit: await failed(read("commit", "-m", "x")),
				external: await failed(read("diff", "--ext-diff")),
				textconv: await failed(read("show", "--textconv")),
				signature: await failed(read("log", "--show-signature")),
				value: await failed(read("grep", "-e", "--", "-Otouch made")),
				config: await failed(read("-c", "alias.x=!touch made", "x")),
				output: await failed(read("log", "--outp=made")),
				pager: await failed(read("grep", "-nOtouch made", "one")),
			};`);
		assert.deepEqual(result.log, { exitCode: 0, output: "First note\n" });
		assert.match(String((result.diff as { output: string }).output), /\+two/);
		assert.deepEqual(result.status, { exitCode: 0, output: " M notes.txt\n" });
		for (const shown of ["blame", "patch"]) assert.equal((result[shown] as { exitCode: number }).exitCode, 0, shown);
		assert.deepEqual(result.grep, { exitCode: 0, output: "notes.txt:1:one\n" });
		for (const refused of ["commit", "config", "output", "pager", "external", "textconv", "signature", "value"])
			assert.match(String(result[refused]), /this tool only reads/, refused);
		assert.deepEqual(readdirSync(folder).sort(), [".git", "notes.txt"]);
	} finally {
		rmSync(folder, { recursive: true });
	}
});

/** What the start screen's menu does for the session its person starts next. */
async function chooseNext(next: Chosen): Promise<void> {
	const person = await owner(t, context);
	const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	await (await t.client(person, context)).root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: OrchestrationKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the thing", ctx))).rows;
		const thing = await ctx.get(OrchestrationKind.contract, { workspace: pi, thing: idOf(OrchestrationKind, row!)! });
		await withTicks(thing, "start")!.setNext(next, ctx);
	}, context);
}

it("has the instructions in a new session's first request, and takes the choice for that session alone", async () => {
	await chooseNext({ mode: "team", models: {} });
	h.respond([says("Hello.")]);
	assert.equal((await h.ask("Hello?", context)).status, "done");
	assert.match(instructed()!, /Team mode is on/, "the first request has them");
	h.respond([says("Again.")]);
	await h.ask("And now?", context);
	assert.match(instructed()!, /Team mode is on/);

	await script(`${MINE} await mine.configure({ mode: "solo" }); return {};`);
	await chooseNext({ mode: "team", models: {} });
	h.respond([says("Fine.")]);
	await h.ask("Still there?", context);
	assert.equal(instructed(), tagged("solo"), "a session under way leaves the next one's choice alone");
});

it("leaves the next session's choice alone once it has answered, also without a choice of its own", async () => {
	h.respond([says("Hello.")]);
	await h.ask("Hello?", context);
	await chooseNext({ mode: "team", models: {} });
	await h.restart(context);
	h.respond([says("Again.")]);
	await h.ask("And now?", context);
	assert.equal(instructed(), tagged("solo"));
});

it("leaves the next session's choice alone after a restart, also when much came before its first answer", async () => {
	const root = async () => (await h.harness(context)).durable.root(context);
	h.respond([
		async () => {
			const conversation = await root();
			for (let written = 0; written < 60; written++)
				await conversation.submit(
					{ type: "write", entry: { kind: Switched.kind, data: { on: false, mode: "solo" } } },
					context,
				);
			return says("Hello.");
		},
	]);
	await h.ask("Hello?", context);
	const { items } = await (await root()).entries({ order: "ascending" }, 60, undefined, context);
	assert.equal(items.length, 60);
	assert.ok(!items.some(({ model }) => model?.some(({ role }) => role === "assistant")), "the answer comes later");

	await chooseNext({ mode: "team", models: {} });
	await h.restart(context);
	h.respond([listens("main", says("Again."))]);
	heard.main = [];
	await h.ask("And now?", context);
	assert.deepEqual(heard.main, [[tagged("solo")]]);
});

/** The orchestration sections that each request of the main agent and of its subagents carried, removals as `null`. */
const heard = { main: [] as (string | null)[][], helpers: [] as (string | null)[][] };
const listens =
	(who: keyof typeof heard, answer: ReturnType<typeof says>): Parameters<TestHarness["respond"]>[0][number] =>
	({ messages }) => {
		heard[who].push(
			messages.flatMap((message) =>
				message.role === "system" && message.sections?.orchestration !== undefined
					? [message.sections.orchestration]
					: [],
			),
		);
		return answer;
	};

/** Asks once and gives the orchestration sections of each request it took. */
async function requests(...steps: ReturnType<typeof says>[]) {
	heard.main = [];
	h.respond([...steps, says("Done.")].map((step) => listens("main", step)));
	assert.equal((await h.ask("Go on.", context)).status, "done");
	return heard.main;
}
/** Prints what each request carried before it compares them, so that a run on older code gives its numbers too. */
function compare(test: TestContext, rows: readonly (readonly [string, (string | null)[][], Mode[][]])[]) {
	for (const [label, got] of rows)
		for (const [index, sections] of got.entries())
			test.diagnostic(
				`${label}, request ${index + 1}: ${sections.length} sections, ${sections.reduce((sum, text) => sum + (text?.length ?? 0), 0)} characters`,
			);
	for (const [label, got, modes] of rows)
		assert.deepEqual(
			got,
			modes.map((each) => each.map(tagged)),
			label,
		);
}

for (const mode of ["solo", "team", "relay"] as const)
	it(`tells a session new in ${mode} its instructions once, also in later turns and after a restart`, async (test) => {
		if (mode !== "solo") await chooseNext({ mode, models: {} });
		const turns = [await requests(), await requests(), await requests()];
		await h.restart(context);
		turns.push(await requests());
		compare(
			test,
			turns.map((got, index) => [`new ${mode}, turn ${index + 1}`, got, [[mode]]]),
		);
	});

it("tells the main agent a new mode as one update, and its subagents nothing", async (test) => {
	const switchTo = (mode: Mode) =>
		calls("codemode", { code: `${MINE} await mine.configure({ mode: "${mode}" }); return {};` });
	const rows: Parameters<typeof compare>[1][number][] = [["solo", await requests(), [["solo"]]]];
	const told: Mode[] = ["solo"];
	for (const mode of ["team", "relay", "solo"] as const) {
		const before = [...told];
		told.push(mode);
		rows.push([`to ${mode}`, await requests(switchTo(mode)), [before, [...told]]]);
		rows.push([`${mode}, again`, await requests(), [[...told]]]);
		await h.restart(context);
		rows.push([`${mode}, resumed`, await requests(), [[...told]]]);
	}
	compare(test, rows);

	for (const mode of ["solo", "team", "relay"] as const) {
		heard.helpers = [];
		// Only Solo may fork, and a fork starts with what the main agent was told.
		const code = `${MINE} ${OFFERED}
			await mine.configure({ mode: "${mode}", models: { lead: model, worker: model, reviewer: model } });
			await spawn({ name: "researcher-${mode}", task: "Read it.", context: "fork", wait: true });
			return {};`;
		h.respond([calls("codemode", { code }), listens("helpers", says("Read it.")), says("Done.")]);
		assert.equal((await h.ask("Go on.", context)).status, "done");
		assert.equal(heard.helpers.length, 1, mode);
		assert.equal(heard.helpers[0]!.at(-1) ?? null, null, `${mode}: a subagent has none in effect`);
	}
});

/** The pixels of a PNG. */
function sizeOf(path: string) {
	const picture = readFileSync(path);
	return { width: picture.readUInt32BE(16), height: picture.readUInt32BE(20) };
}

it("puts directions from outside the project in one widget, and tells a prototyping designer how, also while it works solo", async () => {
	const folder = mkdtempSync(join(tmpdir(), "directions-"));
	const { output } = await script('return tools.bash({ command: "pwd" });');
	const inProject = join(String(output).trim(), "in-the-project.html");
	try {
		writeFileSync(
			join(folder, "tabs.html"),
			"<style>:root { color: red }</style><p>Tabs</p><script>root.id</script>",
		);
		writeFileSync(join(folder, "loads.html"), '<script src="https://example.com/a.js"></script>');
		writeFileSync(inProject, "<p>Drawer</p>");
		const direction = (name: string, file: string) => ({ name, axis: "Layout", wins: "Few", costs: "Space", file });
		const [tabs, drawer] = [
			direction("Tabs", join(folder, "tabs.html")),
			direction("Drawer", join(folder, "tabs.html")),
		];
		const made = await script(`${MINE}
			const make = (directions, more) => mine.make_prototype({ title: "Navigation", directions, ...more });
			const first = await make(${JSON.stringify([tabs, drawer])});
			return {
				first,
				again: await make(${JSON.stringify([tabs, drawer])}, { widget: first.widget, picker: "top" }),
				twice: await failed(make(${JSON.stringify([tabs, { ...tabs, name: "tabs" }])})),
				loads: await failed(make(${JSON.stringify([tabs, direction("Drawer", join(folder, "loads.html"))])})),
				project: await failed(make(${JSON.stringify([tabs, direction("Drawer", inProject)])})),
				inside: await failed(make(${JSON.stringify([tabs, direction("Drawer", "in-the-project.html")])})),
			};`);
		const [first, again] = [made.first, made.again] as { widget: string; version: number; path: string }[];
		assert.deepEqual([first!.version, again!.version, again!.widget], [1, 2, first!.widget]);
		assert.match(readFileSync(first!.path, "utf8"), /"name":"Drawer"/);
		const tried = await script(`${MINE}
			return mine.try_prototype({ path: ${JSON.stringify(first!.path)}, direction: 2, width: 390, height: 844,
				script: "console.log('</script>'); return [innerWidth, document.querySelector('#prototype-chrome').shadowRoot.querySelector('[aria-current]').textContent, document.querySelector('#prototype-root p').textContent];" });`);
		if (tried.screenshot === undefined) assert.match(JSON.stringify(tried), /no Chrome or Chromium/);
		else {
			assert.deepEqual([tried.answer, tried.console], ['[390,"Drawer","Tabs"]', ["</script>"]]);
			const { width, height } = sizeOf(String(tried.screenshot));
			assert.deepEqual([width, height], [390, 844], "the picture is as large as the frame, also a phone's");
			const alone = await script(`${MINE}
				return mine.try_prototype({ path: ${JSON.stringify(first!.path)}, direction: 2, width: 390, height: 844, alone: true,
					script: "return [document.querySelector('#prototype-root').offsetHeight, document.querySelector('#prototype-chrome').offsetHeight, document.querySelector('#prototype-root p').textContent];" });`);
			assert.equal(alone.answer, '[844,0,"Tabs"]', "the direction has the whole frame");
		}
		assert.match(String(made.twice), /a name of its own/);
		assert.match(String(made.loads), /not inline/);
		for (const refused of [made.project, made.inside]) assert.match(String(refused), /is in the project/);
	} finally {
		rmSync(folder, { recursive: true });
		rmSync(inProject);
	}
	const briefs: string[] = [];
	const hears = (text: string) => (context: { messages: readonly unknown[] }) => {
		briefs.push(JSON.stringify(context.messages));
		return says(text);
	};
	const told = await script(
		`${MINE} ${OFFERED}
		await mine.configure({ models: { lead: model } });
		return { prototype: await spawn({ name: "designer-prototyping-navigation", task: "Redesign it.", wait: true }),
			other: await spawn({ name: "designer-navigation", task: "Look at it.", model, wait: true }) };`,
		hears("Made."),
		hears("Looked."),
	);
	assert.deepEqual(told, { prototype: { text: "Made." }, other: { text: "Looked." } });
	const [prototype, other] = briefs;
	assert.match(
		prototype!,
		/Redesign it\..*exactly as many working directions of this one design as your brief asks for/s,
	);
	assert.match(prototype!, /in this session's own folder\*\*, `\/tmp\/prototype-[0-9a-f-]{36}\/`/);
	assert.doesNotMatch(other!, /How to prototype/);
});

it("hands each fresh leg of a relay the best result, also after a worse one, and nothing of the conversation", async () => {
	const briefs: string[] = [];
	const leg = (answer: string) => (context: { messages: readonly unknown[] }) => {
		briefs.push(JSON.stringify(context.messages));
		return says(answer);
	};
	const [start, better, worse] = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
	h.respond([says("Noted.")]);
	await h.ask("CHATTER: my cat is called Biscuit.", context);
	const first = await script(
		`${MINE} ${OFFERED}
		await mine.configure({ mode: "relay", models: { lead: model, worker: model, reviewer: model } });
		const early = await failed(mine.record_leg({ leg: "worker-none", tried: "x", accepted: false, why: "y" }));
		await mine.start_relay({ goal: "Make the cold start fast", commit: "${start}",
			measure: { what: "Median cold start of 5 runs", unit: "ms", better: "lower", start: 200 },
			guesses: ["The font loads twice"], open: ["Why is the first run slower?"] });
		const answer = await spawn({ name: "worker-loading-lazily", task: "Load the editor lazily.", wait: true });
		const record = { leg: "worker-loading-lazily", tried: "Load the editor lazily", accepted: true, why: "Median of 5 runs fell", commit: "${better}", value: 120 };
		const refused = {
			value: await failed(mine.record_leg({ ...record, value: undefined })),
			log: await failed(mine.record_leg({ ...record, why: "line one\\nline two" })),
			secret: await failed(mine.record_leg({ ...record, why: "Ran with token=abcd1234efgh" })),
			settled: await failed(mine.record_leg({ ...record, settled: ["Never said"] })),
		};
		await mine.record_leg({ ...record, settled: ["The font loads twice"],
			facts: [{ fact: "The font loads once", proof: "network trace of the start" }],
			guesses: ["Parsing the theme takes 30 ms"], failed: [{ tried: "Preload the editor", why: "Start rose to 210 ms" }] });
		return { early, answer, refused };`,
		leg("PROBE OUTPUT 0x7f3a: lazily loaded."),
	);
	assert.match(String(first.early), /call start_relay first/);
	const refused = first.refused as Record<string, string>;
	assert.match(refused.value!, /needs its measured `value`/);
	assert.notEqual(refused.log, "done");
	assert.match(refused.secret!, /password, token or key/);
	assert.match(refused.settled!, /no fact, guess, open question or failed try "Never said"/);

	await h.restart(context);
	const second = await script(
		`${MINE}
		await spawn({ name: "worker-caching-modules", task: "Cache the modules.", wait: true });
		await mine.record_leg({ leg: "worker-caching-modules", tried: "Cache modules on disk", accepted: true, why: "Reading the cache cost more than it saved",
			commit: "${worse}", value: 150, open: ["Does the cache help on a slow disk?"] });
		await spawn({ name: "designer-trimming-theme", task: "Trim the theme.", wait: true });
		await spawn({ name: "designer-prototyping-start", task: "Draw it.", wait: true });
		await spawn({ name: "reviewer-caching-1", task: "Review it.", wait: true });
		return mine.read_handoff({});`,
		leg("PROBE OUTPUT 0x9b1c: cached."),
		leg("Trimmed."),
		leg("Drawn."),
		leg("Reviewed."),
	);
	assert.equal(briefs.length, 5);
	assert.match(briefs[0]!, /Best result so far:\*\* 200 ms at commit `a{40}`/);
	assert.match(briefs[1]!, /Previous leg:\*\* worker-loading-lazily/);
	assert.deepEqual(
		briefs.map((brief) => brief.includes(inJson(ARCHITECTURE))),
		[true, true, true, false, false],
		"who builds has the standard with its brief: no prototype and no reviewer",
	);
	for (const without of briefs.slice(3))
		assert.doesNotMatch(without, /Handoff from the legs before|Parsing the theme/);
	const handoff = String(second.handoff);
	const third = briefs[2]!;
	assert.ok(third.includes(inJson(handoff)), "the brief has the handoff whole");
	assert.match(third, /Trim the theme\./);
	const section = (title: string) =>
		handoff.split("\n\n").find((part) => part.startsWith(`**${title}`)) ?? assert.fail(`no ${title}`);
	assert.match(section("Goal"), /Make the cold start fast/);
	assert.match(section("Best result so far"), /120 ms at commit `b{40}` \(worker-loading-lazily/);
	assert.match(section("Previous leg"), /worker-caching-modules: Cache modules on disk\. Result: 150 ms/);
	assert.match(
		section("Results"),
		/200 ms at commit `a{40}`.*120 ms at commit `b{40}`.*150 ms at commit `c{40}`, accepted, but worse/s,
	);
	assert.match(section("Verified facts"), /The font loads once \(proof: network trace/);
	assert.doesNotMatch(section("Verified facts"), /theme/);
	assert.match(section("Guesses"), /Parsing the theme takes 30 ms/);
	assert.match(section("Open questions"), /Why is the first run slower\?.*slow disk/s);
	assert.match(
		section("Failed tries"),
		/Preload the editor: Start rose to 210 ms.*Cache modules on disk: Reading the cache cost more/s,
	);
	assert.doesNotMatch(
		third,
		/CHATTER|Biscuit|PROBE OUTPUT|The font loads twice|Load the editor lazily\.\\n|Cache the modules\./,
	);
});

it("refuses credentials and text of more than one line anywhere in a relay's record", async () => {
	const result = await script(`${MINE}
		const start = (more) => failed(mine.start_relay({ goal: "Go faster", commit: "${"a".repeat(40)}", ...more }));
		const measure = { what: "Time", unit: "ms", better: "lower", start: 9 };
		await start({ measure, open: ["Known?"] });
		const leg = (more) => failed(mine.record_leg({ leg: "worker-a", tried: "It", accepted: false, why: "Slower", ...more }));
		const secrets = ["password=hunter", "DB_PASSWORD: correcthorse", "AWS_SECRET_ACCESS_KEY=abcdef", '{"client_secret": "abcdef"}',
			"Authorization: Basic dXNlcjpwYXNz", "curl with basic dXNlcjpodW50ZXI=", "ran it with --token abcdef", "PASS=hunter", "DB_PASS=correcthorse", "db_pass: correcthorse",
			"curl -u ann:hunter https://example.com", "curl -sSu 'ann:hunter' https://example.com", "curl -uann:hunter https://example.com",
			"curl --user ann:hunter https://example.com", 'curl --user="ann:hunter" https://example.com', "https://user:pass@example.com"];
		const lines = ["one\\ntwo", "one\\rtwo", "one\\u2028two", " "];
		const everywhere = async (text) => [
			await start({ goal: text }), await start({ measure: { ...measure, what: text } }), await start({ measure: { ...measure, unit: text } }),
			await leg({ leg: text }), await leg({ tried: text }), await leg({ why: text }), await leg({ settled: [text] }),
			await leg({ facts: [{ fact: text, proof: "x" }] }), await leg({ facts: [{ fact: "x", proof: text }] }), await leg({ guesses: [text] }),
			await leg({ open: [text] }), await leg({ failed: [{ tried: text, why: "x" }] }), await leg({ failed: [{ tried: "x", why: text }] }),
		];
		return {
			secrets: await Promise.all(secrets.map((why) => leg({ why }))),
			secretEverywhere: await everywhere("password=hunter"),
			lines: (await Promise.all(lines.map(everywhere))).flat(),
			plain: await leg({ why: "Basic authentication took longer, at 900 output tokens: the password field was slow", settled: ["Known?"] }),
			alike: await leg({ why: "12 passed, bypass: none; git push -u origin main, and curl -u without a login failed" }),
		};`);
	for (const answer of [...(result.secrets as string[]), ...(result.secretEverywhere as string[])])
		assert.match(answer, /looks like it has a password, token or key/);
	assert.equal((result.lines as string[]).filter((answer) => answer === "done").length, 0);
	for (const allowed of [result.plain, result.alike]) assert.equal(allowed, "done");
});

it("keeps a relay's record and handoff short, and says so instead of dropping what is not settled", async () => {
	const result = await script(`${MINE}
		const long = (text) => text.padEnd(300, "x");
		const commit = (n) => String(n).padStart(64, "0");
		await mine.start_relay({ goal: long("Goal "), commit: commit(0), open: [long("Open ")],
			measure: { what: long("Time "), unit: "u".repeat(40), better: "lower", start: 1000 } });
		const leg = (n, more) => ({ leg: ("worker-" + n + "-").padEnd(80, "n"), tried: long("Try " + n + " "), accepted: true, why: long("Why " + n + " "), commit: commit(n), value: 500 + n, ...more });
		const large = await failed(mine.record_leg(leg(1, {
			facts: Array.from({ length: 8 }, (_, i) => ({ fact: long("Fact " + i), proof: long("Proof " + i) })),
			failed: Array.from({ length: 8 }, (_, i) => ({ tried: long("Bad " + i), why: long("Because " + i) })) })));
		const unchanged = (await mine.read_handoff({})).handoff.includes("worker-1-");
		let refusedAt = 0, settled = 0, most = 0;
		for (let n = 1; n <= 40; n++) {
			let said = await failed(mine.record_leg(leg(n)));
			if (said !== "done") {
				refusedAt ||= n;
				settled++;
				said = await failed(mine.record_leg(leg(n, { settled: [long("Try " + (settled + 1) + " ")] })));
			}
			if (said !== "done") throw new Error(said);
			most = Math.max(most, (await mine.read_handoff({})).handoff.length);
		}
		return { large, unchanged, refusedAt, most, ...(await mine.read_handoff({})),
			old: await failed(mine.record_leg(leg(38))), corrected: (await mine.record_leg(leg(40, { why: "Said better", settled: [long("Try " + (settled + 1) + " ")] }))).handoff };`);
	assert.match(String(result.large), /characters, and 6000 fit/);
	assert.equal(result.unchanged, false, "a refused leg leaves the record alone");
	assert.ok(Number(result.refusedAt) > 5);
	assert.ok(Number(result.most) <= 11_000, String(result.most));
	const handoff = String(result.handoff);
	assert.match(handoff, /Best result so far:\*\* 501 u{40} at commit `0{63}1`/);
	assert.match(handoff, /Previous leg:\*\* worker-40-/);
	assert.match(handoff, /34 earlier legs left out/);
	assert.match(handoff, /- Open x/);
	assert.match(handoff, /- Try 39 x/);
	assert.match(String(result.old), /only the newest leg can be corrected/);
	assert.match(String(result.corrected), /Why: Said better/);
	assert.doesNotMatch(String(result.corrected), /Why 40 /);
	const { durable } = await h.harness(context);
	const Kept = defineDoc({
		kind: orchestratePlugin.id("relay"),
		version: 1,
		scope: "session",
		initial: (): JsonObject => ({}),
		checkpointWhen: () => true,
	});
	assert.ok(JSON.stringify(await durable.snapshot(Kept, context)).length < 25_000, "what is kept is bounded too");
});
