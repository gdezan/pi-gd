// The model as Pi asks it. A request gets an answer only with a ticket, which the worker gives to a conversation's own
// request: Pi's titles, summaries and suggestions have none, so agy never serves them.
import {
	type Api,
	type AssistantMessage,
	createAssistantMessageEventStream,
	createProvider,
	isRetryableAssistantError,
	type Message,
	type Model,
	type SimpleStreamOptions,
	type ToolCall,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import type { Activity } from "./activity.ts";
import { ASKED_MAX, MODEL_API, PROVIDER_TYPE, RECORD_TOOL } from "./contract.ts";
import type { Turn } from "./turn.ts";

/** Opens the conversation's turn, or gives the one that goes on. `records`: its actions may be cards. */
export type Ticket = (
	context: TranscriptContext,
	level: string | undefined,
	signal: AbortSignal,
) => Promise<{ readonly turn: Turn; readonly records: boolean }>;

export function antigravityProvider(tickets: WeakMap<Message, Ticket>) {
	const stream = (model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => {
		const events = createAssistantMessageEventStream();
		const signal = options?.signal ?? new AbortController().signal;
		const reply: AssistantMessage = {
			role: "assistant",
			provider: model.provider,
			model: model.id,
			api: model.api,
			timestamp: Date.now(),
			content: [],
			stopReason: "stop",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
		};
		const endBlock = () => {
			const contentIndex = reply.content.length - 1;
			const block = reply.content[contentIndex];
			if (block?.type === "text")
				events.push({ type: "text_end", contentIndex, content: block.text, partial: reply });
			if (block?.type === "thinking")
				events.push({ type: "thinking_end", contentIndex, content: block.thinking, partial: reply });
		};
		const say = (kind: "text" | "thought", delta: string) => {
			const type = kind === "text" ? "text" : "thinking";
			if (reply.content.at(-1)?.type !== type) {
				endBlock();
				reply.content.push(type === "text" ? { type, text: "" } : { type, thinking: "" });
				events.push({ type: `${type}_start`, contentIndex: reply.content.length - 1, partial: reply });
			}
			const block = reply.content.at(-1)!;
			if (block.type === "text") block.text += delta;
			if (block.type === "thinking") block.thinking += delta;
			events.push({ type: `${type}_delta`, contentIndex: reply.content.length - 1, delta, partial: reply });
		};
		const write = ({ call, action, text, args, subagent }: Activity) => {
			// What a search of Pi's tools looked for, which its row says.
			const query = action === "pi" && text === "tool_search" ? args?.query : undefined;
			const toolCall: ToolCall = {
				type: "toolCall",
				id: call,
				name: RECORD_TOOL,
				arguments: {
					action,
					text: text.slice(0, ASKED_MAX),
					...(typeof query === "string" && query !== "" ? { query: query.slice(0, ASKED_MAX) } : {}),
					...(subagent ? { subagent } : {}),
				},
			};
			const contentIndex = reply.content.push(toolCall) - 1;
			events.push({ type: "toolcall_start", contentIndex, partial: reply });
			events.push({ type: "toolcall_end", contentIndex, toolCall, partial: reply });
		};
		const end = (stopReason: "stop" | "toolUse") => {
			reply.stopReason = stopReason;
			events.push({ type: "done", reason: stopReason, message: reply });
		};
		const run = async () => {
			const ticket = context.messages.map((message) => tickets.get(message)).findLast((each) => each !== undefined);
			if (ticket === undefined)
				throw new Error("Antigravity answers a conversation only, not a request of Pi's own.");
			for (const message of context.messages) tickets.delete(message);
			signal.throwIfAborted();
			events.push({ type: "start", partial: reply });
			const { turn, records } = await ticket(context, options?.reasoning, signal);
			for (;;) {
				const came = await turn.next(say, signal);
				count(reply, turn);
				if ("outcome" in came) {
					const { outcome } = came;
					endBlock();
					if (outcome.kind === "stopped") throw STOPPED;
					if (outcome.kind === "failed") throw new Error(outcome.message);
					return end("stop");
				}
				if (records) {
					endBlock();
					for (const activity of came.actions) write(activity);
					return end("toolUse");
				}
				for (const { action, text } of came.actions) say("thought", `\n[${action}] ${text}\n`);
			}
		};
		void run()
			.catch((error: unknown) => {
				const stopped = signal.aborted || error === STOPPED;
				reply.stopReason = stopped ? "aborted" : "error";
				reply.errorMessage = stopped ? "Stopped" : error instanceof Error ? error.message : "Antigravity failed.";
				// Pi would try again what looks like a passing fault, and a turn is never sent twice.
				if (!stopped && isRetryableAssistantError(reply))
					reply.errorMessage = reply.errorMessage.startsWith("Google refused")
						? "Google refused the request, so Antigravity stopped everywhere. Its settings say why."
						: "Google could not be reached, or is too busy. Send a message to go on.";
				events.push({ type: "error", reason: reply.stopReason, error: reply });
			})
			.finally(() => events.end(reply));
		return events;
	};
	return createProvider({
		id: PROVIDER_TYPE,
		name: "Antigravity",
		models: [],
		auth: { apiKey: { name: "Antigravity", resolve: async () => ({ auth: {} }) } },
		api: { [MODEL_API]: { stream, streamSimple: stream } },
	});
}

const STOPPED = new Error("Stopped");

function count({ usage }: AssistantMessage, turn: Turn): void {
	const { input, output, cacheRead, cacheWrite, reasoning, context } = turn.spent();
	usage.input += input;
	usage.output += output;
	usage.cacheRead += cacheRead;
	usage.cacheWrite += cacheWrite;
	usage.reasoning = (usage.reasoning ?? 0) + reasoning;
	usage.totalTokens = context;
}
