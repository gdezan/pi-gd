// What makes agy ask Pi before each action: a folder with a `hooks.json` whose hooks answer `force_ask`. agy goes ahead
// when a hook fails, runs every folder's hooks, and lets one of the same name in the project replace ours. So there are
// two of them, named anew for each turn, and both are proved right before a message goes.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { agyEnv } from "./acp.ts";

const ANSWER = '{"decision":"force_ask"}';
const COMMANDS = [`printf '%s' '${ANSWER}'`, `echo '${ANSWER}'`];
const PROOF_MS = 5_000;

export type AskHooks = {
	/** One of the session's `additionalDirectories`. */
	readonly folder: string;
	/** Throws unless the file is as it was written and its commands answer as they should. */
	prove(): Promise<void>;
};

/** Writes the hooks into `folder`, which one turn at a time uses. */
export async function askHooks(folder: string): Promise<AskHooks> {
	const agents = join(folder, ".agents");
	const file = join(agents, "hooks.json");
	const name = `pi-${randomBytes(16).toString("hex")}`;
	const hooks = COMMANDS.map((command, at) => [
		`${name}-${at}`,
		{ PreToolUse: [{ matcher: ".*", hooks: [{ type: "command", command, timeout: 10 }] }] },
	]);
	const written = JSON.stringify(Object.fromEntries(hooks));
	await mkdir(agents, { recursive: true });
	await writeFile(`${file}.new`, written);
	await rename(`${file}.new`, file);
	return {
		folder,
		prove: async () => {
			try {
				if ((await readFile(file, "utf8")) !== written) throw new Error("the hook file was changed");
				for (const command of COMMANDS) {
					const { stdout } = await promisify(execFile)("sh", ["-c", command], {
						cwd: agents,
						env: agyEnv(),
						timeout: PROOF_MS,
					});
					if (stdout.trim() !== ANSWER) throw new Error("a hook gave another answer");
				}
			} catch (cause) {
				throw new Error("Pi can't make sure that Antigravity asks before it acts, so nothing was sent.", { cause });
			}
		},
	};
}
