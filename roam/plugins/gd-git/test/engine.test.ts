// Commits on a real session worker in a real repository: what ends up in each commit, byte for byte.
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type KindName,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { ids, within } from "@earendil-works/pi-roam/v1/testing";
import { changesNow, type Folder, hook, newFolder, onPage, runNow, type World, world } from "./world.ts";

const numbered = (count: number, change: (line: number) => string | undefined = () => undefined, end = "\n") =>
	Array.from({ length: count }, (_, at) => change(at + 1) ?? `line ${at + 1}`).join("\n") + end;
/** The same rows again and again, where a patch placed by its text alone lands in the wrong spot. */
const repeated = (marks: readonly number[]) =>
	Array.from(
		{ length: 12 },
		(_, at) => `row {\n  a\n  b\n  c\n  d\n  e\n  f\n${marks.includes(at) ? `  mark ${at}\n` : ""}}`,
	).join("\n");

const DRAFT = JSON.stringify({
	one: { title: "Water and feed the plants.", body: "Both were overdue." },
	split: [
		{ title: "Water the plants", body: "", changes: ["F1.1", "F2"] },
		{ title: "Feed the plants", body: "They were hungry.", changes: ["F1.2", "F99", "F2"] },
	],
	why: "",
	pull: { title: "Plant care", body: "- Water\n- Food" },
	branch: "Plant care!",
});

let folder: Folder & { readonly remove: () => void };
let w: World;
beforeEach(() => {
	folder = newFolder();
	folder.write("care.txt", numbered(40));
	folder.write("old name.txt", numbered(20));
	folder.write("gone.txt", "bye\n");
	folder.git("add", ".");
	folder.git("commit", "--quiet", "-m", "Start");
	folder.git("push", "--quiet", "origin", "main");
	folder.git(
		"fetch",
		"--quiet",
		folder.git("config", "remote.origin.pushurl").trim(),
		"main:refs/remotes/origin/main",
	);
});
afterEach(async () => {
	await w?.close();
	folder.remove();
});

const show = (ref: string, path: string) => folder.git("show", `${ref}:${path}`);
const titles = (range: string) => folder.git("log", "--reverse", "--format=%s", range).trim().split("\n");

it("drafts a split, and commits, pushes and opens the pull request it reviewed", async () => {
	folder.write(
		"care.txt",
		numbered(40, (line) => (line === 3 ? "water" : line === 30 ? "food" : undefined)),
	);
	folder.write("notes.md", "Water on Mondays\n");
	w = await world([DRAFT]);
	const session = await w.session(folder.path);
	const { repository, snapshot, files } = await changesNow(w, session);
	assert.equal(repository.branch, "main");
	assert.equal(repository.pulls, "ready");
	assert.deepEqual(
		files.map(({ path, status, hunks }) => [path, status, hunks.map(({ from, to }) => [from, to])]),
		[
			[
				"care.txt",
				"modified",
				[
					[3, 3],
					[30, 30],
				],
			],
			["notes.md", "added", []],
		],
	);

	const draft = await onPage(w, session, (commits, ctx) => commits.draft({ snapshot }, ctx));
	const { split } = await onPage(w, session, (commits, ctx) => commits.split({ snapshot }, ctx));
	assert.equal(draft.one.title, "Water and feed the plants");
	assert.deepEqual(
		split.map(({ title, changes }) => [title, changes]),
		[
			["Water the plants", ["care.txt#1", "notes.md"]],
			["Feed the plants", ["care.txt#2"]],
		],
	);
	assert.equal(draft.branch, "plant-care");

	// The agent goes on writing while the person reads.
	folder.write("notes.md", "Water on Mondays\nand Fridays\n");
	const run = await runNow(w, session, {
		snapshot,
		commits: [...split],
		upTo: "pull",
		pull: draft.pull,
		branch: draft.branch,
	});
	assert.equal(run.problem, "");
	assert.equal(run.state, "done");
	assert.deepEqual(run.pull, { number: 42, url: "https://github.com/acme/plants/pull/42" });
	assert.deepEqual(titles("main..plant-care"), ["Water the plants", "Feed the plants"]);
	assert.equal(
		show("plant-care~1", "care.txt"),
		numbered(40, (line) => (line === 3 ? "water" : undefined)),
	);
	assert.equal(show("plant-care", "notes.md"), "Water on Mondays\n");
	assert.equal(folder.git("status", "--porcelain"), " M notes.md\n");
	assert.equal(
		folder.git("ls-remote", folder.git("config", "remote.origin.pushurl").trim(), "plant-care").slice(0, 40),
		run.steps[1]!.sha,
	);
	const [pull] = folder.pulls();
	assert.deepEqual(
		[pull!["head"], pull!["base"], pull!["title"], pull!["body"]],
		["plant-care", "main", "Plant care", "- Water\n- Food"],
	);

	const after = await onPage(w, session, async (commits) => commits.repository.value);
	assert.deepEqual([after?.branch, after?.pull?.number, after?.ahead, after?.dirty], ["plant-care", 42, 0, true]);
});

