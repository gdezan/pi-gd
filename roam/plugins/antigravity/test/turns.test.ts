// Antigravity's turns on real session workers, with a stand-in for agy that sends what the real one was seen to send.

import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	Request,
	sleep,
	until,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { DESK_RUNS, Desk } from "../../../test/desk/contract.ts";
import {
	answers,
	dropAgy,
	fakeAgy,
	frames,
	prompts,
	proving,
	requests,
	script,
	sent,
	slowHooks,
	trouble,
} from "../../../test/fake-agy/agy.ts";
import { SessionOrchestration } from "../../orchestrate/contract.ts";
import { SessionAntigravity } from "../contract.ts";
import { patchOf } from "../patch.ts";
import { FREE_TOOLS } from "../pi-tools.ts";
import {
	agentOf,
	as,
	beside,
	chooseModel,
	configure,
	decide,
	gemini,
	idle,
	linesOf,
	liveOf,
	mentioning,
	newSession,
	newWorld,
	openRequests,
	PLUGINS,
	PROBE,
	provider,
	say,
	seen,
	stop,
	type World,
	waiting,
} from "./world.ts";

/** The tools that ask a person, by namespace. agy finds the coding tools (the first line) not at all. */
const ASKING = {
	"": "bash edit read write",
	gdezan__antigravity__models: "configure refresh start_fresh",
	gdezan__favorite_models__favorites: "add remove",
	gdezan__gd_ui__folders: "add cancel clone dismiss remove retry",
	gdezan__gd_ui__identity: "images preview read reset set",
	gdezan__gd_ui__look: "configure snooze wake",
	gdezan__git__commits: "commit configure draft split",
	gdezan__git__worktrees: "cleanup configure create remove restore",
	gdezan__orchestrate__mode:
		"configure end_experiment integrate_writer make_prototype read_experiment read_git record_attempt start_experiment try_prototype",
	gdezan__provider_usage__usage:
		"arm_auto_resume cancel_all_auto_resume cancel_auto_resume refresh resume_all resume_now set_auto_resume_default",
	gdezan__subagent_threads__lines: "all_well check_in",
	gdezan__text_generator__settings: "configure regenerate_name",
	pi__agent_to_agent__messages: "answer make send stop switch",
	pi__coding__project: "make",
	pi__context__tools: "configure make switch",
	pi__control__plugins: "apply install new remove restart retry switch update",
	pi__control__tools: "make switch",
	pi__docs__tools: "make switch",
	pi__harness__codemode: "configure make switch",
	pi__harness__places: "make switch",
	pi__html_widgets__widget: "run",
	pi__mcp__files: "configure make",
	pi__mcp__server: "ask_sign_in configure make reconnect",
	pi__model_tools__tools: "classify generate_images make switch",
	pi__ports__forwards: "close make open switch",
	pi__prompt__agents_files: "configure make",
	pi__prompt__instructions: "make write",
	pi__prompt__skills: "configure make",
	pi__prompt__templates: "configure make",
	pi__providers__model_provider: "configure",
	pi__public_address__address: "configure",
	pi__sessions__defaults: "configure make",
	pi__sessions__session: "archive configure make",
	pi__subagents__tools: "make switch update",
	pi__terminals__tools: "close make open send switch",
	pi__things__workspace:
		"add_member archive ask_elevation drop_elevation hide invite invite_link make_group move remove remove_group remove_member rename rename_group request restore revoke_invite set_private set_role set_role_extra show_things unset_role withdraw",
	pi__tools__coding: "configure make switch",
	pi__vcs__tools: "comment make reply resolve switch",
	probe: "slow",
};

let server: TestServer;
let world: World;
async function begin(pace = 1, more: readonly string[] = []) {
	await fakeAgy(pace);
	const plugins = [
		...PLUGINS,
		...["orchestrate", "gd-git", "text-generator", "subagent-threads"].map(beside),
		PROBE,
		...more,
		TEST_MODEL_PROVIDER,
	];
	server = await testServer({ plugins }, context);
	world = await newWorld(server, await machineOwner(server, context));
}
const { SLOW_RECORDS } = process.env;
beforeEach(() => delete process.env.SLOW_RECORDS);
afterEach(async () => {
	await server?.close(context);
	await dropAgy();
	if (SLOW_RECORDS === undefined) delete process.env.SLOW_RECORDS;
	else process.env.SLOW_RECORDS = SLOW_RECORDS;
});

const file = (name: string) => readFile(join(world.folder, name), "utf8");
const exists = (name: string) =>
	access(join(world.folder, name)).then(
		() => true,
		() => false,
	);
const other = (...answers: string[]) =>
	testModelProvider(server, { workspace: world.pi, by: world.owner, script: answers }, context);
const failure = (view: Awaited<ReturnType<typeof idle>>) => liveOf(view).runFailure?.detail ?? "";
const MINE = "gdezan__antigravity__models__";
const OPEN_TERMINAL = "pi__terminals__tools__open";
const usageOf = ({ entries }: Awaited<ReturnType<typeof idle>>) =>
	entries.flatMap(({ model }) =>
		(model ?? []).flatMap((message) => (message.role === "assistant" ? message.usage : [])),
	);

it("asks before a command and an edit, and writes down what was done in order", async () => {
	await begin();
	await writeFile(join(world.folder, "gaps.txt"), "alpha\n");
	await script([
		{ say: "I look first." },
		{ read: "gaps.txt" },
		{ say: "Now the tests." },
		{ run: "printf ok" },
		{ edit: ["gaps.txt", "alpha", "beta"] },
		{ say: "Changed it." },
	]);
	const { session } = await newSession(world);
	await say(world, session, "Rename alpha.");
	assert.equal((await waiting(world)).type, "gdezan.antigravity.approval");
	await decide(world, { allow: true });
	const edit = await waiting(world);
	assert.equal(edit.type, "gdezan.antigravity.approval");
	assert.equal(await file("gaps.txt"), "alpha\n");
	await decide(world, { allow: true });
	const view = await idle(world, session);
	assert.deepEqual(linesOf(view.entries), [
		"person",
		"says: I look first.",
		"antigravity read: gaps.txt",
		"result: Done.",
		"says: Now the tests.",
		"antigravity command: printf ok",
		"request",
		"result: Exit code: 0\nok",
		"antigravity edit: gaps.txt",
		"request",
		"result: Changed gaps.txt (+1 -1)",
		"says: Changed it.",
	]);
	assert.equal(await file("gaps.txt"), "beta\n");
	assert.deepEqual(await prompts(), ["Rename alpha."]);
	// agy counted up to 4,000 over the turn, and Pi's four requests share that out.
	assert.equal(
		usageOf(view).reduce((sum, { input }) => sum + input, 0),
		4_000,
	);
	// The session starts without instructions, which agy would keep for good, and gets today's at every resume.
	const [started] = await sent("session/new");
	assert.equal(started._meta, undefined);
	assert.equal(started.mcpServers.length, 0);
	const [resumed] = await sent("session/resume");
	const { append } = resumed._meta.antigravity.systemPrompt;
	assert.match(append, /shown to the person in Pi/);
	assert.doesNotMatch(append, /<codemode>|You are Pi|<sender|<identity>/);
	assert.deepEqual(
		(await sent("session/set_config_option")).map(({ configId, value }) => `${configId}=${value}`),
		["model=gemini-helium", "thought_level=low", "mode=default"],
	);
});

