// A machine that spells its paths as Windows does, over this one's real files and links: `root` is this one's `/`.
import { win32 } from "node:path";
import { type ExecutionEnv, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

/** For a test that needs it: it has no disk to stand on where this machine's own paths are Windows'. */
export const SIMULATED = { skip: process.platform === "win32" && "simulates Windows over a POSIX disk" };

/** `path` of this machine as the Windows machine spells it. */
export const onWindows = (path: string, root = "C:\\") => root + path.slice(1).replaceAll("/", "\\");

export function windowsEnv(folder: string, root?: string): ExecutionEnv {
	const cwd = onWindows(folder, root);
	const disk = new NodeExecutionEnv({ cwd: folder });
	const placed = (path: string) => win32.resolve(cwd, path);
	const local = (path: string) => {
		const below = win32.relative(onWindows("/", root), placed(path));
		// Another drive or share, which this machine does not have.
		return win32.isAbsolute(below) ? "/no-such-drive/file" : `/${below.replaceAll("\\", "/")}`;
	};
	const answersPath = new Set<string | symbol>(["canonicalPath", "createTempDir", "createTempFile"]);
	return new Proxy<ExecutionEnv>(disk, {
		get: (target, name) => {
			if (name === "cwd") return cwd;
			if (name === "absolutePath") return async (path: string) => ({ ok: true, value: placed(path) });
			if (name === "joinPath") return async (parts: string[]) => ({ ok: true, value: win32.join(...parts) });
			const member = Reflect.get(target, name, target);
			if (typeof member !== "function") return member;
			return async (first: unknown, ...rest: unknown[]) => {
				const isPath = typeof first === "string" && name !== "exec" && name !== "createTempDir";
				const answer = await member.call(target, isPath ? local(first) : first, ...rest);
				return answersPath.has(name) && answer.ok ? { ok: true, value: onWindows(answer.value, root) } : answer;
			};
		},
	});
}
