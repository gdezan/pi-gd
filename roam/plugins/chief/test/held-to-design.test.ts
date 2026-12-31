// Where a ticket's thread may write while its design is open, by the paths of each system. Real sessions on a POSIX and
// a Windows machine are in `board.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { NodeExecutionEnv, type ToolHookCall } from "@earendil-works/pi-roam/v1/worker";
import { heldToDesign, holdsOwnAction } from "../held-to-design.ts";
import { onWindows, SIMULATED, windowsEnv } from "./hosts/windows.ts";

for (const [system, root] of [
	["POSIX", "/"],
	["a Windows drive", "C:\\"],
	["a Windows share", "\\\\nas\\home\\"],
] as const)
	it(`holds a ticket's writes to its own temporary folder on ${system}`, SIMULATED, async () => {
		const base = realpathSync(mkdtempSync(join(tmpdir(), "held-")));
		const isWindows = root !== "/";
		const spelled = (path: string) => (isWindows ? onWindows(path, root) : path);
		const temp = realpathSync(tmpdir());
		// Made here, so that the cleanup removes nobody else's: the temporary folder may be the machine's own.
		const [own, other] = [mkdtempSync(join(temp, "prototype-")), mkdtempSync(join(temp, "prototype-"))];
		const session = ids.session(basename(own).slice("prototype-".length));
		const checkout = join(base, "shop");
		try {
			mkdirSync(join(checkout, "src"), { recursive: true });
			rmdirSync(own);
			const folder = spelled(own);
			const slashed = folder.replaceAll("\\", "/");
			const file = `${folder}${isWindows ? "\\" : "/"}tabs.html`;
			/** Which of `paths` may be written; the others are refused with the one place that may be. */
			const writable = async (paths: readonly string[], cwd = checkout) => {
				const env = isWindows ? windowsEnv(cwd, root) : new NodeExecutionEnv({ cwd });
				const sources = { session, mayBuild: async () => false, env: async () => env };
				const kept: string[] = [];
				for (const path of paths) {
					const [write, edit] = await Promise.all(
						["write", "edit"].map((name) =>
							heldToDesign({ name, arguments: { path } } as unknown as ToolHookCall, sources, context),
						),
					);
					assert.deepEqual(edit, write, path);
					assert.equal(await holdsOwnAction([path], sources, context), write !== undefined, path);
					if (write === undefined) kept.push(path);
					else assert.ok(write.block.endsWith(`in no checkout: \`${folder}\`, as in \`${file}\`.`), write.block);
				}
				return kept;
			};
			const allowed = [
				file,
				spelled(`${own}/pages/tabs.html`),
				`${slashed}/pages/tabs.html`,
				`${folder}/pages/new/../tabs.html`,
				...(isWindows ? [`${folder}\\pages/tabs.html`, `${own}/pages/tabs.html`] : []),
			];
			const outside = [
				folder,
				"src/app.ts",
				`prototype-${session}/tabs.html`,
				...[
					temp,
					`${temp}/tabs.html`,
					`${checkout}/src/app.ts`,
					`${checkout}/prototype-${session}/tabs.html`,
					`${other}/tabs.html`,
					`${own}-more/tabs.html`,
				].map(spelled),
				`${folder}/../${basename(other)}/tabs.html`,
				...(isWindows
					? [
							`${folder}\\..\\${basename(other)}\\tabs.html`,
							`D:\\prototype-${session}\\tabs.html`,
							// Another machine's share, though the same names lie below `/`.
							`/${own}/tabs.html`,
						]
					: []),
			];
			assert.deepEqual(await writable([...allowed, ...outside]), allowed, "before the folder is there");

			for (const each of ["pages", "repository/.git", "worktree"]) mkdirSync(join(own, each), { recursive: true });
			writeFileSync(join(own, "worktree", ".git"), "gitdir: elsewhere");
			symlinkSync(checkout, join(own, "checkout"));
			symlinkSync(other, join(own, "other"));
			symlinkSync(join(checkout, "nothing"), join(own, "dangling"));
			const escapes = [
				"checkout/src/app.ts",
				"checkout/new/app.ts",
				"other/tabs.html",
				"dangling",
				"dangling/tabs.html",
				"repository/src/tabs.html",
				"worktree/tabs.html",
			].map((name) => spelled(`${own}/${name}`));
			assert.deepEqual(
				await writable([...allowed, ...outside, ...escapes]),
				allowed,
				"links and repositories in it",
			);
			assert.deepEqual(await writable(allowed, temp), [], "a project that holds the folder");
			assert.deepEqual(await writable(allowed, join(own, "pages")), [], "a project in the folder");

			rmSync(own, { recursive: true });
			symlinkSync(checkout, own);
			assert.deepEqual(await writable(allowed), [], "the folder is a link");
		} finally {
			for (const each of [base, own, other]) rmSync(each, { recursive: true, force: true });
		}
	});
