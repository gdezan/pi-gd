// The two tools on a real session's agent: which images they find, and the call each came from.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, ThingsList, until } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { LIST_TOOL, SHOW_TOOL } from "../contract.ts";
import { BEFORE, DESIGN, LOGO, RESULT } from "./drawing.ts";

const PLUGIN = join(import.meta.dirname, "..");
let t: TestServer;
let h: TestHarness;
let folder: string;

beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	folder = await realpath(await mkdtemp(join(tmpdir(), "images-")));
	const machine = await t.host.root(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const list = await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" });
		return (await until(list.list, ({ rows }) => rows.length > 0, within("this device", ctx))).rows[0]!.thing;
	}, context);
	h = await testHarness(
		t,
		{
			plugins: [
				PLUGIN,
				...["providers", "mentions", "tools", "environments", "model-tools"].map((name) => builtInPlugin(name)),
			],
			location: { machine: machine as MachineId, folder: ids.folder(folder) },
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
		await rm(folder, { recursive: true, force: true });
	}
});

async function call(tool: string, args: Record<string, unknown>) {
	h.respond([
		fauxAssistantMessage([fauxToolCall(tool, args as never)], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go on.", context)).status, "done");
	return h.results().at(-1)!;
}
const show = async (...images: readonly { label: string; path?: string; image?: string }[]) =>
	(await call(SHOW_TOOL, { title: "Notes list", images })).text.split("\n").slice(1);

it("finds each image's own call, whichever tool made it", async () => {
	await writeFile(join(folder, "before.png"), BEFORE);
	await writeFile(join(folder, "stored.png"), DESIGN);
	await writeFile(join(folder, "logo.png"), LOGO);
	await call("read", { path: "before.png" });
	await call("bash", { command: "cat stored.png > design.png" });
	await call("read", { path: "logo.png" });
	const script = await call("codemode", {
		code: `return await tools.read({ path: "${folder}/logo.png" }).then(() => "seen");`,
	});
	assert.match(script.text, /seen/);
	assert.deepEqual(
		await show(
			{ label: "Before", path: "before.png" },
			{ label: "Design", path: `${folder}/design.png` },
			{ label: "Stored", path: "stored.png" },
			{ label: "Result", path: "gone.png" },
		),
		[
			"1. Before: shown, from read",
			"2. Design: shown, from bash",
			"3. Stored: shown, from bash",
			"4. Result: not found, shown as unavailable, no call names it",
		],
	);
	const { text } = await call(LIST_TOOL, {});
	const lines = text.split("\n");
	assert.match(lines[0]!, /^file .*\/logo\.png: from codemode, /);
	assert.match(lines[1]!, /^image \d+\.0\.\d+: .*\/logo\.png, from read, /);
	assert.match(lines[2]!, /^image \d+\.0\.\d+: .*\/before\.png, from read, /);
	assert.equal(lines.length, 3);
});

it("keeps what was read apart from what overwrote it", async () => {
	await writeFile(join(folder, "shot.png"), BEFORE);
	await writeFile(join(folder, "next.png"), RESULT);
	await call("read", { path: "shot.png" });
	const before = /^image (\S+):/.exec((await call(LIST_TOOL, {})).text)![1]!;
	await call("bash", { command: "cat next.png > shot.png" });
	await call("bash", { command: "ls -l shot.png" });
	assert.deepEqual(await show({ label: "Before", image: before }, { label: "After", path: "shot.png" }), [
		"1. Before: shown, from read",
		"2. After: shown, from bash",
	]);
	assert.deepEqual(await show({ label: "Before", image: before }, { label: "Never", image: "999999.0.0" }), [
		"1. Before: shown, from read",
		"2. Never: not found, shown as unavailable, no call names it",
	]);
});

it("finds each of two images read in one message by its listed id", async () => {
	await writeFile(join(folder, "before.png"), BEFORE);
	await writeFile(join(folder, "after.png"), RESULT);
	h.respond([
		fauxAssistantMessage(
			[fauxToolCall("read", { path: "before.png" }), fauxToolCall("read", { path: "after.png" })],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Look at both.", context)).status, "done");
	const listed = (await call(LIST_TOOL, {})).text;
	const idOf = (name: string) => new RegExp(`^image (\\S+): .*/${name}, from read`, "m").exec(listed)![1]!;
	assert.deepEqual(
		await show({ label: "Before", image: idOf("before.png") }, { label: "After", image: idOf("after.png") }),
		["1. Before: shown, from read", "2. After: shown, from read"],
	);
});

it("refuses an image named twice or not at all", async () => {
	const both = await call(SHOW_TOOL, {
		title: "Notes",
		images: [{ label: "A", path: "a.png", image: "1.0.0" }, { label: "B" }],
	});
	assert.equal(both.isError, true);
	assert.match(both.text, /Image 1 needs either/);
});

it("finds what a script generated, and what it showed", async () => {
	await writeFile(join(folder, "shown.png"), RESULT);
	const { text } = await call("codemode", {
		code: `const models = await tools.pi__model_tools__tools__models({ type: "image" });
			const { provider, models: [{ model }] } = models[0];
			const { images } = await tools.pi__model_tools__tools__generate_images({
				provider, model, input: [{ type: "text", text: "The notes list" }],
			});
			image(await tools.read({ path: "shown.png" }));
			return images[0].path;`,
	});
	// What it returned, and where Pi keeps what it showed.
	const path = /\/[^"\s]+-image\.png/.exec(text)?.[0];
	const kept = /Image saved to (\S+)/.exec(text)?.[1];
	assert.ok(path && kept, text);
	const image = /^image (\S+): from codemode/.exec((await call(LIST_TOOL, {})).text)?.[1];
	assert.ok(image);
	assert.deepEqual(await show({ label: "Design", path }, { label: "Result", image }, { label: "Kept", path: kept }), [
		"1. Design: shown, from codemode",
		"2. Result: shown, from codemode",
		"3. Kept: shown, from codemode",
	]);
});
