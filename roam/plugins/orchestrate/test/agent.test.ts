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
import { Switched } from "../entry.ts";
import { ON_INSTRUCTIONS } from "../instructions.ts";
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
const ON = `<orchestration>\n${ON_INSTRUCTIONS}\n</orchestration>`;
/** Text as it stands in a request written as JSON. */
const inJson = (text: string) => JSON.stringify(text).slice(1, -1);
const MINE =
	"const mine = tools.gdezan.orchestrate.mode; const spawn = tools.pi__subagents__tools__spawn; const failed = (call) => call.then(() => 'done', String);";
const OFFERED =
	"const [provider] = await tools.pi__providers__model_provider__models({}); const model = { provider: provider.provider, model: provider.models[0].model, thinking: 'off' };";

it("is off with nothing in its prompt until it is turned on, and keeps the choice and the defaults", async () => {
	const before = await script(`${MINE} const { conditions, ...status } = await mine.status({}); return status;`);
	const same = { worker: null, reader: null, reviewer: null };
	assert.deepEqual(before, { on: false, overrides: same, defaults: same, paused: [], alerts: [], experiment: null });
	assert.equal(instructed(), undefined);

	const made = await script(`${MINE} ${OFFERED}
		const other = { ...model, model: "faux-thinking" };
		const empty = await failed(mine.configure({}));
		const unoffered = await failed(mine.configure({ reviewer: { ...model, model: "none" } }));
		const unofferedWorker = await failed(mine.configure({ worker: { ...model, model: "none" } }));
		const reader = await failed(mine.configure({ reader: { ...model, model: "none" } }));
		const session = await mine.configure({ on: true, worker: other, reader: { thinking: "low" }, reviewer: model });
		const saved = await mine.configure({ worker: model, reviewer: other, for: "default" });
		const reset = await mine.configure({ reset: true });
		return { empty, unoffered, unofferedWorker, reader, session: [session.on, session.overrides, session.defaults], saved: [saved.overrides.worker.model, saved.defaults.worker.model, saved.overrides.reviewer.model, saved.defaults.reviewer.model], reset: [reset.overrides, reset.defaults], model: model.model };`);
	assert.match(String(made.empty), /give `on`, `worker`, `reader`, `reviewer` or `reset`/);
	for (const refused of [made.unoffered, made.unofferedWorker, made.reader])
		assert.match(String(refused), /none is not offered here/);
	const [on, overrides, defaults] = made.session as [boolean, Record<string, { model?: string }>, unknown];
	assert.deepEqual(
		[on, overrides.worker!.model, overrides.reader, overrides.reviewer!.model, defaults],
		[true, "faux-thinking", { thinking: "low" }, made.model, same],
	);
	assert.deepEqual(
		made.saved,
		["faux-thinking", made.model, made.model, "faux-thinking"],
		"a new default leaves the session's own choice",
	);
	const [effective, kept] = made.reset as [unknown, unknown];
	assert.deepEqual(effective, kept);
	assert.equal(instructed(), ON, "they come with the next request");
	assert.match(ON_INSTRUCTIONS, /If you can put the work in a subagent's brief, delegate it/);
	assert.match(ON_INSTRUCTIONS, /Review Round: X of Y/);
	assert.match(ON_INSTRUCTIONS, /Read before:/);
	assert.match(ON_INSTRUCTIONS, /at most 3 for larger work.*at most 5/s);

	await h.restart(context);
	const after = await script(`${MINE}
		const { on, defaults } = await mine.status({});
		await mine.configure({ on: false });
		return { on, worker: defaults.worker.model, reviewer: defaults.reviewer.model };`);
	assert.deepEqual(after, { on: true, worker: made.model, reviewer: "faux-thinking" });
	assert.equal(instructed(), undefined);
});

type Heard = { readonly brief: string; readonly model: string };

it("gives each subagent the access, model and brief that its name calls for", async () => {
	const heard: Heard[] = [];
	const hears: Exclude<Parameters<TestHarness["respond"]>[0][number], { role: string }> = (
		{ messages },
		options,
		_state,
		{ id },
	) => {
		heard.push({
			brief: messages
				.filter(({ role }) => role === "user")
				.map(({ content }) =>
					typeof content === "string"
						? content
						: (content as { text?: string }[]).map(({ text }) => text ?? "").join(""),
				)
				.join("\n")
				.replace(/^<sender [^>]*\/>/, ""),
			model: `${id} ${(options as { reasoning?: string } | undefined)?.reasoning ?? "off"}`,
		});
		return says("Done it.");
	};
	h.respond([says("Noted.")]);
	await h.ask("CHATTER: my cat is called Biscuit.", context);
	const names = [
		"read-notes",
		"researcher-notes",
		"specialist-notes",
		"review-notes",
		"reviewer-notes",
		"build-notes",
		"worker-notes",
		"build-override",
		"read-plain",
		"read-model",
	];
	const result = await script(
		`${MINE} ${OFFERED}
		const thinking = { ...model, model: "faux-thinking" };
		await mine.configure({ on: true, reader: { thinking: "low" }, reviewer: thinking });
		for (const name of ${JSON.stringify(names)}) {
			if (name === "build-override") await mine.configure({ worker: { ...thinking, thinking: "high" } });
			if (name === "read-plain") await mine.configure({ worker: null, reader: null });
			if (name === "read-model") await mine.configure({ reader: thinking });
			await spawn({ name, task: "Do " + name + ".", wait: true, context: "fork", model: { ...model, model: "wrong" }, ...(name === "read-notes" ? { tools: ["bash", "write"] } : {}) });
		}
		const { agents } = await tools.pi__subagents__tools__list({});
		return { agents };`,
		...names.map(() => hears),
	);
	assert.deepEqual(Object.fromEntries(names.map((name, at) => [name, heard[at]!.model])), {
		"read-notes": "faux-1 low",
		"researcher-notes": "faux-1 low",
		"specialist-notes": "faux-1 low",
		"review-notes": "faux-thinking off",
		"reviewer-notes": "faux-thinking off",
		"build-notes": "faux-1 off",
		"worker-notes": "faux-1 off",
		"build-override": "faux-thinking high",
		"read-plain": "faux-1 off",
		"read-model": "faux-thinking off",
	});
	const agents = new Map(
		(result.agents as { name: string; tools: string[] | null }[]).map((each) => [each.name, each]),
	);
	for (const [at, name] of names.entries()) {
		const { tools } = agents.get(name)!;
		const reads = !/^(build|worker)-/.test(name);
		for (const writes of ["bash", "write", "edit"])
			assert.equal(tools?.includes(writes) ?? true, !reads, `${name}: ${writes} in ${tools}`);
		const { brief } = heard[at]!;
		assert.doesNotMatch(brief, /Biscuit/, `${name} starts fresh`);
		assert.match(brief, new RegExp(`Do ${name}\\.`));
		assert.match(brief, /Do this work yourself, without starting subagents/);
		if (!reads) {
			assert.ok(brief.startsWith(`Do ${name}.`), `${name} has no role before its task`);
			assert.doesNotMatch(brief, /You read and report/);
		} else assert.match(brief, /You read and report, and change nothing/, name);
		if (name.startsWith("review")) assert.match(brief, /^Act as the reviewer sub-agent.*Review only\..*VERDICT:/s);
		else {
			assert.doesNotMatch(brief, /Review only/);
			assert.equal(brief.startsWith("Act as the read-only sub-agent"), reads, name);
		}
	}
});

it("gives one that reads only no way to write, lets three work at once, and refuses to poll", async () => {
	const held = Promise.withResolvers<void>();
	const waits = async () => {
		await held.promise;
		return says("Read it.");
	};
	const result = await script(
		`${MINE} ${OFFERED}
		await mine.configure({ on: true });
		const made = {};
		for (const role of ["read", "specialist", "review"])
			made[role] = (await spawn({ name: role + "-notes", task: "Read it." })).tools;
		await tools.pi__subagents__tools__update({ name: "review-notes", tools: null });
		const { agents } = await tools.pi__subagents__tools__list({});
		return {
			made,
			updated: agents.find(({ name }) => name === "review-notes").tools,
			more: await failed(tools.pi__subagents__tools__send({ to: "review-notes", message: "Also the tests." })),
			fourth: await failed(spawn({ name: "build-notes", task: "Write it." })),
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
		await mine.configure({ on: true, reader: { ...model, model: "faux-thinking" } });
		for (const name of ["read-a", "read-b", "read-c", "read-d"])
			await spawn({ name, task: "Read it.", wait: true });
		await mine.configure({ reader: model });
		for (const name of ["read-a", "read-b", "read-c"])
			await tools.pi__subagents__tools__stop({ name, archive: true });
		for (const other of [model, null]) await tools.pi__subagents__tools__update({ name: "read-a", model: other });
		const send = (to) => failed(tools.pi__subagents__tools__send({ to, message: "Read on." }));
		return { sent: [await send("read-a"), await send("read-b"), await send("read-c")], fourth: await send("read-d") };`,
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
		await mine.configure({ on: true });
		const names = ["read-a", "read-b", "read-c"];
		for (const name of names) await spawn({ name, task: "Read it." });
		for (const name of names)
			while ((await tools.pi__subagents__tools__answer({ name })).text === undefined) await tools.bash({ command: "sleep 0.05" });
		return { fourth: await failed(spawn({ name: "read-d", task: "Read it." })) };`,
		...Array.from({ length: 6 }, () => says("Read it.")),
	);
	assert.equal(fourth, "done");
});

it("counts a start that takes long for as long as it takes, and one that failed not at all", async () => {
	const result = await script(
		`${MINE} ${OFFERED}
		await mine.configure({ on: true });
		const missing = [];
		for (const name of ["read-x", "read-y", "read-z"])
			missing.push(await failed(spawn({ name, task: "Read it.", location: { machine: "none", folder: "/" } })));
		const slow = ["a", "b", "c"].map((name) => failed(spawn({ name: "read-" + name + "-slow", task: "Read it.", wait: true })));
		await tools.bash({ command: "sleep 5.5" });
		const fourth = await failed(spawn({ name: "read-d", task: "Read it.", wait: true }));
		return { missing, fourth, slow: await Promise.all(slow), after: await failed(spawn({ name: "read-d", task: "Read it.", wait: true })) };`,
		...Array.from({ length: 4 }, () => says("Read it.")),
	);
	for (const each of result.missing as string[]) assert.doesNotMatch(each, /^done|3 subagents work already/);
	assert.match(String(result.fourth), /3 subagents work already/);
	assert.deepEqual(result.slow, ["done", "done", "done"]);
	assert.equal(result.after, "done");
});

it("holds read-only names from before it was on to reading, whoever wakes them", async () => {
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
			configure: () => mine.configure({ on: false }),
			start_experiment: () => mine.start_experiment({ goal: "Never", commit: "${"a".repeat(40)}" }),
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
		const twin = async () => (await tools.pi__subagents__tools__list({ archived: true })).agents.filter(({ name }) => name === "read-twin");
		await spawn({ name: "read-twin", task: "Read it.", wait: true });
		await tools.pi__subagents__tools__stop({ name: "read-twin", archive: true });
		const [first] = await twin();
		await spawn({ name: "read-twin", task: "Read it.", wait: true });
		await tools.pi__subagents__tools__stop({ name: "reviewer-old", archive: true });
		await mine.configure({ on: true });
		await tools.pi__subagents__tools__send({ to: "reviewer-old", message: "Look again.", wait: true });
		await tools.pi__subagents__tools__send({ to: "read-twin", message: "Look again.", wait: true });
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
	assert.doesNotMatch(String(worker!.shell), /only read/);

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
	const { configure, start_experiment, ...called } = heard[3]!.done as Record<string, string>;
	for (const [name, answer] of Object.entries(called)) assert.match(answer, /You only read/, name);
	for (const answer of [configure, start_experiment])
		assert.match(answer!, /does not exist/, "the main agent's alone");
	assert.equal(heard[3]!.log, 0);
});

const stored = (name: string) => ({ provider: "p", model: name, thinking: "high" });
const reviewer = stored("reviewer");
for (const [version, when, kept] of [
	[1, "each of four roles had a model", { on: true, roles: { designer: stored("designer"), reviewer } }],
	[2, "it had modes", { mode: "relay", models: { lead: stored("lead"), worker: stored("worker"), reviewer } }],
] as const)
	it(`keeps a session on, with its reviewer, from while ${when}`, async () => {
		const kind = orchestratePlugin.id("chosen");
		const doc = { kind, scope: "session", checkpointWhen: () => true } as const;
		const Old = defineDoc({ ...doc, version, initial: (): JsonObject => ({}) });
		const { durable } = await h.harness(context);
		await durable.commit(async (tx) => {
			Object.assign(await tx.doc(Old), structuredClone(kept));
		}, context);
		await h.restart(context);
		const read = await script(`${MINE} const { on, overrides } = await mine.status({}); return { on, overrides };`);
		assert.deepEqual(read, { on: true, overrides: { reader: null, reviewer } });
		assert.equal(instructed(), ON);
		await script(`${MINE} await mine.configure({ on: false }); return {};`);
		const New = defineDoc({ ...doc, version: 3, initial: (): JsonObject => ({}) });
		assert.deepEqual(await (await h.harness(context)).durable.snapshot(New, context), {
			on: false,
			overrides: { reviewer },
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

const CHOSE_ON: Chosen = { on: true, overrides: {} };

it("has the instructions in a new session's first request, and takes the choice for that session alone", async () => {
	await chooseNext(CHOSE_ON);
	h.respond([says("Hello.")]);
	assert.equal((await h.ask("Hello?", context)).status, "done");
	assert.equal(instructed(), ON, "the first request has them");
	h.respond([says("Again.")]);
	await h.ask("And now?", context);
	assert.equal(instructed(), ON);

	await script(`${MINE} await mine.configure({ on: false }); return {};`);
	await chooseNext(CHOSE_ON);
	h.respond([says("Fine.")]);
	await h.ask("Still there?", context);
	assert.equal(instructed(), undefined, "a session under way leaves the next one's choice alone");
});

it("leaves the next session's choice alone once it has answered, also without a choice of its own", async () => {
	h.respond([says("Hello.")]);
	await h.ask("Hello?", context);
	await chooseNext(CHOSE_ON);
	await h.restart(context);
	h.respond([says("Again.")]);
	await h.ask("And now?", context);
	assert.equal(instructed(), undefined);
});

it("leaves the next session's choice alone after a restart, also when much came before its first answer", async () => {
	const root = async () => (await h.harness(context)).durable.root(context);
	h.respond([
		async () => {
			const conversation = await root();
			for (let written = 0; written < 60; written++)
				await conversation.submit({ type: "write", entry: { kind: Switched.kind, data: { on: false } } }, context);
			return says("Hello.");
		},
	]);
	await h.ask("Hello?", context);
	const { items } = await (await root()).entries({ order: "ascending" }, 60, undefined, context);
	assert.equal(items.length, 60);
	assert.ok(!items.some(({ model }) => model?.some(({ role }) => role === "assistant")), "the answer comes later");

	await chooseNext(CHOSE_ON);
	await h.restart(context);
	h.respond([listens("main", says("Again."))]);
	heard.main = [];
	await h.ask("And now?", context);
	assert.deepEqual(heard.main, [[]]);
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

for (const on of [false, true])
	it(`tells a session new ${on ? "on its instructions once" : "off nothing"}, also in later turns and after a restart`, async () => {
		if (on) await chooseNext(CHOSE_ON);
		const turns = [await requests(), await requests(), await requests()];
		await h.restart(context);
		turns.push(await requests());
		for (const [index, got] of turns.entries()) assert.deepEqual(got, [on ? [ON] : []], `turn ${index + 1}`);
	});

it("tells the main agent a switch as one update, and its subagents nothing", async () => {
	const switchTo = (on: boolean) =>
		calls("codemode", { code: `${MINE} await mine.configure({ on: ${on} }); return {};` });
	assert.deepEqual(await requests(), [[]]);
	assert.deepEqual(await requests(switchTo(true)), [[], [ON]]);
	assert.deepEqual(await requests(), [[ON]], "not again");
	await h.restart(context);
	assert.deepEqual(await requests(), [[ON]], "not again after a restart");
	assert.deepEqual(await requests(switchTo(false)), [[ON], [ON, null]]);
	await h.restart(context);
	assert.deepEqual(await requests(), [[ON, null]]);

	for (const on of [false, true]) {
		heard.helpers = [];
		const code = `${MINE}
			await mine.configure({ on: ${on} });
			await spawn({ name: "read-${on ? "on" : "off"}", task: "Read it.", context: "fork", wait: true });
			return {};`;
		h.respond([calls("codemode", { code }), listens("helpers", says("Read it.")), says("Done.")]);
		assert.equal((await h.ask("Go on.", context)).status, "done");
		assert.equal(heard.helpers.length, 1, String(on));
		assert.equal(heard.helpers[0]!.at(-1) ?? null, null, `${on}: a subagent has none in effect`);
	}
});

/** The pixels of a PNG. */
function sizeOf(path: string) {
	const picture = readFileSync(path);
	return { width: picture.readUInt32BE(16), height: picture.readUInt32BE(20) };
}

it("puts directions from outside the project in one widget, also while orchestration is off", async () => {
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
});

it("hands each builder the experiment's best result, also after a worse one, until the experiment ends", async () => {
	const briefs: string[] = [];
	const hears = (answer: string) => (context: { messages: readonly unknown[] }) => {
		briefs.push(JSON.stringify(context.messages));
		return says(answer);
	};
	const [start, better, worse] = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
	h.respond([says("Noted.")]);
	await h.ask("CHATTER: my cat is called Biscuit.", context);
	const first = await script(
		`${MINE}
		await mine.configure({ on: true });
		const none = await mine.end_experiment({});
		const early = await failed(mine.record_attempt({ attempt: "build-none", tried: "x", accepted: false, why: "y" }));
		await mine.start_experiment({ goal: "Make the cold start fast", commit: "${start}",
			measure: { what: "Median cold start of 5 runs", unit: "ms", better: "lower", start: 200 },
			guesses: ["The font loads twice"], open: ["Why is the first run slower?"] });
		await spawn({ name: "load-lazily", task: "Load the editor lazily.", wait: true });
		const record = { attempt: "load-lazily", tried: "Load the editor lazily", accepted: true, why: "Median of 5 runs fell", commit: "${better}", value: 120 };
		const refused = {
			value: await failed(mine.record_attempt({ ...record, value: undefined })),
			log: await failed(mine.record_attempt({ ...record, why: "line one\\nline two" })),
			secret: await failed(mine.record_attempt({ ...record, why: "Ran with token=abcd1234efgh" })),
			settled: await failed(mine.record_attempt({ ...record, settled: ["Never said"] })),
		};
		await mine.record_attempt({ ...record, settled: ["The font loads twice"],
			facts: [{ fact: "The font loads once", proof: "network trace of the start" }],
			guesses: ["Parsing the theme takes 30 ms"], failed: [{ tried: "Preload the editor", why: "Start rose to 210 ms" }] });
		return { none, early, refused, goal: (await mine.status({})).experiment };`,
		hears("PROBE OUTPUT 0x7f3a: lazily loaded."),
	);
	assert.deepEqual(first.none, { ended: false });
	assert.match(String(first.early), /call start_experiment first/);
	const refused = first.refused as Record<string, string>;
	assert.match(refused.value!, /needs its measured `value`/);
	assert.notEqual(refused.log, "done");
	assert.match(refused.secret!, /password, token or key/);
	assert.match(refused.settled!, /no fact, guess, open question or failed try "Never said"/);
	assert.equal(first.goal, "Make the cold start fast");

	await h.restart(context);
	const second = await script(
		`${MINE}
		await spawn({ name: "cache-modules", task: "Cache the modules.", wait: true });
		await mine.record_attempt({ attempt: "cache-modules", tried: "Cache modules on disk", accepted: true, why: "Reading the cache cost more than it saved",
			commit: "${worse}", value: 150, open: ["Does the cache help on a slow disk?"] });
		await spawn({ name: "trim-theme", task: "Trim the theme.", wait: true });
		await spawn({ name: "read-theme", task: "Read the theme.", wait: true });
		await spawn({ name: "review-caching", task: "Review it.", wait: true });
		const { handoff } = await mine.read_experiment({});
		const ended = await mine.end_experiment({});
		await spawn({ name: "rename-settings", task: "Rename the settings.", wait: true });
		return { handoff, ended, after: await mine.read_experiment({}), goal: (await mine.status({})).experiment };`,
		hears("PROBE OUTPUT 0x9b1c: cached."),
		hears("Trimmed."),
		hears("Read."),
		hears("Reviewed."),
		hears("Renamed."),
	);
	assert.equal(briefs.length, 6);
	assert.match(briefs[0]!, /Best result so far:\*\* 200 ms at commit `a{40}`/);
	assert.match(briefs[1]!, /Previous attempt:\*\* load-lazily/);
	for (const without of briefs.slice(3))
		assert.doesNotMatch(without, /Handoff from earlier attempts|Parsing the theme/);
	const handoff = String(second.handoff);
	const third = briefs[2]!;
	assert.ok(third.includes(inJson(handoff)), "the brief has the handoff whole");
	assert.match(third, /Trim the theme\./);
	const section = (title: string) =>
		handoff.split("\n\n").find((part) => part.startsWith(`**${title}`)) ?? assert.fail(`no ${title}`);
	assert.match(section("Goal"), /Make the cold start fast/);
	assert.match(section("Best result so far"), /120 ms at commit `b{40}` \(load-lazily/);
	assert.match(section("Previous attempt"), /cache-modules: Cache modules on disk\. Result: 150 ms/);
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
	const ended = second.ended as { ended: boolean; goal: string; best: string; attempts: number };
	assert.deepEqual([ended.ended, ended.goal, ended.attempts], [true, "Make the cold start fast", 2]);
	assert.match(ended.best, /^120 ms at commit `b{40}`/);
	assert.deepEqual([second.after, second.goal], [{}, null]);
});

it("refuses credentials and text of more than one line anywhere in an experiment's record", async () => {
	const result = await script(`${MINE}
		const start = (more) => failed(mine.start_experiment({ goal: "Go faster", commit: "${"a".repeat(40)}", ...more }));
		const measure = { what: "Time", unit: "ms", better: "lower", start: 9 };
		await start({ measure, open: ["Known?"] });
		const attempt = (more) => failed(mine.record_attempt({ attempt: "build-a", tried: "It", accepted: false, why: "Slower", ...more }));
		const secrets = ["password=hunter", "DB_PASSWORD: correcthorse", "AWS_SECRET_ACCESS_KEY=abcdef", '{"client_secret": "abcdef"}',
			"Authorization: Basic dXNlcjpwYXNz", "curl with basic dXNlcjpodW50ZXI=", "ran it with --token abcdef", "PASS=hunter", "DB_PASS=correcthorse", "db_pass: correcthorse",
			"curl -u ann:hunter https://example.com", "curl -sSu 'ann:hunter' https://example.com", "curl -uann:hunter https://example.com",
			"curl --user ann:hunter https://example.com", 'curl --user="ann:hunter" https://example.com', "https://user:pass@example.com"];
		const lines = ["one\\ntwo", "one\\rtwo", "one\\u2028two", " "];
		const everywhere = async (text) => [
			await start({ goal: text }), await start({ measure: { ...measure, what: text } }), await start({ measure: { ...measure, unit: text } }),
			await attempt({ attempt: text }), await attempt({ tried: text }), await attempt({ why: text }), await attempt({ settled: [text] }),
			await attempt({ facts: [{ fact: text, proof: "x" }] }), await attempt({ facts: [{ fact: "x", proof: text }] }), await attempt({ guesses: [text] }),
			await attempt({ open: [text] }), await attempt({ failed: [{ tried: text, why: "x" }] }), await attempt({ failed: [{ tried: "x", why: text }] }),
		];
		return {
			secrets: await Promise.all(secrets.map((why) => attempt({ why }))),
			secretEverywhere: await everywhere("password=hunter"),
			lines: (await Promise.all(lines.map(everywhere))).flat(),
			plain: await attempt({ why: "Basic authentication took longer, at 900 output tokens: the password field was slow", settled: ["Known?"] }),
			alike: await attempt({ why: "12 passed, bypass: none; git push -u origin main, and curl -u without a login failed" }),
		};`);
	for (const answer of [...(result.secrets as string[]), ...(result.secretEverywhere as string[])])
		assert.match(answer, /looks like it has a password, token or key/);
	assert.equal((result.lines as string[]).filter((answer) => answer === "done").length, 0);
	for (const allowed of [result.plain, result.alike]) assert.equal(allowed, "done");
});

it("keeps an experiment's record and handoff short, and says so instead of dropping what is not settled", async () => {
	const result = await script(`${MINE}
		const long = (text) => text.padEnd(300, "x");
		const commit = (n) => String(n).padStart(64, "0");
		await mine.start_experiment({ goal: long("Goal "), commit: commit(0), open: [long("Open ")],
			measure: { what: long("Time "), unit: "u".repeat(40), better: "lower", start: 1000 } });
		const attempt = (n, more) => ({ attempt: ("build-" + n + "-").padEnd(80, "n"), tried: long("Try " + n + " "), accepted: true, why: long("Why " + n + " "), commit: commit(n), value: 500 + n, ...more });
		const large = await failed(mine.record_attempt(attempt(1, {
			facts: Array.from({ length: 8 }, (_, i) => ({ fact: long("Fact " + i), proof: long("Proof " + i) })),
			failed: Array.from({ length: 8 }, (_, i) => ({ tried: long("Bad " + i), why: long("Because " + i) })) })));
		const unchanged = (await mine.read_experiment({})).handoff.includes("build-1-");
		let refusedAt = 0, settled = 0, most = 0;
		for (let n = 1; n <= 40; n++) {
			let said = await failed(mine.record_attempt(attempt(n)));
			if (said !== "done") {
				refusedAt ||= n;
				settled++;
				said = await failed(mine.record_attempt(attempt(n, { settled: [long("Try " + (settled + 1) + " ")] })));
			}
			if (said !== "done") throw new Error(said);
			most = Math.max(most, (await mine.read_experiment({})).handoff.length);
		}
		return { large, unchanged, refusedAt, most, ...(await mine.read_experiment({})),
			old: await failed(mine.record_attempt(attempt(38))), corrected: (await mine.record_attempt(attempt(40, { why: "Said better", settled: [long("Try " + (settled + 1) + " ")] }))).handoff };`);
	assert.match(String(result.large), /characters, and 6000 fit/);
	assert.equal(result.unchanged, false, "a refused attempt leaves the record alone");
	assert.ok(Number(result.refusedAt) > 5);
	assert.ok(Number(result.most) <= 11_000, String(result.most));
	const handoff = String(result.handoff);
	assert.match(handoff, /Best result so far:\*\* 501 u{40} at commit `0{63}1`/);
	assert.match(handoff, /Previous attempt:\*\* build-40-/);
	assert.match(handoff, /34 earlier attempts left out/);
	assert.match(handoff, /- Open x/);
	assert.match(handoff, /- Try 39 x/);
	assert.match(String(result.old), /only the newest attempt can be corrected/);
	assert.match(String(result.corrected), /Why: Said better/);
	assert.doesNotMatch(String(result.corrected), /Why 40 /);
	const { durable } = await h.harness(context);
	const Kept = defineDoc({
		kind: orchestratePlugin.id("relay"),
		version: 2,
		scope: "session",
		initial: (): JsonObject => ({}),
		migrate: (old) => old as JsonObject,
		checkpointWhen: () => true,
	});
	assert.ok(JSON.stringify(await durable.snapshot(Kept, context)).length < 25_000, "what is kept is bounded too");
});
