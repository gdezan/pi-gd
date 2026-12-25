// Stands in for agy 1.6.4, with the frames and the odd ends that the real one showed when it was probed: it asks only when
// the hook of an additional directory says so, ends a turn at a refusal without a word, forgets the model after a
// resume, drops an MCP call after 180 s, and answers a message sent during a turn as part of it.
// Each prompt does the next list of steps in $FAKE_AGY/script.json; every frame is kept in $FAKE_AGY/frames.jsonl.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { devNull } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

const home = process.env.FAKE_AGY;
const argv = process.argv.slice(2);
// Each short command would leave a log file of its own.
if (argv[0] !== "acp") {
	if (argv.splice(0, 2).join(" ") !== `--log-file ${devNull}`) process.exit(3);
}
const at = (name) => path.join(home, name);
const pace = Number(process.env.ANTIGRAVITY_TEST_PACE) || 1;
if (argv[0] === "models") {
	const levels = { low: "Low", medium: "Medium", high: "High" };
	const rows = [
		["gemini-4-neon", "Gemini Neon"],
		["gemini-helium", "Gemini Helium"],
		["claude-opus-5-5", "Claude Opus 5.5"],
	].flatMap(([id, name]) => Object.entries(levels).map(([level, label]) => `${id}-${level}\t${name} (${label})`));
	console.log(["Fetching available models...", ...rows].join("\n"));
	process.exit(0);
}
if (argv.includes("usage")) {
	const used = (id, reset_time) => ({ buckets: [{ id, remaining_fraction: 0, reset_time }] });
	const groups = [used("gemini-5h", "2099-01-02T03:04:00Z"), used("3p-5h", "2088-01-02T03:04:00Z")];
	console.log(JSON.stringify({ status: "SUCCESS", command: { data: { groups } } }));
	process.exit(0);
}
if (argv.includes("--dangerously-skip-permissions")) process.exit(3);

const keep = (dir, frame) =>
	fs.appendFileSync(at("frames.jsonl"), `${JSON.stringify({ t: Date.now(), pid: process.pid, dir, frame })}\n`);
