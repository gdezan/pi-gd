// Stands in for ssh in tests: `GIT_SSH_COMMAND` runs it, and it serves the bare repositories below FAKE_SSH_ROOT. How it
// behaves is picked by the repository's owner, or by the name of a `.test` host: `down` and `lost` are not reached,
// `stall` never answers, `refuse` refuses the login until FAKE_SSH_ROOT/let-in exists, `slow` sends slowly until
// FAKE_SSH_ROOT/fast exists, any other serves at once. The host codeberg.org serves at once whatever the owner: what a
// test's HTTPS URL can be rewritten to. An owner keeps the product from running the real `ssh -G` for the host.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = process.env.FAKE_SSH_ROOT;
const unreachable = {
	down: "ssh: connect to host github.com port 22: Connection refused",
	lost: "ssh: Could not resolve hostname github.com: Name or service not known",
};

async function serve(login, path) {
	const host = login.split("@").at(-1);
	const named = host.endsWith(".test") ? host.slice(0, -".test".length) : path.split("/")[0];
	const behavior = host === "codeberg.org" ? "" : named;
	if (behavior in unreachable) {
		process.stderr.write(`${unreachable[behavior]}\n`);
		process.exit(255);
	}
	if (behavior === "stall") {
		setInterval(() => {}, 1000);
		return;
	}
	if (behavior === "refuse" && !existsSync(join(root, "let-in"))) {
		process.stderr.write(`${login}: Permission denied (publickey).\n`);
		process.exit(255);
	}
	const pack = spawn("git", ["upload-pack", join(root, path)], { stdio: ["inherit", "pipe", "inherit"] });
	pack.on("exit", (code) => {
		process.exitCode = code ?? 1;
	});
	if (behavior !== "slow") pack.stdout.pipe(process.stdout);
	else
		for await (const chunk of pack.stdout)
			for (let at = 0; at < chunk.length; at += 32_768) {
				process.stdout.write(chunk.subarray(at, at + 32_768));
				if (!existsSync(join(root, "fast"))) await new Promise((resolve) => setTimeout(resolve, 100));
			}
}

// `npm test` runs every file below a `test` folder: without git's arguments there is nothing to serve.
const [login, command] = process.argv.slice(-2);
const path = command.match(/^git-upload-pack '\/*(.+)'$/)?.[1];
if (path !== undefined) await serve(login, path);
