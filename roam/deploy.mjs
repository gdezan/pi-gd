// Copies each Pi Roam plugin in this folder into the machine's plugins folder, which every Pi on it loads after Apply.
// A copy, not a plugin source: installing a folder as a source needs a symlink, which Windows refuses without Developer
// Mode, and Pi refuses a plugin whose node_modules holds Pi Roam's own plugins.
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const DEVELOPMENT = new Set([
  "node_modules",
  "test",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "biome.json",
  ".gitignore",
]);
const plugins = join(homedir(), ".config", "pi", "plugins");
await mkdir(plugins, { recursive: true });

for (const { name } of await readdir(import.meta.dirname, { withFileTypes: true })) {
  const source = join(import.meta.dirname, name);
  if (!existsSync(join(source, "plugin.json"))) continue;
  const target = join(plugins, name);
  await rm(target, { recursive: true, force: true });
  await cp(source, target, { recursive: true, filter: (path) => !DEVELOPMENT.has(basename(path)) });
  console.log(`${name} -> ${target}`);
}
console.log("Now press Apply on Pi's Plugins page.");
