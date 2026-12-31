// Guardrails that run with Orchestrate on or off, for every agent of a session: a default time limit for shell
// commands, a block on calls repeated without progress, and a watch on subagents that go silent or run long. None of
// them asks a model anything.
import { createHash } from "node:crypto";
import {
	type Context,
	contribute,
	type EpochMs,
	type FacetHost,
	type PiRoamPrincipal,
	type Registry,
	reportError,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	defineExtension,
	type EntryId,
	GenerationTask,
	type HookApi,
	hook,
	LiveDoc,
	type LiveState,
	type ToolDiagnostic,
	type ToolExecutionResult,
	type ToolHookCall,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { GuardAlert, Paused } from "./contract.ts";
import { refusePolling } from "./helpers.ts";
import { orchestratePlugin } from "./plugin.ts";

export interface GuardConfig {
	readonly defaultShellTimeoutSec: number;
	readonly pollIntervalMs: number;
	readonly modelSilenceMs: number;
	readonly shellSilenceMs: number;
	readonly timeoutGraceMs: number;
	readonly runtimeNoticesMs: readonly number[];
	/** How many of an agent's latest calls are compared. */
	readonly loopWindow: number;
	readonly loopWarnAt: number;
	readonly loopBlockAt: number;
	readonly sameFailWarnAt: number;
}

const GUARD_DEFAULTS: GuardConfig = {
	defaultShellTimeoutSec: 900,
	pollIntervalMs: 60_000,
	modelSilenceMs: 600_000,
	shellSilenceMs: 1_200_000,
	timeoutGraceMs: 120_000,
	runtimeNoticesMs: [1_800_000, 3_600_000, 7_200_000],
	loopWindow: 20,
	loopWarnAt: 3,
	loopBlockAt: 5,
	sameFailWarnAt: 4,
};

/** Tests set a `Partial<GuardConfig>` under this key before the worker loads, so the limits pass in milliseconds. */
export const GUARD_OVERRIDE = Symbol.for("gdezan.orchestrate.guard-config");

const AUTHOR = { kind: "plugin", plugin: orchestratePlugin.name, name: "Guardrail" } as const;
const SHELLS: ReadonlySet<string> = new Set(["bash", "powershell"]);
const EDITS: ReadonlySet<string> = new Set(["write", "edit"]);
const HELD: ReadonlySet<string> = new Set(["sleeping", "waiting"]);
const ENV_PREFIX = /^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s;&|]*)\s+|(?:env|exec|nice|ionice|stdbuf)\s+(?:-\S+\s+)*)*/;
const TIMEOUT_CMD =
	/^(?:\/[\w./-]+\/)?timeout\s+(?:(?:--?(?:k|s|kill-after|signal)\s+\S+|--?[^\s]+)\s+)*\d+(?:\.\d+)?[smhd]?\s+\S/;
