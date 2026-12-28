// A team's subagents that write, each in a worktree of its own: started, integrated and cleaned up by a real agent's
// tools in a real repository, and kept when they are interrupted.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it, mock } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { builtInPlugin, type TestHarness, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import type { IntegrateResult } from "../../gd-git/contract.ts";
import { type World, world } from "../../gd-git/test/worktrees-world.ts";

type Step = Exclude<Parameters<TestHarness["respond"]>[0][number], { role: string }>;
type Seen = Parameters<Step>[0]["messages"];
type Said = ReturnType<typeof says>;

let w: World;
let h: TestHarness;
beforeEach(async () => {
	w = await world(["orchestrate"]);
	const plugins = [
		...w.plugins.slice(0, 2),
		w.plugins.at(-1)!,
		...["environments", "subagents", "providers", "tools", "docs"].map(builtInPlugin),
	];
	h = await testHarness(w.server, { plugins, settings: "agent thing", location: w.at(w.repo) }, context);
});
afterEach(async () => {
	await h?.close(context);
	await w?.close();
});

const says = (text: string) => fauxAssistantMessage([fauxText(text)]);
const calls = (tool: string, args: Record<string, unknown>) =>
	fauxAssistantMessage([fauxToolCall(tool, args as never)], { stopReason: "toolUse" });
const textOf = ({ content }: Seen[number]) =>
	typeof content === "string"
		? content
		: content.map((each) => ("text" in each && typeof each.text === "string" ? each.text : "")).join("");

/** What `code` returned to the lead. Its subagents answer by `agents`, whose key a task names as `[key]`. */
async function lead<T>(code: string, agents: Record<string, (seen: Seen) => Said | Promise<Said>> = {}): Promise<T> {
	let isAsked = false;
	const step: Step = ({ messages }) => {
		const key = Object.keys(agents).find((each) =>
			messages.some((message) => message.role === "user" && textOf(message).includes(`[${each}]`)),
		);
		if (key !== undefined) return agents[key]!(messages);
		if (isAsked) return says("Done.");
		isAsked = true;
		return calls("codemode", { code: `${SETUP}\n${code}` });
	};
	h.respond(Array.from({ length: 40 }, () => step));
	assert.equal((await h.ask("Go on.", context)).status, "done");
	const { text } = h.results().findLast(({ tool }) => tool === "codemode")!;
	assert.match(text, /^Script completed/, text);
	return JSON.parse(text.slice(text.indexOf("Output:") + 7)) as T;
}
const SETUP = `const mine = tools.gdezan.orchestrate.mode;
	const failed = (call) => call.then(() => "done", String);
	const { spawn, stop, send } = tools.pi.subagents.tools;
	const trees = async () => (await tools.gdezan__git__worktrees__list({})).worktrees;
	const provider = (await tools.pi__providers__model_provider__models({})).at(-1);
	const model = { provider: provider.provider, model: provider.models[0].model, thinking: "off" };
	await mine.configure({ mode: "team", models: { lead: model, worker: model, reviewer: model } });`;

/** A subagent that runs `command`, then answers with what it printed. */
const runs = (command: string) => (seen: Seen) => {
	const last = seen.at(-1)!;
	return last.role === "toolResult" ? says(textOf(last)) : calls("bash", { command });
};

const WRITES = (file: string) =>
	runs(
		`pwd; git rev-parse HEAD; git branch --show-current; ls ready.txt; echo ${file} > ${file}; git add ${file}; git commit -qm "Add ${file}"; git rev-parse HEAD`,
	);
type Report = { readonly path: string; readonly base: string; readonly branch: string; readonly commit: string };
const reported = (text: string): Report => {
	const [path, base, branch, ready, commit] = text.trim().split("\n");
	assert.equal(ready, "ready.txt", "the project's setup ran before the writer started");
	return { path: path!, base: base!, branch: branch!, commit: commit! };
};

