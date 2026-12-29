import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

it("isolates concurrent test runs and keeps both reports when one fails", async (t) => {
	const shared = mkdtempSync(join(tmpdir(), "runs-"));
	t.after(() => rmSync(shared, { recursive: true, force: true }));
	const probe = join(shared, "probe.mjs");
	writeFileSync(
		probe,
		`
		import { spawnSync } from "node:child_process";
		import { linkSync, writeFileSync } from "node:fs";
		import { tmpdir } from "node:os";
		import { join } from "node:path";
		const { RUN, PI_ROAM_SHOTS } = process.env;
		writeFileSync(join(PI_ROAM_SHOTS, "shot.png"), RUN);
		const { status } = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: tmpdir() });
		writeFileSync(join(${JSON.stringify(shared)}, RUN), JSON.stringify([tmpdir(), PI_ROAM_SHOTS, status]));
		linkSync("package.json", join(tmpdir(), "package-link"));
		if (RUN === "failed") throw Error("deliberate failure");
	`,
	);
	const run = async (name: string) => {
		const env: NodeJS.ProcessEnv = {
			...process.env,
			RUN: name,
			TMPDIR: shared,
			TEMP: shared,
			TMP: shared,
			PI_ROAM_SHOTS: shared,
		};
		delete env.NODE_TEST_CONTEXT;
		delete env.GIT_CEILING_DIRECTORIES;
		const child = spawn(process.execPath, ["run-tests.mjs", probe], { env, timeout: 15000, stdio: "ignore" });
		const [code] = await once(child, "close");
		return code;
	};
	const names = ["passed", "failed"];
	const codes = await Promise.all(names.map(run));
	const runs = names.map((name) => JSON.parse(readFileSync(join(shared, name), "utf8")) as [string, string, number]);
	assert.notEqual(runs[0][0], runs[1][0]);
	assert.deepEqual(codes, [0, 1]);
	for (const [index, [scratch, shots, git]] of runs.entries()) {
		assert.equal(git, 128, "Git found a repository around the scratch directory");
		assert.equal(existsSync(scratch), false);
		assert.equal(readFileSync(join(shots, "shot.png"), "utf8"), names[index]);
	}
	assert.match(readFileSync(join(runs[1][1], "run.log"), "utf8"), /deliberate failure/);
});
