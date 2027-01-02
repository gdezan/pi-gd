import { randomUUID } from "node:crypto";
import { posix, win32 } from "node:path";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type {
	MachineProcessOptions,
	MachineProcessStarter,
	MachineUploader,
} from "@earendil-works/pi-roam/v1/worker/environments";

const variables = { AGY_CLI_DISABLE_AUTO_UPDATE: "true" };

export function platformOf(cwd: string) {
	if (cwd.startsWith("/")) return "posix";
	if (/^(?:[a-z]:[\\/]|\\\\)/i.test(cwd)) return "windows";
	throw new Error(`Unknown machine path: ${cwd}`);
}

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: Error }) {
	if (!result.ok) throw result.error;
	return result.value;
}

export type Target = Awaited<ReturnType<typeof openTarget>>;
export async function openTarget(
	env: ExecutionEnv,
	processes: MachineProcessStarter,
	uploads: MachineUploader,
	localDir: string | undefined,
	machineName: string,
	context: Context,
) {
	const canonicalPath = async (p: string) => unwrap(await env.canonicalPath(p, context));
	const cwd = await canonicalPath(env.cwd);
	const platform = platformOf(cwd);
	const windows = platform === "windows";
	const path = windows ? win32 : posix;
	const home = unwrap(await env.absolutePath("~", context));
	const scratchDir =
		localDir === undefined
			? path.resolve(await uploads.folder(env, context), "../scratch/antigravity")
			: path.join(localDir, "antigravity");
	const createDir = async (p: string) => unwrap(await env.createDir(p, { recursive: true }, context));
	await createDir(scratchDir);
	const fileInfo = async (p: string) => {
		const result = await env.fileInfo(p, context);
		if (!result.ok && result.error.code === "not_found") return undefined;
		return unwrap(result);
	};
	const readFile = async (p: string) => unwrap(await env.readTextFile(p, context));

	async function writeAtomic(p: string, text: string) {
		const temp = `${p}.${randomUUID()}`;
		unwrap(await env.writeFile(temp, text, context));
		unwrap(await env.renameFile(temp, p, context));
	}

	async function runCommand(
		argv: readonly string[],
		{ cwd: at = cwd, timeout = 5 }: { cwd?: string; timeout?: number } = {},
	) {
		const output = { stdout: "", stderr: "" };
		const { exitCode } = unwrap(
			await env.exec(
				argv,
				{
					cwd: at,
					timeout,
					env: variables,
					onOutput: (text, _, { stream }) => {
						output[stream] += text;
					},
				},
				context,
			),
		);
		return { ...output, exitCode };
	}

	async function find(name: "agy" | "node") {
		const result = await runCommand(
			windows ? ["where.exe", `$PATH:${name}`] : ["/bin/sh", "-c", `command -v ${name}`],
			{ cwd: scratchDir },
		).catch(() => undefined);
		const found = result?.stdout
			.trim()
			.split(/\r?\n/)
			.find((p) => path.isAbsolute(p));
		if (found && result?.exitCode === 0) return !windows && name === "node" ? "node" : found;
		const candidates = windows
			? [
					name === "agy" ? "AppData/Local/agy/bin/agy.exe" : "AppData/Local/Programs/nodejs/node.exe",
					`.local/bin/${name}.exe`,
				]
			: [`.local/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`];
		if (windows && name === "agy") {
			const local = await runCommand(["cmd.exe", "/d", "/c", "echo %LOCALAPPDATA%"], { cwd: scratchDir }).catch(
				() => undefined,
			);
			if (local && path.isAbsolute(local.stdout.trim()))
				candidates.unshift(path.join(local.stdout.trim(), "agy/bin/agy.exe"));
		}
		for (const candidate of candidates) {
			const p = path.resolve(home, candidate);
			if (await fileInfo(p)) return p;
		}
		throw new Error(
			name === "agy"
				? `Antigravity's CLI (agy) was not found on ${machineName}. Install it there and sign in, then try again.`
				: `Node.js was not found on ${machineName}. Install it there and try again.`,
		);
	}

	const resolveAgy = async () => {
		const agy = await find("agy");
		return windows && /\.(cmd|bat)$/i.test(agy) ? ["cmd.exe", "/c", agy] : [agy];
	};
	return {
		cwd,
		platform,
		path,
		machineName,
		isLocal: localDir !== undefined,
		scratchDir,
		canonicalPath,
		fileInfo,
		createDir,
		readFile,
		writeAtomic,
		runCommand,
		resolveAgy,
		resolveNode: () => find("node"),
		nullDevice: windows ? "NUL" : "/dev/null",
		readOwnFiles: () =>
			Promise.all(
				["GEMINI.md", "AGENTS.md"].map((name) => readFile(path.join(home, ".gemini", name)).catch(() => "")),
			),
		removeScratch: async (p: string) => {
			await env.remove(p, { recursive: true, force: true }, context).catch(() => {});
		},
		async startProcess(argv: readonly string[], opts: Pick<MachineProcessOptions, "onStdout" | "onStderr">) {
			try {
				return await processes.start(env, { argv, env: variables, ...opts }, context);
			} catch (cause) {
				throw new Error(`Could not start ${argv[0]} on ${machineName}.`, { cause });
			}
		},
		async readLog(p: string, offset: number, max: number) {
			const info = await fileInfo(p);
			if (!info) return { from: 0, bytes: Buffer.alloc(0) };
			const from = offset > info.size ? 0 : offset;
			if (info.size === from) return { from, bytes: Buffer.alloc(0) };
			const reader = unwrap(await env.openBinaryReader(p, undefined, context));
			try {
				return {
					from,
					bytes: Buffer.from(unwrap(await reader.read(from, Math.min(max, info.size - from), context))),
				};
			} finally {
				await reader.close(context);
			}
		},
	};
}