it("shows no read of the folder the session has left, however late that read ends", async () => {
	const other = newFolder();
	other.write("tides.txt", "high\n");
	other.git("add", ".");
	other.git("commit", "--quiet", "-m", "Start");
	other.git("switch", "--quiet", "--create", "tides");
	// While `hold` is there, a snapshot of the first folder waits in a filter that says `held`.
	const [hold, held] = ["hold", "held"].map((name) => join(dirname(folder.path), name)) as [string, string];
	folder.write(".git/info/attributes", "slow.txt filter=slow\n");
	folder.git("config", "filter.slow.clean", `touch '${held}'; while [ -e '${hold}' ]; do sleep 0.05; done; cat`);
	folder.write("slow.txt", "1\n");
	try {
		w = await world([]);
		const session = await w.session(folder.path);
		await onPage(w, session, (commits, ctx) => commits.refresh({}, ctx));
		writeFileSync(hold, "");
		const late = changesNow(w, session);
		// The wait ends with a case that timed out, and with `hold`, which a case that failed removes.
		const { abortSignal } = within("the filter to hold the read", context);
		const holding = async () => {
			while (existsSync(hold) && !existsSync(held)) {
				abortSignal!.throwIfAborted();
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
		};
		await Promise.race([holding(), late.then(() => assert.fail("the read did not wait in the filter"))]);

		await (await w.server.client(w.owner, context)).root(async (ctx) => {
			const first = async (workspace: string, kind: KindName) => {
				const list = await ctx.get(ThingsList, { workspace: workspace as typeof w.pi, kind, from: "" });
				return (await until(list.list, ({ rows }) => rows.length > 0, within(kind, ctx))).rows[0]!;
			};
			const thing = idOf(AgentKind, await first(session, AgentKind.name))!;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing });
			const machine = idOf(Machine, await first(w.pi, Machine.name))!;
			await withTicks(agent, "configure")!.moveLocation(
				{ location: { machine, folder: ids.folder(other.path) } },
				ctx,
			);
		}, context);
		const shown = () =>
			onPage(w, session, (commits, ctx) =>
				until(commits.repository, (now) => now?.branch === "tides", within("the new folder", ctx)),
			);
		await shown();

		rmSync(hold);
		assert.equal((await late).repository.branch, "main");
		assert.equal((await onPage(w, session, async (commits) => commits.repository.value))?.branch, "tides");
	} finally {
		rmSync(hold, { force: true });
		other.remove();
	}
});

