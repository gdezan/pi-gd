// A project's own setup of a new worktree, declared as T3 Code reads it: the first script of the checked-in `t3.json`
// with `runOnWorktreeCreate`.
import { appendedPath, type Context, type FolderPath, invalid } from "@earendil-works/pi-roam/v1";
import { CommandFailed, Machine } from "../git.ts";
import { messages } from "../messages.ts";
import type { CreatedWorktree } from "./contract.ts";
import type { Host } from "./git-ops.ts";

const PROJECT_FILE = "t3.json";
/** Dependencies install in it, also where nothing is cached. */
const SETUP_S = 10 * 60;

const failed = (command: string, said: string) =>
	invalid("args", `git: the worktree's setup (${command}) failed: ${said}`, {
		message: messages.message("setupFailed", command, said),
	});

function commandIn(text: string): string | undefined {
	let file: unknown;
	try {
		file = JSON.parse(text);
	} catch (error) {
		throw failed(PROJECT_FILE, (error as Error).message);
	}
	const { scripts } = (file ?? {}) as { readonly scripts?: unknown };
	const setup = Array.isArray(scripts) ? scripts.find((script) => script?.runOnWorktreeCreate === true) : undefined;
	if (setup === undefined) return undefined;
	if (typeof setup.command !== "string" || setup.command.trim() === "")
		throw failed(PROJECT_FILE, "the script with runOnWorktreeCreate has no command");
	return setup.command.trim();
}

/**
 * Runs the setup the worktree's commit declares; `undefined` when it declares none. Without `trusted` it only says so: the
 * command, its scripts and the packages it installs would all be that branch's code.
 */
export async function setUpWorktree(
	{ env, platform }: Host,
	{ repoRoot, path, trusted }: { readonly repoRoot: FolderPath; readonly path: FolderPath; readonly trusted: boolean },
	context: Context,
): Promise<CreatedWorktree["setup"]> {
	const file = await env.readTextFile(appendedPath(path, PROJECT_FILE)!, context);
	if (!file.ok) {
		if (file.error.code === "not_found") return undefined;
		throw file.error;
	}
	const command = commandIn(file.value);
	if (command === undefined) return undefined;
	if (!trusted) return { command, ran: false };
	const argv =
		platform === "windows"
			? ["powershell", "-NoProfile", "-NonInteractive", "-Command", command]
			: ["sh", "-c", command];
	const variables = { T3CODE_PROJECT_ROOT: repoRoot, T3CODE_WORKTREE_PATH: path };
	try {
		await new Machine(env, path).must(argv, context, { timeout: SETUP_S, env: variables });
	} catch (error) {
		throw error instanceof CommandFailed ? failed(command, error.said) : error;
	}
	return { command, ran: true };
}
