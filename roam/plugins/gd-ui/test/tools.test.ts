// The agents' tools through a real session worker, as a script calls them, by an agent with a new session's own role.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	PI_WORKSPACE,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { IdentityKind } from "../identity.ts";
import { type Look, lookOf } from "../pieces.ts";
import { type Sizes, sizesOf } from "../sizes.ts";

const PLUGIN = join(import.meta.dirname, "..");
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [PLUGIN] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

/** What `code` returns, run by the agent. */
async function script<T>(code: string): Promise<T> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go.", context)).status, "done");
	const { text } = h.results().at(-1)!;
	const at = text.search(/[[{]/);
	assert.notEqual(at, -1, text);
	return JSON.parse(text.slice(at)) as T;
}

it("reads the look and turns pieces on and off", async () => {
	const { before, changed, after, reset, refusal } = await script<{
		before: Look;
		changed: Look;
		after: Look;
		reset: Look;
		refusal: string;
	}>(`
		const look = tools.gdezan.gd_ui.look;
		const before = await look.config({});
		const changed = await look.configure({ archive: true, box: false });
		const after = await look.config({});
		const refusal = await look.configure({}).then(() => "none", String);
		const reset = await look.configure({ archive: false, box: true });
		return { before, changed, after, reset, refusal };
	`);
	const sizes = sizesOf({});
	assert.deepEqual(before, { ...lookOf({}), sizes });
	assert.deepEqual(changed, { ...lookOf({ archive: true, box: false }), sizes });
	assert.deepEqual(after, changed);
	assert.deepEqual(reset, before);
	assert.match(refusal, /at least one piece/);
});

it("sets a text size for one screen, within its limits, and resets it", async () => {
	const { before, changed, after, reset, refusal } = await script<{
		before: { sizes: Sizes };
		changed: { sizes: Sizes; chat: boolean };
		after: { sizes: Sizes };
		reset: { sizes: Sizes };
		refusal: string;
	}>(`
		const look = tools.gdezan.gd_ui.look;
		const before = await look.config({});
		await look.configure({ sizes: { conversation: { phone: 18 }, code: { computer: 11 } } });
		const changed = await look.configure({ sizes: { interface: { computer: 16 } } });
		const after = await look.config({});
		const refusal = await look.configure({ sizes: { code: { phone: 19 } } }).then(() => "none", String);
		const reset = await look.configure({
			sizes: { conversation: { phone: 16 }, code: { computer: 14 }, interface: { computer: 14 } },
		});
		return { before, changed, after, reset, refusal };
	`);
	assert.deepEqual(before.sizes, sizesOf({}));
	const set = sizesOf({ conversation: { phone: 18 }, code: { computer: 11 }, interface: { computer: 16 } });
	assert.deepEqual(changed.sizes, set);
	assert.equal(changed.chat, true, "the pieces stay");
	assert.deepEqual(after.sizes, set);
	assert.deepEqual(reset.sizes, sizesOf({}));
	assert.notEqual(refusal, "none", "19 px is over code's limit");
});

it("snoozes a session, lists it and wakes it", async () => {
	const { until, listed, woken, refusal } = await script<{
		until: string;
		listed: { sessions: { session: string; until: string; ended: boolean }[] };
		woken: { sessions: unknown[] };
		refusal: string;
	}>(`
		const look = tools.gdezan.gd_ui.look;
		const { until } = await look.snooze({ session: "s1", minutes: 90 });
		await look.snooze({ session: "s2", until: "2100-01-01T09:00:00Z" });
		const listed = await look.snoozed({});
		await look.wake({ session: "s1" });
		await look.wake({ session: "s2" });
		const woken = await look.snoozed({});
		const refusal = await look.snooze({ session: "s1", until: "2001-01-01T09:00:00Z" }).then(() => "none", String);
		return { until, listed, woken, refusal };
	`);
	const minutes = (Date.parse(until) - Date.now()) / 60_000;
	assert.ok(minutes > 88 && minutes <= 90, until);
	assert.deepEqual(listed.sessions, [
		{ session: "s1", until, ended: false },
		{ session: "s2", until: "2100-01-01T09:00:00.000Z", ended: false },
	]);
	assert.deepEqual(woken.sessions, []);
	assert.match(refusal, /future/);
});

async function moveIntoProject(folder: string) {
	const me = await owner(t, context);
	const project = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{
				workspace: await things.pi({}, ctx),
				name: "store",
				by: { kind: "person", person: me.person },
				input: { folder: ids.folder(folder) },
			},
			ctx,
		);
		const icons = await ctx.get(ThingsList, { workspace, kind: IdentityKind.name, from: "here" });
		await until(icons.list, ({ rows }) => rows.length === 1, within("the project icon", ctx));
		return workspace;
	}, context);
	await (await t.client(me, context)).root(async (ctx) => {
		const pi = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
		await withTicks(pi, "move")!.moveWorkspace({ workspace: h.workspace, to: project }, ctx);
	}, context);
}