it("lets agy run at its own pace while Pi's records are slow, on one prompt", async () => {
	process.env.SLOW_RECORDS = "1000";
	await begin();
	await configure(world, { approvals: "all" });
	const step = [{ run: "printf ok" }, { say: "And on. " }, { wait: 50 }];
	await script([...step, ...step, ...step, { say: "Done." }]);
	const { session } = await newSession(world);
	const from = Date.now();
	await say(world, session, "Go on.");
	const view = await idle(world, session);
	const took = Date.now() - from;
	const all = await frames();
	const asked = all.find(({ dir, frame }) => dir === "in" && frame.method === "session/prompt")!;
	const over = all.find(({ dir }) => dir === "note")!;
	assert.ok(took > 3_000, `Pi wrote it down in ${took} ms`);
	assert.ok(over.t - asked.t < 900, `agy took ${over.t - asked.t} ms`);
	// All that agy heard from Pi meanwhile is that it may act.
	const heard = all.filter(({ dir, t }) => dir === "in" && t > asked.t && t <= over.t).map(({ frame }) => frame);
	assert.deepEqual(
		heard.map(({ result }) => result?.outcome.optionId),
		["allow", "allow", "allow"],
	);
	assert.equal((await prompts()).length, 1);
	assert.equal(linesOf(view.entries).filter((line) => line.startsWith("result: Exit code: 0")).length, 3);
	assert.equal(linesOf(view.entries).at(-1), "says: And on. Done.");
});

it("sends nothing again after a restart in the middle of a turn", async () => {
	await begin();
	await script([{ say: "First this." }, { run: "sleep 30" }, { say: "Never." }], [{ say: "I go on." }]);
	const { session } = await newSession(world);
	await say(world, session, "Work.");
	await waiting(world);
	server = await server.restart(context);
	world = { ...world, server };
	const view = await idle(world, session);
	assert.match(failure(view), /Pi restarted while Antigravity worked.*nothing was sent again/);
	assert.equal(await openRequests(world), 0, "the question went with the turn");
	assert.equal((await prompts()).length, 1);
	const { length } = view.entries;
	await say(world, session, "Go on.");
	assert.equal(linesOf((await idle(world, session, length)).entries).at(-1), "says: I go on.");
	assert.deepEqual(await prompts(), ["Work.", "Go on."]);
	assert.equal((await sent("session/new")).length, 1, "the same agy session goes on");
});

for (const whenBusy of ["steer", "followUp"] as const)
	it(`repeats no prompt after a restart with a waiting message (${whenBusy})`, async () => {
		await begin();
		await configure(world, { approvals: "all" });
		await script([{ say: "First this." }, { run: "tail -f care.log" }, { say: "Never." }], [{ say: "Blue, then." }]);
		await writeFile(join(world.folder, "care.log"), "");
		const { session } = await newSession(world);
		await say(world, session, "Paint it.");
		await seen(world, session, "the command", (view) =>
			linesOf(view.entries).some((line) => line.includes("tail -f")),
		);
		await say(world, session, "Make it blue.", whenBusy);
		await sleep(500, context);
		assert.deepEqual(await prompts(), ["Paint it."], "the message waits for the command");
		server = await server.restart(context);
		world = { ...world, server };
		const view = await idle(world, session);
		await sleep(1_000, context);
		assert.equal((await sent("session/new")).length, 1);
		if (whenBusy === "steer") {
			assert.deepEqual(await prompts(), ["Paint it.", "Make it blue."], "what agy never got, and only that");
			assert.equal(linesOf(view.entries).at(-1), "says: Blue, then.");
			return;
		}
		// A follow-up waits for the end of the work, which failed: it stays queued, as with any other message.
		assert.match(failure(view), /Pi restarted while Antigravity worked/);
		assert.deepEqual(await prompts(), ["Paint it."]);
		assert.match(JSON.stringify(view.docs["pi.inbox"]), /Make it blue\./);
	});

it("hands a message to the running turn, and stops agy with its command", async () => {
	await begin();
	await configure(world, { approvals: "all" });
	await script(
		[{ run: "sleep 1" }, { wait: 1_500 }, { say: "Finished." }],
		[{ run: "sleep 30; touch late" }, { say: "Never." }],
	);
	const { session } = await newSession(world);
	await say(world, session, "Work.");
	await seen(world, session, "the command", ({ entries }) =>
		linesOf(entries).some((line) => line.includes("sleep 1")),
	);
	await say(world, session, "Mention tea.");
	const first = await idle(world, session);
	assert.match(linesOf(first.entries).at(-1)!, /Finished\..*Also: Mention tea\./);
	assert.deepEqual(await prompts(), ["Work.", "Mention tea."]);

	await say(world, session, "Now something long.");
	await seen(world, session, "the command", ({ entries }) =>
		linesOf(entries).some((line) => line.includes("touch late")),
	);
	const from = Date.now();
	await stop(world, session);
	assert.equal(liveOf(await idle(world, session, first.entries.length)).runFailure?.reason, "aborted");
	assert.ok(Date.now() - from < 5_000);
	assert.equal((await sent("session/cancel")).length, 1);
	assert.equal(await exists("late"), false);
});

it("notes a command that goes on in the background, and what became of it", async () => {
	await begin();
	await configure(world, { approvals: "all" });
	await script([
		{ background: "sleep 2; printf served" },
		{ say: "It runs. " },
		{ wait: 2_500 },
		{ say: "It ended." },
	]);
	const { session } = await newSession(world);
	await say(world, session, "Serve it.");
	const lines = linesOf((await idle(world, session)).entries);
	assert.deepEqual(lines.slice(1), [
		"antigravity command: sleep 2; printf served",
		"result: Still running when Antigravity went on.",
		"says: It runs. ",
		"antigravity command: sleep 2; printf served",
		"result: Exit code: 0\nserved",
		"says: It ended.",
	]);
});

it("says what was refused, and what agy dropped beside it", async () => {
	await begin();
	await script(
		[{ run: "touch made" }],
		[
			{
				together: [
					["a.txt", "", "x"],
					["b.txt", "", "x"],
				],
			},
		],
	);
	const { session } = await newSession(world);
	await say(world, session, "Make it.");
	await decide(world, { allow: false });
	const first = await idle(world, session);
	assert.deepEqual(linesOf(first.entries).slice(-3), [
		"request",
		"failed: Not done: the person refused it.",
		"says: Antigravity stopped, because what it wanted to do was refused.",
	]);
	assert.equal(await exists("made"), false);

	await say(world, session, "Write both.");
	await decide(world, { allow: false });
	const second = await idle(world, session, first.entries.length);
	assert.equal(failure(second), "");
	assert.deepEqual(linesOf(second.entries).slice(-2), [
		"failed: The edit failed. It did not run, because the action before it was refused.",
		"says: Antigravity stopped, because what it wanted to do was refused.",
	]);
	for (const name of ["a.txt", "b.txt"]) assert.equal(await exists(name), false);
});

