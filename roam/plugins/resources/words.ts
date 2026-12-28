// What a waiting or working agent is told, as messages and with its tools' answers.
import { agentTool } from "@earendil-works/pi-roam/v1";
import { type Reservation, ResourcesKind } from "./contract.ts";

const tool = (name: string) => agentTool(ResourcesKind.name, name);

const what = ({ resources, machineName }: Reservation) => `${resources.join(" and ")} on ${machineName}`;

const HEAVY =
	" Pi holds and renews `heavy`'s slot there for you: run the emulator and its Android builds directly. `heavy run`, " +
	"`heavy auto` and `heavy hold` on that machine would wait for your own slot.";

export const grantedWords = (each: Reservation) =>
	`It is your turn: ${what(each)} is reserved for you until ${new Date(each.until ?? 0).toISOString()}.${each.heavy ? HEAVY : ""} ` +
	`Call ${tool("release")} as soon as you are done.`;

export const waitingWords = (each: Reservation, ahead: number) =>
	`${what(each)} is not free yet: ${
		ahead > 0
			? `${ahead} before you, with those who use it now.`
			: "someone outside Pi uses it through `heavy`, or memory is short."
	} Do other work, or end your turn: a message wakes you when it is your turn. ${tool("release")} takes you out of the queue.`;

export const checkingWords = (each: Reservation) =>
	`Pi was away and is checking whether ${what(each)} is still yours. Start nothing new there. End your turn: a message ` +
	"tells you the result.";

export const overWords = (each: Reservation) =>
	`Your ${each.minutes} minutes for ${what(each)} are over. It stays yours while you work, but others may wait. Call ` +
	`${tool("release")} if you are done with it, or ${tool("renew")} with the minutes you still need.`;

export const endedWords = (each: Reservation) =>
	each.notice === "expired"
		? `Your reservation of ${what(each)} is no longer yours: its time was over at ` +
			`${new Date(each.until ?? 0).toISOString()}, before Pi could tell you more. Stop what you still run for it, and ` +
			`reserve it again with ${tool("reserve")} if you still need it.`
		: each.notice === "refused"
			? `Your reservation of ${what(each)} ended: this session may no longer work on that machine. Stop what you run there.`
			: `You no longer have ${what(each)}: someone else took \`heavy\`'s slot meanwhile. Stop what you run there, then ` +
				`reserve it again with ${tool("reserve")}.`;

export const PROMPT = `# Shared machines

Sessions share the machines they work on. Reserve before you start one of these, with ${tool("reserve")} in code mode, all you need in one call:

- \`build\`: a build or a full test suite, Android builds excepted
- \`browser\`: a browser test run
- \`gpu\`: a GPU job
- \`emulator\`: an emulator or device session, with the Android builds you run in it

Call ${tool("release")} once everything you started for it has stopped. When you have to wait, a message wakes you at your turn: do other work or end your turn. Each subagent reserves for its own commands.

**Android builds** outside a device session queue in \`heavy\`, which also stops and cleans up a build that hangs: run \`heavy auto <command>\`, or \`heavy run --wait <command>\` to stay on this machine, without a reservation. Reserve \`build\` for them only on a machine that has no \`heavy\`.

**Which machine**: the one the command runs on. You choose it, and name it as \`machine\` when it is not the one you work on.

- \`heavy auto\` chooses by itself: the remote builder when it answers, else this machine's queue.
- \`heavy remote <command>\` is for Android builds on the builder (\`HEAVY_REMOTE\`, else \`iss-wsl\`) and queues there by itself.
- \`heavy remote --no-slot <command>\` is for all other work on the builder, and queues nowhere: first reserve what it uses with the builder as \`machine\`. Exit code 69 means the builder is off: release, and reserve on another machine.`;