it("gives parallel writers a prepared worktree each, integrates both, and keeps an interrupted one", async () => {
	w.write(
		join(w.repo, "t3.json"),
		JSON.stringify({ scripts: [{ name: "Setup", command: "echo 1 > ready.txt", runOnWorktreeCreate: true }] }),
	);
	w.write(join(w.repo, ".gitignore"), ".env*\nnode_modules/\nready.txt\n");
	w.git("add", ".");
	w.git("commit", "--quiet", "-m", "Setup");
	w.git("push", "--quiet", "origin", "main");
	w.git("switch", "--quiet", "-c", "feature");
	const tip = w.git("rev-parse", "HEAD");
	const other = join(w.base, "other");
	w.git("worktree", "add", "--quiet", "-b", "other", other);
	w.write(join(other, "theirs.txt"), "theirs\n");
	const { worktree: managed } = await w.create();
	w.write(join(managed.path, "theirs.txt"), "theirs\n");
	w.write(join(w.repo, "lead.txt"), "not committed\n");

	const started = await lead<{ a: string; b: string; reader: string; names: (string | null)[] }>(
		`const [a, b, reader] = await Promise.all([
			spawn({ name: "worker-a", task: "[a]", wait: true }),
			spawn({ name: "worker-b", task: "[b]", wait: true }),
			spawn({ name: "researcher-c", task: "[c]", wait: true }),
		]);
		return { a: a.text, b: b.text, reader: reader.text, names: (await trees()).map(({ record }) => record.writer?.name ?? null) };`,
		{
			a: WRITES("a.txt"),
			b: WRITES("b.txt"),
			c: (seen) =>
				seen.at(-1)!.role === "toolResult" ? says(textOf(seen.at(-1)!)) : calls("read", { path: "lead.txt" }),
		},
	);
	const [a, b] = [reported(started.a), reported(started.b)];
	assert.equal(new Set([a.path, b.path, w.repo]).size, 3);
	assert.deepEqual([a.base, b.base], [tip, tip]);
	assert.deepEqual([a.branch, b.branch], ["worker-a", "worker-b"]);
	assert.match(started.reader, /not committed/, "a reader sees the lead's folder");
	assert.deepEqual([...started.names].sort(), [null, "worker-a", "worker-b"].sort());

	const merged = await lead<{ first: IntegrateResult; second: IntegrateResult; again: string; trees: number }>(
		`const first = await mine.integrate_writer({ name: "worker-a", commit: "${a.commit}" });
		const second = await mine.integrate_writer({ name: "worker-b", commit: "${b.commit}" });
		const again = await failed(mine.integrate_writer({ name: "worker-b", commit: "${b.commit}" }));
		return { first, second, again, trees: (await trees()).length };`,
	);
	assert.deepEqual([merged.first.kind, merged.second.kind], ["integrated", "integrated"]);
	const head = w.git("rev-parse", "HEAD");
	assert.deepEqual(merged.second, { kind: "integrated", commit: head });
	assert.match(merged.again, /has no worktree of its own/);
	assert.equal(merged.trees, 1);
	for (const file of ["a.txt", "b.txt", "lead.txt"]) assert.ok(w.exists(join(w.repo, file)), file);
	for (const { path } of [a, b]) assert.equal(w.exists(path), false);
	assert.deepEqual(w.branches(), ["feature", "main", managed.branch, "other"].sort());

	const again = await lead<{ apart: { base: string; path: string }[]; there: string }>(
		`await Promise.all(["a", "b"].map((key) => send({ to: "worker-" + key, message: "Fix it.", wait: true })));
		const now = (await trees()).filter(({ record }) => record.writer);
		return { apart: now.map(({ record }) => ({ base: record.writer.base, path: record.path })),
			there: (await tools.bash({ command: "ls" })).output };`,
		{ a: runs("pwd > fixed.txt"), b: runs("pwd > fixed.txt") },
	);
	assert.deepEqual(
		again.apart.map(({ base }) => base),
		[head, head],
		"resumed ones start from what was integrated",
	);
	assert.equal(new Set(again.apart.map(({ path }) => path)).size, 2);
	for (const { path } of again.apart) assert.equal(readFileSync(join(path, "fixed.txt"), "utf8").trim(), path);
	assert.doesNotMatch(again.there, /fixed\.txt/, "nobody resumed in the lead's folder");

	const stopped = await lead<{ path: string; base: string; busy: string; dirty: IntegrateResult; again: string }>(
		`await tools.gdezan__git__worktrees__configure({ cleanup: { onNoActiveSessions: true, onPrMerged: true, inactiveDays: 1 } });
		await spawn({ name: "worker-late", task: "[late]" });
		const { record: { path, writer } } = (await trees()).find(({ record }) => record.writer?.name === "worker-late");
		await tools.bash({ command: "until test -f " + path + "/draft.txt; do sleep 0.1; done" });
		const busy = await failed(mine.integrate_writer({ name: "worker-late", commit: writer.base }));
		await stop({ name: "worker-late", archive: true });
		await tools.gdezan__git__worktrees__cleanup({});
		const commit = (await tools.bash({ command: "git rev-parse worker-late" })).output.trim();
		return { path, base: writer.base, busy, dirty: await mine.integrate_writer({ name: "worker-late", commit }),
			again: await failed(spawn({ name: "worker-late", task: "[late]" })) };`,
		{ late: runs("echo half > half.txt; git add half.txt; git commit -qm Half; echo draft > draft.txt; sleep 15") },
	);
	assert.equal(stopped.base, head, "it starts from what was integrated before");
	assert.match(stopped.busy, /still at work/);
	assert.equal(stopped.dirty.kind === "refused" && stopped.dirty.reason, "dirty");
	assert.match(stopped.again, /an earlier worker-late left work in/);
	await h.restart(context);
	assert.ok(w.exists(join(stopped.path, "draft.txt")));
	assert.equal(w.gitIn(stopped.path, "log", "-1", "--format=%s"), "Half");
	for (const folder of [other, managed.path]) assert.ok(w.exists(join(folder, "theirs.txt")), folder);
	await assert.rejects(
		w.held((thing, ctx) =>
			thing.integrateWriter({ worktreeId: managed.id, session: h.session, commit: head, into: w.at(w.repo) }, ctx),
		),
		/made for no subagent of that session/,
	);
	assert.equal(w.git("rev-parse", "HEAD"), head);
});