const HEAVY_RUN_CMD = /^(?:\/[\w./-]+\/)?heavy\s+run(?:\s|$)/;
const CD_ONLY = /^cd(?:\s+[^;&|`$()]+)?$/;
const TIMED_OUT = /\btimed out after\b/i;
const SNIPPET = 200;
const UNBLOCK = "To unblock a hung command, stop it with pi__subagents__tools__stop, then send a message to resume.";

/** A tool call under way. */
type Call = {
	readonly key: string;
	/** The call of the model that this one belongs to: a script's own calls report on the script. */
	readonly root: HookApi["taskId"];
	readonly startedAt: number;
	readonly what: string;
	/** The time limit of a shell command, and whether the guard set it. */
	readonly limit?: { readonly seconds: number; readonly isDefault: boolean };
	blocked?: boolean;
};

type Look = { readonly key: string; readonly result: string; readonly failed: boolean; stale: boolean };
type History = { readonly looks: Look[]; readonly woken: Set<string>; edited?: string };

/** What the watch last saw of a subagent's run. */
type Watch = {
	readonly run: EntryId | undefined;
	readonly startedAt: number;
	print: string;
	since: number;
	told: boolean;
	notices: number;
	/** The calls a wake already named. */
	readonly reported: Set<string>;
};

export function registerGuard(
	host: FacetHost<PiRoamPrincipal>,
	{
		alerts: AlertsNow,
		paused: PausedNow,
	}: {
		readonly alerts: Registry<GuardAlert[], GuardAlert[]>;
		readonly paused: Registry<Paused[], Paused[]>;
	},
): void {
	contribute(host, orchestratePlugin.id("guard"), (self) => {
		const config: GuardConfig = {
			...GUARD_DEFAULTS,
			...(globalThis as { [GUARD_OVERRIDE]?: Partial<GuardConfig> })[GUARD_OVERRIDE],
		};
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const paused = self.registry(PausedNow);
		const alerts = self.writable<GuardAlert[]>([]);
		self.contribute(AlertsNow, alerts);

		const calls = new Map<HookApi["taskId"], Call>();
		/** What scripts' own calls have to say, by the call of the model that ran the script. */
		const notes = new Map<HookApi["taskId"], ToolDiagnostic[]>();
		const histories = new Map<ConversationKey, History>();
		const watches = new Map<ConversationKey, Watch>();
		const active = new Set<ConversationKey>();
		let seeded = false;
		const outbox: string[] = [];

		const known = () => (settings.value?.known === true ? settings.value : undefined);
		const isMain = (conversation: ConversationKey) => conversation === known()?.main;
		const nameOf = (conversation: ConversationKey) =>
			isMain(conversation) ? "main" : (known()?.conversations.get(conversation)?.name ?? conversation);
		const askWhom = (conversation: ConversationKey) => (isMain(conversation) ? "tell the person" : "ask main");
		const historyOf = (conversation: ConversationKey) => {
			const history = histories.get(conversation) ?? { looks: [], woken: new Set<string>() };
			histories.set(conversation, history);
			return history;
		};

		const raise = (conversation: ConversationKey, kind: GuardAlert["kind"], summary: string) =>
			alerts.set([
				...alerts.value.filter((each) => each.conversation !== conversation || each.kind !== kind),
				{ conversation, name: nameOf(conversation), kind, at: Date.now() as EpochMs, summary },
			]);

		/** Sends what waits for the main agent. */
		const flush = async (context: Context) => {
			const open = harness.value;
			const main = known()?.main;
			if (outbox.length === 0 || open === undefined || open.closing || main === undefined) return;
			const id = conversationId(main);
			const live = await open.durable.snapshot(LiveDoc, id, context);
			// A main agent stopped by a model error, such as a usage limit, would fail this turn too: a later look sends.
			if (live?.run === undefined && live?.runFailure?.reason === "model_error") return;
			const conversation = (await open.durable.conversation(id, context))!;
			for (let text = outbox.shift(); text !== undefined; text = outbox.shift())
				await conversation.submit({ ...inputDraft(AUTHOR, text, []), whenBusy: "steer" }, context);
		};

		/** Successful work makes what was seen before it no sign of a loop; repeating that very call still is one. */
		const progressed = (conversation: ConversationKey, key: string, path: unknown) => {
			const history = historyOf(conversation);
			for (const look of history.looks) if (look.key !== key) look.stale = true;
			if (typeof path === "string") history.edited = path;
		};

		/** How often the latest result of this call came without progress in between. */
		const repeats = (conversation: ConversationKey, key: string) => {
			const same = historyOf(conversation).looks.filter((look) => look.key === key && !look.stale);
			return same.filter((look) => look.result === same.at(-1)!.result).length;
		};

		const look = (
			conversation: ConversationKey,
			{ name }: ToolHookCall,
			key: string,
			result: ToolExecutionResult,
		): ToolDiagnostic | undefined => {
			const { looks } = historyOf(conversation);
			const next = { key, result: hashOf(resultText(result)), failed: result.isError === true, stale: false };
			looks.push(next);
			if (looks.length > config.loopWindow) looks.shift();
			const same = looks.filter((each) => each.key === key && each.result === next.result);
			const unchanged = same.filter((each) => !each.stale).length;
			const message =
				unchanged >= config.loopWarnAt
					? `You made this exact call ${unchanged} times and got the same result, with no successful write or edit between them. Change your approach, or ${askWhom(conversation)}.`
					: next.failed && same.length >= config.sameFailWarnAt
						? `This command failed the same way ${same.length} times. Step back, test your premise, or ${askWhom(conversation)}.`
						: undefined;
			if (message === undefined) return undefined;
			raise(conversation, "loop-warn", `${name} gave the same result ${same.length} times`);
			return { severity: "warn", code: "orchestrate_loop_warn", message };
		};

		const beforeTool = async (call: ToolHookCall, api: HookApi, context: Context) => {
			const refused = refusePolling(call);
			if (refused !== undefined) return refused;
			const conversation = conversationKey(api.conversationId);
			if (!isMain(conversation)) active.add(conversation);
			const { command, timeout } = call.arguments as { command?: unknown; timeout?: unknown };
			const isShell = SHELLS.has(call.name) && typeof command === "string";
			const isDefault = isShell && timeout == null && !hasOwnLimit(command);
			const seconds = isDefault ? config.defaultShellTimeoutSec : timeout;
			const parent = call.parent?.taskId;
			const made: Call = {
				key: hashOf(`${call.name}:${stableJson(call.arguments)}`),
				root: parent === undefined ? api.taskId : (calls.get(parent)?.root ?? parent),
				startedAt: Date.now(),
				what: `${call.name} \`${snippet(isShell ? command : stableJson(call.arguments))}\``,
				...(isShell && typeof seconds === "number" ? { limit: { seconds, isDefault } } : {}),
			};
			calls.set(api.taskId, made);
			// A script counts once, as the one call it is.
			const count = parent === undefined ? repeats(conversation, made.key) : 0;
			if (count >= config.loopBlockAt - 1) {
				made.blocked = true;
				const summary = `repeated ${made.what} without progress: the same result ${count} times`;
				raise(conversation, "loop-block", summary);
				const { woken } = historyOf(conversation);
				if (!isMain(conversation) && !woken.has(made.key)) {
					woken.add(made.key);
					outbox.push(`Guardrail: subagent \`${nameOf(conversation)}\` ${summary}. The next one was blocked.`);
					await flush(context);
				}
				return {
					block: `You repeated this exact call ${count} times and got the same result each time, with no progress. Don't make it again: change your approach, or ${askWhom(conversation)}.`,
				};
			}
			return isDefault ? { arguments: { ...call.arguments, timeout: config.defaultShellTimeoutSec } } : undefined;
		};

		const afterTool = async (call: ToolHookCall, result: ToolExecutionResult, api: HookApi) => {
			const made = calls.get(api.taskId);
			calls.delete(api.taskId);
			const conversation = conversationKey(api.conversationId);
			const found: ToolDiagnostic[] = [];
			if (
				made?.limit?.isDefault === true &&
				result.isError === true &&
				result.diagnostics?.some(({ message }) => TIMED_OUT.test(message))
			) {
				const after = span(made.limit.seconds * 1000);
				raise(conversation, "timeout", `${made.what} was stopped after ${after}`);
				found.push({
					severity: "warn",
					code: "orchestrate_default_timeout",
					message: `Stopped after ${after} (default limit). If this command needs longer, pass an explicit \`timeout\` in seconds. Don't repeat it unchanged.`,
				});
			}
			if (made?.blocked !== true) {
				const key = made?.key ?? hashOf(`${call.name}:${stableJson(call.arguments)}`);
				if (result.isError !== true && EDITS.has(call.name)) progressed(conversation, key, call.arguments.path);
				const loop = call.parent === undefined ? look(conversation, call, key, result) : undefined;
				if (loop !== undefined) found.push(loop);
			}
			if (call.parent !== undefined) {
				const root = made?.root ?? call.parent.taskId;
				if (found.length > 0) notes.set(root, [...(notes.get(root) ?? []), ...found]);
				return undefined;
			}
			found.push(...(notes.get(api.taskId) ?? []));
			notes.delete(api.taskId);
			return found.length === 0 ? undefined : { ...result, diagnostics: [...(result.diagnostics ?? []), ...found] };
		};

		const ended = (conversation: ConversationKey) => {
			active.delete(conversation);
			histories.delete(conversation);
			watches.delete(conversation);
			if (alerts.value.some((each) => each.conversation === conversation))
				alerts.set(alerts.value.filter((each) => each.conversation !== conversation));
		};

		self.contribute(HarnessPlugins, [
			defineExtension({
				name: orchestratePlugin.id("guard"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: (_request, { conversationId: at }) => {
							const key = conversationKey(at);
							if (!isMain(key)) active.add(key);
							return undefined;
						},
						onRunEnd: (_end, { conversationId: at }) => ended(conversationKey(at)),
					}),
					hook(ToolTask, { beforeTool, afterTool }),
				],
			}),
		]);

		/** When a run began: the time of its first message. */
		const startOf = async (conversation: ConversationKey, first: EntryId, context: Context) => {
			const of = await harness.value!.durable.conversation(conversationId(conversation), context);
			const page = await of!.entries({ minEntryId: first, order: "ascending" }, 1, undefined, context);
			return page.items[0]?.model?.[0]?.timestamp;
		};

		const watch = async (conversation: ConversationKey, name: string, live: LiveState, context: Context) => {
			const run = live.run!;
			const now = Date.now();
			let seen = watches.get(conversation);
			if (seen === undefined || seen.run !== run.first) {
				const startedAt =
					(run.first === undefined ? undefined : await startOf(conversation, run.first, context)) ?? now;
				seen = { run: run.first, startedAt, print: "", since: now, told: false, notices: 0, reported: new Set() };
				watches.set(conversation, seen);
			}
			const slots = [...(live.tools ?? []), ...(live.nestedTools ?? [])];
			// Waiting for a usage limit, a person, another task or a retry is no silence.
			const isHeld =
				paused.value.some((each) => each.name === name) ||
				(live.generation?.retry?.at ?? 0) > now ||
				slots.some(
					({ status, details }) =>
						HELD.has(status) || typeof (details as { asks?: unknown } | undefined)?.asks === "string",
				);
			const print = printOf(live);
			if (isHeld || print !== seen.print) {
				seen.print = print;
				seen.since = now;
				seen.told = false;
			}
			if (isHeld) return;
			const running = slots.filter(({ status }) => status === "running");
			const shell = running.findLast(({ name: tool }) => SHELLS.has(tool));
			const made = shell?.taskId === undefined ? undefined : calls.get(shell.taskId);
			const quiet = now - seen.since;
			const overdue =
				made?.limit !== undefined && now - made.startedAt >= made.limit.seconds * 1000 + config.timeoutGraceMs;
			const silent = quiet >= (shell === undefined ? config.modelSilenceMs : config.shellSilenceMs);
			const passed = config.runtimeNoticesMs.filter((ms) => now - seen.startedAt >= ms).length;
			const tell = (kind: GuardAlert["kind"], what: string) => {
				const slot = shell ?? running.at(-1);
				const current = slot?.taskId === undefined ? undefined : calls.get(slot.taskId);
				const history = histories.get(conversation);
				const failed = history?.looks.filter((each) => each.failed) ?? [];
				const alike = Map.groupBy(failed, (each) => each.key + each.result).values();
				const failures = Math.max(0, ...[...alike].map((each) => each.length));
				raise(conversation, kind, what);
				outbox.push(
					[
						`Guardrail: subagent \`${name}\` ${what}.`,
						slot === undefined
							? "No tool is running: it waits for its model."
							: `Running: ${current?.what ?? slot.name}${current ? `, for ${span(now - current.startedAt)}` : ""}.`,
						`Tool rounds: ${run.turns}. Repeated identical failures: ${failures}.${history?.edited ? ` Last edited file: ${history.edited}.` : ""}`,
						kind === "runtime" ? "This is a notice: nothing was stopped." : UNBLOCK,
					].join("\n"),
				);
			};
			const stuck = shell?.callId;
			if ((overdue || (silent && !seen.told)) && !(stuck !== undefined && seen.reported.has(stuck))) {
				seen.told = true;
				if (stuck !== undefined) seen.reported.add(stuck);
				if (overdue) tell("timeout", `runs a command past its time limit of ${span(made.limit!.seconds * 1000)}`);
				else
					tell(
						"silent",
						shell === undefined
							? `has shown no activity for ${span(quiet)}`
							: `has printed no new output for ${span(quiet)}`,
					);
			}
			if (passed > seen.notices) {
				seen.notices = passed;
				tell("runtime", `has been working for ${span(now - seen.startedAt)}`);
			}
		};

		const watchAll = async (context: Context) => {
			const open = harness.value;
			const now = known();
			if (open === undefined || open.closing || now === undefined) return;
			if (!seeded) {
				seeded = true;
				for (const [conversation, { name, archived }] of now.conversations) {
					if (conversation === now.main || name === undefined || archived === true) continue;
					const live = await open.durable.snapshot(LiveDoc, conversationId(conversation), context);
					if (live?.run !== undefined) active.add(conversation);
				}
			}
			for (const conversation of [...active]) {
				const entry = now.conversations.get(conversation);
				if (conversation === now.main || entry?.name === undefined || entry.archived === true) {
					active.delete(conversation);
					watches.delete(conversation);
					continue;
				}
				const live = await open.durable.snapshot(LiveDoc, conversationId(conversation), context);
				if (live?.run === undefined) {
					active.delete(conversation);
					watches.delete(conversation);
				} else {
					await watch(conversation, entry.name, live, context);
				}
			}
			await flush(context);
		};

		self.onLive(async (ctx) => {
			for (;;) {
				await watchAll(ctx).catch((error: unknown) => {
					if (harness.value?.closing !== true) reportError("orchestrate: watching the subagents", error, ctx);
				});
				await sleep(config.pollIntervalMs, ctx);
			}
		});
	});
}

