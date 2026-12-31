// The agents' side of the lines: what each subagent does now, and a time to look at one again.
import {
	agentTool,
	arr,
	type Ctx,
	described,
	forbidden,
	int,
	num,
	obj,
	type PiRoamPrincipal,
	sessionOf,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	type KindToolsDeclaration,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CHECK_MAX, Line, SessionLines } from "./contract.ts";

type Here = SessionObjects["here"];

const session = (here: Here, ctx: Ctx<PiRoamPrincipal>) =>
	ctx.get(SessionLines, { session: sessionOf(here.info.value.workspace) });
const refused = () => forbidden("subagent-threads: you may not reach this session's subagents");

export const threadsTools: KindToolsDeclaration = {
	description: "Subagent threads: what each of your subagents is doing now; be woken later to check on one.",
	instructions:
		"A subagent's answer wakes you by itself. Don't wait for it, poll it or keep a script open: do other work, and end " +
		"your turn when none is left. Pi also wakes you if a subagent goes silent, loops or runs long, so set no routine " +
		"checks: `check_in` is only for a deliberate look at the direction of long work.",
	tools: ({ here }) => [activity(here), checkIn(here), allWell()],
};

const activity = (here: Here) =>
	defineTool({
		name: "activity",
		scope: "main",
		description:
			"Your subagents now, as the person sees them in the transcript, a line for each time one was put to work: `state` " +
			"(`asks`: it waits for the person), the tool it runs, its model, when it started and ended (ms, as `now`), when " +
			"your next check_in is (`checkAt`), the messages it got meanwhile, a review's verdict and findings by level (`review`), and the first line of its answer. A whole " +
			`answer: ${agentTool(SubagentToolsKind.name, "answer")}. Answers at once: never call it in a loop. ` +
			"One that is `working` can wait for a limit, a queue or a machine: where Orchestrate is installed, `conditions` of its " +
			"`status` says for what.",
		parameters: obj({}),
		structuredOutputSchema: obj({ now: int(), lines: arr(Line) }),
		replay: "safe",
		execute: async (_args, api, context) => {
			const lines = await chord(async (ctx) => {
				const read = withTicks(await session(here, ctx), "read");
				if (read === undefined) throw refused();
				return read.activity({}, ctx);
			}, context);
			return answered({ now: Math.round(api.now()), lines });
		},
	});

const checkIn = (here: Here) =>
	defineTool({
		name: "check-in",
		scope: "main",
		description:
			"Sets a checkpoint on a subagent and answers at once with its time (ms). If the subagent is still at work then, " +
			"a message with what it does wakes you; if it ended before, nothing comes, since its answer did. Set it, then end " +
			"your turn: nothing runs meanwhile. A new one for the same subagent replaces the last. Woken by one with all well, " +
			"set the next and call `all_well` in the same script.",
		parameters: obj({
			name: described(str({ min: 1, max: 200 }), "The subagent's name"),
			minutes: described(num({ min: 0, max: CHECK_MAX }), `Minutes from now, up to ${CHECK_MAX}`),
		}),
		structuredOutputSchema: obj({ at: int() }),
		execute: async ({ name, minutes }, _api, context) => {
			const at = await chord(async (ctx) => {
				const send = withTicks(await session(here, ctx), "send");
				if (send === undefined) throw refused();
				return send.checkIn({ name, minutes }, ctx);
			}, context);
			return answered({ at });
		},
	});

const allWell = () =>
	defineTool({
		name: "all-well",
		scope: "main",
		description:
			"Ends a turn that a checkpoint woke you for when all is well and the person needs to know nothing. The turn ends " +
			"after the script, with no answer, and the transcript shows nothing of it. Call it last, and write no text. If " +
			"something is wrong or you changed something, end the turn with an answer instead.",
		parameters: obj({}),
		structuredOutputSchema: obj({}),
		replay: "safe",
		execute: async () => answered({}),
	});
