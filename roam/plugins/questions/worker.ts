// The agent's tool. Its call parks until the person answers: nothing runs meanwhile, and a restart loses no question.
import {
	bool,
	type Context,
	checkValue,
	contribute,
	defineFacet,
	described,
	obj,
	opt,
	type RequestId,
	SessionRequestWrites,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	chord,
	defineExtension,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { textBeside } from "./beside.ts";
import { Answered, ASK_TOOL, type Asked, CONTEXT_MAX, QuestionRequest, Questions, refusal } from "./contract.ts";
import { ActionHolds, QuestionTakers } from "./contract.worker.ts";
import { questionsPlugin } from "./plugin.ts";

const DESCRIPTION =
	"Asks the person one to eight questions in a card above their message box and waits for the answers, which are this " +
	"call's result. Use it when you can't go on without a decision that is theirs: a choice between approaches, a " +
	"preference, a missing requirement. Don't ask what you can find out or decide yourself. Put related questions in one " +
	"call. Every question also gets a field for the person's own words, and they can dismiss them all, so never add an option for either. Set " +
	"`multiSelect` when several options can hold at once, and give options a `preview` when the person has to compare how " +
	"things look: layouts, diagrams, code, configs. The person must see what the decision rests on: your findings, your " +
	"recommendation and the trade-offs. Write them as text before the call, or put them in `context`. They can't read " +
	"your thinking.";

const NOTHING_TO_READ =
	"The questions were not shown: your message has no text beside this call, so the person would see questions without " +
	"what they rest on (they can't read your thinking). Call again with your findings, your recommendation and the " +
	"trade-offs in `context`.";

export default defineFacet((host) => {
	host.serve(QuestionTakers, { compose: (table) => table.map(({ value }) => value) });
	host.serve(ActionHolds, { compose: (table) => table.map(({ value }) => value) });
	contribute(host, questionsPlugin.id("agent"), (self) => {
		const harness = self.registry(SessionHarness);
		self.contribute(HarnessPlugins, [
			defineExtension({ name: questionsPlugin.id("agent"), tools: [askTool(() => harness.value)] }),
		]);
	});
});

type Waiting = { readonly request: RequestId };

function askTool(open: () => OpenHarness | undefined) {
	return defineTool({
		name: ASK_TOOL,
		direct: true,
		// A script would hold its run, and its time limit, for as long as the person takes.
		callers: ["model"],
		description: DESCRIPTION,
		parameters: obj({
			context: opt(
				described(
					str({ min: 1, max: CONTEXT_MAX }),
					"What the person needs to decide, in short Markdown, shown in the transcript before the questions: " +
						"findings, your recommendation, trade-offs. Needed when your message has no text before this call.",
				),
			),
			questions: Questions,
			approval: opt(
				described(
					bool(),
					"Set it when you ask for a yes to a destructive, costly or risky step: only the person may give one.",
				),
			),
		}),
		// The same call raises the same request again, so a rerun after a restart asks nothing twice.
		replay: "safe",
		execute: async ({ context: why, questions }, api, context) => {
			const waiting = api.checkpoint as Waiting | undefined;
			if (waiting !== undefined) {
				const settled = await api.readSignal(RequestSettled, waiting.request, context);
				if (settled?.kind === "value") return said(outcomeText(questions, settled.value));
				return parked(waiting);
			}
			const wrong = refusal({ questions });
			if (wrong !== undefined) return refused(wrong);
			if (why === undefined && !(await hasText(open(), api, context))) return refused(NOTHING_TO_READ);
			const { request, status } = await raiseAsAgents(
				QuestionRequest,
				{ input: { questions }, why: why ?? "" },
				context,
			);
			if (status !== "open" && status !== "resolved") return said(outcomeText(questions, { status }));
			return parked({ request });
		},
		// The run was stopped while the question was open.
		cancel: async (_args, api, context) => {
			const waiting = api.checkpoint as Waiting | undefined;
			if (waiting === undefined) return;
			await chord(async (ctx) => {
				if (ctx.principal?.kind !== "worker") return;
				const requests = await ctx.get(SessionRequestWrites, { session: ctx.principal.session });
				await requests.withdraw({ request: waiting.request }, ctx);
			}, context);
		},
	});
}

const said = (text: string) => ({ output: [{ type: "text" as const, text }] });
const refused = (text: string) => ({ ...said(text), isError: true });
const parked = (waiting: Waiting) => ({
	kind: "sleep" as const,
	checkpoint: waiting,
	signals: [RequestSettled.key(waiting.request)],
});

/** Whether the message that made this call also says something the person can read. */
async function hasText(
	open: OpenHarness | undefined,
	{ conversationId, callId }: Pick<ToolExecutionApi, "conversationId" | "callId">,
	context: Context,
): Promise<boolean> {
	const conversation = await open?.durable.conversation(conversationId, context);
	const newest = await conversation?.entries({ order: "descending" }, 20, undefined, context);
	return textBeside(newest?.items ?? [], callId) !== "";
}

/** What the model reads once the questions are settled. */
export function outcomeText(questions: Asked["questions"], { status, result }: RequestSettledValue): string {
	if (status === "expired") return "Nobody answered in time. Don't guess an answer: say what you still need.";
	if (status === "closed") return "The questions were withdrawn before anyone answered.";
	if (status === "declined" || checkValue(Answered, result) !== undefined)
		return "The person dismissed the questions without an answer. Don't guess their answer and don't ask the same again: say what you can do without it, or stop.";
	const { replies, inChat } = result as Answered;
	if (inChat === true)
		return "The person wrote a message instead of answering. It comes next: read it as their reply to the questions.";
	const lines = questions.map(({ question }, at) => {
		const { selected, text } = replies[at]!;
		return [
			`${at + 1}. ${question}`,
			...selected.map((label) => `   - ${label}`),
			...(text === undefined ? [] : [`   - In their own words: ${text}`]),
		].join("\n");
	});
	return `The person answered:\n${lines.join("\n")}`;
}
