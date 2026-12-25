// Antigravity's limits, asked of `agy` on the Pi's machine: Google's terms prohibit using Antigravity's credentials in
// outside software, so the CLI alone owns its login. Its command, options and errors are those of terminal Pi's
// `extensions/pi-provider-usage/antigravity.ts`, which a deployed plugin can't import.
import { execFile } from "node:child_process";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { antigravityReading, NoReading, type Reading } from "./readers.ts";

export const AGY_MS = 30_000;

const runFile = promisify(execFile);

/** The Windows installer's folder is not on the PATH of a process started before the install. */
function agyCommands(): string[] {
	const localAppData = process.platform === "win32" ? process.env.LOCALAPPDATA : undefined;
	return localAppData ? ["agy", join(localAppData, "agy", "bin", "agy.exe")] : ["agy"];
}

/** `signal` is the reading's time limit, `AGY_MS`. */
export async function readAntigravity(signal: AbortSignal): Promise<Reading> {
	for (const command of agyCommands()) {
		// A discarded log keeps each check from adding a file to agy's log folder and repointing its `cli.log` away from a
		// running conversation.
		const run = runFile(command, ["--log-file", devNull, "usage", "--json"], {
			// Keeps agy from treating a project as its workspace.
			cwd: tmpdir(),
			env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
			signal,
			killSignal: "SIGKILL",
			windowsHide: true,
		});
		run.child.stdin?.end();
		let stdout: string;
		try {
			stdout = (await run).stdout;
		} catch (error) {
			const { code, stderr = "" } = error as { code?: string | number; stderr?: string };
			if (code === "ENOENT") continue;
			throw new NoReading(failure(signal.aborted, code, stderr.trim()));
		}
		return antigravityReading(JSON.parse(stdout));
	}
	throw new NoReading("Antigravity is not configured; install the `agy` CLI and sign in");
}

function failure(timedOut: boolean, code: string | number | undefined, stderr: string): string {
	if (timedOut) return `Antigravity usage probe timed out after ${AGY_MS / 1000}s`;
	if (/please sign in/i.test(stderr)) return "Antigravity credentials are not configured; run `agy` to sign in";
	if (/unexpected argument "usage"/.test(stderr)) return "Update Antigravity (`agy`) to 1.5.22 or newer to see limits";
	const detail = stderr.split("\n").at(-1);
	return `Antigravity usage probe failed (${code})${detail ? `: ${detail}` : ""}`;
}