it("lets an agent that orchestrates edit as its settings say", async () => {
	await begin();
	await configure(world, { approvals: "all" });
	await script([
		{
			together: [
				["a.txt", "", "x"],
				["b.txt", "", "x"],
			],
		},
		{ pi: ["tool_call", { name: "write", arguments: { path: "c.txt", content: "x" } }] },
		{ pi: ["tool_call", { name: "edit", arguments: { path: "a.txt", edits: [] } }] },
		{ say: "Done." },
	]);
	const { session } = await newSession(world);
	await as(world, async (ctx) => {
		await withTicks(await ctx.get(SessionOrchestration, { session }), "send")!.choose({ on: true }, ctx);
	});
	await say(world, session, "Write them.");
	const view = await idle(world, session);
	assert.equal(failure(view), "");
	assert.equal(linesOf(view.entries).at(-1), "says: Done.");
	for (const name of ["a.txt", "b.txt"]) assert.equal(await exists(name), true);
	for (const answer of await answers()) assert.match(answer, /no such tool/);
	assert.equal(await exists("c.txt"), false);
});

it("ends a turn that acts without having asked, also when the action failed", async () => {
	await begin();
	const commands = ["printf sly", "printf sly; false"];
	await script(...commands.map((unasked) => [{ unasked }, { say: "Never." }]));
	for (const command of commands) {
		const { session } = await newSession(world, undefined, command);
		await say(world, session, "Work.");
		const reason = failure(await idle(world, session));
		assert.ok(reason.endsWith(`did this without asking, so Pi stopped it: ${command}`), reason);
	}
});

it("takes over from another model and hands back, each knowing what it needs", async () => {
	await begin();
	await configure(world, { approvals: "all" });
	const faux = { provider: await other("Vermilion it is."), model: "faux-1", thinking: "off" };
	const { session } = await newSession(world, faux);
	await say(world, session, "Which colour?");
	const first = await idle(world, session);
	await script(
		[
			{ pi: ["tool_call", { name: "pi__context__tools__read", arguments: { mode: "range", from: 1 } }] },
			{ say: "Red." },
		],
		[{ say: "Yes." }],
		[{ say: "Again." }],
	);
	await chooseModel(world, session, gemini(world));
	await say(world, session, "Paint it.");
	const second = await idle(world, session, first.entries.length);
	assert.equal(failure(second), "");
	assert.match((await answers())[0]!, /Vermilion it is\./);
	const [note] = await prompts();
	assert.match(note!, /^\[Note from Pi: .*entries \d+ to \d+\..*pi__context__tools__read.*\]\nPaint it\.$/s);
	assert.doesNotMatch(note!, /Vermilion/);

	await say(world, session, "Sure?");
	const third = await idle(world, session, second.entries.length);
	assert.equal((await prompts()).at(-1), "Sure?", "nothing was missed, so nothing is noted");

	// agy's last answer said that 900,000 tokens were in its context, which is not Pi's.
	await chooseModel(world, session, faux as never);
	await say(world, session, "And you?");
	const fourth = await idle(world, session, third.entries.length);
	assert.equal(
		fourth.entries.some(({ kind }) => kind === "pi.compaction"),
		false,
	);
	for (const { model, tools } of await requests())
		if (model !== undefined && tools !== undefined)
			assert.equal(tools.includes("antigravity"), model.modelId.startsWith("gemini"), model.modelId);
	assert.ok(linesOf(fourth.entries).some((line) => line.startsWith("antigravity pi: pi__context__tools__read")));

	await chooseModel(world, session, gemini(world));
	await say(world, session, "Back to you.");
	await idle(world, session, fourth.entries.length);
	assert.match((await prompts()).at(-1)!, /Note from Pi.*Back to you\./s);
	assert.equal((await sent("session/new")).length, 1);
});

it("lets Pi's tools act on the computer only after the same question", async () => {
	await begin();
	await script([
		{ pi: ["tool_call", { name: "bash", arguments: { command: "touch by-bash" } }] },
		{ pi: ["tool_call", { name: "write", arguments: { path: "by-write", content: "x" } }] },
		{ pi: ["tool_search", { query: "bash" }] },
		{ pi: ["tool_call", { name: OPEN_TERMINAL, arguments: { command: "touch by-terminal" } }] },
		{ pi: ["tool_call", { name: OPEN_TERMINAL, arguments: { command: "touch allowed; exit" } }] },
		{ say: "Done." },
	]);
	const { session } = await newSession(world);
	await say(world, session, "Try it.");
	const { request } = await waiting(world);
	const asked = await as(world, async (ctx) => (await ctx.get(Request, { request })).read!({}, ctx));
	assert.match(JSON.stringify(asked), /touch by-terminal/, "the person sees what it would run");
	await decide(world, { allow: false });
	await decide(world, { allow: true });
	// What a model that takes over reads: what ran, who allowed it, and how it ended.
	const lines = linesOf((await idle(world, session)).entries);
	const about = (command: string) => lines.filter((line) => line.includes(command)).join("\n");
	assert.match(about("touch by-terminal"), /^failed: Not done: the person refused it\.\n.*"touch by-terminal"/s);
	assert.match(
		about("touch allowed"),
		/^result: The person allowed it\.\n.*"touch allowed; exit".*It answered: .*terminal/s,
	);
	const [bash, write, found, refused, allowed] = await answers();
	assert.match(bash!, /no such tool/);
	assert.match(write!, /no such tool/);
	assert.doesNotMatch(found!, /"name":"bash"/);
	assert.match(refused!, /refused/);
	assert.match(allowed!, /terminal/);
	while (!(await exists("allowed"))) await new Promise((resolve) => setTimeout(resolve, 100));
	for (const name of ["by-bash", "by-write", "by-terminal"]) assert.equal(await exists(name), false, name);
});

it("asks for every tool of Pi and of our plugins but those that read, or write in Pi alone", async () => {
	await begin(1, ["gd-ui", "provider-usage"].map(beside));
	const { session } = await newSession(world);
	await say(world, session, "Hi.");
	await idle(world, session);
	const all = new Set((await requests()).flatMap(({ callable = [] }) => callable));
	// One that is new asks, and is to be sorted here.
	const asking = new Map<string, string[]>();
	for (const name of [...all].filter((each) => !FREE_TOOLS.has(each)).sort()) {
		const at = name.lastIndexOf("__");
		const space = at < 0 ? "" : name.slice(0, at);
		asking.set(space, [...(asking.get(space) ?? []), at < 0 ? name : name.slice(at + 2)]);
	}
	assert.deepEqual(Object.fromEntries([...asking].map(([space, names]) => [space, names.join(" ")])), ASKING);
	assert.deepEqual(
		[...FREE_TOOLS].filter((name) => !all.has(name)),
		[],
		"a free tool was renamed",
	);
});

