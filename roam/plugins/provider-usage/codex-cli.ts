// ChatGPT's limits, asked of the Codex CLI on the Pi's machine. Pi's own ChatGPT sign-in is made for model requests and
// can't read them; T3 Code asks the CLI as well.
import { spawn } from "node:child_process";
import { codexReading, NoReading, type Reading } from "./readers.ts";

const USAGE_PAGE = "https://chatgpt.com/#settings/Usage";
const unavailable = (why: string, lasting: boolean) => new NoReading(why, { lasting, link: USAGE_PAGE });

export function readCodex(signal: AbortSignal): Promise<Reading> {
	// npm installs `codex` as a .cmd on Windows, which only a shell starts.
	const codex = spawn("codex app-server", { shell: true, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
	const read = new Promise<Reading>((resolve, reject) => {
		const send = (message: object) => codex.stdin.write(`${JSON.stringify(message)}\n`);
		const answered = (line: string) => {
			let message: { id?: unknown; result?: unknown; error?: unknown };
			try {
				message = JSON.parse(line);
			} catch {
				return;
			}
			if (message.id === 1) {
				send({ method: "initialized" });
				send({ id: 2, method: "account/rateLimits/read" });
			} else if (message.id === 2) {
				if (message.error === undefined) resolve(codexReading(message.result));
				else reject(unavailable("Sign in to the Codex CLI on Pi's computer to see limits here", false));
			}
		};
		let text = "";
		codex.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			const lines = (text + chunk).split("\n");
			text = lines.pop() ?? "";
			lines.forEach(answered);
		});
		const ended = () => reject(unavailable("Limits need the Codex CLI, signed in on Pi's computer", true));
		codex.on("error", ended).on("exit", ended);
		codex.stdin.on("error", ended);
		signal.addEventListener("abort", () => reject(unavailable("The Codex CLI did not answer", false)), {
			once: true,
		});
		send({
			id: 1,
			method: "initialize",
			params: { clientInfo: { name: "pi_provider_usage", title: "Provider usage", version: "0.1.0" } },
		});
	});
	// The app server ends with its input.
	return read.finally(() => codex.stdin.end());
}
