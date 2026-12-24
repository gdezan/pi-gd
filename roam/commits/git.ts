// Git and gh on the machine a session works on, run directly (no shell) as the session's agent would.
import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { messages } from "./messages.ts";

export type Output = { readonly exitCode: number; readonly stdout: string; readonly stderr: string };
type Options = { readonly env?: Readonly<Record<string, string>>; readonly timeout?: number };

const READ_MS = 60_000;
/** Commit hooks run test suites, and pushes send large histories. */
export const LONG_MS = 15 * 60_000;
const PROBLEM_LINES = 40;

/** Nothing waits on a prompt or an editor nobody sees. */
const QUIET = {
	GIT_TERMINAL_PROMPT: "0",
	GIT_EDITOR: "true",
	GH_PROMPT_DISABLED: "1",
	GIT_PAGER: "cat",
	NO_COLOR: "1",
};

/** Output in the one form this plugin parses, whatever the person's configuration. */
const PLAIN = ["core.quotepath=off", "diff.submodule=short", "diff.interHunkContext=0", "color.ui=false"];

export class CommandFailed extends Error {
	/** What the command said, its last lines. */
	readonly said: string;
	constructor(argv: readonly string[], { exitCode, stdout, stderr }: Output) {
		const said = `${stdout}\n${stderr}`.trim().split(/\r?\n/).slice(-PROBLEM_LINES).join("\n");
		const command = `${argv[0]} ${argv.find((part, at) => at > 0 && part !== "-c" && argv[at - 1] !== "-c") ?? ""}`;
		super(`commits: ${command} exited ${exitCode}: ${said}`);
		this.said = said === "" ? `${command} exited with ${exitCode}` : said;
	}
}

export class Machine {
	readonly #env: ExecutionEnv;
	readonly #folder: string;

	constructor(env: ExecutionEnv, folder: string) {
		this.#env = env;
		this.#folder = folder;
	}

	in(folder: string): Machine {
		return new Machine(this.#env, folder);
	}

	get files(): ExecutionEnv {
		return this.#env;
	}

	async run(argv: readonly string[], context: Context, { env, timeout = READ_MS }: Options = {}): Promise<Output> {
		let stdout = "";
		let stderr = "";
		const result = await this.#env.exec(
			argv,
			{
				cwd: this.#folder,
				timeout,
				env: { ...QUIET, ...env },
				onOutput: (text, _context, { stream }) => {
					if (stream === "stdout") stdout += text;
					else stderr += text;
				},
			},
			context,
		);
		if (result.ok) return { exitCode: result.value.exitCode, stdout, stderr };
		context.abortSignal?.throwIfAborted();
		const program = argv[0]!;
		if (result.error.code === "spawn_error")
			throw invalid("args", `commits: ${program} can't be started`, {
				message: messages.message("noProgram", program),
			});
		if (result.error.code === "timeout")
			throw new CommandFailed(argv, { exitCode: 124, stdout, stderr: `${stderr}\nIt took too long.` });
		throw result.error;
	}

	async must(argv: readonly string[], context: Context, options?: Options): Promise<string> {
		const output = await this.run(argv, context, options);
		if (output.exitCode !== 0) throw new CommandFailed(argv, output);
		return output.stdout;
	}

	/** Git's answer in the form this plugin parses. */
	read(args: readonly string[], context: Context, options?: Options): Promise<string> {
		return this.must(["git", ...PLAIN.flatMap((setting) => ["-c", setting]), ...args], context, options);
	}

	/** One line git answers, or `undefined` when it says no. */
	async ask(args: readonly string[], context: Context): Promise<string | undefined> {
		const { exitCode, stdout } = await this.run(["git", ...args], context);
		return exitCode === 0 ? stdout.trim() : undefined;
	}

	/** `run` with `text` in a file of its own, for a program that takes one. */
	async withFile<T>(text: string, run: (path: string) => Promise<T>, context: Context): Promise<T> {
		const made = await this.#env.createTempFile({ prefix: "pi-commits-" }, context);
		if (!made.ok) throw made.error;
		try {
			const written = await this.#env.writeFile(made.value, text, context);
			if (!written.ok) throw written.error;
			return await run(made.value);
		} finally {
			await this.#env.remove(made.value, { force: true }, context);
		}
	}
}