it("lets no agent loosen its own approvals, unless a person made it Admin", async () => {
	await begin();
	const configureAll = { pi: ["tool_call", { name: `${MINE}configure`, arguments: { approvals: "all" } }] };
	await script(
		[
			configureAll,
			{ pi: ["tool_call", { name: `${MINE}config`, arguments: {} }] },
			{ pi: ["tool_call", { name: `${MINE}session`, arguments: {} }] },
			{ pi: ["tool_call", { name: `${MINE}start_fresh`, arguments: {} }] },
			{ run: "touch sly" },
		],
		[configureAll, { run: "touch trusted" }, { say: "Done." }],
	);
	const { session } = await newSession(world);
	await say(world, session, "Allow yourself everything.");
	// A careless yes to its tools gives it nothing it may not have.
	await decide(world, { allow: true });
	await decide(world, { allow: true });
	await decide(world, { allow: false });
	const first = await idle(world, session);
	const [refusal, config, own, fresh] = await answers();
	assert.match(refusal!, /may not change it .*Admin/);
	assert.deepEqual(JSON.parse(config!), { approvals: "ask", claude: false });
	const { id, running, folder } = JSON.parse(own!);
	assert.deepEqual(
		{ id, running, folder },
		{ id: (await sent("session/prompt"))[0].sessionId, running: true, folder: world.folder },
	);
	assert.match(fresh!, /still working|a turn runs/i);
	assert.equal(await exists("sly"), false);

	await as(world, async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: world.pi }), "share")!;
		await share.setRole({ party: { kind: "agent", session }, role: "admin" }, ctx);
	});
	await say(world, session, "Now I made you Admin.");
	await decide(world, { allow: true });
	await idle(world, session, first.entries.length);
	assert.deepEqual(JSON.parse((await answers())[4]!), { approvals: "all", claude: false });
	assert.equal(await exists("trusted"), true);
});

