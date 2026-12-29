import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createWriteStream, mkdirSync, mkdtempDisposableSync, mkdtempSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, resolve, sep } from "node:path";
import { finished } from "node:stream/promises";

// Keep socket names short, but on the checkout's filesystem for fixtures that hard-link executables.
const cache = join(homedir(), ".cache", "gd-test-tmp");
mkdirSync(cache, { recursive: true });
const base = statSync(cache).dev === statSync(".").dev ? cache : resolve("../.pi/tmp");
mkdirSync(base, { recursive: true });
using scratch = mkdtempDisposableSync(join(base, "v."));

const root = resolve(
	process.env.PI_ROAM_SHOTS || join(process.platform === "win32" ? tmpdir() : "/tmp", "pi-roam-shots"),
);
mkdirSync(root, { recursive: true });
const evidence = mkdtempSync(join(root, "verify."));
console.error(`Evidence: ${evidence}`);
const log = createWriteStream(join(evidence, "run.log"));
await once(log, "open");
const args = process.argv.slice(2);
const revision = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout?.trim();
log.write(`${revision ?? ""}\nnpm test -- ${JSON.stringify(args)}\n`);

const child = spawn(
	process.execPath,
	[
		"--disable-warning=ExperimentalWarning",
		"--import",
		"./windows-links.mjs",
		"--import",
		"@earendil-works/pi-roam/v1/testing/register",
		"--test",
		"--test-concurrency=3",
		"--test-timeout=60000",
		...args,
	],
	{
		stdio: ["inherit", "pipe", "pipe"],
		env: {
			...process.env,
			TMPDIR: scratch.path,
			TMP: scratch.path,
			TEMP: scratch.path,
			// Scratch can sit inside the checkout, whose repository non-Git fixtures must not discover.
			GIT_CEILING_DIRECTORIES: [realpathSync(base), process.env.GIT_CEILING_DIRECTORIES]
				.filter(Boolean)
				.join(delimiter),
			PI_ROAM_SHOTS: evidence + sep,
		},
	},
);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
child.stdout.pipe(log, { end: false });
child.stderr.pipe(log, { end: false });
const [status, signal] = await once(child, "close");
if (signal) log.write(`Stopped by ${signal}\n`);
await finished(log.end());
process.exitCode = status ?? 1;
