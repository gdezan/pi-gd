import { defineFacet, type FolderPath } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineHosts, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { SecondMachine } from "./contract.ts";

/** By machine: a connector gets the id alone. */
const places = new Map<string, { readonly home: string; readonly heavyDir: string }>();

export default defineFacet((host, self) => {
	thingServer(host, SecondMachine, {
		implement: ({ thing, self: object }) => ({ status: machineStatus(object, thing as MachineId) }),
		making: async ({ thing, input }) => {
			places.set(thing, input);
		},
	});
	self.contribute(MachineHosts, {
		kind: SecondMachine.name,
		connect: async (machine) => {
			const { home, heavyDir } = places.get(machine)!;
			return {
				host: {
					env: new NodeExecutionEnv({ cwd: home, shellEnv: { ...process.env, HEAVY_DIR: heavyDir } }),
					home: home as FolderPath,
					hidden: [],
					platform: "posix",
					uploads: `${home}/uploads`,
					fetch: (input, init) => fetch(input, init),
				},
				close: () => {},
			};
		},
	});
});
