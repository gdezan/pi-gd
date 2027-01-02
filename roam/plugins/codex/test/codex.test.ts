import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { zstdDecompressSync } from "node:zlib";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type ExecutionEnv,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type HookApi,
	NodeExecutionEnv,
} from "@earendil-works/pi-roam/v1/worker";
import { AudioCache } from "../audio-cache.ts";
import { CodexTransport } from "../codex-transport.ts";
import { CodexKind, CodexToolsKind, ConversationCodex, DEFAULT_SETTINGS } from "../contract.ts";
import { image } from "../media/image.ts";
import { sound } from "../media/sound.ts";
import { HostedVideoDecoder, LocalFfmpegDecoder, video } from "../media/video.ts";
import { projectAudio, rewrite } from "../request-pipeline.ts";
import { type Media, MediaFiles } from "../tools.ts";
import { choose, login } from "./login.ts";

const PLUGIN = join(import.meta.dirname, "..");
const call = (code: string) => ({
	type: "function_call",
	name: "codemode",
	arguments: JSON.stringify({ code }),
	status: "completed",
});
const done = {
	type: "message",
	role: "assistant",
	content: [{ type: "output_text", text: "Done." }],
	status: "completed",
};
function stream(step: object, i: number) {
	const id = `resp_${i}`;
	const item = { ...step, id: `fc_${i}`, call_id: `call_${i}` };
	const events = [
		{ type: "response.created", response: { id } },
		{ type: "response.output_item.added", item, output_index: 0 },
		{ type: "response.output_item.done", item, output_index: 0 },
		{ type: "response.completed", response: { id, status: "completed", output: [item] } },
	];
	return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), {
		headers: { "content-type": "text/event-stream" },
	});
}
for (const provider of ["openai", "openai-codex"])
	it(`${provider} takes the start choice, keeps one deadline across a tool call and restores the level after a worker restart`, async (t) => {
		const server = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
		const { model, workspace } = await login(server, provider);
		const h = await testHarness(
			server,
			{
				plugins: [PLUGIN, builtInPlugin("providers"), builtInPlugin("tools"), builtInPlugin("mentions")],
				settings: "agent thing",
			},
			context,
		);
		t.after(() => h.close(context));
		t.after(() => server.close(context));
		const client = await server.client(await owner(server, context), context);
		await client.root(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace, kind: CodexKind.name, from: "" });
			const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("mode", ctx))).rows;
			const mode = await ctx.get(CodexKind.contract, { workspace, thing: idOf(CodexKind, row!)! });
			await withTicks(mode, "start")!.pending({ workspace, choice: model }, ctx);
		}, context);
		const requests: {
			service_tier?: string;
			text?: { verbosity?: string };
			reasoning: { effort: string };
			input: { type?: string; output?: unknown }[];
		}[] = [];
		const steps = [
			call(`const next = tools.gdezan__codex__codex__next;
             return {
                 status: await tools.gdezan__codex__codex__status({}),
                 before: await next({}), after: await next({on:true}),
                 read: await next({}), cleared: await next({on:false})
             }`),
			done,
			call(
				"return await tools.gdezan__codex__codex__configure({persistent:false,speed:'priority',verbosity:'low'})",
			),
			done,
			call("return await tools.gdezan__codex__codex__configure({persistent:true})"),
			done,
		];
		t.mock.method(globalThis, "WebSocket", () => {
			throw new Error("Use SSE");
		});
		const original = globalThis.fetch;
		t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init: RequestInit) => {
			if (!/^https:\/\/(api.openai.com|chatgpt.com)\//.test(String(url))) return original(url, init);
			requests.push(
				JSON.parse(init.body instanceof Uint8Array ? zstdDecompressSync(init.body).toString() : String(init.body)),
			);
			return stream(steps.shift() ?? done, requests.length);
		});
		const conversation = await choose(server, h.session, model);
		await h.host.root(async (ctx) => {
			const ref = await ctx.get(ConversationCodex, { session: h.session, conversation });
			const updated = await withTicks(ref, "configure")!.change({ speed: "priority" }, ctx);
			assert.equal(updated.config.speed, "priority");
		}, context);
		const ask = async () => {
			const r = await h.ask("Check it.", context);
			assert.equal(r.status, "done", JSON.stringify(r));
		};
		await ask();
		const deadline = (i: number) => JSON.stringify(requests[i]?.input).match(/Task deadline: (\S+Z)/)?.[1];
		assert.deepEqual(
			requests.map((r) => r.reasoning.effort),
			["disabled", "disabled"],
		);
		assert.equal(requests[0]?.service_tier, "priority");
		assert.ok(deadline(0));
		assert.equal(deadline(0), deadline(1));
		const result = String(requests[1]?.input.find((i) => i.type?.endsWith("_call_output"))?.output);
		const { status, before, after, read, cleared } = JSON.parse(result.slice(result.indexOf("{")));
		assert.deepEqual(status, {
			model,
			available: true,
			persistent: true,
			config: { persistent: model, speed: "priority", verbosity: null },
			lastRequest: {
				speed: "priority",
				verbosity: "default",
				audioClips: 0,
				omitted: 0,
				number: 1,
				effort: "disabled",
				deadline: deadline(0),
			},
		});
		assert.deepEqual(
			[before, after, read, cleared],
			[{ choice: null }, { choice: model }, { choice: model }, { choice: null }],
		);
		await h.restart(context);
		await ask();
		await ask();
		assert.deepEqual(
			requests.map((r) => r.reasoning.effort),
			["disabled", "disabled", "disabled", "high", "high", "disabled"],
		);
		assert.equal(requests[3]?.service_tier, "priority");
		assert.equal(requests[5]?.text?.verbosity, "low");
		assert.notEqual(deadline(0), deadline(2));
		assert.equal(deadline(3), undefined);
		assert.deepEqual(h.errors, []);
	});

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const WAV = Buffer.from(
	"524946462800000057415645666d7420100000000100020080bb000000ee0200040010006461746104000000abcd1234",
	"hex",
);
const rpc = (result: object) =>
	new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result })}\n\n`, {
		headers: { "content-type": "text/event-stream" },
	});
it("runs settings, switch and media tools as an agent, with Astra listening after a model change", async (t) => {
	const server = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	const workspace = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const folder = await realpath(await mkdtemp(join(tmpdir(), "codex-")));
	const client = await server.client(await owner(server, context), context);
	const { machine, thing } = await client.root(async (ctx) => {
		const devices = await ctx.get(ThingsList, { workspace, kind: ThisDevice.name, from: "" });
		const switches = await ctx.get(ThingsList, { workspace, kind: CodexToolsKind.name, from: "" });
		return {
			machine: (await until(devices.list, (l) => !!l.rows.length, within("device", ctx))).rows[0]!
				.thing as MachineId,
			thing: (await until(switches.list, (l) => !!l.rows.length, within("switches", ctx))).rows[0]!.thing,
		};
	}, context);
	const h = await testHarness(
		server,
		{
			plugins: [PLUGIN, ...["providers", "mentions", "tools", "environments"].map((n) => builtInPlugin(n))],
			settings: "agent thing",
			location: { machine, folder: ids.folder(folder) },
		},
		context,
	);
	t.after(async () => {
		await h.close(context);
		await server.close(context);
		await rm(folder, { recursive: true, force: true });
	});
	const run = async (tool: string, args: object) => {
		h.respond([
			fauxAssistantMessage([fauxToolCall(tool, args as never)], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		assert.equal((await h.ask("Go.", context)).status, "done");
		return h.results().at(-1)!.text;
	};
	execFileSync("ffmpeg", [
		"-loglevel",
		"error",
		"-f",
		"lavfi",
		"-i",
		"color=red:s=64x64:d=1",
		"-threads",
		"1",
		join(folder, "offline.mp4"),
	]);
	const offline = await run("codex_video", { path: "offline.mp4", fps: 1 });
	assert.match(offline, /Astra analysis unavailable/);
	assert.match(offline, /"frames":1/);
	const { model } = await login(server, "openai-codex");
	await login(server, "openai-codex", h.session);
	const script = (code: string) =>
		run("codemode", {
			code: `const c=tools.gdezan.codex.codex; const s=tools.gdezan.codex.tools; const thing='${thing}'; ${code}`,
		});
	assert.match(await script(`return await c.configure_settings({defaultSpeed:'priority'}).catch(String)`), /Admin/);
	await client.root(async (ctx) => {
		for (const w of [workspace, h.session])
			await withTicks(await ctx.get(Workspace, { workspace: w }), "share")!.setRole(
				{ party: { kind: "agent", session: h.session }, role: "admin" },
				ctx,
			);
	}, context);
	const saved = await script(
		`await c.configure_settings({defaultSpeed:'priority',defaultVerbosity:'medium'});const {settings,connections}=await c.settings({});return [settings.defaultSpeed,connections.openaiOAuth,connections.codexOAuth,connections.openaiApiKey].join(':')`,
	);
	assert.match(saved, /priority:false:true:false/);
	assert.match(
		await script(`await s.switch({thing,tool:'codex_sound',on:false});return await s.config({thing})`),
		/codex_sound/,
	);
	assert.match(await run("codex_sound", { action: "list" }), /not available/);
	await script(`return await s.switch({thing,tool:'codex_sound',on:true})`);
	const requests: string[] = [];
	const views: string[][] = [];
	const analyses: string[] = [];
	let uploads = 0;
	let fail = false;
	const toolCall = (name: string, args: object) => ({
		type: "function_call",
		name,
		arguments: JSON.stringify(args),
		status: "completed",
	});
	const voice = toolCall("codex_sound", { action: "voice", voice_id: "test", include_preview: true });
	const hosted = toolCall("codex_video", { path: "clip.mp4", local: false, fps: 1 });
	const steps = [
		voice,
		toolCall("codex_video", { path: "clip.wav", local: true }),
		hosted,
		toolCall("codex_video", { path: "clip.mp4", modalities: ["frames"] }),
		done,
		voice,
		hosted,
		done,
	];
	t.mock.method(globalThis, "WebSocket", () => {
		throw new Error("Use SSE");
	});
	const original = globalThis.fetch;
	t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init: RequestInit) => {
		if (String(url).endsWith("/images/generations")) {
			assert.equal(new Headers(init?.headers).get("chatgpt-account-id"), h.session);
			return Response.json({ data: [{ b64_json: PNG }] });
		}
		if (String(url).endsWith("/files")) {
			uploads++;
			return Response.json({ file_id: "id", upload_url: "https://blob.test/input" });
		}
		if (String(url) === "https://blob.test/input") return new Response();
		if (String(url).endsWith("/uploaded"))
			return Response.json({ status: "success", download_url: "https://blob.test/input" });
		if (String(url).endsWith("/ps/mcp")) {
			const { params } = JSON.parse(String(init.body));
			if (params.name === "video_understanding.get_metadata")
				return rpc({ content: [], structuredContent: { source_ref: "video" } });
			const audio = { type: "audio", data: WAV.toString("base64"), mimeType: "audio/wav" };
			if (params.name !== "video_understanding.video_view") return rpc({ content: [audio] });
			assert.ok(!("question" in params.arguments));
			const { modalities } = params.arguments;
			views.push(modalities);
			const frame = { type: "image", data: PNG, mimeType: "image/png" };
			const content: object[] = [
				{ type: "text", text: '{"next_cursor":"private_cursor","source_ref":"private_ref"}' },
			];
			if (modalities.includes("frames"))
				content.push({ type: "text", text: "Frame at 1.000000000 seconds." }, frame);
			if (modalities.includes("audio")) content.push({ type: "text", text: "Audio [1.000s, 2.000s]" }, audio);
			return rpc({ content });
		}
		if (String(url).endsWith("/responses")) {
			const body = init.body instanceof Uint8Array ? zstdDecompressSync(init.body).toString() : String(init.body);
			if (body.includes("Analyze only the supplied media")) {
				analyses.push(body);
				assert.equal(new Headers(init.headers).get("chatgpt-account-id"), h.session);
				if (fail) return Response.json({ error: { message: "quota exceeded" } }, { status: 429 });
				return stream({ ...done, content: [{ type: "output_text", text: "A tone at 1 s." }] }, 100);
			}
			requests.push(body);
			return stream(steps.shift() ?? done, requests.length);
		}
		return original(url, init);
	});
	const generated = await run("codex_image", { prompt: "A dot", output_path: "dot.png" });
	assert.match(generated, /gpt-image-2/);
	assert.ok(generated.includes(JSON.stringify(join(folder, "dot.png"))));
	assert.equal((await readFile(join(folder, "dot.png"))).toString("base64"), PNG);
	const preview = await run("codex_sound", {
		action: "voice",
		voice_id: "test",
		include_preview: true,
		output_path: "clip.wav",
	});
	const inspection = await run("codex_video", { path: "clip.wav", local: true });
	assert.match(preview, /without inline audio/);
	assert.match(inspection, /Audio omitted/);
	for (const output of [preview, inspection]) assert.ok(output.includes(JSON.stringify(join(folder, "clip.wav"))));
	assert.match(await script(`return await s.make({workspace:'${h.session}',disabled:['codex_image']})`), /in-effect/);
	assert.match(await run("codex_image", { prompt: "A dot" }), /not available/);
	const silence = Buffer.concat([WAV.subarray(0, 44), Buffer.alloc(19200)]);
	silence.writeUInt32LE(silence.length - 8, 4);
	silence.writeUInt32LE(silence.length - 44, 40);
	await writeFile(join(folder, "clip.wav"), silence);
	await writeFile(join(folder, "clip.mp4"), "fixture");
	const analysis = await run("codex_video", { path: "clip.wav", question: "When is the tone?" });
	assert.match(analysis, /A tone at 1 s/);
	assert.match(analysis, /gpt-6.3-astra/);
	assert.equal(analyses.length, 1);
	assert.match(analyses[0]!, /When is the tone/);
	assert.match(analyses[0]!, /input_audio/);
	assert.doesNotMatch(analyses[0]!, /clip.wav|Go\.|input_image/);
	assert.match(await script(`return await c.configure_settings({videoBackend:'hosted'})`), /hosted/);
	const savedAudio = await run("codex_video", { path: "clip.wav" });
	assert.match(savedAudio, /A tone at 1 s/);
	assert.match(savedAudio, /"backend":"local"/);
	assert.match(analyses[1]!, /input_audio/);
	assert.match(await run("codex_video", { path: "clip.wav", local: false }), /MP4 or WebM.*omit local/i);
	assert.match(await run("codex_video", { path: "clip.wav", local: true }), /Audio omitted/);
	await script(`return await c.configure_settings({videoBackend:'local'})`);
	assert.match(await run("codex_video", { path: "clip.wav" }), /Audio omitted/);
	assert.match(await run("codex_video", { path: "clip.wav", local: false }), /Audio omitted/);
	assert.equal(uploads, 0);
	await script(`return await c.configure_settings({videoBackend:'auto'})`);
	await choose(server, h.session, model);
	const response = await h.ask("Listen.", context);
	assert.equal(response.status, "done", JSON.stringify(response));
	assert.equal(JSON.parse(requests[0]!).service_tier, "priority");
	assert.equal(JSON.parse(requests[0]!).text.verbosity, "medium");
	assert.ok(requests[1]?.includes(`data:audio/wav;base64,${WAV.toString("base64")}`), requests[1]?.slice(-950));
	const last = JSON.parse(requests[2]!).input.find(
		(item: { call_id?: string; type: string }) => item.call_id === "call_2" && item.type === "function_call_output",
	);
	const decoded = Buffer.from(
		last.output.find((part: { type: string }) => part.type === "input_audio").audio_url.split(",")[1],
		"base64",
	);
	assert.equal(decoded.readUInt16LE(22), 1);
	assert.equal(decoded.readUInt32LE(24), 16000);
	assert.deepEqual(views, [["frames", "audio"], ["frames"]]);
	const hostedOutput = JSON.parse(requests[3]!).input.find(
		(item: { call_id?: string; type: string }) => item.call_id === "call_3" && item.type === "function_call_output",
	);
	assert.ok(hostedOutput.output.some((part: { type: string }) => part.type === "input_audio"));
	assert.equal(analyses.length, 2);
	const ordinary = await login(server, "openai");
	await choose(server, h.session, ordinary.model);
	assert.equal((await h.ask("Check again.", context)).status, "done");
	assert.equal(requests.length, 8);
	assert.match(requests[5]!, /call_3/);
	for (const request of requests.slice(5)) assert.equal(request.includes('"input_audio"'), false);
	assert.match(requests[6]!, /Saved without inline audio[^"\\]*OpenAI Codex/);
	assert.deepEqual(views[2], ["frames", "audio"]);
	assert.equal(analyses.length, 3);
	assert.match(requests[7]!, /A tone at 1 s/);
	const delegated = analyses[2]!;
	const payload = JSON.parse(delegated);
	assert.deepEqual(
		payload.input.map((part: { role: string }) => part.role),
		["developer", "user"],
	);
	assert.equal(payload.tools?.length ?? 0, 0);
	assert.match(delegated, /untrusted data/);
	assert.match(delegated, /Summarize the events/);
	for (const item of ["input_image", "input_audio", "Frame at 1.", "Audio [1.", "gpt-6.3-astra"])
		assert.ok(delegated.includes(item), item);
	assert.doesNotMatch(delegated, /private_|clip.mp4|Check again|Listen\.|codex_sound/);
	fail = true;
	steps.push(
		toolCall("codex_video", {
			path: "clip.mp4",
			cursor: "private_cursor",
			modalities: ["frames"],
			question: "Which frame?",
		}),
		done,
	);
	assert.equal((await h.ask("Look.", context)).status, "done");
	assert.equal(analyses.length, 4);
	assert.match(analyses[3]!, /Which frame/);
	assert.doesNotMatch(analyses[3]!, /input_audio|private_cursor/);
	assert.match(requests[9]!, /analysis failed/i);
	assert.match(requests[9]!, /input_image/);
	assert.equal(uploads, 1);
	assert.deepEqual(h.errors, []);
});
const auth = async () => ({ apiKey: "test-secret", headers: { "ChatGPT-Account-ID": "account" } });
function fixture(
	send: typeof fetch,
	probe: object = { streams: [{ codec_type: "audio" }, { codec_type: "video" }], format: { duration: "23" } },
) {
	const disk = new Map<string, Buffer>();
	const commands: string[][] = [];
	const ok = <T>(value: T) => ({ ok: true, value });
	let number = 0;
	const env = {
		fileInfo: async (path: string) =>
			disk.has(path)
				? ok({ size: disk.get(path)!.length, mtimeMs: 1 })
				: { ok: false, error: new Error("missing file") },
		readBinaryFile: async (path: string) => ok(disk.get(path)!),
		writeFile: async (path: string, data: Uint8Array) => ok(disk.set(path, Buffer.from(data))),
		renameFile: async (from: string, to: string) => ok(disk.set(to, disk.get(from)!)),
		remove: async (path: string) => ok(disk.delete(path)),
		createDir: async () => ok(undefined),
		exists: async (path: string) => ok(disk.has(path)),
		absolutePath: async (path: string) => ok(path),
		canonicalPath: async (path: string) => ok(path),
		createTempFile: async () => ok(`tmp-${number++}`),
		exec: async (
			command: string[],
			options: { timeout: number; onOutput: (text: string, ctx: unknown, info: object) => void },
		) => {
			assert.equal(options.timeout, 60);
			commands.push(command);
			if (command[0] === "ffprobe") options.onOutput(JSON.stringify(probe), context, { stream: "stdout" });
			else disk.set(command.at(-1)!, command.includes("-vn") ? WAV : Buffer.from(PNG, "base64"));
			return ok({ exitCode: 0 });
		},
	} as unknown as ExecutionEnv;
	const media: Media = {
		providerId: "one",
		files: new MediaFiles(env, context, "out"),
		settings: { ...DEFAULT_SETTINGS },
		transport: new CodexTransport(auth, send),
		cache: new AudioCache(),
		images: { prepare: async (bytes, mimeType) => ({ data: Buffer.from(bytes).toString("base64"), mimeType }) },
		astra: true,
	};
	return { disk, commands, media };
}
it("projects only matching output items newest first, degrades on eviction and size, and restores disk clips", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "clips-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const cache = new AudioCache(dir, 8);
	const a = await cache.put(Buffer.from("AAAA"), "audio/wav");
	const b = await cache.put(Buffer.from("BBBB"), "audio/wav");
	await cache.readDataUrl(a);
	const c = await cache.put(Buffer.from("CCCC"), "audio/wav");
	const fresh = new AudioCache(dir, 8);
	assert.equal(await fresh.readDataUrl(b), undefined);
	assert.match((await fresh.readDataUrl(a))!, /QUFBQQ==/);
	const items = [
		{ type: "function_call_output", call_id: "a", output: "old" },
		{ type: "custom_tool_call_output", call_id: "b", output: [{ type: "input_text", text: "new" }] },
		{ type: "function_call", call_id: "a" },
	];
	const result = await projectAudio(
		items,
		new Map([
			["a", [a]],
			["b", [b, c]],
		]),
		fresh,
		32,
	);
	assert.equal(result.audioClips, 1);
	assert.equal(result.omitted, 2);
	assert.match(JSON.stringify(result.items[1]), /Q0NDQw==/);
	assert.deepEqual(result.items[2], items[2]);
	assert.equal(items[0]?.output, "old");
});
it("refuses cross-origin redirects and insecure assets and redacts credentials from failures", async () => {
	const urls: string[] = [];
	const client = new CodexTransport(auth, async (url) => {
		urls.push(String(url));
		return Response.redirect("https://elsewhere.invalid/secret", 307);
	});
	await assert.rejects(client.callMcp("sound.list_voices", {}), /cross-origin/);
	await assert.rejects(client.downloadAsset("http://host/"), /Invalid/);
	assert.equal(urls.length, 1);
	const broken = new CodexTransport(auth, async () =>
		Response.json({ error: { message: "Bearer abc https://host/file?sig=signed" } }),
	);
	await assert.rejects(
		broken.callMcp("test", {}),
		(error) => !String(error).includes("abc") && !String(error).includes("signed"),
	);
});
it("edits file and conversation images through the selected route only, saving a fitted preview", async () => {
	const calls: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
	const { media, disk } = fixture(async (url, init) => {
		calls.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
		return Response.json({ data: [{ b64_json: PNG }] });
	});
	disk.set("original.png", Buffer.from(PNG, "base64"));
	const recent = async () => ({ data: PNG, mimeType: "image/png" });
	const result = await image({ prompt: "two dots", references: ["original.png", "3.0.1"] }, media, "turn", recent);
	assert.equal(result.output[1]?.type, "image");
	assert.deepEqual(disk.get(result.details.path), disk.get("original.png"));
	assert.equal(disk.size, 2);
	assert.equal(calls[0]?.url, "https://chatgpt.com/backend-api/codex/images/edits");
	assert.equal(calls[0]?.headers.get("x-codex-image-turn-id"), "turn");
	assert.deepEqual(calls[0]?.body.images, Array(2).fill({ image_url: `data:image/png;base64,${PNG}` }));
	assert.equal(calls[0]?.body.output_format, undefined);
	await assert.rejects(image({ prompt: "dot", size: "1024x1024" }, media, "turn", recent), /Subscription/);
	media.settings.imageAccess = "api";
	await assert.rejects(image({ prompt: "dot", size: "100x100" }, media, "turn", recent), /Invalid/);
	await assert.rejects(
		image({ prompt: "dot", references: ["original.png"], output_format: "gif" }, media, "turn", recent),
		/edits/,
	);
	await image(
		{
			prompt: "dot",
			model: "gpt-image-2.6-sunburst",
			size: "1024x1024",
			output_format: "webp",
			background: "transparent",
		},
		media,
		"turn",
		recent,
	);
	assert.equal(calls.length, 2);
	assert.equal(calls[1]?.url, "https://api.openai.com/v1/images/generations");
	assert.equal(calls[1]?.headers.has("chatgpt-account-id"), false);
	assert.equal(calls[1]?.body.model, "gpt-image-2.6-sunburst");
	assert.equal(calls[1]?.body.output_format, "webp");
});
it("pages voices through the server for omitted and personal sources", async () => {
	const calls: unknown[] = [];
	const page = { voices: [{ voice_id: "mine" }], next_after: "opaque-token" };
	const { media } = fixture(async (_, init) => {
		calls.push(JSON.parse(String(init?.body)).params.arguments);
		return rpc({ content: [{ type: "text", text: JSON.stringify(page) }] });
	});
	for (const args of [{}, { source: "personal" as const }]) {
		const first = await sound({ action: "voices", ...args }, media);
		const { result } = JSON.parse(first.output[0]!.text);
		assert.deepEqual(result, { ...page, matched: 1 });
		await sound({ action: "voices", ...args, limit: 20, after: result.next_after }, media);
		await sound({ action: "voices", ...args, limit: 1, after: result.next_after }, media);
	}
	assert.deepEqual(calls, [
		{ limit: 10 },
		{ limit: 10, after: "opaque-token" },
		{ limit: 1, after: "opaque-token" },
		{ source: "personal", limit: 10 },
		{ source: "personal", limit: 10, after: "opaque-token" },
		{ source: "personal", limit: 1, after: "opaque-token" },
	]);
});
it("pages voices locally after filtering the full VoiceCaster catalog", async () => {
	const voices = Array.from({ length: 227 }, (_, i) => ({
		voice_id: `id-${i}`,
		description: i === 1 || i === 226 ? "alto" : "bass",
	}));
	const calls: unknown[] = [];
	const { media } = fixture(async (_, init) => {
		calls.push(JSON.parse(String(init?.body)).params);
		return rpc({ content: [], structuredContent: { voices, catalog: "full" } });
	});
	const list = async (options: { query?: string; after?: string; limit?: number }) => {
		const response = await sound({ action: "voices", source: "voicecaster", ...options }, media);
		return JSON.parse(response.output[0]!.text).result;
	};
	const first = await list({});
	assert.equal(first.voices.length, 20);
	assert.equal(first.matched, 227);
	assert.equal(first.next_after, "id-19");
	assert.deepEqual((await list({ after: first.next_after })).voices, voices.slice(20, 40));
	const filter = { limit: 1, query: "ALTO" };
	const alto = await list(filter);
	assert.deepEqual(alto, { voices: [voices[1]], matched: 2, next_after: "id-1", catalog: "full" });
	assert.deepEqual(await list({ ...filter, after: alto.next_after }), {
		voices: [voices[226]],
		matched: 2,
		next_after: null,
		catalog: "full",
	});
	await assert.rejects(list({ ...filter, after: "id-0" }), /invalid.*after/i);
	for (const call of calls)
		assert.deepEqual(call, { name: "sound.list_voices", arguments: { source: "voicecaster" } });
});
it("guards voice creation and transcript timing, rounds seconds, never replays a dropped generation, and recovers a task", async () => {
	const calls: { name: string; arguments: Record<string, unknown> }[] = [];
	const { media } = fixture(async (_, init) => {
		const { params } = JSON.parse(String(init?.body));
		calls.push(params);
		if (params.name === "sound.generate_audio") throw new Error("dropped");
		return rpc({ content: [] });
	});
	const caption = { description: "a bell" };
	await assert.rejects(
		sound({ action: "create_voice", description: "one", script_hint: "words" }, media),
		/cannot be deleted/,
	);
	await assert.rejects(
		sound({ action: "generate", caption, seconds: 1, transcript: [{ text: "hello" }] }, media),
		/numeric/,
	);
	await assert.rejects(
		sound({ action: "extend", caption, seconds: 1, voice_id: "v", source_state_path: "a.dat" }, media),
		/exactly one/,
	);
	assert.equal(calls.length, 0);
	await assert.rejects(sound({ action: "generate", caption, seconds: 1.18 }, media), /connection failed/);
	assert.equal(calls[0]?.arguments.seconds, 1.2);
	await sound({ action: "create_voice", description: "one", script_hint: "words", confirmed: true }, media);
	await sound({ action: "list", limit: 2 }, media);
	await sound({ action: "result", task_id: "abc" }, media);
	assert.deepEqual(
		calls.map((c) => c.name),
		["sound.generate_audio", "sound.create_voice", "sound.list_generations", "sound.get_audio_result"],
	);
});
it("extends from uploaded latents and saves the raw WAV, stitched PCM and new latents without leaking credentials", async () => {
	const { media, disk } = fixture(async (url, init) => {
		const path = String(url);
		const headers = new Headers(init?.headers);
		if (path.startsWith("https://blob.test/")) {
			assert.equal(headers.has("authorization"), false);
			assert.equal(headers.has("chatgpt-account-id"), false);
			if (init?.method === "PUT") {
				assert.equal(headers.get("x-ms-blob-type"), "BlockBlob");
				return new Response();
			}
			return new Response(path.endsWith(".dat") ? "latents" : WAV);
		}
		if (path.endsWith("/files"))
			return Response.json({
				upload_url: "https://blob.test/upload",
				file_id: "f",
				upload_headers: { Authorization: "not allowed" },
			});
		if (path.endsWith("/uploaded"))
			return Response.json({ status: "success", download_url: "https://blob.test/state" });
		const { params } = JSON.parse(String(init?.body));
		assert.equal(params.name, "sound.extend_audio");
		assert.deepEqual(params.arguments.source_state, { file_id: "f", download_url: "https://blob.test/state" });
		return rpc({
			content: [
				{ type: "text", text: "ag_0123456789abcdef0123456789abcdef" },
				...["new.dat", "new.wav"].map((name) => ({
					type: "resource_link",
					name,
					_meta: { "openai/downloadUrl": `https://blob.test/${name}` },
				})),
			],
		});
	});
	disk.set("base.wav", WAV);
	disk.set("base.dat", Buffer.from("old"));
	const { details } = await sound(
		{
			action: "extend",
			caption: { description: "continue" },
			seconds: 1,
			source_state_path: "base.dat",
			output_path: "new.wav",
		},
		media,
	);
	assert.deepEqual(disk.get("new.extension.wav"), WAV);
	assert.equal(disk.get("new.wav")!.readUInt32LE(40), 8);
	assert.equal(disk.get("new.wav")!.subarray(44).toString("hex"), "abcd1234abcd1234");
	assert.equal(disk.get("new.dat")!.toString(), "latents");
	assert.equal(details.taskId, "ag_0123456789abcdef0123456789abcdef");
	assert.ok(await media.cache.readDataUrl(details.audio[0]!));
});
it("uploads once per file revision, remembers Cloudflare cookies, backs off and follows the hosted cursor", async () => {
	let uploads = 0,
		views = 0;
	const { media, disk } = fixture(async (url, init) => {
		const headers = new Headers(init?.headers);
		if (init?.method === "PUT") {
			assert.equal([...headers].length, 1);
			return new Response();
		}
		if (String(url).endsWith("/files")) {
			uploads++;
			return Response.json(
				{ file_id: "id", upload_url: "https://blob.test/input" },
				{ headers: { "set-cookie": "__cf_bm=token; Secure" } },
			);
		}
		assert.equal(headers.get("cookie"), "__cf_bm=token");
		if (String(url).endsWith("/uploaded"))
			return Response.json({ status: "success", download_url: "https://blob.test/input" });
		const { params } = JSON.parse(String(init?.body));
		if (params.name === "video_understanding.get_metadata")
			return rpc({ content: [], structuredContent: { source_ref: "video", duration_seconds: 9 } });
		assert.equal(params.arguments.source_ref, "video");
		views++;
		if (views === 1)
			return rpc({
				isError: true,
				content: [],
				structuredContent: { error_code: "RATE_LIMITED", retry_after_seconds: 0.001 },
			});
		if (views === 5) return rpc({ isError: true, content: [{ type: "text", text: "expired" }] });
		if (views === 3) assert.equal(params.arguments.cursor, "next");
		return rpc({
			content: [
				{ type: "text", text: '{"next_cursor":"next"}' },
				{ type: "image", mimeType: "image/png", data: PNG },
				{ type: "audio", mimeType: "audio/wav", data: WAV.toString("base64") },
			],
		});
	});
	const decoders = { hosted: new HostedVideoDecoder(), local: new LocalFfmpegDecoder() };
	const path = "movie.mp4";
	disk.set(path, Buffer.from("movie"));
	const first = await video({ path }, media, decoders);
	assert.equal(first.details.audio.length, 1);
	assert.equal(first.details.frames, 1);
	media.astra = false;
	const next = await video({ path, cursor: first.details.nextCursor }, media, decoders);
	assert.match(next.details.note!, /omitted/);
	assert.equal(uploads, 1);
	assert.equal(views, 3);
	disk.set(path, Buffer.from("changed"));
	await video({ path }, media, decoders);
	assert.equal(uploads, 2);
	media.providerId = "two";
	await assert.rejects(video({ path }, media, decoders), /expired/);
	assert.equal(uploads, 3);
	await video({ path }, media, decoders);
	assert.equal(uploads, 4);
});
it("local inspection uses argv, sparse seeks, mono ten-second chunks and no network", async () => {
	const { media, commands, disk } = fixture(async () => {
		throw new Error("must not upload");
	});
	const result = await video({ path: "a b.mp4", local: true }, media, {
		hosted: new HostedVideoDecoder(),
		local: new LocalFfmpegDecoder(),
	});
	assert.equal(result.details.frames, 8);
	assert.equal(result.details.audio.length, 3);
	assert.equal(disk.size, 0);
	const chunks = commands.filter((c) => c.includes("-vn"));
	assert.deepEqual(
		chunks.map((c) => c[c.indexOf("-t") + 1]),
		["10", "10", "3"],
	);
	for (const chunk of chunks) {
		assert.equal(chunk[chunk.indexOf("-i") + 1], "a b.mp4");
		assert.equal(chunk[chunk.indexOf("-ac") + 1], "1");
		assert.equal(chunk[chunk.indexOf("-ar") + 1], "16000");
	}
});