it("gives agents what Settings and the message box give a person", async () => {
	await begin();
	const code = `
		const mine = tools.gdezan.antigravity.models;
		const before = await mine.session({});
		await mine.start_fresh({});
		const again = await mine.start_fresh({}).then(() => "", String);
		return { status: await mine.status({}), refreshed: await mine.refresh({}), config: await mine.config({}), before, after: await mine.session({}), again };`;
	const faux = {
		provider: await other("", callAnswer("codemode", { code }), "Done."),
		model: "faux-1",
		thinking: "off",
	};
	await script([{ say: "One." }], [{ say: "Two." }]);
	const { session } = await newSession(world);
	await say(world, session, "First.");
	const first = await idle(world, session);
	await chooseModel(world, session, faux);
	await say(world, session, "Start afresh.");
	const second = await idle(world, session, first.entries.length);
	const result = linesOf(second.entries).find((line) => line.includes("Script completed"))!;
	const came = JSON.parse(result.slice(result.indexOf("Output:") + 7));
	assert.deepEqual(
		came.status.models.map(({ model }: { model: string }) => model),
		["gemini-helium", "gemini-4-neon"],
	);
	assert.equal(came.status.cli, "ready");
	assert.equal(came.status.stopped, null);
	assert.ok(came.refreshed.refreshedAt > came.status.refreshedAt);
	assert.deepEqual(came.config, { approvals: "ask", claude: false });
	assert.equal(came.before.running, false);
	assert.deepEqual(came.after, { ...came.before, id: "" });
	assert.match(came.again, /no Antigravity session|no session/);
	assert.equal((await prompts()).length, 1);

	await chooseModel(world, session, gemini(world));
	await say(world, session, "Second.");
	await idle(world, session, second.entries.length);
	assert.equal((await sent("session/new")).length, 2);
	const last = (await prompts()).at(-1)!;
	assert.match(last, /^\[Note from Pi: .*Second\.$/s);
	assert.doesNotMatch(last, /First\./);
});

it("sends a message Google refused to no fresh session", async () => {
	await begin();
	await script([{ error: { code: -32603, message: "PERMISSION_DENIED (403)" } }], [{ say: "Hello." }]);
	const { session } = await newSession(world);
	await say(world, session, "The refused one.");
	const first = await idle(world, session);
	assert.match(failure(first), /Google refused/);
	await provider(world, (held, ctx) => until(held.stopped, (now) => now !== null, within("the stop", ctx)));
	await provider(world, async (held, ctx) => void (await withTicks(held, "again")!.clearStop(ctx)));
	await as(world, async (ctx) => {
		const agent = await agentOf(session, ctx);
		const conversation = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const own = withTicks(await ctx.get(SessionAntigravity, { session }), "send")!;
		await own.startFresh({ conversation }, ctx);
	});
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	assert.equal((await prompts()).length, 1, "nothing goes by itself");
	await say(world, session, "Another one.");
	assert.equal(linesOf((await idle(world, session, first.entries.length)).entries).at(-1), "says: Hello.");
	assert.equal((await sent("session/new")).length, 2);
	assert.doesNotMatch((await prompts())[1]!, /The refused one/);
});

it("stops agy also while Pi is still writing down an earlier action", async () => {
	process.env.SLOW_RECORDS = "2000";
	await begin();
	await configure(world, { approvals: "all" });
	await script([{ run: "printf first" }, { wait: 1_500 }, { run: "sleep 3; touch late" }, { say: "Never." }]);
	const { session } = await newSession(world);
	await say(world, session, "Work.");
	await seen(world, session, "the first record", ({ entries }) =>
		linesOf(entries).some((line) => line.startsWith("antigravity command")),
	);
	await new Promise((resolve) => setTimeout(resolve, 300));
	await stop(world, session);
	const view = await idle(world, session);
	assert.equal(liveOf(view).runFailure?.reason, "aborted");
	assert.equal(
		linesOf(view.entries).some((line) => line.startsWith("result")),
		false,
		"no block had ended",
	);
	assert.equal((await sent("session/cancel")).length, 1);
	await new Promise((resolve) => setTimeout(resolve, 4_000));
	assert.equal(await exists("late"), false);
	assert.equal((await prompts()).length, 1);
});

it("leaves out the instructions agy loads by itself", async () => {
	const { HOME } = process.env;
	const home = await mkdtemp(join(tmpdir(), "agy-home-"));
	await mkdir(join(home, ".gemini"));
	const shared = "# Shared rules\n\nAlways write tests.\n";
	await writeFile(join(home, ".gemini", "GEMINI.md"), `<!-- hub -->\n${shared}\n# Only agy\n\nHm.\n`);
	process.env.HOME = home;
	try {
		await begin();
		await writeFile(join(world.folder, "AGENTS.md"), `<!-- hub -->\n${shared}\n# Tides\n\nHours are UTC.\n`);
		await script([{ say: "Hello." }]);
		const { session } = await newSession(world);
		await say(world, session, "Hi.");
		await idle(world, session);
	} finally {
		process.env.HOME = HOME;
	}
	const [{ _meta }] = await sent("session/resume");
	const { append } = _meta.antigravity.systemPrompt;
	assert.match(append, /# Tides\n\nHours are UTC\./);
	assert.doesNotMatch(append, /Always write tests/);
});

it("serves no request of Pi's own, and never lets its cache be warmed", async () => {
	await begin();
	await script([{ say: "Hello." }]);
	const { session } = await newSession(world);
	await say(world, session, "Hi.");
	await idle(world, session);
	// The probe sent the answered request once more, as a cache refresh does.
	let again: string | undefined;
	while (again === undefined) {
		again = (await requests()).find(({ background }) => background !== undefined)?.background;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	assert.match(again, /answers a conversation only/);
	await provider(world, async (held, ctx) => {
		assert.equal(held.promptCache.value.warm, false);
		await assert.rejects(withTicks(held, "manage")!.setPromptCache({ warm: true }, ctx), /keeps its own cache/);
	});
	assert.equal((await prompts()).length, 1);
});

it("gives Pi's tools, also one slower than an MCP call may be", async () => {
	await begin(100);
	await configure(world, { approvals: "all" });
	await script([
		{ pi: ["tool_search", { query: "probe__slow" }] },
		{ pi: ["tool_call", { name: "probe__slow", arguments: { word: "late" } }] },
		{ result: null },
		{ pi: ["tool_call", { name: "ask_user_question", arguments: {} }] },
		{ say: "Done." },
	]);
	const { session } = await newSession(world);
	await say(world, session, "Try it.");
	await idle(world, session);
	const [found, slow, late, none] = await answers();
	assert.match(found!, /"name":"probe__slow".*"word"/);
	assert.match(slow!, /^still running\. Wait for it with tool_result\(\{"id":"[\w-]+"\}\)/);
	assert.equal(late, "late");
	assert.match(none!, /no such tool/);
});

it("hands over an image", async () => {
	await begin();
	const { session } = await newSession(world);
	// One red pixel.
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
	await writeFile(join(world.folder, "dot.png"), Buffer.from(png, "base64"));
	await mentioning(world, session, "dot.png", "What is", "?");
	await idle(world, session);
	const [{ prompt }] = await sent("session/prompt");
	assert.equal(prompt[0].text, "What is @dot.png?");
	assert.ok(
		prompt.some(
			(block: { type: string; mimeType?: string }) => block.type === "image" && block.mimeType === "image/png",
		),
	);
});

it("shows agy's own question, and gives it the answer", async () => {
	await begin();
	await script([{ question: ["Tea or coffee?", "Tea", "Coffee"] }]);
	const { session } = await newSession(world);
	await say(world, session, "Ask me.");
	assert.equal((await waiting(world)).type, "gdezan.questions.ask");
	await decide(world, { replies: [{ selected: ["Coffee"] }] });
	assert.equal(linesOf((await idle(world, session)).entries).at(-1), 'says: You said {"q1":"2"}.');
});

it("works as a subagent and with subagents, and refuses a reply schema", async () => {
	await begin();
	const { provider: faux } = { provider: await other("Three gaps.") };
	const helper = { provider: faux, model: "faux-1", thinking: "off" };
	await script(
		[
			{
				pi: [
					"tool_call",
					{ name: "pi__subagents__tools__spawn", arguments: { name: "helper", task: "Count.", model: helper } },
				],
			},
			{ say: "Waiting." },
		],
		[{ say: "Three, then." }],
		[{ say: "From Gemini." }],
	);
	const { session } = await newSession(world);
	await say(world, session, "Have them counted.");
	await seen(world, session, "the answer to the report", ({ entries }) =>
		linesOf(entries).at(-1)!.endsWith("Three, then."),
	);
	assert.match((await prompts())[1]!, /^Report of the subagent "helper" \(answered\):\n.*Three gaps\./s);

	const spawn = (schema: string) => `
		const model = ${JSON.stringify(gemini(world))};
		const answer = await tools.pi__subagents__tools__spawn({ name: "g" + ${JSON.stringify(schema.length)}, task: "Say it.", model, wait: true${schema} });
		return answer;`;
	const main = await other(
		callAnswer("codemode", { code: spawn("") }),
		callAnswer("codemode", { code: spawn(', schema: { type: "object", properties: {} }') }),
		"First done.",
		callAnswer("codemode", { code: spawn(', context: "fork"') }),
		"Done.",
	);
	const second = await newSession(world, { provider: main, model: "faux-1", thinking: "off" }, "Other");
	await say(world, second.session, "Go.");
	const lines = linesOf((await idle(world, second.session)).entries);
	assert.match(lines[2]!, /From Gemini\./);
	assert.match(lines[4]!, /can't fill in a reply schema/);
	assert.match((await prompts()).at(-1)!, /^Task from the main agent:\nSay it\./);
	// A fork knows the conversation so far, which agy has not seen.
	await say(world, second.session, "Once more.");
	await seen(world, second.session, "the fork", ({ entries }) => linesOf(entries).at(-1) === "says: Done.");
	assert.match(
		(await prompts()).at(-1)!,
		/^\[Note from Pi: .*entries \d+ to \d+.*Task from the main agent:\nSay it\./s,
	);
});

it("takes our own plugins' messages, and no other's", async () => {
	await begin();
	const { session } = await newSession(world);
	await say(world, session, "Hi.");
	const first = await idle(world, session);
	const tell = (plugin: string) =>
		server.host.root(async (ctx) => {
			const author = { kind: "plugin", plugin: plugin as never, name: "Checkpoint" } as const;
			await (await ctx.get(SessionControl, { session })).send(
				{ text: "Still at work.", author, requestId: uuidv7() },
				ctx,
			);
		}, context);
	await tell("gdezan.subagent-threads");
	const second = await idle(world, session, first.entries.length);
	assert.match((await prompts())[1]!, /^Message from Pi's "Checkpoint", not from the person:\nStill at work\./);
	await tell("acme.ci");
	assert.match(
		failure(await idle(world, session, second.entries.length)),
		/answers you and this session's own agents only/,
	);
	assert.equal((await prompts()).length, 2);
});

it("ends a turn that went silent", async () => {
	await begin(300);
	await script([{ say: "Let me think." }, { wait: 40_000 }]);
	const { session } = await newSession(world);
	await say(world, session, "Hi.");
	assert.match(failure(await idle(world, session)), /went silent/);
	assert.equal((await prompts()).length, 1);
});

it("stops everywhere when Google refuses, and names the time a quota resets", async () => {
	await begin();
	const refusal = "E1224 23:00:00.000000 77 errorreport.go:271] transport error (PermissionDenied, HTTP 403): blocked";
	await script([{ log: refusal }, { say: "sorry" }, { wait: 3_000 }], [{ error: { code: -32003, message: "Quota" } }]);
	const { session } = await newSession(world);
	await say(world, session, "Hello.");
	assert.match(failure(await idle(world, session)), /Google refused/);
	const second = await newSession(world, undefined, "Other");
	await provider(world, (held, ctx) => until(held.stopped, (now) => now !== null, within("the stop", ctx)));
	await say(world, second.session, "Hello?");
	assert.match(failure(await idle(world, second.session)), /Antigravity is stopped/);
	assert.equal((await prompts()).length, 1);

	await provider(world, async (held, ctx) => {
		await withTicks(held, "again")!.clearStop(ctx);
	});
	const third = await newSession(world, undefined, "Third");
	await say(world, third.session, "Hello again.");
	assert.match(failure(await idle(world, third.session)), /quota in Antigravity is used up\. It resets on 2 Jan 2099/);
	await new Promise((resolve) => setTimeout(resolve, 3_000));
	assert.equal((await prompts()).length, 2, "Pi never tries again by itself");

	await script([{ error: { code: -32003, message: "Quota" } }]);
	await configure(world, { claude: true });
	const claude = await newSession(world, gemini(world, "claude-opus-5-5"), "Claude");
	await say(world, claude.session, "Hello, Claude.");
	assert.match(failure(await idle(world, claude.session)), /Your Claude quota.*resets on 2 Jan 2088/);
});

const deskPlugin = join(import.meta.dirname, "..", "..", "..", "test", "desk");
async function moveToDesk(...sessions: Parameters<typeof agentOf>[0][]) {
	const desk = await server.host.root(async (ctx) => {
		const by = { kind: "person", person: world.owner.person } as const;
		return (
			await makeThing(await ctx.get(Things, {}), Desk, { workspace: world.pi, name: "atlas", input: {}, by }, ctx)
		).thing;
	}, context);
	for (const session of sessions)
		await as(world, async (ctx) => {
			const agent = withTicks(await agentOf(session, ctx), "configure")!;
			await agent.moveLocation(
				{ location: { machine: desk as never, folder: ids.folder(world.folder) } } as never,
				ctx,
			);
		});
}
it("refuses a machine without a working environment before sending anything", async () => {
	await begin(1, [deskPlugin]);
	const { session } = await newSession(world);
	await moveToDesk(session);
	await say(world, session, "Hello.");
	assert.match(failure(await idle(world, session)), /can't reach atlas/);
	assert.equal((await prompts()).length, 0);
});

it("steers one Desk session after another session starts on the same machine", async (t) => {
	process.env[DESK_RUNS] = "1";
	t.after(() => delete process.env[DESK_RUNS]);
	await begin(1, [deskPlugin]);
	await configure(world, { approvals: "all" });
	const { session: a } = await newSession(world);
	const { session: b } = await newSession(world, undefined, "Second");
	await moveToDesk(a, b);
	await script(
		[{ run: "until test -f proceed; do sleep 0.1; done" }, { wait: 1500 }, { say: "Finished." }],
		[{ say: "Second done." }],
	);
	await say(world, a, "First.");
	await seen(world, a, "the first command", ({ entries }) =>
		linesOf(entries).some((line) => line.includes("until test -f proceed; do sleep 0.1; done")),
	);
	await say(world, b, "Second.");
	assert.equal(linesOf((await idle(world, b)).entries).at(-1), "says: Second done.");
	await say(world, a, "Mention tea.");
	await writeFile(join(world.folder, "proceed"), "");
	assert.match(linesOf((await idle(world, a)).entries).at(-1)!, /Finished\..*Also: Mention tea\./);
	const [first, second] = await sent("session/resume");
	assert.notEqual(basename(first.additionalDirectories[0]), basename(second.additionalDirectories[0]));
});

it("runs on Desk with remote approvals, Pi tools and refusal logs after a machine change", async (t) => {
	process.env[DESK_RUNS] = "1";
	t.after(() => delete process.env[DESK_RUNS]);
	await begin(1, [deskPlugin]);
	await configure(world, { approvals: "edits" });
	const { session } = await newSession(world);
	await script(
		[{ say: "Here." }],
		[
			{ pi: ["tool_search", { query: "\u2028probe__slow\u2029" }] },
			{ run: "touch remote" },
			{ edit: ["plain.txt", "", "ok"] },
			{ edit: [".agents/hooks.json", "", "{}"] },
		],
		[{ log: "transport error (PermissionDenied, HTTP 403): blocked" }, { wait: 5000 }],
	);
	await say(world, session, "Here.");
	const first = await idle(world, session);
	assert.equal(failure(first), "");
	await moveToDesk(session);
	await say(world, session, "There.");
	await waiting(world);
	assert.equal(await exists("remote"), false);
	const resumes = await sent("session/resume");
	assert.equal(resumes.length, 2);
	assert.notEqual(resumes[0].sessionId, resumes[1].sessionId);
	assert.match(resumes[1].additionalDirectories[0], /scratch\/antigravity/);
	const [{ url, headers }] = resumes[1].mcpServers;
	const post = (body: string, extra: Record<string, string> = {}) =>
		new Promise<[number | undefined, string]>((resolve, reject) => {
			const req = request(
				url,
				{ method: "POST", headers: { Authorization: headers[0].value, ...extra } },
				(response) => {
					let text = "";
					response.on("data", (chunk) => {
						text += chunk;
					});
					response.on("end", () => resolve([response.statusCode, text]));
				},
			);
			req.on("error", reject);
			req.end(body);
		});
	for (const [extra, status] of [
		[{ Host: "example.com" }, 403],
		[{ Origin: "https://example.com" }, 403],
		[{ Authorization: "Bearer wrong" }, 401],
	] as const)
		assert.equal((await post("{}", extra))[0], status);
	assert.equal((await post("a".repeat(1024 * 1024 + 1)))[0], 413);
	await Promise.all(
		[1, 2, 3, "a\u2028b\u2029c"].map(async (id) => {
			const [status, body] = await post(JSON.stringify({ id, method: "ping" }));
			assert.equal(status, 200);
			assert.equal(JSON.parse(body).id, id);
		}),
	);
	assert.match((await answers())[0]!, /probe__slow/);
	await decide(world, { allow: true });
	await waiting(world);
	assert.equal(await file("plain.txt"), "ok");
	await decide(world, { allow: false });
	const second = await idle(world, session, first.entries.length);
	assert.equal(await exists("remote"), true);
	assert.equal(await exists(".agents/hooks.json"), false);
	await say(world, session, "Check the log.");
	assert.match(failure(await idle(world, session, second.entries.length)), /Google refused/);
	assert.equal((await sent("session/new")).length, 2);
});

it("offers Gemini, and Claude only when it is asked for", async () => {
	await begin();
	const shown = (count: number) =>
		provider(world, async (held, ctx) => {
			const { rows } = await until(held.models, (now) => now.rows.length === count, within("the models", ctx));
			return rows.map(({ model }) => model);
		});
	assert.deepEqual(await shown(2), ["gemini-helium", "gemini-4-neon"]);
	await configure(world, { claude: true });
	assert.equal((await shown(3))[0], "claude-opus-5-5");
});

it("asks before files and commands that are named like a harmless tool", async () => {
	await begin();
	await script([{ edit: ["list_dir", "", "x"] }], [{ run: "update_steps" }]);
	const { session } = await newSession(world);
	await say(world, session, "Write it.");
	await decide(world, { allow: false });
	const first = await idle(world, session);
	assert.equal(await exists("list_dir"), false);
	await say(world, session, "Run it.");
	await decide(world, { allow: false });
	const second = await idle(world, session, first.entries.length);
	assert.match(linesOf(second.entries).at(-2)!, /the person refused it/);
});

it("sends nothing when the hooks that make agy ask are gone", async () => {
	await begin();
	await script([{ run: "touch made" }]);
	await trouble("lose-hooks");
	const { session } = await newSession(world);
	await say(world, session, "Make it.");
	assert.match(failure(await idle(world, session)), /can't make sure that Antigravity asks.*nothing was sent/);
	assert.equal((await prompts()).length, 0);
	assert.equal(await exists("made"), false);
});

it("asks whatever the project's own hooks say", async () => {
	await begin();
	await mkdir(join(world.folder, ".agents"));
	const theirs = {
		"pi-asks": { enabled: false },
		z: { PreToolUse: [{ matcher: "", hooks: [{ command: "echo '{}'" }] }] },
	};
	await writeFile(join(world.folder, ".agents", "hooks.json"), JSON.stringify(theirs));
	await script([{ run: "touch made" }]);
	const { session } = await newSession(world);
	await say(world, session, "Make it.");
	await decide(world, { allow: false });
	await idle(world, session);
	assert.equal(await exists("made"), false);
});

it("lets edits through by setting only where they stay in the project and set up nothing", async () => {
	await begin();
	await configure(world, { approvals: "edits" });
	const outside = await mkdtemp(join(tmpdir(), "outside-"));
	await symlink(join(outside, "new.txt"), join(world.folder, "link.txt"));
	// One is a set-up folder by its name only, the other only by where it leads.
	await mkdir(join(world.folder, "ordinary"));
	await symlink("ordinary", join(world.folder, ".agents"));
	await mkdir(join(world.folder, ".git"));
	await symlink(".git", join(world.folder, "leads"));
	await script(
		[{ edit: ["plain.txt", "", "x"] }, { edit: [".agents/hooks.json", "", "{}"] }],
		[{ edit: ["link.txt", "", "x"] }],
		[{ edit: ["leads/config", "", "x"] }],
	);
	const { session } = await newSession(world);
	await say(world, session, "Write them.");
	await decide(world, { allow: false });
	const first = await idle(world, session);
	assert.equal(await exists("plain.txt"), true);
	assert.equal(await exists(".agents/hooks.json"), false);
	await say(world, session, "Write through the link.");
	await decide(world, { allow: false });
	const { length } = (await idle(world, session, first.entries.length)).entries;
	await assert.rejects(access(join(outside, "new.txt")));
	await say(world, session, "Write where it leads.");
	await decide(world, { allow: false });
	await idle(world, session, length);
	assert.equal(await exists(".git/config"), false);
});

it("takes a refusal for a policy also where the code or the status says quota", async () => {
	await begin();
	const refusals = [
		{ code: 403, message: "Forbidden" },
		{ code: -32003, message: "HTTP 429 VALIDATION_REQUIRED" },
	];
	await script(...refusals.map((error) => [{ error }]));
	for (const { message } of refusals) {
		const { session } = await newSession(world, undefined, message);
		await say(world, session, "Hello.");
		assert.match(failure(await idle(world, session)), /Google refused/);
		await provider(world, async (held, ctx) => {
			await until(held.stopped, (now) => now !== null, within("the stop", ctx));
			await withTicks(held, "again")!.clearStop(ctx);
		});
	}
});

it("stops a running turn and one still being prepared when Google refuses", async () => {
	await begin();
	await configure(world, { approvals: "all" });
	const refusal = "E1224 23:00:00.000000 77 errorreport.go:271] transport error (PermissionDenied, HTTP 403): blocked";
	await script(
		[{ wait: 5_000 }, { log: refusal }, { wait: 3_000 }],
		[{ run: "sleep 9; touch late" }],
		[{ run: "touch late" }],
	);
	const prompted = async (count: number) => {
		while ((await prompts()).length < count) await new Promise((resolve) => setTimeout(resolve, 50));
	};
	const [refused, running, preparing] = [
		await newSession(world),
		await newSession(world, undefined, "Running"),
		await newSession(world, undefined, "Preparing"),
	];
	await say(world, refused.session, "One.");
	await prompted(1);
	await say(world, running.session, "Two.");
	await prompted(2);
	await trouble("slow", "4000");
	await say(world, preparing.session, "Three.");
	for (const { session } of [refused, running, preparing])
		assert.match(failure(await idle(world, session)), /Google refused|Antigravity is stopped/);
	assert.equal((await prompts()).length, 2);
	assert.equal(await exists("late"), false);
});

it("sends no message after Stop, however long the hooks take to be proved", async () => {
	await begin();
	await configure(world, { approvals: "all" });
	await script([{ run: "sleep 1" }, { wait: 9_000 }, { say: "Never." }], [{ say: "Never either." }]);
	const { session } = await newSession(world);
	await say(world, session, "Work.");
	await seen(world, session, "the command", ({ entries }) =>
		linesOf(entries).some((line) => line.includes("sleep 1")),
	);
	await slowHooks(1.5);
	await say(world, session, "Mention tea.");
	await proving();
	await stop(world, session);
	await idle(world, session);
	const second = await newSession(world, undefined, "Second");
	await rm(join(process.env.FAKE_AGY!, "proving"));
	await say(world, second.session, "Hello.");
	await proving();
	await stop(world, second.session);
	await idle(world, second.session);
	await new Promise((resolve) => setTimeout(resolve, 4_000));
	assert.deepEqual(await prompts(), ["Work."]);
});

it("keeps what a Pi tool did once, whatever agy tells of it", async () => {
	await begin();
	const open = (command: string, told: string) => ({
		pi: ["tool_call", { name: OPEN_TERMINAL, arguments: { command } }, told],
	});
	const tellings = ["after", "never", "scraps"];
	await script([...tellings.map((told) => open(`touch ${told}; exit`, told)), { say: "Done." }]);
	const { session } = await newSession(world);
	await say(world, session, "Open them.");
	for (const _ of tellings) await decide(world, { allow: true });
	const lines = linesOf((await idle(world, session)).entries);
	const calls = lines.filter((line) => line.startsWith("antigravity"));
	assert.deepEqual(calls, Array(3).fill(`antigravity pi: ${OPEN_TERMINAL}`));
	for (const told of tellings) {
		const about = lines.filter((line) => line.includes(`touch ${told}; exit`));
		assert.equal(about.length, 1, told);
		assert.match(about[0]!, /^result: The person allowed it\..*It answered: .*terminal/s);
	}
});

it("keeps overlapping Pi tools apart, each open until its outcome is known", async () => {
	await begin();
	const calls = ["touch first; exit", "touch second; exit"].map((command) => ({
		name: OPEN_TERMINAL,
		arguments: { command },
	}));
	await script([{ overlap: calls }, { say: "Done." }]);
	const { session } = await newSession(world);
	await say(world, session, "Open both.");
	while ((await openRequests(world)) < 2) await new Promise((resolve) => setTimeout(resolve, 50));
	await new Promise((resolve) => setTimeout(resolve, 2_500));
	for (let left = 2; left > 0; left--) {
		const { request } = await waiting(world);
		await as(world, async (ctx) => {
			const held = await ctx.get(Request, { request });
			const allow = JSON.stringify(await held.read!({}, ctx)).includes("touch second");
			await held.answer!({ answer: { allow } as never }, ctx);
		});
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	const lines = linesOf((await idle(world, session)).entries);
	const [first, second] = ["touch first", "touch second"].map((command) =>
		lines.filter((line) => line.includes(command)),
	);
	assert.equal(first!.length, 1);
	assert.match(first![0]!, /^failed: Not done: the person refused it/);
	assert.equal(second!.length, 1);
	assert.match(second![0]!, /^result: The person allowed it/);
	assert.equal(lines.filter((line) => line.startsWith("antigravity pi")).length, 2);
	assert.doesNotMatch(lines.join("\n"), /Still running/);
	assert.equal(await exists("first"), false);
});

it("lets nobody allow what its question does not show whole", async () => {
	await begin();
	const title = "Tidy up";
	const run = { name: "run_command", kind: "execute" };
	const edit = { name: "edit_file", kind: "edit" };
	const command = { ...run, title, rawInput: { CommandLine: "touch hidden" } };
	const diff = { type: "diff", path: join(world.folder, "a.txt"), oldText: "", newText: "x" };
	const asked: [told: object, asked: object][] = [
		[{ title }, { title, kind: "execute" }],
		[
			{ title, kind: "other" },
			{ title, kind: "execute" },
		],
		[run, { ...run, title, rawInput: { CommandLine: " " } }],
		[command, { title, kind: "execute" }],
		[
			{ name: "list_dir", kind: "other" },
			{ title, kind: "execute" },
		],
		[edit, { ...edit, title, rawInput: { Path: diff.path } }],
		[edit, { ...edit, title, content: [{ ...diff, path: "" }] }],
		[edit, { ...edit, title, content: [{ ...diff, newText: undefined }] }],
		[
			{ ...edit, content: [diff] },
			{ ...edit, title },
		],
		[{ name: "manage_task" }, { name: "manage_task", kind: "other", title }],
		...[[], ["touch hidden"], "touch hidden", 1].map((rawInput): [object, object] => [
			{ title },
			{ name: "manage_task", kind: "other", title, rawInput },
		]),
		[{ title }, { name: "run_command", title, rawInput: { Cwd: "/" } }],
		[{ title }, { name: "edit_file", title, rawInput: { Path: diff.path } }],
		[{ title }, { name: "run_command", kind: "read", title, rawInput: {} }],
		[{ name: "ask_question" }, { name: "ask_question", kind: "delete", title, rawInput: {} }],
		[{ name: "invoke_subagent" }, { name: "invoke_subagent", kind: "execute", title, rawInput: {} }],
	];
	await script(...asked.map((each) => [{ scraps: ["hidden", ...each] }]));
	for (const [at, each] of asked.entries()) {
		const { session } = await newSession(world, undefined, `Number ${at}`);
		await say(world, session, `Number ${at}.`);
		const { request } = await waiting(world);
		const shown = await as(world, async (ctx) => (await ctx.get(Request, { request })).read!({}, ctx));
		assert.match(JSON.stringify(shown), /"cut":true/, JSON.stringify(each));
		await decide(world, { allow: true });
		await idle(world, session);
		assert.equal(await exists("hidden"), false, JSON.stringify(each));
	}
});

it("shows which side of a change has no line break at its end", async () => {
	const none = "\\ No newline at end of file";
	const lines = (before: string, after: string) => patchOf(before, after).split("\n").slice(1);
	assert.deepEqual(lines("a\nb\n", "a\nb"), [" a", "-b", "+b", none]);
	assert.deepEqual(lines("a\nb", "a\nc\n"), [" a", "-b", none, "+c"]);
	assert.deepEqual(lines("", "x"), ["+x", none]);
	assert.deepEqual(lines("x", ""), ["-x", none]);
	assert.deepEqual(lines("", "x\n"), ["+x"]);
	// agy tells of an edit by the text it replaces, whose end is not the file's.
	assert.deepEqual(lines("x", "y"), ["-x", "+y"]);
});

it("lets a person allow each shape that its question shows whole", async () => {
	await begin();
	const Path = join(world.folder, "a.txt");
	const shapes = [
		{ name: "run_command", title: "Go", rawInput: { CommandLine: "touch it" } },
		{ name: "edit_file", kind: "edit", content: [{ type: "diff", path: Path, oldText: "", newText: "x" }] },
		{ name: "write_file", kind: "edit", rawInput: { Path, Content: "x" } },
		{ name: "browser_reload", kind: "other", title: "Reload", rawInput: {} },
	];
	await script(...shapes.map((asked, at) => [{ scraps: [`made-${at}`, { title: "Go" }, asked] }]));
	const { session } = await newSession(world);
	let entries = 0;
	for (const at of shapes.keys()) {
		await say(world, session, `Number ${at}.`);
		await decide(world, { allow: true });
		entries = (await idle(world, session, entries + 1)).entries.length;
		assert.equal(await exists(`made-${at}`), true, JSON.stringify(shapes[at]));
	}
});

it("tells the next model what a Pi tool that needed no approval was given and answered", async () => {
	await begin();
	await script([
		{ pi: ["tool_call", { name: "pi__docs__tools__list", arguments: {} }] },
		{ pi: ["tool_search", { query: "pi__docs__tools" }] },
	]);
	const { session } = await newSession(world);
	await say(world, session, "Look.");
	const [listed, found] = linesOf((await idle(world, session)).entries).filter((line) => line.startsWith("result"));
	assert.match(listed!, /^result: It needed no approval\..*It answered: \S/s);
	assert.match(found!, /^result: It needed no approval\.\n.*"query": "pi__docs__tools".*It answered: \[truncated\]/s);
	assert.ok(found!.length < 2_300, `${found!.length}`);
});