it("changes another accessible project's icon without changing the current project", async () => {
	await moveIntoProject(PLUGIN);
	const me = await owner(t, context);
	const other = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{
				workspace: await things.pi({}, ctx),
				name: "other",
				by: { kind: "person", person: me.person },
				input: { folder: ids.folder(PLUGIN) },
			},
			ctx,
		);
		const icons = await ctx.get(ThingsList, { workspace, kind: IdentityKind.name, from: "here" });
		await until(icons.list, ({ rows }) => rows.length === 1, within("the other icon", ctx));
		return workspace;
	}, context);
	await (await t.client(me, context)).root(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: other }), "share")!;
		await share.setRole({ party: { kind: "agent", session: h.session }, role: "editor" }, ctx);
	}, context);
	const result = await script(`
		const icons = tools.gdezan.gd_ui.identity;
		await icons.set({ workspace: "${other}", icon: "globe" });
		const current = (await icons.read({})).icon;
		const other = (await icons.read({ workspace: "${other}" })).icon;
		const files = await icons.images({ workspace: "${other}", query: "chevron.svg" });
		const image = await icons.preview({ workspace: "${other}", path: "chevron.svg" });
		await icons.set({ workspace: "${other}", icon: { path: image.path, revision: image.revision } });
		const savedImage = (await icons.read({ workspace: "${other}" })).icon;
		await icons.reset({ workspace: "${other}" });
		return { current, other, files, image: image.path, savedImage: savedImage.path, after: (await icons.read({ workspace: "${other}" })).icon };
	`);
	assert.deepEqual(result, {
		current: null,
		other: "globe",
		files: { paths: ["chevron.svg"], truncated: false },
		image: "chevron.svg",
		savedImage: "chevron.svg",
		after: null,
	});
	await (await t.client(me, context)).root(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: other }), "share")!;
		await share.setRole({ party: { kind: "agent", session: h.session }, role: "viewer" }, ctx);
	}, context);
	const refused = await script(`
		const icons = tools.gdezan.gd_ui.identity;
		return { read: (await icons.read({ workspace: "${other}" })).icon,
			write: await icons.set({ workspace: "${other}", icon: "globe" }).then(() => "allowed", String) };
	`);
	assert.equal((refused as { read: unknown }).read, null);
	assert.notEqual((refused as { write: string }).write, "allowed");
});

const missingPixels = "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAAAAAAAAAAAAAAAAAElFTkSuQmCC";
const yellow =
	"iVBORw0KGgoAAAANSUhEUgAAAEAAAABAAQMAAACQp+OdAAAAA1BMVEX//wCKxvRFAAAAD0lEQVQoz2NgGAWjgHwAAAJAAAGMxat3AAAAAElFTkSuQmCC";

