import assert from "node:assert/strict";
import { win32 } from "node:path";
import { it } from "node:test";
import { askHooks } from "../hooks.ts";
import { inside } from "../inside.ts";
import { platformOf } from "../target.ts";

it("checks all Windows hook files and proves both commands in .agents", async () => {
	const files = new Map<string, string>();
	const commands: string[][] = [];
	const hooks = await askHooks(
		{
			path: win32,
			platform: "windows",
			resolveNode: async () => "C:\\Program Files\\nodejs\\node.exe",
			createDir: async () => {},
			writeAtomic: async (file, text) => {
				files.set(file, text);
			},
			readFile: async (file) => files.get(file)!,
			runCommand: async (argv, { cwd } = {}) => {
				assert.equal(cwd, "C:\\hooks\\.agents");
				commands.push([...argv]);
				return { stdout: '{"decision":"force_ask"}\r\n', stderr: "", exitCode: 0 };
			},
		},
		"C:\\hooks",
	);
	await hooks.prove();
	assert.deepEqual(commands, [
		["cmd.exe", "/d", "/c", "ask-0.cmd"],
		["cmd.exe", "/d", "/c", "ask-1.cmd"],
	]);
	assert.equal(files.get("C:\\hooks\\.agents\\ask-0.cmd"), '@echo {"decision":"force_ask"}\r\n');
	assert.equal(files.get("C:\\hooks\\.agents\\ask-1.cmd"), '@"C:\\Program Files\\nodejs\\node.exe" ask.cjs\r\n');
	assert.equal(files.get("C:\\hooks\\.agents\\ask.cjs"), `process.stdout.write('{"decision":"force_ask"}')`);
	assert.ok(files.has("C:\\hooks\\.agents\\hooks.json"));
	for (const [file, text] of files) {
		files.set(file, `${text} `);
		await assert.rejects(hooks.prove(), /nothing was sent/);
		files.set(file, text);
	}
});

it("uses Windows paths and refuses setup paths, links and other drives", async () => {
	const folder = "C:\\work";
	assert.equal(platformOf(folder), "windows");
	assert.equal(platformOf("\\\\host\\share"), "windows");
	assert.equal(platformOf("/work"), "posix");
	const allows = (path: string) =>
		inside(
			{
				path: win32,
				canonicalPath: async (p) => {
					if (p === folder) return p;
					if (p.endsWith("link")) return "C:\\work\\.GiT";
					throw new Error("missing");
				},
				fileInfo: async (p) => (p.endsWith("dangling") ? { kind: "symlink" } : undefined),
			},
			folder,
			path,
		);
	assert.ok(await allows("src/file.ts"));
	for (const p of [
		"D:\\work\\file",
		".GIT/config",
		".agents::$INDEX_ALLOCATION\\hooks.json",
		".git::$DATA",
		".Agents/hooks.json",
		".Gemini/settings",
		"link/config",
		"dangling",
		"../file",
	])
		assert.equal(await allows(p), false, p);
});
