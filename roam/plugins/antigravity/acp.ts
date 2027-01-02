// One `agy acp` process and its JSON-RPC over stdio. Framing after davidgasquez's Antigravity plugin (MIT), see the
// README. It never passes a flag that skips approvals, and says truthfully who the client is.
import { execFile } from "node:child_process";
import { devNull } from "node:os";
import type { MachineProcess } from "@earendil-works/pi-roam/v1/worker/environments";
import { REQUEST_MS } from "./limits.ts";
import type { Target } from "./target.ts";
import { plainReason, type Refusal, refusalInLog, refusalOf } from "./verdict.ts";

const CLIENT = { name: "pi-gd-antigravity", title: "Pi Roam (pi-gd)", version: "0.1.0" };
const FRAME_MAX = 32 * 1024 * 1024;
const LOG_MS = 500;
const SHORT_MS = 20_000;
const LOG_READ_MAX = 1024 * 1024;

/** Pi runs the agy that is there; updating it is the person's. */
const agyEnv = () => ({ ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true" });

/**
 * What a short agy command prints; `undefined`: it failed. Its log is thrown away: each would add a file to agy's log
 * folder and point its `cli.log` away from a conversation at work.
 */
export function runAgy(args: readonly string[], signal?: AbortSignal): Promise<string | undefined> {
	return new Promise((resolve) => {
		const child = execFile(
			"agy",
			["--log-file", devNull, ...args],
			{ timeout: SHORT_MS, env: agyEnv(), ...(signal && { signal }) },
			(error, stdout) => resolve(error ? undefined : stdout),
		);
		child.stdin?.end();
	});
}

export type Json = { readonly [key: string]: unknown };

export type Heard = {
	/** A `session/update`'s update. */
	update(update: Json): void;
	/** A request of agy's, answered with what it resolves to. */
	ask(method: string, params: Json): Promise<Json>;
	/** Google refused something, in an answer or in a line of agy's log. */
	refused(refusal: Refusal, reason: string): void;
};

/** An error answer of agy's. */
export class AgyError extends Error {
	readonly refusal: Refusal | undefined;
	constructor(method: string, error: { readonly code: number; readonly message: string }, target: Target) {
		super(
			`Antigravity refused ${method} (${error.code})${target.isLocal ? "" : ` on ${target.machineName}`}: ${plainReason(error.message)}`,
		);
		this.refusal = refusalOf(error);
	}
}

export class Agy {
	#child!: MachineProcess;
	readonly #target: Target;
	#reading: Promise<void> | undefined;
	readonly #heard: Heard;
	readonly #log: string;
	readonly #waiting = new Map<number, { method: string; resolve(result: Json): void; reject(error: unknown): void }>();
	#watch: ReturnType<typeof setInterval> | undefined;

	#next = 0;
	#logRead = 0;
	#over: Error | undefined;
	#fragments: Buffer[] = [];
	#size = 0;

	private constructor(target: Target, log: string, heard: Heard) {
		this.#target = target;
		this.#heard = heard;
		this.#log = log;
	}

	static async start(target: Target, log: string, heard: Heard) {
		const agy = new Agy(target, log, heard);
		const argv = [...(await target.resolveAgy()), "acp", "--log-file", log];
		agy.#child = await target.startProcess(argv, { onStdout: (chunk) => agy.#read(Buffer.from(chunk)) });
		agy.#watch = setInterval(() => {
			if (!agy.#reading) void agy.readLog();
		}, LOG_MS);
		void agy.#child.exited.then(
			(code) =>
				agy.#fail(
					new Error(
						`Antigravity's CLI ended by itself on ${target.machineName} (${code}). Check the sign-in there.`,
					),
				),
			() => agy.#fail(new Error(`Lost the connection to Antigravity on ${target.machineName}.`)),
		);
		return agy;
	}

	async initialize(): Promise<void> {
		const { protocolVersion } = await this.request("initialize", {
			protocolVersion: 1,
			clientInfo: CLIENT,
			clientCapabilities: {
				fs: { readTextFile: false, writeTextFile: false },
				terminal: false,
				elicitation: { form: {} },
			},
		});
		if (protocolVersion !== 1) throw new Error("This version of Antigravity's CLI speaks another protocol");
	}

	async request(method: string, params: Json, limit: number | undefined = REQUEST_MS): Promise<Json> {
		if (this.#over !== undefined) throw this.#over;
		const id = ++this.#next;
		const { promise, resolve, reject } = Promise.withResolvers<Json>();
		this.#waiting.set(id, { method, resolve, reject });
		this.#send({ id, method, params });
		const timer =
			limit === Number.POSITIVE_INFINITY
				? undefined
				: setTimeout(() => reject(new Error(`Antigravity gave no answer to ${method}`)), limit);
		try {
			return await promise;
		} finally {
			clearTimeout(timer);
			this.#waiting.delete(id);
		}
	}

	notify(method: string, params: Json): void {
		this.#send({ method, params });
	}

	/** Lets agy save and leave, and makes sure that it and what it started are gone. */
	async close(): Promise<void> {
		this.#fail(new Error("Antigravity's turn is over"));
		this.#child.closeStdin();
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await Promise.race([
				this.#child.exited.catch(() => {}),
				new Promise<void>((resolve) => {
					timer = setTimeout(resolve, 2000);
				}),
			]);
		} finally {
			clearTimeout(timer);
			this.#child.close();
		}
		await this.#reading;
	}

	async readLog() {
		while (this.#reading) await this.#reading;
		this.#reading = this.#poll()
			.catch(() => {})
			.finally(() => {
				this.#reading = undefined;
			});
		await this.#reading;
	}

	async #poll() {
		const { from, bytes } = await this.#target.readLog(this.#log, this.#logRead, LOG_READ_MAX);
		const end = bytes.lastIndexOf(10) + 1;
		this.#logRead = end > 0 ? from + end : bytes.length === LOG_READ_MAX ? from + LOG_READ_MAX : from;
		for (const line of bytes.subarray(0, end).toString().split("\n")) {
			const refusal = refusalInLog(line);
			if (refusal !== undefined) this.#heard.refused(refusal, plainReason(line));
		}
	}

	#fail(error: Error): void {
		this.#over ??= error;
		clearInterval(this.#watch);
		for (const { reject } of this.#waiting.values()) reject(this.#over);
		this.#waiting.clear();
	}

	#send(frame: Json): void {
		if (!this.#over) this.#child.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
	}

	#read(chunk: Buffer): void {
		for (let from = 0; from < chunk.length; ) {
			const newline = chunk.indexOf(10, from);
			const part = chunk.subarray(from, newline < 0 ? chunk.length : newline);
			this.#fragments.push(part);
			this.#size += part.length;
			if (this.#size > FRAME_MAX) {
				this.#fail(new Error("Antigravity sent more at once than Pi reads"));
				this.#child?.close();
				return;
			}
			if (newline < 0) return;
			const line = Buffer.concat(this.#fragments, this.#size).toString();
			this.#fragments = [];
			this.#size = 0;
			from = newline + 1;
			if (line.trim() !== "") this.#receive(line);
		}
	}

	#receive(line: string): void {
		let frame: Json;
		try {
			frame = record(JSON.parse(line));
		} catch {
			return;
		}
		const { id, method, params, result, error } = frame;
		if (typeof method !== "string") {
			const waiting = this.#waiting.get(id as number);
			if (waiting === undefined) return;
			if (error === undefined) {
				waiting.resolve(record(result));
				return;
			}
			const { code, message } = record(error);
			const failure = new AgyError(waiting.method, { code: Number(code), message: String(message) }, this.#target);
			if (failure.refusal !== undefined) this.#heard.refused(failure.refusal, plainReason(String(message)));
			waiting.reject(failure);
			return;
		}
		if (id === undefined || id === null) {
			if (method === "session/update") this.#heard.update(record(record(params).update));
			return;
		}
		void this.#heard.ask(method, record(params)).then(
			(answer) => this.#send({ id, result: answer }),
			() => this.#send({ id, error: { code: -32601, message: "Not supported by this client" } }),
		);
	}
}

export const record = (value: unknown): Json =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
export const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
export const text = (value: unknown): string => (typeof value === "string" ? value : "");
