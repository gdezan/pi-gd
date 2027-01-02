// One Antigravity turn: agy works by itself from the prompt to its end, and Pi writes down what it does. agy waits for
// Pi only where agy asks: whether it may act, what a person answers, and for a Pi tool it calls. What Pi has not
// written down yet stays in `#queue`, and agy never knows of it.
import { randomBytes } from "node:crypto";
import { Agy, AgyError, type Json, list, record, text } from "./acp.ts";
import { type Activity, isChatter, isFree, readInto, startedActivity } from "./activity.ts";
import type { AskHooks } from "./hooks.ts";
import { CARD_MS, HOLD_MS, SILENT_MS, SILENT_STEER_MS, TOGETHER_MS } from "./limits.ts";
import { isPiTool, listenMcp, type McpAnswer, type McpServer, type PiTool } from "./mcp.ts";
import { limitWords } from "./models.ts";
import type { Target } from "./target.ts";
import type { Refusal } from "./verdict.ts";

export type Block = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type Verdict = "allow" | "refuse" | "ask";
export type Outcome =
	| { readonly kind: "answered" }
	| { readonly kind: "stopped" }
	| { readonly kind: "failed"; readonly message: string };
export type Spent = { input: number; output: number; cacheRead: number; cacheWrite: number; reasoning: number };

export type TurnPlan = {
	readonly target: Target;
	/** What makes agy ask before it acts. */
	readonly hooks: AskHooks;
	readonly model: string;
	readonly level: string | undefined;
	readonly instructions: string;
	/** The conversation's agy session; none before its first turn. */
	readonly session: string | undefined;
	/** The message, for a session that is new or one that goes on. */
	prompt(fresh: boolean): Promise<readonly Block[]>;
	/** Called with the session before the message is sent: from then on it is never sent again. */
	sending(session: string): Promise<void>;
	/** Why nothing may be sent to Google any more; `undefined`: it may. */
	halted(): string | undefined;
	/** What the rules say now. */
	verdict(activity: Activity): Promise<Verdict>;
	/** Whether another plugin forbids what agy is about to do itself. */
	held(activity: Activity): Promise<boolean>;
	/** Asks a person; `false`: not allowed. */
	approve(activity: Activity): Promise<boolean>;
	/** Shows a person, or in a ticket's thread its Chief, the form of an `elicitation/create` and gives agy's answer to it. */
	question(activity: Activity, form: Json): Promise<Json>;
	tool(name: PiTool, args: Json): Promise<McpAnswer>;
	/** Google refused a request for a reason that waiting does not mend. */
	refused(reason: string): void;
};

const nothingSpent = (): Spent => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 });

type Item =
	| { readonly kind: "text" | "thought"; delta: string }
	| { readonly kind: "action"; readonly activity: Activity };

export class Turn {
	readonly #plan: TurnPlan;
	readonly #queue: Item[] = [];
	readonly #activities = new Map<string, Activity>();
	/** What a call was said to write before it counted as an action of its own. */
	readonly #early = new Map<string, Activity["writes"]>();
	/** Actions whose record was closed while they ran. */
	readonly #behind = new Set<Activity>();
	/** Actions a person is asked about now. */
	readonly #asking = new Set<Activity>();
	readonly #approved = new Set<string>();
	/** Calls whose record is in the transcript. */
	readonly #recorded = new Set<string>();
	/** agy's calls that get no record from what it tells: of Pi's tools, and its subagents' talk. */
	readonly #quiet = new Set<string>();
	readonly #changed = new Set<() => void>();
	readonly #log: string;
	readonly #timer: ReturnType<typeof setInterval>;
	#agy: Agy | undefined;
	#mcp: McpServer | undefined;
	#session = "";
	#ended: Outcome | undefined;
	#closed: Promise<void> | undefined;
	#stopping = false;
	#open = 0;
	#steered = false;
	#spoke = false;
	/** The message agy said last. */
	#message: unknown;
	#refusedLast: Activity | undefined;
	#trouble: { readonly refusal: Refusal; readonly reason: string } | undefined;
	#heard = Date.now();
	/** Questions and Pi tools agy waits for. */
	#owed = 0;
	#spent: Spent = nothingSpent();
	#counted: Spent = nothingSpent();
	#context = 0;

	constructor(plan: TurnPlan) {
		this.#plan = plan;
		this.#log = plan.target.path.join(plan.target.scratchDir, `agy-${randomBytes(6).toString("hex")}.log`);
		this.#timer = setInterval(() => this.#checkSilence(), 1_000);
	}

