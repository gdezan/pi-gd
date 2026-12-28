import { tmpdir } from "node:os";
import { join } from "node:path";
import { contribute, defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineHosts, machineGone, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { reached, reachHost, TestHost } from "./contract.ts";

export default defineFacet((host) => {
	thingServer(host, TestHost, {
		implement: ({ thing, self }) => ({ status: machineStatus(self, thing) }),
		deleted: (machine, ctx) => machineGone(machine, ctx),
	});
	contribute(host, plugin("test.hosts").id("connector"), (self) =>
		self.contribute(MachineHosts, {
			kind: TestHost.name,
			connect: async (machine, context) => {
				await reachHost(machine, context);
				return {
					host: {
						env: reached(new NodeExecutionEnv({ cwd: "/" }), machine),
						home: process.env.CHIEF_TEST_HOSTS! as never,
						hidden: [],
						platform: "posix",
						uploads: join(tmpdir(), "uploads"),
						fetch,
					},
					close: () => {},
				};
			},
		}),
	);
});
