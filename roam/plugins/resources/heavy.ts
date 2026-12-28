// `heavy`, the machine's own command for its one Android build or device session, which people and other programs use too.
// Its lock is the only one: a reservation gets that slot with `heavy hold`, so it waits for whoever has it, and they for it.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";

const SHORT_S = 30;
/** One wait. Pi asks again after it, so a wait that Pi's end left behind ends soon. */
const WAIT_S = 600;
/** How often a held slot is renewed: `heavy` ends one that nobody renewed for 30 minutes. */
export const KEEP_MS = 10 * 60_000;
/** Neither a slot nor a wait outlives this once Pi stops renewing: one wait, then `heavy`'s own 30 minutes. */
export const HEAVY_GONE_MS = (45 * 60 + WAIT_S) * 1000;
/** What `heavy` exits with when the slot or the memory was not free in time. */
const BUSY: readonly number[] = [75, 76];

/** A server's PATH may lack the folder of a person's own commands. */
const FIND = 'PATH="$PATH:$HOME/.local/bin"\n';

/**
 * Ends this reservation's waiting `heavy hold`. One that is past waiting is left to finish: killed between starting its
 * slot's keeper and recording it, it would leave a slot that `heavy release` can't find. So it is stopped first, and told
 * to end only if it stands at a wait (its child is `flock`, or the `sleep 5` for memory).
 */
const END_WAIT = `
holds() {
	local pid
	for pid in $(grep -lsFxz "PI_RESERVATION=$1" /proc/[0-9]*/environ | cut -d/ -f3); do
		if grep -Fqxz hold "/proc/$pid/cmdline" 2>/dev/null; then echo "$pid"; fi
	done
}
is_stopped() { [[ "$(sed 's/.*) //' "/proc/$1/stat" 2>/dev/null)" == [TZX]* ]]; }
end_wait() {
	local pid child waits
	for _ in {1..400}; do
		waits=$(holds "$1")
		[ -n "$waits" ] || return 0
		for pid in $waits; do
			kill -STOP "$pid" 2>/dev/null || continue
			until is_stopped "$pid" || [ ! -e "/proc/$pid" ]; do sleep 0.01; done
			for child in $(pgrep -P "$pid"); do
				case "$(tr '\\0' ' ' <"/proc/$child/cmdline" 2>/dev/null)" in
					"flock "* | "sleep 5 ") kill -TERM "$pid" "$child" 2>/dev/null ;;
				esac
			done
			kill -CONT "$pid" 2>/dev/null
		done
		sleep 0.05
	done
	return 1
}
`;

async function run(host: MachineHost, script: string, options: { id?: string; wait?: number }, context: Context) {
	let output = "";
	const { id = "", wait = 0 } = options;
	const result = await host.env.exec(
		["bash", "-c", FIND + script, "pi-resources", id],
		{
			cwd: host.home,
			timeout: wait + SHORT_S,
			// The slot belongs to this reservation, whichever folder and session asked for it.
			env: { HEAVY_WAIT: String(wait), ...(id === "" ? {} : { T3CODE_THREAD_ID: `pi-reservation-${id}` }) },
			onOutput: (text) => {
				output += text;
			},
		},
		context,
	);
	if (!result.ok) throw result.error;
	return { code: result.value.exitCode, output: output.trim() };
}

export async function heavyStatus(host: MachineHost, context: Context): Promise<string | null> {
	if (host.platform === "windows") return null;
	const { code, output } = await run(host, "command -v heavy >/dev/null || exit 127; heavy status", {}, context);
	if (code === 127) return null;
	if (code !== 0) throw new Error(`resources: heavy status exited ${code}: ${output}`);
	return output;
}

/**
 * Keeps the slot, or waits for it: its lock wakes this command. Answers whether reservation `id` has it. `heavy hold` gets
 * a process group of its own, so the end of `context` never kills it halfway: `releaseHeavy` ends it.
 */
async function take(host: MachineHost, id: string, wait: number, context: Context): Promise<boolean> {
	const script = `${END_WAIT}
end_wait "$1" || exit 1
heavy renew >/dev/null 2>&1 && exit 0
exec env PI_RESERVATION="$1" setsid --wait heavy hold >/dev/null 2>&1`;
	const { code, output } = await run(host, script, { id, wait }, context);
	if (code === 0) return true;
	if (BUSY.includes(code)) return false;
	throw new Error(`resources: heavy hold exited ${code}: ${output}`);
}

export const waitForHeavy = (host: MachineHost, id: string, context: Context) => take(host, id, WAIT_S, context);

/** Restarts the slot's 30 minutes. A slot that ended with Pi's server is taken again, if nobody else has it. */
export const keepHeavy = (host: MachineHost, id: string, context: Context) => take(host, id, 1, context);

/** Ends the reservation's wait and its slot; rejects unless both are gone. Call it once its `take` has settled. */
export async function releaseHeavy(host: MachineHost, id: string, context: Context): Promise<void> {
	const { code, output } = await run(host, `${END_WAIT}\nend_wait "$1" || exit 1\nheavy release`, { id }, context);
	// 2: the slot is another session's, so this reservation has none.
	if (code !== 0 && code !== 2) throw new Error(`resources: heavy release exited ${code}: ${output}`);
}