	get ended(): Outcome | undefined {
		return this.#ended;
	}

	/** Opens agy and sends the message, unless `signal` stops it before. */
	async start(signal: AbortSignal): Promise<void> {
		const {
			target: { cwd },
			hooks,
			instructions,
			model,
			level,
			session,
		} = this.#plan;
		try {
			this.#mcp = await listenMcp(
				this.#plan.target,
				(tool, args) => this.#tool(tool, args),
				(message) => this.fail(message),
			);
			if (this.#ended !== undefined) return this.#mcp.close();
			let fresh = session === undefined;
			this.#session = session ?? (await this.#newSession());
			const resume = async () => {
				await this.#openAgy();
				await this.#request("session/resume", {
					sessionId: this.#session,
					cwd,
					additionalDirectories: [hooks.folder],
					mcpServers: [this.#mcp!.entry],
					_meta: {
						antigravity: { eagerMcpServers: [this.#mcp!.entry.name], systemPrompt: { append: instructions } },
					},
				});
			};
			try {
				await resume();
			} catch (error) {
				if (fresh || !(error instanceof AgyError) || error.refusal !== undefined) throw error;
				// agy no longer has the session. A new one is told where the conversation can be read.
				fresh = true;
				await this.#agy!.close();
				this.#session = await this.#newSession();
				await resume();
			}
			// A resumed session is back on agy's default model.
			await this.#choose("model", model);
			if (level !== undefined) await this.#choose("thought_level", level);
			await this.#choose("mode", "default");
			const blocks = await this.#plan.prompt(fresh);
			await this.#sendProved(blocks, () => this.#plan.sending(this.#session), signal);
		} catch (error) {
			await (signal.aborted ? this.stop() : this.#troubled(error));
		}
	}

	/** Adds a message to the turn; `false`: the turn is over and did not take it. `sending` is called before it goes. */
	async steer(blocks: readonly Block[], sending: () => Promise<void>, signal: AbortSignal): Promise<boolean> {
		if (this.#ended !== undefined || this.#stopping || this.#open === 0) return false;
		try {
			return await this.#sendProved(
				blocks,
				async () => {
					if (this.#open > 0) await sending();
				},
				signal,
				true,
			);
		} catch (error) {
			await (signal.aborted ? this.stop() : this.#troubled(error));
			return false;
		}
	}

	/** Sends a message once agy is sure to ask before it acts, and unless Google stopped Antigravity meanwhile. */
	async #sendProved(
		blocks: readonly Block[],
		sending: () => Promise<void>,
		signal: AbortSignal,
		steer = false,
	): Promise<boolean> {
		const go = () => {
			signal.throwIfAborted();
			this.#going();
			const halted = this.#plan.halted();
			if (halted !== undefined) throw new Error(halted);
		};
		await this.#plan.hooks.prove();
		go();
		await sending();
		// The turn a message was for can end meanwhile; the message starts the next one then.
		if (steer && this.#open === 0) return false;
		go();
		this.#steered ||= steer;
		this.#send(blocks);
		return true;
	}

	/** Ends agy and what it runs. */
	async stop(): Promise<void> {
		if (this.#ended !== undefined) return this.#closed;
		this.#stopping = true;
		if (this.#open > 0) this.#agy?.notify("session/cancel", { sessionId: this.#session });
		const over = Date.now() + STOP_MS;
		while (this.#ended === undefined && this.#open > 0 && Date.now() < over)
			await Promise.race([this.#change(), pause(over - Date.now())]);
		this.#end({ kind: "stopped" });
		return this.#closed;
	}

	/** Ends the turn with `message`, whatever agy does. */
	fail(message: string): void {
		if (this.#open > 0) this.#agy?.notify("session/cancel", { sessionId: this.#session });
		this.#end({ kind: "failed", message });
	}

	/** Resolves once agy and what it started are gone. */
	get closed(): Promise<void> {
		return (async () => {
			while (this.#closed === undefined) await this.#change();
			await this.#closed;
		})();
	}

	/** What an ended turn said that is not written down yet, for the turn that goes on after it. */
	takeRest(from: Turn): void {
		const rest = from.#queue.splice(0);
		const last = rest.at(-1);
		if (last?.kind === "text") last.delta += "\n\n";
		this.#queue.unshift(...rest);
		for (const [id, activity] of from.#activities) this.#activities.set(id, activity);
		for (const [id, writes] of from.#early) this.#early.set(id, writes);
	}

	/** Writes down what agy said until its next actions or its end. */
	async next(
		say: (kind: "text" | "thought", delta: string) => void,
		signal: AbortSignal,
	): Promise<{ readonly actions: readonly Activity[] } | { readonly outcome: Outcome }> {
		for (;;) {
			signal.throwIfAborted();
			const [first] = this.#queue;
			if (first === undefined) {
				if (this.#ended !== undefined) return { outcome: this.#ended };
				await this.#change(signal);
			} else if (first.kind === "action") {
				if (this.#ended === undefined) await pause(TOGETHER_MS);
				const actions: Activity[] = [];
				for (let item = this.#queue[0]; item?.kind === "action"; item = this.#queue[0]) {
					actions.push(item.activity);
					this.#queue.shift();
				}
				return { actions };
			} else {
				this.#queue.shift();
				say(first.kind, first.delta);
			}
		}
	}

	/**
	 * Resolves once `call`'s action ended. One that goes on while agy does something else is let go after a moment, so
	 * the transcript follows agy; its end is written down as an action of its own.
	 */
	async settled(
		call: string,
		signal: AbortSignal,
		asks: (now: boolean) => Promise<void>,
	): Promise<Activity | undefined> {
		this.#recorded.add(call);
		this.#tell();
		const activity = [...this.#activities.values()].find((each) => each.call === call);
		let since: number | undefined;
		let asked = false;
		while (activity?.state === "running" && this.#ended === undefined) {
			signal.throwIfAborted();
			if (this.#asking.has(activity) !== asked) {
				asked = !asked;
				await asks(asked);
				continue;
			}
			// Pi knows how its own tool ends, so that record is written once.
			if (this.#queue.length === 0 || activity.own) since = undefined;
			else since ??= Date.now();
			if (since !== undefined && Date.now() - since >= HOLD_MS) {
				this.#behind.add(activity);
				break;
			}
			await Promise.race([this.#change(signal), ...(since === undefined ? [] : [pause(HOLD_MS)])]);
		}
		return activity;
	}

	/** What was used since the last time this was asked, and the size of agy's context now. */
	spent(): Spent & { readonly context: number } {
		const spent = this.#spent;
		this.#spent = nothingSpent();
		return { ...spent, context: this.#context };
	}

	async #openAgy(): Promise<void> {
		this.#going();
		const agy = await Agy.start(this.#plan.target, this.#log, {
			update: (update) => this.#update(update),
			ask: (method, params) => this.#ask(method, params),
			refused: (refusal, reason) => this.#refused(refusal, reason),
		});
		if (this.#ended !== undefined) {
			await agy.close();
			this.#going();
		}
		this.#agy = agy;
		await agy.initialize();
	}

	/** agy keeps the instructions a session starts with for good, so it starts with none and is opened again. */
	async #newSession(): Promise<string> {
		await this.#openAgy();
		const { sessionId } = await this.#request("session/new", {
			cwd: this.#plan.target.cwd,
			additionalDirectories: [this.#plan.hooks.folder],
			mcpServers: [],
		});
		await this.#agy!.close();
		if (typeof sessionId !== "string" || sessionId === "") throw new Error("Antigravity opened no session");
		return sessionId;
	}

	async #request(method: string, params: Json): Promise<Json> {
		this.#going();
		return this.#agy!.request(method, params);
	}

	/** Throws once the turn was stopped, so that nothing more is sent. */
	#going(): void {
		if (this.#stopping || this.#ended !== undefined) throw new Error("Stopped");
	}

	async #choose(configId: string, value: string): Promise<void> {
		const { configOptions } = await this.#request("session/set_config_option", {
			sessionId: this.#session,
			configId,
			value,
		});
		const now = list(configOptions)
			.map(record)
			.find(({ id }) => id === configId)?.currentValue;
		if (now !== value) throw new Error(`Antigravity did not take ${value} as its ${configId}`);
	}

	#send(prompt: readonly Block[]): void {
		this.#open++;
		this.#heard = Date.now();
		this.#agy!.request("session/prompt", { sessionId: this.#session, prompt }, Number.POSITIVE_INFINITY).then(
			(result) => {
				this.#count(record(result.usage), true);
				this.#open--;
				this.#heard = Date.now();
				if (this.#open === 0) void this.#answered(text(result.stopReason));
				else this.#tell();
			},
			(error: unknown) => {
				this.#open--;
				void this.#troubled(error);
			},
		);
	}

	async #answered(stopReason: string): Promise<void> {
		if (this.#stopping) return this.#end({ kind: "stopped" });
		await this.#agy!.readLog();
		const failed = (message: string) => this.#end({ kind: "failed", message });
		switch (stopReason) {
			case "end_turn":
				if (this.#spoke) return this.#end({ kind: "answered" });
				if (this.#trouble !== undefined) return this.#troubled(undefined);
				if (this.#refusedLast !== undefined) {
					this.#push("text", "Antigravity stopped, because what it wanted to do was refused.");
					return this.#end({ kind: "answered" });
				}
				if (this.#activities.size > 0) return this.#end({ kind: "answered" });
				return failed("Antigravity ended its turn and said nothing.");
			case "cancelled":
				return this.#end({ kind: "stopped" });
			case "max_tokens":
				return failed("Antigravity reached the length limit of an answer.");
			case "max_turn_requests":
				return failed("Antigravity reached the number of steps it may take in a turn.");
			case "refusal":
				return failed("Gemini declined to answer this.");
			default:
				return failed(`Antigravity ended its turn for a reason Pi does not know (${stopReason}).`);
		}
	}

	async #troubled(error: unknown): Promise<void> {
		if (this.#ended !== undefined) return;
		if (this.#stopping) return this.#end({ kind: "stopped" });
		if (this.#trouble?.refusal !== "policy") await this.#agy?.readLog();
		const trouble =
			this.#trouble ??
			(error instanceof AgyError && error.refusal !== undefined
				? { refusal: error.refusal, reason: error.message }
				: undefined);
		if (trouble === undefined)
			return this.#end({ kind: "failed", message: error instanceof Error ? error.message : "Antigravity failed." });
		if (trouble.refusal === "policy")
			return this.#end({ kind: "failed", message: `Google refused the request: ${trouble.reason}` });
		this.#end({ kind: "failed", message: await limitWords(trouble.refusal, this.#plan.model, this.#plan.target) });
	}

	#refused(refusal: Refusal, reason: string): void {
		if (this.#trouble?.refusal !== "policy")
			this.#trouble = {
				refusal,
				reason: this.#plan.target.isLocal ? reason : `${this.#plan.target.machineName}: ${reason}`,
			};
		// After a limit agy tries again by itself, so only the turn's end says whether it mattered.
		if (refusal !== "policy") return;
		void this.#troubled(undefined);
		this.#plan.refused(reason);
	}

	#end(outcome: Outcome): void {
		if (this.#ended !== undefined) return;
		this.#ended = outcome;
		clearInterval(this.#timer);
		for (const activity of this.#activities.values())
			if (activity.state === "running") {
				activity.state = "failed";
				activity.output ||= "It was still running when Antigravity's turn ended.";
			}
		this.#closed = (async () => {
			this.#mcp?.close();
			await this.#agy?.close();
			const { target, hooks } = this.#plan;
			await Promise.all([target.removeScratch(this.#log), target.removeScratch(hooks.folder)]);
		})();
		this.#tell();
	}

	#update(update: Json): void {
		if (this.#ended !== undefined) return;
		this.#heard = Date.now();
		const words = text(record(update.content).text);
		switch (update.sessionUpdate) {
			case "agent_message_chunk":
				// Each message of agy's is a paragraph of its own.
				if (this.#spoke && update.messageId !== this.#message) this.#push("text", "\n\n");
				this.#message = update.messageId;
				this.#spoke = true;
				this.#push("text", words);
				break;
			case "agent_thought_chunk":
				this.#push("thought", words);
				break;
			case "usage_update": {
				if (typeof update.used === "number" && update.used > 0) this.#context = update.used;
				const { turnUsage } = record(record(update._meta).antigravity);
				this.#count(record(turnUsage), false);
				break;
			}
			case "tool_call":
			case "tool_call_update":
				this.#acted(update);
				this.#tell();
		}
	}

	#acted(call: Json): void {
		const id = text(call.toolCallId);
		const activity = id === "" ? undefined : this.#activity(id, call);
		if (activity === undefined) return;
		const { state: before } = activity;
		readInto(activity, call, this.#plan.target);
		if (before === "refused") {
			if (call.status === "completed")
				this.fail(`Antigravity did this although it was refused, so Pi stopped it: ${activity.text}`);
			return;
		}
		if (activity.state === "running") return;
		// After a refusal agy drops what it planned in the same step: its first word of such a call is that it failed.
		const dropped = call.sessionUpdate === "tool_call" && call.status === "failed" && call.rawOutput === undefined;
		if (dropped && this.#refusedLast !== undefined) {
			activity.denied = true;
			activity.output = "It did not run, because the action before it was refused.";
		}
		if (!this.#approved.has(id) && activity.acts && !activity.denied) void this.#unasked(activity);
		this.#over(activity);
	}

	/** agy's hooks fail open: an action that ended and never asked means that they did not run. */
	async #unasked(activity: Activity): Promise<void> {
		if ((await this.#plan.verdict(activity)) !== "allow")
			this.fail(`Antigravity did this without asking, so Pi stopped it: ${activity.text}`);
	}

	/** Writes down how an action ended whose record was closed while it ran. */
	#over(activity: Activity): void {
		if (!this.#behind.delete(activity)) return;
		const later = { ...activity, call: newCall() };
		this.#activities.set(later.call, later);
		this.#queue.push({ kind: "action", activity: later });
	}

	#activity(id: string, call: Json): Activity | undefined {
		const known = this.#activities.get(id);
		if (known !== undefined) return known;
		const activity = startedActivity(id, newCall());
		if (this.#early.has(id)) activity.writes = this.#early.get(id);
		readInto(activity, { ...call, status: undefined }, this.#plan.target);
		this.#early.set(id, activity.writes);
		if (isPiTool(activity.tool) || isChatter(activity)) {
			this.#quiet.add(id);
			return undefined;
		}
		if (this.#quiet.has(id) && activity.tool === "" && !["command", "edit"].includes(activity.action))
			return undefined;
		// Nothing says what it is yet; one that ended so has done who knows what.
		const ended = call.status === "completed" || call.status === "failed";
		if (activity.tool === "" && activity.kind === "" && !ended) return undefined;
		activity.acts ||= activity.tool === "" && activity.kind === "";
		return this.#noted(id, activity);
	}

	#noted(id: string, activity: Activity): Activity {
		this.#activities.set(id, activity);
		this.#spoke = false;
		this.#queue.push({ kind: "action", activity });
		this.#tell();
		return activity;
	}

	async #ask(method: string, params: Json): Promise<Json> {
		this.#heard = Date.now();
		if (method === "session/request_permission") {
			const call = record(params.toolCall);
			const id = text(call.toolCallId);
			// The question is made of what agy asks with, and of nothing it told before.
			const asked = startedActivity(id, newCall());
			readInto(asked, { ...call, status: undefined }, this.#plan.target);
			const option = (kind: string) => {
				const found = list(params.options)
					.map(record)
					.find((each) => each.kind === kind)?.optionId;
				return found === undefined
					? { outcome: { outcome: "cancelled" } }
					: { outcome: { outcome: "selected", optionId: found } };
			};
			if (isPiTool(asked.tool) || isChatter(asked)) {
				this.#quiet.add(id);
				this.#approved.add(id);
				return option("allow_once");
			}
			const activity = this.#activity(id, call) ?? this.#noted(id, { ...asked, writes: undefined });
			readInto(activity, { ...call, status: undefined }, this.#plan.target);
			const free = isFree(asked) && !activity.acts;
			activity.byRule = !free && (await this.#plan.held(activity));
			const allowed =
				free || (!activity.byRule && (await this.#permitted({ ...asked, call: activity.call }, activity)));
			if (this.#ended !== undefined || this.#stopping) return { outcome: { outcome: "cancelled" } };
			if (allowed) {
				this.#approved.add(id);
				return option("allow_once");
			}
			activity.state = "refused";
			this.#refusedLast = activity;
			this.#over(activity);
			this.#tell();
			return option("reject_once");
		}
		if (method === "elicitation/create" && params.mode === "form") {
			const id = text(params.toolCallId);
			const activity = this.#activities.get(id) ?? this.#activity(id || newCall(), { name: "ask_question" })!;
			return this.#owing(() => this.#plan.question(activity, params), activity);
		}
		throw new Error(`antigravity: ${method} is not supported`);
	}

	/** Runs a Pi tool and writes it down; one that `acts` runs after the same question as agy's own actions. */
	async runPi(name: string, args: Json, acts: boolean, run: () => Promise<McpAnswer>): Promise<McpAnswer> {
		if (this.#ended !== undefined || this.#stopping) return OVER;
		const activity = this.#noted(newCall(), {
			...startedActivity("", newCall()),
			action: "pi",
			text: name,
			args,
			own: true,
		});
		const allowed = !acts || (await this.#permitted({ ...activity, action: "tool" }, activity));
		if (this.#ended !== undefined || this.#stopping) return OVER;
		if (!allowed) {
			activity.state = "refused";
			this.#tell();
			return refusedBy(activity.byRule ? "This conversation may not do this itself." : "The person refused this.");
		}
		const answer = await run();
		if (activity.state !== "running") return answer;
		activity.state = answer.isError === true ? "failed" : "done";
		activity.output = answer.content.map((part) => (part.type === "text" ? part.text : "[image]")).join("\n");
		this.#tell();
		return answer;
	}

	async #permitted(asked: Activity, record: Activity): Promise<boolean> {
		const verdict = await this.#plan.verdict(asked);
		record.byRule = verdict === "refuse";
		if (verdict === "refuse") return false;
		record.permit = verdict === "allow" ? "setting" : "person";
		if (verdict === "allow") return true;
		return this.#owing(() => this.#plan.approve(asked), record);
	}

	async #tool(tool: PiTool, args: Json): Promise<McpAnswer> {
		if (this.#open === 0 || this.#ended !== undefined) return OVER;
		return this.#owing(() => this.#plan.tool(tool, args));
	}

	async #owing<T>(work: () => Promise<T>, asker?: Activity): Promise<T> {
		this.#owed++;
		if (asker !== undefined) this.#asking.add(asker);
		this.#tell();
		try {
			if (asker !== undefined) await this.#shown(asker.call);
			return await work();
		} finally {
			this.#owed--;
			if (asker !== undefined) this.#asking.delete(asker);
			this.#tell();
			this.#heard = Date.now();
		}
	}

	/** Waits a moment for the record of `call`, so that the question stands under it. */
	async #shown(call: string): Promise<void> {
		const until = Date.now() + CARD_MS;
		while (!this.#recorded.has(call) && this.#ended === undefined && Date.now() < until)
			await Promise.race([this.#change(), pause(until - Date.now())]);
	}

	#push(kind: "text" | "thought", delta: string): void {
		if (delta === "") return;
		const last = this.#queue.at(-1);
		if (last?.kind === kind) last.delta += delta;
		else this.#queue.push({ kind, delta });
		this.#tell();
	}

	#count(usage: Json, final: boolean): void {
		const number = (value: unknown) => (typeof value === "number" && value > 0 ? value : 0);
		const now: Spent = {
			input: number(usage.inputTokens),
			output: number(usage.outputTokens),
			cacheRead: number(usage.cachedReadTokens),
			cacheWrite: number(usage.cachedWriteTokens),
			reasoning: number(usage.thoughtTokens),
		};
		// agy counts up within one prompt, so only what came on top is new.
		for (const key of Object.keys(now) as (keyof Spent)[]) {
			this.#spent[key] += Math.max(0, now[key] - this.#counted[key]);
			this.#counted[key] = final ? 0 : Math.max(now[key], this.#counted[key]);
		}
	}

	#checkSilence(): void {
		if (this.#open === 0 || this.#owed > 0) return;
		for (const { state } of this.#activities.values()) if (state === "running") return;
		if (Date.now() - this.#heard < (this.#steered ? SILENT_STEER_MS : SILENT_MS)) return;
		this.fail("Antigravity went silent, so Pi ended its turn. Nothing was sent again.");
	}

	/** Resolves at the next change of anything here. */
	#change(signal?: AbortSignal): Promise<void> {
		const { promise, resolve } = Promise.withResolvers<void>();
		this.#changed.add(resolve);
		signal?.addEventListener("abort", () => resolve(), { once: true });
		return promise;
	}

	#tell(): void {
		for (const resolve of this.#changed) resolve();
		this.#changed.clear();
	}
}

const refusedBy = (why: string): McpAnswer => ({
	content: [{ type: "text", text: `${why} Don't try it another way.` }],
	isError: true,
});
const OVER: McpAnswer = { content: [{ type: "text", text: "This turn is over." }], isError: true };
const newCall = () => `agy_${randomBytes(9).toString("hex")}`;
/** How long agy has to end a cancelled turn itself. */
const STOP_MS = 1_000;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