const log = (line) => fs.appendFileSync(argv[argv.indexOf("--log-file") + 1], `${line}\n`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const out = (frame) => {
	keep("out", frame);
	process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
};
let settings = { model: "gemini-4-neon", thought_level: "high", mode: "default" };
let id;
let cwd;
let mcp;
let append = "";
let hookFiles = [];
let ids = 0;
let turn;
const asks = new Map();
const update = (sessionUpdate, data) =>
	out({ method: "session/update", params: { sessionId: id, update: { sessionUpdate, ...data } } });
const ask = (method, params) =>
	new Promise((resolve) => {
		const key = `s${++ids}`;
		asks.set(key, resolve);
		out({ id: key, method, params: { sessionId: id, ...params } });
	});
const used = { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 0 };
const step = () => {
	used.inputTokens += 1_000;
	used.outputTokens += 100;
	update("usage_update", { used: 900_000, size: 1_048_576, _meta: { antigravity: { turnUsage: { ...used } } } });
};
/** A tool call as agy tells it; `false`: it was refused, which ends the turn. */
async function act(call, work, silent = false) {
	step();
	const toolCallId = call.toolCallId ?? `call_${randomUUID()}`;
	const { content, ...told } = { toolCallId, ...call };
	update("tool_call", { ...told, status: "in_progress" });
	if (!silent && hooked()) {
		update("tool_call_update", { ...told, status: "pending" });
		const options = [
			{ optionId: "allow", name: "Allow", kind: "allow_once" },
			{ optionId: "deny", name: "Deny", kind: "reject_once" },
		];
		const { outcome } = await ask("session/request_permission", {
			toolCall: { ...told, status: "pending", ...(content && { content }) },
			options,
		});
		if (outcome.optionId !== "allow") {
			update("tool_call_update", { ...told, status: "failed", rawOutput: "user denied permission" });
			return false;
		}
		update("tool_call_update", { ...told, status: "in_progress" });
	}
	const done = await work();
	update("tool_call_update", { ...told, status: "completed", ...done });
	return true;
}
/** Whether a hook asks: all files' hooks run, by name, and one that fails counts for nothing. */
function hooked() {
	const named = {};
	for (const file of hookFiles) {
		try {
			Object.assign(named, JSON.parse(fs.readFileSync(file, "utf8")));
		} catch {}
	}
	return Object.values(named)
		.filter(({ enabled }) => enabled !== false)
		.flatMap(({ PreToolUse = [] }) => PreToolUse.flatMap(({ hooks }) => hooks))
		.some(({ command }) => {
			try {
				return JSON.parse(execFileSync("sh", ["-c", command])).decision === "force_ask";
			} catch {
				return false;
			}
		});
}
const said = (text) => [{ type: "content", content: { type: "text", text } }];

const STEPS = {
	think: async (text) => update("agent_thought_chunk", { content: { type: "text", text } }),
	say: async (text) => {
		for (const word of text.replaceAll("{append}", append).split(/(?<= )/)) {
			update("agent_message_chunk", { content: { type: "text", text: word } });
			await wait(5);
		}
	},
	wait,
	log: async (line) => log(line),
	run: (command, silent) => {
		const rawInput = { CommandLine: command, toolSummary: "Run it" };
		return act(
			{ name: "run_command", kind: "execute", title: command, rawInput },
			async () => {
				const child = spawn("sh", ["-c", command], { cwd, detached: true });
				let text = "";
				child.stdout.on("data", (data) => {
					text += data;
				});
				turn.child = child;
				const code = await new Promise((resolve) => child.on("close", resolve));
				turn.child = undefined;
				const output = `Command exited with code ${code ?? -1}.\n\n${text === "" ? "No output from the command." : `Command output:\n${text}`}`;
				return { rawOutput: { output, exit_code: code ?? -1 }, content: said(output) };
			},
			silent,
		);
	},
	unasked: (command) => STEPS.run(command, true),
	/** One edit of `count` files, whose last line is `last`. */
	edits: ([count, last]) => {
		const diffs = Array.from({ length: count }, (_, each) => ({
			type: "diff",
			path: path.join(cwd, `file-${each + 1}.txt`),
			oldText: "",
			newText: each + 1 === count ? last : "one\n",
		}));
		const call = { name: "edit_file", kind: "edit", title: `Edit ${count} files`, rawInput: {}, content: diffs };
		return act(call, async () => {
			for (const { path: file, newText } of diffs) fs.writeFileSync(file, newText);
			return { rawOutput: {}, content: diffs };
		});
	},
	/** Runs on while the turn goes on. */
	background: async (command) => {
		turn.background = STEPS.run(command);
		await wait(300);
	},
	read: (file) => {
		const full = path.join(cwd, file);
		return act(
			{
				name: "read_file",
				kind: "read",
				title: `File ${file}`,
				locations: [{ path: full }],
				rawInput: { Path: full },
			},
			async () => ({ rawOutput: fs.readFileSync(full, "utf8") }),
		);
	},
	edit: ([file, from, to]) => {
		const full = path.join(cwd, file);
		const before = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : "";
		const after = before === "" ? to : before.replace(from, to);
		return act(
			{
				name: "edit_file",
				kind: "edit",
				title: `File ${file}`,
				locations: [{ path: full }],
				rawInput: { Path: full, Target: from, Replacement: to },
				content: [{ type: "diff", path: full, oldText: from, newText: to }],
			},
			async () => {
				fs.writeFileSync(full, after);
				return { rawOutput: {}, content: [{ type: "diff", path: full, oldText: before, newText: after }] };
			},
		);
	},
	/** Edits planned in one step: once one is refused, agy tells of the others only that they failed. */
	together: async ([first, ...others]) => {
		if (await STEPS.edit(first)) {
			for (const each of others) if (!(await STEPS.edit(each))) return false;
			return true;
		}
		for (const [file, Target, Replacement] of others) {
			const full = path.join(cwd, file);
			update("tool_call", {
				toolCallId: `call_${randomUUID()}`,
				name: "edit_file",
				kind: "edit",
				title: `File ${file}`,
				locations: [{ path: full }],
				rawInput: { Path: full, Target, Replacement },
				status: "failed",
			});
		}
		await wait(300);
		return false;
	},
	/** `told`: agy tells of the call only `after` it, without its output, in `scraps`, or `never`. */
	pi: async ([tool, args, told]) => {
		const call = { name: `mcp_pi_${tool}`, kind: "other", title: `Run mcp_pi_${tool}`, rawInput: args };
		const work = async () => {
			const answer = await pi("tools/call", { name: tool, arguments: args });
			const text = answer.content.map((part) => part.text ?? "").join("");
			turn.last = text;
			fs.appendFileSync(at("pi.jsonl"), `${JSON.stringify(text)}\n`);
			return { rawOutput: text, content: said(text) };
		};
		if (told === undefined) return act(call, work);
		if (told === "scraps") {
			const toolCallId = `call_${randomUUID()}`;
			update("tool_call", { toolCallId, name: call.name, status: "in_progress" });
			const working = work();
			update("tool_call_update", { toolCallId, name: call.name });
			update("tool_call_update", {
				toolCallId,
				title: "Something else",
				rawInput: { name: "other", arguments: {} },
			});
			await working;
			update("tool_call_update", { toolCallId, status: "failed" });
			return true;
		}
		await work();
		return told === "never" ? true : act(call, async () => ({}));
	},
	/** Pi tools that begin while others still run, none of which agy tells of. */
	overlap: (calls) =>
		Promise.all(
			calls.map(async (args, each) => {
				await wait(each * 500);
				return STEPS.pi(["tool_call", args, "never"]);
			}),
		),
	/** Tells and then asks with these scraps of a call, and makes `file` when it may. */
	scraps: async ([file, told, asked]) => {
		const toolCallId = `call_${randomUUID()}`;
		update("tool_call", { toolCallId, status: "in_progress", ...told });
		const options = [
			{ optionId: "allow", kind: "allow_once" },
			{ optionId: "deny", kind: "reject_once" },
		];
		const { outcome } = await ask("session/request_permission", { toolCall: { toolCallId, ...asked }, options });
		if (outcome.optionId !== "allow") return false;
		fs.writeFileSync(path.join(cwd, file), "x");
		update("tool_call_update", { toolCallId, status: "completed" });
	},
	/** Fetches what the last `pi` step said was still running. */
	result: () => STEPS.pi(["tool_result", { id: /"id":"([\w-]+)"/.exec(turn.last)?.[1] ?? "none" }]),
	question: async ([title, ...options]) => {
		const toolCallId = `call_${randomUUID()}`;
		update("tool_call", {
			toolCallId,
			name: "ask_question",
			kind: "other",
			title: "Run ask_question",
			status: "pending",
		});
		const oneOf = options.map((label, index) => ({ const: String(index + 1), title: label }));
		const properties = { q1: { type: "string", title, oneOf }, q1_other: { type: "string", title: "Other" } };
		const answer = await ask("elicitation/create", {
			toolCallId,
			mode: "form",
			message: "The agent has a question.",
			requestedSchema: { type: "object", properties },
		});
		update("tool_call_update", { toolCallId, name: "ask_question", kind: "other", status: "completed" });
		await STEPS.say(`You said ${JSON.stringify(answer.content ?? answer.action)}.`);
	},
	subagent: async ([task, command]) => {
		await act(
			{ name: "invoke_subagent", kind: "other", title: "Run invoke_subagent", rawInput: { Prompt: task } },
			async () => ({}),
		);
		const rawInput = { CommandLine: command };
		const toolCallId = `${randomUUID()}:call_1`;
		return act({ toolCallId, name: "run_command", kind: "execute", title: command, rawInput }, async () => {
			const output = `Command exited with code 0.\n\nCommand output:\n${execFileSync("sh", ["-c", command], { cwd })}`;
			return { rawOutput: { output, exit_code: 0 } };
		});
	},
	error: async (error) => {
		throw error;
	},
};

async function pi(method, params) {
	const signal = AbortSignal.timeout(180_000 / pace);
	const response = await fetch(mcp.url, {
		method: "POST",
		signal,
		headers: { "Content-Type": "application/json", Authorization: mcp.headers[0].value },
		body: JSON.stringify({ jsonrpc: "2.0", id: ++ids, method, params }),
	});
	return (await response.json()).result;
}

const nextSteps = () => {
	const script = fs.existsSync(at("script.json")) ? JSON.parse(fs.readFileSync(at("script.json"), "utf8")) : [];
	const steps = script.shift() ?? [{ say: "Done." }];
	fs.writeFileSync(at("script.json"), JSON.stringify(script));
	return steps;
};

createInterface({ input: process.stdin })
	.on("line", async (line) => {
		const frame = JSON.parse(line);
		keep("in", frame);
		const { id: key, method, params, result } = frame;
		if (method === undefined) {
			asks.get(key)?.(result);
			return asks.delete(key);
		}
		const reply = (value) => out({ id: key, result: value });
		const fail = (error) => out({ id: key, error });
		const file = (session) => at(`session-${session}.json`);
		const configOptions = () => Object.entries(settings).map(([name, currentValue]) => ({ id: name, currentValue }));
		switch (method) {
			case "initialize":
				return reply({ protocolVersion: 1, agentInfo: { name: "Antigravity ACP Server", version: "1.6.4" } });
			case "session/new":
			case "session/resume": {
				if (params.sessionId && !fs.existsSync(file(params.sessionId)))
					return fail({ code: -32603, message: "Failed to read session" });
				id = params.sessionId ?? randomUUID();
				cwd = params.cwd;
				[mcp] = params.mcpServers;
				append = params._meta?.antigravity?.systemPrompt?.append ?? "";
				hookFiles = [...(params.additionalDirectories ?? []), cwd].map((dir) =>
					path.join(dir, ".agents", "hooks.json"),
				);
				if (fs.existsSync(at("lose-hooks"))) fs.rmSync(hookFiles[0], { force: true });
				if (fs.existsSync(at("slow"))) await wait(Number(fs.readFileSync(at("slow"), "utf8")));
				fs.writeFileSync(file(id), "{}");
				if (mcp) await pi("tools/list", {});
				return reply({ sessionId: id, configOptions: configOptions() });
			}
			case "session/set_config_option":
				settings = { ...settings, [params.configId]: params.value };
				return reply({ configOptions: configOptions() });
			case "session/cancel": {
				if (turn === undefined) return;
				turn.cancelled = true;
				if (turn.child) process.kill(-turn.child.pid, "SIGKILL");
				return out({ id: turn.key, result: { stopReason: "cancelled" } });
			}
			case "session/prompt": {
				if (turn !== undefined) {
					// The running prompt ends at once and the turn goes on for the new one.
					out({ id: turn.key, result: { stopReason: "end_turn", usage: used } });
					turn.key = key;
					turn.added = params.prompt.map(({ text }) => text).join(" ");
					return;
				}
				turn = { key };
				const mine = turn;
				try {
					for (const each of nextSteps()) {
						const [[name, value]] = Object.entries(each);
						if (mine.cancelled || (await STEPS[name](value)) === false) break;
					}
					if (mine.added !== undefined) await STEPS.say(` (Also: ${mine.added})`);
					step();
					if (!mine.cancelled) out({ id: mine.key, result: { stopReason: "end_turn", usage: { ...used } } });
				} catch (error) {
					out({ id: mine.key, error });
				}
				turn = undefined;
				keep("note", "turn over");
			}
		}
	})
	.on("close", () => process.exit(0));
