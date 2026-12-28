import {
	type Caller,
	type Ctx,
	defineFacet,
	forbidden,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { ResourcesKind } from "./contract.ts";
import { heavyStatus } from "./heavy.ts";
import { MachineLimits, Reservations, Scheduler, serveScheduler } from "./scheduler.ts";

/** The session whose agents call: only they work on a machine here. */
function sessionOfCaller(caller: Caller) {
	if (caller.kind !== "agent") throw forbidden("resources: only a session's agents reserve");
	return caller.session;
}

export default defineFacet((host) => {
	serveScheduler(host);
	thingServer(host, ResourcesKind, {
		values: [Reservations, MachineLimits],
		implement: ({ thing, caller, self }) => {
			const scheduler = self.get(Scheduler, { thing });
			const things = self.get(Things, {});
			const connections = self.registry(MachineConnections);
			const check = async (machine: MachineId, ctx: Ctx<PiRoamPrincipal>) => {
				const at = caller.kind === "agent" ? caller.session : await things.pi({}, ctx);
				checkMachine(machine, caller, await machineAnswer(things, at, machine, caller, ctx));
			};
			return {
				reservations: () => Reservations.at(self, thing).value,
				limits: () => MachineLimits.at(self, thing).value,
				reserve: async (args, ctx) => {
					const session = sessionOfCaller(caller);
					await check(args.machine, ctx);
					return scheduler.reserve({ ...args, session }, ctx);
				},
				renew: async (args, ctx) => scheduler.renew({ ...args, session: sessionOfCaller(caller) }, ctx),
				giveBack: async (args, ctx) => scheduler.giveBack({ ...args, session: sessionOfCaller(caller) }, ctx),
				setLimits: async (args, ctx) => {
					await check(args.machine, ctx);
					return scheduler.setLimits(args, ctx);
				},
				heavyStatus: async ({ machine }, ctx) => {
					const session = sessionOfCaller(caller);
					await check(machine, ctx);
					const at = await reachMachine(things, connections.value, session, machine, ctx);
					if (at === undefined) throw invalid("args", "resources: that machine is not available here");
					await scheduler.ready({}, ctx);
					return heavyStatus(at, ctx);
				},
			};
		},
	});
});
