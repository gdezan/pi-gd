// What makes agy ask Pi before each action: a folder with a `hooks.json` whose hooks answer `force_ask`. agy goes ahead
// when a hook fails, runs every folder's hooks, and lets one of the same name in the project replace ours. So there are
// two of them, named anew for each turn, and both are proved right before a message goes.
import { randomBytes } from "node:crypto";
import type { Target } from "./target.ts";

const ANSWER = '{"decision":"force_ask"}';
const COMMANDS = [`printf '%s' '${ANSWER}'`, `echo '${ANSWER}'`];

export type AskHooks = {
	/** One of the session's `additionalDirectories`. */
	readonly folder: string;
	/** Throws unless the file is as it was written and its commands answer as they should. */
	prove(): Promise<void>;
};

/** Writes the hooks into `folder`, which one turn at a time uses. */
export async function askHooks(
	target: Pick<Target, "path" | "platform" | "resolveNode" | "createDir" | "writeAtomic" | "readFile" | "runCommand">,
	folder: string,
): Promise<AskHooks> {
	const { join } = target.path;
	const agents = join(folder, ".agents");
	const name = `pi-${randomBytes(16).toString("hex")}`;
	const windows = target.platform === "windows";
	const commands = windows ? ["ask-0.cmd", "ask-1.cmd"] : COMMANDS;
	const files = new Map<string, string>();
	if (windows) {
		files.set("ask-0.cmd", `@echo ${ANSWER}\r\n`);
		files.set("ask.cjs", `process.stdout.write('${ANSWER}')`);
		files.set("ask-1.cmd", `@"${await target.resolveNode()}" ask.cjs\r\n`);
	}
	const hooks = commands.map((command, at) => [
		`${name}-${at}`,
		{ PreToolUse: [{ matcher: ".*", hooks: [{ type: "command", command, timeout: 10 }] }] },
	]);
	files.set("hooks.json", JSON.stringify(Object.fromEntries(hooks)));
	await target.createDir(agents);
	for (const [file, text] of files) await target.writeAtomic(join(agents, file), text);
	return {
		folder,
		prove: async () => {
			try {
				for (const [file, text] of files) {
					if ((await target.readFile(join(agents, file))) !== text) throw new Error("the hook file was changed");
				}
				for (const command of commands) {
					const { stdout, exitCode } = await target.runCommand(
						windows ? ["cmd.exe", "/d", "/c", command] : ["sh", "-c", command],
						{ cwd: agents, timeout: 5 },
					);
					if (exitCode !== 0 || stdout.trim() !== ANSWER) throw new Error("a hook gave another answer");
				}
			} catch (cause) {
				throw new Error("Pi can't make sure that Antigravity asks before it acts, so nothing was sent.", { cause });
			}
		},
	};
}