it("commits renames, deletions, odd names, binaries and divided files exactly, and leaves the rest", async () => {
	folder.write("rows.txt", repeated([]));
	folder.write("dos.txt", "one\r\ntwo\r\nthree\r\n");
	folder.git("add", ".");
	folder.git("commit", "--quiet", "-m", "Rows");
	const marks = [1, 4, 7, 10];
	folder.write("rows.txt", repeated(marks));
	folder.write("dos.txt", "one\r\n2\r\nthree\r\n");
	folder.write("né w/a#1 file.txt", "no newline at the end");
	folder.write("seed.bin", new Uint8Array([0, 255, 0, 13, 10, 0]));
	folder.write("left.txt", "not yet\n");
	folder.git("mv", "old name.txt", "new name.txt");
	folder.git("rm", "--quiet", "gone.txt");
	const wanted = folder.read("rows.txt");
	w = await world(["{}"]);
	const session = await w.session(folder.path);
	const { snapshot, files } = await changesNow(w, session);
	assert.equal(files.find(({ path }) => path === "new name.txt")?.previous, "old name.txt");
	const others = files.map(({ path }) => path).filter((path) => path !== "rows.txt" && path !== "left.txt");
	const part = (title: string, ...changes: string[]) => ({ title, body: "", changes });
	const run = await runNow(w, session, {
		snapshot,
		commits: [
			part("Last row", "rows.txt#4"),
			part("Middle", "rows.txt#2", ...others),
			part("The rest", "rows.txt#1", "rows.txt#3"),
		],
		upTo: "commit",
	});
	assert.equal(run.problem, "");
	assert.equal(show("HEAD~2", "rows.txt"), repeated([10]));
	assert.equal(show("HEAD~1", "rows.txt"), repeated([4, 10]));
	assert.equal(show("HEAD", "rows.txt"), wanted);
	assert.equal(show("HEAD", "dos.txt"), "one\r\n2\r\nthree\r\n");
	assert.equal(show("HEAD", "né w/a#1 file.txt"), "no newline at the end");
	assert.equal(folder.git("ls-files", "old name.txt", "gone.txt", "new name.txt"), "new name.txt\n");
	assert.equal(folder.git("status", "--porcelain"), "?? left.txt\n");
	assert.deepEqual(folder.git("branch", "--format=%(refname:short)").trim(), "main");
});

it("stops at a hook that refuses, keeps what was made, and says what the hook said", async () => {
	folder.write("one.txt", "1\n");
	folder.write("two.txt", "2\n");
	hook(folder, "commit-msg", 'if grep -q Second "$1"; then echo "No seconds here" >&2; exit 1; fi');
	w = await world(["{}"]);
	const session = await w.session(folder.path);
	const { snapshot } = await changesNow(w, session);
	const commits = [
		{
			title: "First",
			body: "A paragraph long enough that git's own width would have to fold it somewhere in the middle.",
			changes: ["one.txt"],
		},
		{ title: "Second", body: "", changes: ["two.txt"] },
	];
	const run = await runNow(w, session, { snapshot, commits, upTo: "push" });
	assert.equal(run.state, "failed");
	assert.match(run.problem, /No seconds here/);
	assert.deepEqual(
		run.steps.map(({ state }) => state),
		["done", "failed", "waiting"],
	);
	assert.equal(titles("HEAD").at(-1), "First");
	assert.ok(
		folder
			.git("log", "-1", "--format=%b")
			.split("\n")
			.every((line) => line.length <= 72),
	);
	assert.equal(folder.git("status", "--porcelain"), "?? two.txt\n");
	const again = await changesNow(w, session);
	assert.deepEqual([again.repository.ahead, again.files.map(({ path }) => path)], [1, ["two.txt"]]);
	await assert.rejects(
		runNow(w, session, { snapshot, commits: [commits[1]!], upTo: "commit" }),
		/branch has moved|branch moved/,
	);
});

it("refuses while a merge is under way, and says so when the model gives no draft", async () => {
	folder.write("one.txt", "1\n");
	w = await world(["I can't do that."]);
	const session = await w.session(folder.path);
	const { snapshot } = await changesNow(w, session);
	await assert.rejects(
		onPage(w, session, (commits, ctx) => commits.draft({ snapshot }, ctx)),
		/no draft/,
	);
	folder.git("stash", "--include-untracked", "--quiet");
	folder.git("switch", "--quiet", "--create", "side");
	folder.write("care.txt", "side\n");
	folder.git("commit", "--quiet", "--all", "-m", "Side");
	folder.git("switch", "--quiet", "main");
	folder.write("care.txt", "main\n");
	folder.git("commit", "--quiet", "--all", "-m", "Main");
	assert.throws(() => folder.git("merge", "side"));
	const { repository } = await changesNow(w, session).catch(() => ({ repository: undefined }));
	assert.equal(repository?.blocked, "conflicts");
});
