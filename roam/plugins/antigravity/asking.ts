// Asking a person for Antigravity: a stored task of the turn raises Pi's request, sleeps until it is settled, and hands
// the answer to the turn that waits in memory. A restart ends agy, so it takes the question back.
import { type Context, type RequestId, SessionRequestWrites } from "@earendil-works/pi-roam/v1";
import {
	chord,
	defineTask,
	type Harness,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	type TaskId,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { type Asked, QuestionRequest } from "../questions/contract.ts";
import { type ApprovalInput, ApprovalRequest } from "./contract.ts";
import { antigravityPlugin } from "./plugin.ts";

type Question =
	| { readonly kind: "approval"; readonly input: ApprovalInput }
	| { readonly kind: "question"; readonly input: Asked };
type Input = Question & {
	/** Names the wait in `Desk`. */
	readonly wait: string;
	/** The record's call, which the request's card stands under. */
	readonly call: string;
};
type State = { phase: "raise" } | { phase: "settled"; request: RequestId };

/** The turns' waits, in this worker's memory. */
export class Desk {
	readonly #waits = new Map<string, (settled: RequestSettledValue) => void>();
	readonly #turns = new Map<string, { over: Promise<void>; begun: (context: Context) => void }>();

	/** Raises `question` as a task of `turn` and waits for its answer. */
	async ask(durable: Harness, turn: TaskId, call: string, question: Question, context: Context) {
		const wait = crypto.randomUUID();
		const { promise, resolve } = Promise.withResolvers<RequestSettledValue>();
		this.#waits.set(wait, resolve);
		try {
			const task = await durable.commit(async (tx) => {
				const { conversationId } = (await tx.task(turn))!;
				return tx.createTask(this.task, { ...question, wait, call } as Input, {
					ownership: { kind: "task", taskId: turn },
					conversationId,
					abandonOnRestart: true,
				});
			}, context);
			// A task that fails settles nothing itself.
			const ended = durable.waitForTask(task, context).then((): RequestSettledValue => ({ status: "closed" }));
			return await Promise.race([promise, ended]);
		} finally {
			this.#waits.delete(wait);
		}
	}

	readonly task = defineTask<Input, State, null>({
		name: antigravityPlugin.id("ask"),
		version: 1,
		initial: () => ({ phase: "raise" }),
		phases: {
			raise: async ({ input }, runtime, context) => {
				const { conversationId, taskId } = runtime;
				const at = withRequestInvocation({ conversationId, callId: input.call, taskId }, context);
				const raised =
					input.kind === "approval"
						? await raiseAsAgents(ApprovalRequest, { input: input.input, why: "" }, at)
						: await raiseAsAgents(QuestionRequest, { input: input.input, why: "" }, at);
				const { request, status } = raised;
				if (status !== "open" && status !== "resolved") this.#settle(input.wait, { status });
				return runtime.commit(
					() =>
						status === "open" || status === "resolved"
							? {
									status: "sleeping",
									signals: [RequestSettled.key(request)],
									checkpoint: { phase: "settled", request },
								}
							: DONE,
					context,
				);
			},
			settled: async (task, runtime, context) => {
				const settled = await runtime.readSignal(RequestSettled, task.state.checkpoint.request, context);
				this.#settle(task.input.wait, settled?.kind === "value" ? settled.value : { status: "closed" });
				return runtime.commit(() => DONE, context);
			},
		},
		abort: async (task, runtime, context) => {
			const { checkpoint } = task.state;
			this.#settle(task.input.wait, { status: "closed" });
			if (checkpoint.phase === "settled")
				await chord(async (ctx) => {
					if (ctx.principal?.kind !== "worker") return;
					const requests = await ctx.get(SessionRequestWrites, { session: ctx.principal.session });
					await requests.withdraw({ request: checkpoint.request }, ctx);
				}, context);
			return runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
		},
	});

	#settle(wait: string, settled: RequestSettledValue): void {
		this.#waits.get(wait)?.(settled);
	}

	/** Keeps `turn`'s task open until `over`. Its context, which outlives the model requests that a turn spans. */
	opened(turn: string, over: Promise<void>): Promise<Context> {
		const { promise, resolve } = Promise.withResolvers<Context>();
		this.#turns.set(turn, { over, begun: resolve });
		void over.then(() => this.#turns.delete(turn));
		return promise;
	}

	/** One turn: it owns the turn's questions and Pi tools, so ending it ends them. */
	readonly turn = defineTask<{ readonly turn: string }, { phase: "open" }, null>({
		name: antigravityPlugin.id("turn"),
		version: 1,
		initial: () => ({ phase: "open" }),
		phases: {
			open: async ({ input }, runtime, context) => {
				const closed = Promise.withResolvers<void>();
				runtime.signal.addEventListener("abort", () => closed.resolve(), { once: true });
				const turn = this.#turns.get(input.turn);
				turn?.begun(context);
				await Promise.race([turn?.over, closed.promise]);
				runtime.signal.throwIfAborted();
				for (const { id } of await runtime.ownedTasks(context)) await runtime.abortOwned(id, context);
				return runtime.commit(() => DONE, context);
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});
}

const DONE = { status: "terminal", outcome: { status: "completed", result: null } } as const;
