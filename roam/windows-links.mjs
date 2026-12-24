// Windows lets only administrators make symlinks; the test server links the plugins under test, all folders.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

if (process.platform === "win32") {
	const { symlink } = fs.promises;
	fs.promises.symlink = (target, path) => symlink(target, path, "junction");
	syncBuiltinESMExports();
}
