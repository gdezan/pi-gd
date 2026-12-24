// The agents' tools, called from a script by a session's own agent, in the repository it works in.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { byAgent, type Folder, newFolder, type World, world } from "./world.ts";

const DRAFT = JSON.stringify({
	one: { title: "Care for the plants", body: "" },
	split: [
		{ title: "Water the plants", body: "", changes: ["F1.1"] },
		{ title: "Note the days", body: "", changes: ["F1.2", "F2"] },
	],
	pull: { title: "Plant care", body: "- Water" },
	branch: "plant-care",
});
const lines = (changed: Record<number, string>) =>
	`${Array.from({ length: 40 }, (_, at) => changed[at + 1] ?? `line ${at + 1}`).join("\n")}\n`;

let folder: Folder & { readonly remove: () => void };
let w: World;
beforeEach(() => {
	folder = newFolder();
	folder.write("care.txt", lines({}));
	folder.git("add", ".");
	folder.git("commit", "--quiet", "-m", "Start");
	folder.write("care.txt", lines({ 3: "water", 30: "days" }));
	folder.write("notes.md", "Mondays\n");
});
afterEach(async () => {
	await w?.close();
	folder.remove();
});

it("lets an agent read, draft, commit in parts and change the settings, as a person does in the dialog", async () => {
	w = await world([DRAFT]);
	const code = `
		const git = tools.gdezan.commits.git;
		const before = await git.config({});
		const configured = await git.configure({ upTo: "commit", instructions: "Short titles" });
		const none = await git.configure({}).then(() => "none", String);
		const { snapshot, files, repository, run } = await git.changes({});
		const draft = await git.draft({ snapshot, instead: ["Old words"] });
		const { split, why } = await git.split({ snapshot });
		const twice = await git.commit({ snapshot, upTo: "commit", commits: [split[0], draft.one] }).then(() => "none", String);
		const [first, second] = split;
		const made = await git.commit({ snapshot, upTo: "commit", commits: [first, { ...second, changes: ["care.txt#2"] }] });
		const after = await git.changes({});
		return { before, configured, none, files: files.map((file) => [file.path, file.hunks.length]), branch: repository.branch, run,
			why, twice, made, left: after.files.map((file) => file.path), last: after.run.id };`;
	const { made, ...said } = await byAgent(w, folder, code);
	assert.deepEqual(said, {
		before: { upTo: "pull", instructions: "" },
		configured: { upTo: "commit", instructions: "Short titles" },
		none: said["none"],
		files: [
			["care.txt", 2],
			["notes.md", 0],
		],
		branch: "main",
		run: null,
		why: "",
		twice: said["twice"],
		left: ["notes.md"],
		last: (made as { id: string }).id,
	});
	assert.match(String(said["none"]), /at least one field/);
	assert.match(String(said["twice"]), /care\.txt#1 is in two commits/);
	assert.deepEqual([(made as { state: string }).state, (made as { by: string }).by], ["done", "agent"]);
	assert.equal(folder.git("log", "--reverse", "--format=%s"), "Start\nWater the plants\nNote the days\n");
	assert.equal(folder.git("show", "HEAD~1:care.txt"), lines({ 3: "water" }));
});