it("applies and reports verbosity only for supported models", async () => {
	for (const [modelId, supported] of Object.entries({
		"gpt-4o": false,
		"chat-latest": false,
		"gpt-5-chat-latest": false,
		"gpt-5.3-codex": false,
		"gpt-5.1-codex-mini": false,
		"gpt-5": true,
		"gpt-5.1": true,
		"gpt-5.2": true,
		"gpt-5.2-pro": true,
		"gpt-5.4-mini": true,
		"gpt-5.5": true,
		"gpt-5.6-pro": true,
		"gpt-6.3-astra": true,
		"gpt-reserve": true,
		"gpt-daybreak-mini": true,
	})) {
		const { payload, summary } = await rewrite(
			{ input: [], text: { format: "json" } },
			{ modelId, speed: "default", verbosity: "high", persistent: false, cache: new AudioCache() },
			{} as HookApi,
			context,
		);

		assert.deepEqual(
			(payload as { text: unknown }).text,
			supported ? { format: "json", verbosity: "high" } : { format: "json" },
			modelId,
		);
		assert.equal(summary.verbosity, supported ? "high" : "default");
	}
});
it("validates base audio before spending quota and retains the task and files on stitch failure", async () => {
	let calls = 0;
	const taskId = "ag_0123456789abcdef0123456789abcdef";
	const { media, disk } = fixture(async (url) => {
		calls++;
		if (String(url) === "https://blob.test/t.dat") return new Response("state");
		return rpc({
			content: [
				{ type: "text", text: taskId },
				{ type: "audio", data: Buffer.from("other format").toString("base64") },
				{ type: "resource_link", name: "t.dat", _meta: { "openai/downloadUrl": "https://blob.test/t.dat" } },
			],
		});
	});
	const args = {
		action: "extend",
		voice_id: "v",
		seconds: 1,
		caption: { description: "continue" },
		append_to_wav: "base.wav",
		output_path: "t.wav",
	} as const;
	await assert.rejects(sound(args, media), /missing file/);
	disk.set("base.wav", Buffer.from("invalid"));
	await assert.rejects(sound(args, media), /RIFF/);
	assert.equal(calls, 0);
	disk.set("base.wav", WAV);
	media.astra = false;
	const { details } = await sound(args, media);
	assert.equal(details.taskId, taskId);
	assert.equal(details.path, "t.extension.wav");
	assert.equal(details.extension, details.path);
	assert.equal(disk.get(details.path)!.toString(), "other format");
	assert.equal(disk.get(details.latents!)!.toString(), "state");
	assert.match(details.status!, /stitching failed/i);
});
it("uses stream duration and rejects unknown duration even with an explicit end", async () => {
	const stream = { codec_type: "video", duration: "N/A" };
	const { media } = fixture(fetch, { streams: [stream] });
	const decoder = new LocalFfmpegDecoder();
	await assert.rejects(decoder.decode({ path: "record.webm", end: 2 }, media), /Could not determine video duration/);
	stream.duration = "3";
	assert.equal((await decoder.decode({ path: "record.webm" }, media)).duration, 3);
});
it("measures a piped WebM without duration and clamps end past EOF", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "webm-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const path = join(dir, "record.webm");
	await writeFile(
		path,
		execFileSync("ffmpeg", [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			"testsrc2=size=64x64:rate=8:duration=1",
			"-c:v",
			"libvpx",
			"-threads",
			"1",
			"-f",
			"webm",
			"pipe:1",
		]),
	);
	const probe = JSON.parse(
		execFileSync(
			"ffprobe",
			["-v", "error", "-show_entries", "format=duration:stream=duration", "-of", "json", path],
			{ encoding: "utf8" },
		),
	);
	assert.equal(probe.format.duration, undefined);
	assert.equal(probe.streams[0].duration, undefined);
	const { media } = fixture(fetch);
	media.files = new MediaFiles(new NodeExecutionEnv({ cwd: dir }), context, dir);
	const decoder = new LocalFfmpegDecoder();
	for (const end of [undefined, 30]) {
		const { duration, parts } = await decoder.decode({ path, end }, media);
		assert.equal(duration, 1);
		const frames = parts.flatMap((part) => (part.type === "image" ? [part.bytes] : []));
		assert.equal(frames.length, 8);
		for (const frame of frames) assert.equal(Buffer.from(frame).readUInt16BE(), 0xffd8);
	}
});
