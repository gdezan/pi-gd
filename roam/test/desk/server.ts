import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { defineFacet, type FolderPath } from "@earendil-works/pi-roam/v1";
import { plainFetch } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineHosts, machineGone, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { DESK_OFF, Desk } from "./contract.ts";

export default defineFacet((host, self) => {
	thingServer(host, Desk, {
		implement: ({ thing, self: own }) => ({ status: machineStatus(own, thing) }),
		deleted: machineGone,
	});
	self.contribute(MachineHosts, {
		kind: Desk.name,
		connect: async () => {
			if (process.env[DESK_OFF] !== undefined) throw new Error("desk: off");
			return {
				host: {
					env: new NodeExecutionEnv({ cwd: "/" }),
					hidden: [],
					platform: process.platform === "win32" ? "windows" : "posix",
					home: homedir() as FolderPath,
					uploads: join(tmpdir(), "desk-uploads"),
					fetch: plainFetch,
				},
				close: () => {},
			};
		},
	});
});
