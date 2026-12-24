// What the drafting model is told about how commits are written here.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { changesNow, echoWorld, type Folder, newFolder, onPage, type World } from "./world.ts";

let folder: Folder & { readonly remove: () => void };
let w: World;
beforeEach(() => {
	folder = newFolder();
	folder.git("commit", "--quiet", "--allow-empty", "-m", "Start");
	folder.write("care.txt", "water\n");
});
afterEach(async () => {
	await w?.close();
	folder.remove();
});

async function told(): Promise<string> {
	const session = await w.session(folder.path);
	const { snapshot } = await changesNow(w, session);
	return (await onPage(w, session, (commits, ctx) => commits.draft({ snapshot }, ctx))).one.body;
}

it("asks for Conventional Commits, and lets the written rules win, the nearest last", async () => {
	writeFileSync(
		join(dirname(folder.path), "AGENTS.md"),
		"# Style\n\nUse tabs everywhere.\n\n# Git\n\n## Messages\n\nStart titles with the ticket.\n\n# Food\n\nNo peanuts.\n",
	);
	folder.write("CLAUDE.md", "- Never eat soup.\n- Commit titles are written in Portuguese.\n");
	folder.write("commitlint.config.js", "module.exports = { extends: ['@acme/plants'] };\n");
	w = await echoWorld();
	const pi = w.pi;
	await w.server.host.root(
		async (ctx) =>
			makeThing(
				await ctx.get(Things, {}),
				InstructionsKind,
				{
					workspace: pi,
					name: "House rules",
					input: { text: "Water the plants.\n\nBranches start with ann/." },
					by: { kind: "person", person: w.owner.person },
				},
				ctx,
			),
		context,
	);
	const text = await told();
	const order = [
		"type(scope): description",
		"They win over everything above",
		"Branches start with ann/.",
		"Start titles with the ticket.",
		"Commit titles are written in Portuguese.",
		"@acme/plants",
	].map((part) => [part, text.indexOf(part)] as const);
	assert.deepEqual(
		order.filter(([, at]) => at === -1),
		[],
	);
	assert.deepEqual(
		order,
		order.toSorted(([, a], [, b]) => a - b),
	);
	for (const other of ["tabs", "peanuts", "soup", "Water the plants"]) assert.ok(!text.includes(other), other);
});
