// Machines that are folders of this one, which a test takes away and gives back through files in `CHIEF_TEST_HOSTS`.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Context, obj, plugin } from "@earendil-works/pi-roam/v1";
import { Machine, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

const hostsPlugin = plugin("test.hosts");
export const TestHost = hostsPlugin.thing("host", { version: 1, implements: Machine, input: obj({}), ticks: {} });

export const hostFile = (kind: "out" | "tried" | "lost-after" | "windows", machine: string) =>
	join(process.env.CHIEF_TEST_HOSTS!, `${kind}-${machine}`);

/**
 * What a machine that is out does: it refuses, or says nothing at all. It keeps which
 * plugin tried it and when, also where that plugin had Pi connect to it anew.
 */
export async function reachHost(machine: MachineId, context: Context): Promise<void> {
	const out = hostFile("out", machine);
	if (!existsSync(out)) return;
	const plugin = /chord-plugins\/(?!(?:hosts|environments)\/)([\w-]+)\//.exec(new Error().stack ?? "")?.[1];
	appendFileSync(hostFile("tried", machine), `${plugin} ${Date.now()}\n`);
	if (readFileSync(out, "utf8") === "silent")
		await new Promise((_, reject) =>
			context.abortSignal?.addEventListener("abort", () => reject(context.abortSignal!.reason)),
		);
	throw new Error("No route to host");
}

/** `env` as long as its machine is there. */
export const reached = (env: ExecutionEnv, machine: MachineId): ExecutionEnv =>
	new Proxy(env, {
		get: (target, name) => {
			const member = Reflect.get(target, name, target);
			if (typeof member !== "function") return member;
			return async (...args: unknown[]) => {
				await reachHost(machine, args.at(-1) as Context);
				const answer = await member.apply(target, args);
				// The command did its work, and nobody hears of it.
				const after = hostFile("lost-after", machine);
				if (name === "exec" && existsSync(after) && String(args[0]).includes(readFileSync(after, "utf8"))) {
					writeFileSync(hostFile("out", machine), "");
					throw new Error("The connection was lost");
				}
				return answer;
			};
		},
	});
