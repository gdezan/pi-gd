#!/usr/bin/env node
// Installs a checkout's locked dependencies and proves that the tools of .githooks/pre-push start.
// `--check [folder...]` installs nothing and only says whether those folders are ready.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureToolkitDependencies, toolkitDependenciesMissing } from "./toolkit-dependencies.mjs";

const HOOK_TOOLS = {
  ".": ["oxlint"],
  roam: ["tsc", "biome", "node", "pi-roam"],
  "extensions/pi-gd-ui": [],
};
const checkout = dirname(dirname(fileURLToPath(import.meta.url)));
/** npm says the cause first, and after it how every option of the command works. */
const CAUSE_LINES = 12;
const shell = process.platform === "win32";

/** In this process's group, unlike `runToolkitCommand`: stopping the setup has to stop npm too. */
async function install({ command, args, cwd }) {
  const stdio = ["ignore", "inherit", "pipe"];
  const { status, signal, error, stderr } = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    shell,
    stdio,
  });
  if (error) throw error;
  if (status === 0) return;
  const said = stderr.split("\n").flatMap((line) => /^npm error (.*\S)/.exec(line)?.[1] ?? []);
  const why = said.length > 0 ? said.slice(0, CAUSE_LINES).join("\n") : stderr.trim();
  throw new Error(`npm ci failed in ${cwd} (${signal ?? `exit ${status}`}):\n${why}`);
}

const causeIn = (stderr) => {
  const lines = stderr.trim().split("\n");
  return lines.find((line) => /^\w*Error\b/.test(line)) ?? lines[0];
};

function checkTools(folder) {
  const bin = join(checkout, folder, "node_modules/.bin");
  // As `npm run` does: roam's tools run on the Node its lockfile brings.
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` };
  for (const tool of HOOK_TOOLS[folder]) {
    const path = join(bin, tool);
    const { status, stderr, error } = spawnSync(shell ? `"${path}"` : path, ["--version"], {
      encoding: "utf8",
      env,
      shell,
    });
    if (error || status !== 0)
      throw new Error(
        `The pre-push hook needs ${tool}, which does not start: ${path}\n${error?.message ?? causeIn(stderr)}\nIf the lockfile is right, delete ${dirname(bin)} and run the setup again.`,
      );
  }
}

const [mode, ...asked] = process.argv.slice(2);
const checkOnly = mode === "--check";
const folders = asked.length > 0 ? asked : Object.keys(HOOK_TOOLS);
try {
  if ((mode !== undefined && !checkOnly) || folders.some((folder) => !(folder in HOOK_TOOLS)))
    throw new Error(
      `Usage: setup-worktree.mjs [--check [${Object.keys(HOOK_TOOLS).join(" | ")}]...]`,
    );
  const locks = Object.keys(HOOK_TOOLS).map((folder) =>
    join(checkout, folder, "package-lock.json"),
  );
  const lost = locks.filter((path) => !existsSync(path));
  if (lost.length > 0)
    throw new Error(`A lockfile is missing. Restore it from Git first:\n${lost.join("\n")}`);
  for (const folder of folders) {
    const root = join(checkout, folder);
    if (!checkOnly) await ensureToolkitDependencies(root, { onOutput: console.log }, install);
    else if (toolkitDependenciesMissing(root))
      throw new Error(`The dependencies in ${root} are missing or don't match its lockfile.`);
    checkTools(folder);
  }
  if (!checkOnly) console.log("Dependencies and pre-push tools are ready.");
} catch (error) {
  console.error(`Setup check failed: ${error.message}`);
  if (checkOnly)
    console.error(
      `Run this, then push again: node ${join(checkout, "scripts/setup-worktree.mjs")}`,
    );
  process.exitCode = 1;
}