it("reads, changes and resets the current project's sidebar icon through code mode", async () => {
	await moveIntoProject(PLUGIN);
	const result = await script(`
		const icons = tools.gdezan.gd_ui.identity;
		const before = await icons.read({});
		await icons.set({ icon: "globe" });
		const rejects = png => icons.set({ icon: { png } }).then(() => false, () => true);
		const truncated = await rejects("iVBORw0KGgoAAA==");
		const rejected = await rejects("${missingPixels}");
		const saved = await icons.read({});
		await icons.set({ icon: { png: "${yellow}" } });
		const image = await icons.read({});
		await icons.reset({});
		return {
			before: before.icon, offered: before.choices.includes("globe"), truncated, rejected,
			saved: saved.icon, image: image.icon, after: (await icons.read({})).icon,
		};
	`);
	assert.deepEqual(result, {
		before: null,
		offered: true,
		truncated: true,
		rejected: true,
		saved: "globe",
		image: { png: yellow },
		after: null,
	});
});

it("searches and previews only project image files and refuses unsafe replacements", async (test) => {
	const root = await mkdtemp(join(tmpdir(), "project-icons-"));
	test.after(() => rm(root, { recursive: true, force: true }));
	const folder = join(root, "project");
	const png = Buffer.from(yellow, "base64");
	await mkdir(join(folder, "assets"), { recursive: true });
	await writeFile(join(folder, "assets/Logo.PNG"), png);
	await writeFile(join(folder, "notes.txt"), png);
	await writeFile(join(root, "outside.png"), png);
	await symlink(root, join(folder, "link"), "junction");
	if (process.platform !== "win32") await symlink(join(root, "outside.png"), join(folder, "alias.png"));
	await moveIntoProject(folder);
	const use = await script(`
		const icons = tools.gdezan.gd_ui.identity;
		const list = await icons.images({});
		const search = await icons.images({ query: "assets/logo" });
		const icon = { path: "assets/Logo.PNG" };
		const preview = await icons.preview(icon);
		await icons.set({ icon });
		return { list, search, preview: { path: preview.path, mime: preview.mime, data: preview.data },
			icon: (await icons.read({})).icon };
	`);
	const list = { paths: ["assets/Logo.PNG"], truncated: false };
	const preview = { path: list.paths[0], mime: "image/png", data: yellow };
	assert.deepEqual(use, { list, search: list, preview, icon: preview });
	await writeFile(join(folder, "huge.png"), Buffer.concat([png, Buffer.alloc(1024 * 1024)]));
	await writeFile(join(folder, "fake.png"), "not an image");
	const large = Buffer.from(png);
	large.writeUInt32BE(1000000, 16);
	await writeFile(join(folder, "oversized.png"), large);
	await writeFile(join(folder, "bad.png"), Buffer.from(missingPixels, "base64"));
	await writeFile(
		join(folder, "unsafe.svg"),
		'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
	);
	const paths = [
		"../outside.png",
		"link/outside.png",
		"alias.png",
		"notes.txt",
		"assets/../assets/Logo.PNG",
		"/outside.png",
		"C:/outside.png",
		"huge.png",
		"oversized.png",
		"fake.png",
		"bad.png",
		"unsafe.svg",
	];
	const result = await script(`
		const icons = tools.gdezan.gd_ui.identity;
		const allowed = [];
		for (const path of ${JSON.stringify(paths)}) {
			try { await icons.preview({ path }); allowed.push("preview: " + path); } catch {}
			try { await icons.set({ icon: { path } }); allowed.push("set: " + path); } catch {}
		}
		return { allowed, icon: (await icons.read({})).icon };
	`);
	assert.deepEqual(result, { allowed: [], icon: preview });
});

it("protects an agent's project icon preview from changes before save", async (test) => {
	const folder = await mkdtemp(join(tmpdir(), "icon-revision-"));
	test.after(() => rm(folder, { recursive: true, force: true }));
	const source = join(folder, "logo.svg");
	const logo = `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="g"><stop offset="0" stop-color="blue"/></linearGradient></defs><path d="M0 0h32v32H0z" fill="url(#g)" style="stroke:white;stroke-width:2"/></svg>`;
	await writeFile(source, logo);
	await moveIntoProject(folder);
	const { revision } = await script<{ revision: string }>(`
		const icons = tools.gdezan.gd_ui.identity;
		await icons.set({ icon: "globe" });
		return await icons.preview({ path: "logo.svg" });
	`);
	assert.ok(revision);
	await writeFile(source, logo.replace("blue", "red"));
	const result = await script(`
		const icons = tools.gdezan.gd_ui.identity;
		const path = "logo.svg";
		const error = await icons.set({ icon: { path, revision: ${JSON.stringify(revision)} } }).then(() => "none", String);
		const saved = (await icons.read({})).icon;
		const fresh = await icons.preview({ path });
		await icons.set({ icon: { path, revision: fresh.revision } });
		return { stale: error.includes("changed"), saved, latest: (await icons.read({})).icon.data === fresh.data };
	`);
	assert.deepEqual(result, { stale: true, saved: "globe", latest: true });
});