it("changes nothing on a conflict, and leaves no worktree for a start that failed", async () => {
	const { made } = await lead<{ made: { text: string } }>(
		`return { made: await spawn({ name: "worker-care", task: "[care]", wait: true }) };`,
		{ care: runs("echo less > care.txt; git commit -qam Less; git rev-parse HEAD") },
	);
	w.write(join(w.repo, "care.txt"), "more\n");
	w.git("commit", "--quiet", "-am", "More");
	const tip = w.git("rev-parse", "HEAD");
	const result = await lead<{ conflict: IntegrateResult; unmade: string; left: string[] }>(
		`const conflict = await mine.integrate_writer({ name: "worker-care", commit: "${made.text.trim()}" });
		const unmade = await failed(spawn({ name: "worker-none", task: "[none]", schema: { type: "object" } }));
		return { conflict, unmade, left: (await trees()).map(({ record }) => record.writer.name) };`,
	);
	assert.deepEqual(result.conflict, { kind: "conflict", files: ["care.txt"], tip });
	assert.match(result.unmade, /schema needs wait/);
	assert.deepEqual(result.left, ["worker-care"]);
	assert.deepEqual(w.branches(), ["main", "worker-care"]);
	assert.equal(w.git("status", "--porcelain"), "");
});

it("puts no writer where another or the lead writes, by a start, a move or its own hand", async () => {
	const free = join(w.base, "free");
	w.git("worktree", "add", "--quiet", "-b", "free", free);
	const link = join(w.base, "link");
	symlinkSync(w.repo, link);
	const [empty, emptyFree] = [join(w.repo, "new/empty"), join(free, "new")];
	for (const folder of [empty, emptyFree]) mkdirSync(folder, { recursive: true });
	const emptyLink = join(w.base, "empty-link");
	symlinkSync(empty, emptyLink);
	const freeLink = join(w.base, "free-link");
	symlinkSync(emptyFree, freeLink);
	const said = await lead<Record<string, string>>(
		`const location = (folder) => ({ folder });
		const { update } = tools.pi.subagents.tools;
		const nothing = (await spawn({ name: "worker-null", task: "[pwd]", location: null, wait: true })).text;
		const given = (await spawn({ name: "worker-free", task: "[pwd]", location: location(${JSON.stringify(free)}), wait: true })).text;
		const start = (name, folder) => failed(spawn({ name, task: "[pwd]", location: location(folder) }));
		return {
			nothing, given,
			lead: await start("worker-lead", ${JSON.stringify(w.repo)}),
			inside: await start("worker-inside", ${JSON.stringify(join(w.repo, "sub"))}),
			link: await start("worker-link", ${JSON.stringify(link)}),
			empty: await start("worker-empty", ${JSON.stringify(empty)}),
			emptyLink: await start("worker-empty-link", ${JSON.stringify(emptyLink)}),
			emptyTaken: await start("worker-empty-taken", ${JSON.stringify(emptyFree)}),
			linkTaken: await start("worker-link-taken", ${JSON.stringify(freeLink)}),
			movedEmpty: await failed(update({ name: "worker-null", location: location(${JSON.stringify(empty)}) })),
			joinedEmpty: await failed(update({ name: "worker-null", location: location(${JSON.stringify(freeLink)}) })),
			taken: await start("worker-taken", ${JSON.stringify(free)}),
			theirs: await start("worker-theirs", nothing.trim()),
			moved: await failed(update({ name: "worker-null", location: location(${JSON.stringify(w.repo)}) })),
			back: await failed(update({ name: "worker-null", location: null })),
			joined: await failed(update({ name: "worker-null", location: location(${JSON.stringify(free)}) })),
			own: (await spawn({ name: "worker-own", task: "[own]", wait: true })).text,
			reader: await failed(spawn({ name: "researcher-lead", task: "[pwd]", location: location(${JSON.stringify(w.repo)}) })),
			names: (await trees()).map(({ record }) => record.writer.name).sort().join(),
		};`,
		{
			pwd: runs("pwd"),
			own: (seen) =>
				seen.at(-1)!.role === "toolResult"
					? says(textOf(seen.at(-1)!))
					: calls("codemode", {
							code: `return String(await tools.pi__sessions__session__configure({ location: null }).then(() => "done", String));`,
						}),
		},
	);
	assert.notEqual(said.nothing!.trim(), w.repo);
	assert.equal(said.given!.trim(), free);
	for (const key of ["lead", "inside", "link", "empty", "emptyLink", "movedEmpty"])
		assert.match(said[key]!, /is the main agent's own checkout/, key);
	for (const key of ["taken", "emptyTaken", "linkTaken", "joinedEmpty"])
		assert.match(said[key]!, /worker-free has its place in/, key);
	assert.match(said.theirs!, /is the worktree of worker-null/);
	assert.match(said.moved!, /is the main agent's own checkout/);
	assert.match(said.back!, /can't work in the main agent's folder/);
	assert.match(said.joined!, /worker-free has its place in/);
	assert.match(said.own!, /can't work in the main agent's folder/);
	assert.equal(said.reader, "done");
	assert.equal(said.names, "worker-null,worker-own");
});

it("keeps clean unmerged work of an idle writer, and never calls a skipped setup allowed", async () => {
	w.write(
		join(w.repo, "t3.json"),
		JSON.stringify({ scripts: [{ name: "Setup", command: "echo 1 > ran.txt", runOnWorktreeCreate: true }] }),
	);
	w.git("add", ".");
	w.git("commit", "--quiet", "-m", "Not on origin");
	let brief = "";
	const made = await lead<{ path: string; commit: string }>(
		`await tools.gdezan__git__worktrees__configure({ cleanup: { onNoActiveSessions: true, onPrMerged: true, inactiveDays: 1 } });
		const { text } = await spawn({ name: "worker-clean", task: "[clean]", wait: true });
		const { record } = (await trees()).find(({ record }) => record.writer?.name === "worker-clean");
		return { path: record.path, commit: text.trim() };`,
		{
			clean: (seen) => {
				brief ||= textOf(seen.find((message) => message.role === "user" && textOf(message).includes("[clean]"))!);
				return runs("echo clean > clean.txt; git add clean.txt; git commit -qm Clean; git rev-parse HEAD")(seen);
			},
		},
	);
	assert.match(
		brief,
		/was not run: .*This is no permission to run it\..*first work out which of the project's steps are safe/,
	);
	assert.doesNotMatch(brief, /then run it/);
	assert.equal(w.exists(join(made.path, "ran.txt")), false);
	await h.restart(context);
	mock.timers.enable({ apis: ["Date"], now: Date.now() + 4 * 86_400_000 });
	const { removed } = await w.held((thing, ctx) => thing.cleanup({}, ctx));
	mock.timers.reset();
	assert.deepEqual(removed, []);
	assert.equal(w.gitIn(made.path, "rev-parse", "HEAD"), made.commit);
	const result = await lead<IntegrateResult>(
		`return mine.integrate_writer({ name: "worker-clean", commit: "${made.commit}" });`,
	);
	assert.deepEqual(result, { kind: "integrated", commit: made.commit });
	assert.equal(w.exists(made.path), false);
});

it("starts one writer at a time where no worktree can be made, also when two are asked for at once", async () => {
	const bare = join(w.base, "bare");
	mkdirSync(bare);
	const said = await lead<{ both: string[]; next: string; woken: string[] }>(
		`await tools.pi__sessions__session__configure({ location: { folder: ${JSON.stringify(bare)} } });
		const start = (name) => failed(spawn({ name, task: "[slow]", wait: true }));
		const both = await Promise.all([start("worker-one"), start("worker-two")]);
		const next = await failed(spawn({ name: "worker-three", task: "[slow]", wait: true }));
		const [first] = both[0] === "done" ? ["worker-one"] : ["worker-two"];
		const woken = await Promise.all([first, "worker-three"].map((to) => failed(send({ to, message: "Go on.", wait: true }))));
		return { both, next, woken };`,
		{ slow: runs("sleep 1; pwd") },
	);
	for (const pair of [said.both, said.woken]) {
		assert.equal(pair.filter((each) => each === "done").length, 1, String(pair));
		assert.match(pair.find((each) => each !== "done")!, /starts in|is at work in/);
	}
	assert.equal(said.next, "done");
});

it("keeps the lead out of a writer's checkout, however it names its own session", async () => {
	const said = await lead<Record<string, string>>(
		`const { text } = await spawn({ name: "worker-a", task: "[pwd]", wait: true });
		const path = text.trim();
		await tools.bash({ command: "mkdir " + path + "/new && ln -s " + path + "/new ${join(w.base, "link")}" });
		const { configure } = tools.pi.sessions.session;
		const go = (folder, more) => failed(configure({ location: { folder }, ...more }));
		const session = ${JSON.stringify(h.session)};
		const answers = {
			left: await go(path), named: await go(path, { session }),
			empty: await go(path + "/new", { session }), link: await go(${JSON.stringify(join(w.base, "link"))}, { session }),
		};
		await stop({ name: "worker-a", archive: true });
		answers.archived = await go(path, { session });
		const pwd = (await tools.bash({ command: "pwd" })).output.trim();
		return { ...answers, pwd, elsewhere: await go(${JSON.stringify(w.base)}, { session }) };`,
		{ pwd: runs("pwd") },
	);
	for (const key of ["left", "named", "empty", "link", "archived"])
		assert.match(said[key]!, /is the worktree of worker-a/, key);
	assert.equal(said.pwd, w.repo);
	assert.equal(said.elsewhere, "done");
});

it("moves a writer it wakes out of an empty folder of the lead's checkout", async () => {
	const scratch = join(w.base, "scratch");
	mkdirSync(scratch);
	const inside = join(scratch, "in");
	mkdirSync(inside);
	const { first } = await lead<{ first: string }>(
		`return { first: (await spawn({ name: "worker-in", task: "[in]", location: { folder: ${JSON.stringify(inside)} }, wait: true })).text };`,
		{ in: runs("pwd") },
	);
	assert.equal(first.trim(), inside);
	// The folder it was given becomes an empty one in the lead's checkout, behind the same path.
	rmSync(inside, { recursive: true });
	mkdirSync(join(w.repo, "empty"));
	symlinkSync(join(w.repo, "empty"), inside);
	const { again } = await lead<{ again: string }>(
		`return { again: (await send({ to: "worker-in", message: "Go on.", wait: true })).text };`,
		{ in: runs("pwd > at.txt; pwd") },
	);
	assert.equal(w.exists(join(w.repo, "empty/at.txt")), false);
	assert.notEqual(again.trim(), inside, "the message gave it a worktree");
	assert.ok(w.exists(join(again.trim(), "at.txt")));
});

it("counts every folder of a checkout a writer was given as that writer's, also while it is idle", async () => {
	const free = join(w.base, "free");
	w.git("worktree", "add", "--quiet", "-b", "free", free);
	const [first, second] = [join(free, "first"), join(free, "second")];
	const plain = join(w.base, "plain");
	for (const folder of [first, second, plain]) mkdirSync(folder);
	const said = await lead<Record<string, string>>(
		`const { configure } = tools.pi.sessions.session;
		const go = (folder) => failed(configure({ location: { folder } }));
		const start = (name, folder) => failed(spawn({ name, task: "[pwd]", location: { folder }, wait: true }));
		const answers = {};
		for (const [key, own] of [["whole", ${JSON.stringify(free)}], ["untracked", ${JSON.stringify(first)}]]) {
			answers[key + "Start"] = await start("worker-" + key, own);
			answers[key + "Above"] = await go(${JSON.stringify(w.base)});
			answers[key + "Apart"] = await go(${JSON.stringify(plain)});
			answers[key + "Lead"] = await go(${JSON.stringify(second)});
			answers[key + "Writer"] = await start("worker-second", ${JSON.stringify(second)});
			await stop({ name: "worker-" + key, archive: true });
			await go(${JSON.stringify(w.repo)});
		}
		return answers;`,
		{ pwd: runs("pwd") },
	);
	for (const key of ["whole", "untracked"]) {
		assert.equal(said[`${key}Start`], "done");
		assert.equal(said[`${key}Apart`], "done", "a folder of its own is free");
		for (const who of ["Above", "Lead", "Writer"])
			assert.match(said[key + who]!, new RegExp(`worker-${key} has its place in`), key + who);
	}
});
