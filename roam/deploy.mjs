// Copies the Pi Roam plugins you name into the machine's plugins folder, which every Pi on it loads after Apply. Only
// those: the others here may be another session's unfinished work.
// A copy, not a plugin source: installing a folder as a source needs a symlink, which Windows refuses without Developer
// Mode, and Pi refuses a repository whose node_modules holds Pi Roam's own plugins.
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const source = join(import.meta.dirname, "plugins");
const isPlugin = (name) => existsSync(join(source, name, "plugin.json"));
const known = (await readdir(source)).filter(isPlugin);
const named = process.argv.slice(2);
const unknown = named.filter((name) => !known.includes(name));
if (named.length === 0 || unknown.length > 0) {
	if (unknown.length > 0) console.error(`No such plugin: ${unknown.join(", ")}`);
	console.error(`Name what to deploy: npm run deploy -- <plugin>...\nPlugins: ${known.join(", ")}`);
	process.exit(1);
}

// What a plugin took over: with a deployed copy of one left beside it, Pi refuses the plugin ("served twice").
const RETIRED = { codex: ["persistent"], "gd-ui": ["citations", "favorite-models"], "gd-git": ["commits"] };

const plugins = join(homedir(), ".config", "pi", "plugins");
await mkdir(plugins, { recursive: true });
for (const name of named) {
	for (const old of RETIRED[name] ?? []) await rm(join(plugins, old), { recursive: true, force: true });
	const target = join(plugins, name);
	await rm(target, { recursive: true, force: true });
	await cp(join(source, name), target, {
		recursive: true,
		filter: (path) => basename(path) !== "test",
	});
	console.log(`${name} -> ${target}`);
}
console.log("Now press Apply on Pi's Plugins page.");