it("rejects active SVG and malformed ICO and GIF in both preview and save", async (test) => {
	const folder = await mkdtemp(join(tmpdir(), "icon-files-"));
	test.after(() => rm(folder, { recursive: true, force: true }));
	await moveIntoProject(folder);
	const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
	const gif = Buffer.from("R0lGODlhAQABAPAAAAAAAAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==", "base64");
	const dib = Buffer.from(
		"AAABAAEAAQEAAAEAIAAwAAAAFgAAACgAAAABAAAAAgAAAAEAIAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AAAAAA==",
		"base64",
	);
	const png = Buffer.from(yellow, "base64");
	const ico = Buffer.concat([Buffer.from("00000100010040400000010020000000000016000000", "hex"), png]);
	ico.writeUInt32LE(png.length, 14);
	for (const [name, data] of [
		["valid.ico", ico],
		["bitmap.ico", dib],
		["valid.gif", gif],
	] as const)
		await writeFile(join(folder, name), data);
	const two = Buffer.concat([
		Buffer.from("000001000200", "hex"),
		dib.subarray(6, 22),
		ico.subarray(6, 22),
		dib.subarray(22),
	]);
	two.writeUInt32LE(38, 18);
	two.writeUInt32LE(10000, 34);
	const bad: Record<string, string | Buffer> = {
		"prefixed.svg": svg('<svg.x:script xmlns:svg.x="http://www.w3.org/2000/svg">alert(1)</svg.x:script>'),
		"escaped.svg": svg(String.raw`<path style="fill:u\72l(https://example.org/logo)"/>`),
		"css.svg": svg(String.raw`<style>path {fill: u\72l(https://example.org/logo)}</style>`),
		"animation.svg": svg('<animate attributeName="x"/>'),
		"handler.svg": svg('<g onclick="run()"/>'),
		"style.svg": svg('<path style="fill:url(#gradient)"/>'),
		"xlink.svg": svg('<use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="https://example.org/"/>'),
		"link.svg": svg('<use href="&#104;ttps://example.org/logo"/>'),
		"nest.svg": svg("<g><path></g></path>"),
		"second.ico": two,
		"junk.ico": Buffer.concat([dib.subarray(0, 22), Buffer.alloc(48)]),
		"tiny.ico": Buffer.concat([dib.subarray(0, 14), Buffer.from([40, 0, 0, 0]), dib.subarray(18, 62)]),
		"broken.ico": Buffer.concat([ico.subarray(0, 22), Buffer.alloc(png.length, 255)]),
		"noframe.gif": Buffer.concat([gif.subarray(0, 19), Buffer.from([0x3b])]),
		"short.gif": gif.subarray(0, -1),
		"block.gif": Buffer.concat([gif.subarray(0, -5), Buffer.from([10, 0, 0x3b])]),
	};
	for (const [name, data] of Object.entries(bad)) await writeFile(join(folder, name), data);
	const allowed = await script(`
		const icons = tools.gdezan.gd_ui.identity;
		for (const path of ["valid.gif", "valid.ico", "bitmap.ico"]) await icons.set({ icon: { path } });
		const allowed = [];
		for (const path of ${JSON.stringify(Object.keys(bad))}) {
			try { await icons.preview({ path }); allowed.push("preview: " + path); } catch {}
			try { await icons.set({ icon: { path } }); allowed.push("set: " + path); } catch {}
		}
		return allowed;
	`);
	assert.deepEqual(allowed, []);
});