/** What changes while a run makes progress. */
function printOf({ run, generation, tools = [], nestedTools = [], compactions = [] }: LiveState): string {
	return JSON.stringify([
		run?.turns,
		generation?.attempt,
		JSON.stringify(generation?.message?.content ?? "").length,
		[...tools, ...nestedTools].map(({ callId, status, output, droppedBytes, details }) => [
			callId,
			status,
			output?.length,
			droppedBytes,
			output?.slice(-SNIPPET),
			details,
		]),
		compactions.map(({ attempt }) => attempt),
	]);
}

/** True only when every non-`cd` top-level statement is wrapped by `timeout` or `heavy run`. */
function hasOwnLimit(command: string): boolean {
	const segments: string[] = [];
	let current = "";
	let quote: "'" | '"' | null = null;
	let escaped = false;
	let depth = 0;
	for (let i = 0; i < command.length; i++) {
		const ch = command[i]!;
		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (ch === "\\" && quote !== "'") {
			current += ch;
			escaped = true;
			continue;
		}
		if (quote !== null) {
			if (ch === quote) quote = null;
			current += ch;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === "`") return false;
		if (ch === "(") depth++;
		else if (ch === ")") {
			depth--;
			if (depth < 0) return false;
		}
		if (depth === 0) {
			const next = command[i + 1];
			if (ch === ";" || ch === "\n") {
				segments.push(current);
				current = "";
				continue;
			}
			if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
				segments.push(current);
				current = "";
				i++;
				continue;
			}
			if (ch === "|") return false;
			if (ch === "&" && command[i - 1] !== ">" && command[i - 1] !== "<" && next !== ">") return false;
		}
		current += ch;
	}
	if (quote !== null || escaped || depth !== 0) return false;
	segments.push(current);
	const parts = segments.map((each) => each.trim()).filter(Boolean);
	let wrapped = false;
	for (const part of parts) {
		if (CD_ONLY.test(part)) continue;
		const stripped = part.replace(ENV_PREFIX, "");
		if (!TIMEOUT_CMD.test(stripped) && !HEAVY_RUN_CMD.test(stripped)) return false;
		wrapped = true;
	}
	return wrapped;
}

