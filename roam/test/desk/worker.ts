import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// The desk runs the agents' commands only for a test that asks: without this the agents can't work on it.
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { chord, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { DESK_RUNS, Desk, deskPlugin } from "./contract.ts";

export default defineFacet((host, self) => {
	thingHarness(self, Desk);
	if (process.env[DESK_RUNS] === undefined) return;
	contribute(host, deskPlugin.id("envs"), (part) => {
		const root = part.open(
			() => mkdtemp(join(tmpdir(), "desk-")),
			(dir) => rm(dir, { recursive: true, force: true }),
		);
		const unused = () => Promise.reject(new Error("desk: it only runs commands"));
		part.contribute(MachineEnvs, [
			{
				kind: Desk.name,
				env: async (_thing, _workspace, { folder }) => new NodeExecutionEnv({ cwd: folder }),
				process: async (_machine, _workspace, { folder }, { argv, env, onStdout, onStderr }, context) => {
					await chord(async () => {}, context);
					const child = spawn(argv[0]!, argv.slice(1), {
						cwd: folder,
						env: { ...process.env, ...env },
						stdio: "pipe",
					});
					child.stdout.on("data", onStdout);
					child.stderr.on("data", onStderr ?? (() => {}));
					child.stdin.on("error", () => {});
					const exited = new Promise<number>((resolve) => child.once("close", (code) => resolve(code ?? -1)));
					await once(child, "spawn");
					return {
						exited,
						write: (data) => {
							child.stdin.write(data);
						},
						closeStdin: () => child.stdin.end(),
						close: () => child.kill(),
					};
				},
				fetch: unused,
				uploads: async (_machine, _workspace, context) => {
					await chord(async () => {}, context);
					return join(root.value, "uploads");
				},
			},
		]);
	});
});
