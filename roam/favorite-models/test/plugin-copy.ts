import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = fileURLToPath(new URL("../", import.meta.url));

/** The plugin's own files alone: a server refuses one whose `node_modules` holds Pi Roam's plugins. */
export async function pluginCopy(): Promise<{ readonly root: string; readonly remove: () => Promise<void> }> {
	const folder = await mkdtemp(join(tmpdir(), "favorite-models-"));
	const root = join(folder, "favorite-models");
	for (const { name } of (await readdir(SOURCE, { withFileTypes: true })).filter((entry) => entry.isFile()))
		await cp(join(SOURCE, name), join(root, name));
	return { root, remove: () => rm(folder, { recursive: true, force: true }) };
}