/** What a result says, normalizing only known harness execution metadata so substantive output stays distinct. */
function resultText({ isError, output, structuredOutput, diagnostics }: ToolExecutionResult): string {
	const said = output?.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
	const errors = diagnostics?.filter(({ severity }) => severity === "error").map(({ message }) => message) ?? [];
	return [isError === true, said || JSON.stringify(structuredOutput ?? null), ...errors]
		.join("\n")
		.replace(/^Wall time \d+(?:\.\d+)? seconds$/gm, "Wall time <wall>")
		.replace(/\[Full output: [^\]]+\]/g, "[Full output: <spill>]")
		.replace(/^Full output: \S+$/gm, "Full output: <spill>");
}

const stableJson = (value: unknown): string =>
	JSON.stringify(value, (_key, each: unknown) =>
		each !== null && typeof each === "object" && !Array.isArray(each)
			? Object.fromEntries(Object.entries(each).sort(([a], [b]) => a.localeCompare(b)))
			: each,
	);

const hashOf = (text: string) => createHash("sha1").update(text).digest("base64");
const snippet = (text: string) => (text.length > SNIPPET ? `${text.slice(0, SNIPPET)}…` : text);

function span(ms: number): string {
	const [amount, unit] = ms >= 60_000 ? [Math.round(ms / 60_000), "minute"] : [Math.round(ms / 1000), "second"];
	return `${amount} ${unit}${amount === 1 ? "" : "s"}`;
}
