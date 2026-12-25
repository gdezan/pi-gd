// The desk runs the agents' commands only for a test that asks: without this the agents can't work on it.
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { DESK_RUNS, Desk, deskPlugin } from "./contract.ts";

export default defineFacet((host, self) => {
	if (process.env[DESK_RUNS] === undefined) return;
	thingHarness(self, Desk);
	contribute(host, deskPlugin.id("envs"), (part) => {
		const unused = () => Promise.reject(new Error("desk: it only runs commands"));
		part.contribute(MachineEnvs, [
			{
				kind: Desk.name,
				env: async (_thing, _workspace, { folder }) => new NodeExecutionEnv({ cwd: folder }),
				process: unused,
				fetch: unused,
				uploads: unused,
			},
		]);
	});
});
