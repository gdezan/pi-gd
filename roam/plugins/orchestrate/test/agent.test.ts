// What orchestration changes for the session's agent, called as the agent does: its prompt, its rules, its tools.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, it } from "node:test";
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
import { type Chosen, OrchestrationKind } from "../contract.ts";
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
const instructed = () => h.sections().has("orchestration");
const MINE =
	"const mine = tools.gdezan.orchestrate.mode; const spawn = tools.pi__subagents__tools__spawn; const failed = (call) => call.then(() => 'done', String);";
const OFFERED =
	"const [provider] = await tools.pi__providers__model_provider__models({}); const model = { provider: provider.provider, model: provider.models[0].model, thinking: 'off' };";

it("delegates by role in a team, and leaves the agent alone while it works solo", async () => {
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
	assert.equal(instructed(), false);

	const refused = await script(`${MINE}
		await mine.configure({ mode: "team" });
		return { unnamed: await failed(spawn({ name: "csv-writer", task: "Write it." })), missing: await failed(spawn({ name: "worker-csv-writer", task: "Write it." })) };`);
	assert.match(String(refused.unnamed), /begin the subagent's name with its role/);
	assert.match(String(refused.missing), /deepseek-v4\.1-flash/);
	assert.match(h.sections().get("orchestration")!, /Team mode is on/, "they come with the next request");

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
	assert.match(h.sections().get("orchestration")!, /Relay mode is on/);
	await script(`${MINE} await mine.configure({ mode: "solo" }); return {};`);
	assert.equal(instructed(), false);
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
	assert.equal(instructed(), true, "the first request has them");
	h.respond([says("Again.")]);
	await h.ask("And now?", context);
	assert.equal(instructed(), true);

	await script(`${MINE} await mine.configure({ mode: "solo" }); return {};`);
	await chooseNext({ mode: "team", models: {} });
	h.respond([says("Fine.")]);
	await h.ask("Still there?", context);
	assert.equal(instructed(), false, "a session under way leaves the next one's choice alone");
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
