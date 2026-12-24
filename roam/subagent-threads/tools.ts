// The agents' side of the lines: what each subagent does now, and a wait that ends when one needs the main agent.
import {
	agentTool,
	arr,
	described,
	forbidden,
	int,
	num,
	obj,
	opt,
	sessionOf,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, type KindToolsDeclaration } from "@earendil-works/pi-roam/v1/worker/harness";
import { Line, SessionLines, ThreadsKind } from "./contract.ts";

export const ACTIVITY_TOOL = agentTool(ThreadsKind.name, "activity");
const WAIT_MAX = 30;

export const threadsTools: KindToolsDeclaration = {
	description: "Subagent threads: what each of your subagents is doing now; wait for the next one that needs you.",
	tools: ({ here }) => [
		defineTool({
			name: "activity",
			scope: "main",
			description:
				"Your subagents as the person sees them in the transcript, a line for each time one was put to work: `state` " +
				"(`asks`: it waits for the person), the tool it runs now, its model, when it started and ended (ms, as `now`), " +
				"the messages it got meanwhile, and the first line of its answer. With `minutes` it first waits, at most that " +
				"long, until one ends or asks, or a message for you arrives: use it for a checkpoint on long work. A whole " +
				`answer: ${agentTool(SubagentToolsKind.name, "answer")}.`,
			parameters: obj({
				minutes: opt(described(num({ min: 0, max: WAIT_MAX }), `How long to wait at most, up to ${WAIT_MAX}`)),
			}),
			structuredOutputSchema: obj({ now: int(), lines: arr(Line) }),
			replay: "safe",
			execute: async ({ minutes = 0 }, api, context) => {
				// Kept with the call, so a restart doesn't begin the wait again.
				const until = Math.round(await api.memo("until", api.now() + minutes * 60_000, context));
				const lines = await chord(async (ctx) => {
					const session = await ctx.get(SessionLines, { session: sessionOf(here.info.value.workspace) });
					const read = withTicks(session, "read");
					if (read === undefined) throw forbidden("subagent-threads: you may not read this session's subagents");
					return read.activity({ until }, ctx);
				}, context);
				return answered({ now: Math.round(api.now()), lines });
			},
		}),
	],
};
