import { contribute, defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { reached, TestHost } from "./contract.ts";

export default defineFacet((host, self) => {
	thingHarness(self, TestHost);
	contribute(host, plugin("test.hosts").id("envs"), (part) =>
		part.contribute(MachineEnvs, [
			{
				kind: TestHost.name,
				env: async (machine, _workspace, { folder }) => reached(new NodeExecutionEnv({ cwd: folder }), machine),
				process: () => Promise.reject(new Error("No programs here")),
				fetch: (_machine, _workspace, input, init) => fetch(input, init),
				uploads: async () => "/tmp",
			},
		]),
	);
});
