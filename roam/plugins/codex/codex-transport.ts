import { setTimeout as wait } from "node:timers/promises";
import type { Settings } from "./contract.ts";

const CHAT = "https://chatgpt.com/backend-api";
const API = "https://api.openai.com/v1";
type Access = Settings["imageAccess"];
type Auth = { apiKey?: string; headers?: Record<string, string | null> };
type Block = {
	type: string;
	text?: string;
	data?: string;
	mimeType?: string;
	name?: string;
	_meta?: Record<string, string>;
};
export type McpResult = { content: Block[]; structuredContent?: Record<string, unknown>; isError?: boolean };
export class McpError extends Error {
	readonly code: unknown;
	readonly retryAfter: unknown;
	constructor(code: unknown, retryAfter: unknown, message: string) {
		super(message);
		this.code = code;
		this.retryAfter = retryAfter;
	}
}
async function read(response: Response, max: number) {
	const reader = response.body?.getReader();
	if (!reader) return Buffer.alloc(0);
	const chunks: Uint8Array[] = [];
	let length = 0;
	while (true) {
		const part = await reader.read();
		if (part.done) break;
		length += part.value.length;
		if (length > max) {
			await reader.cancel();
			throw new Error("Codex response exceeds size limit.");
		}
		chunks.push(part.value);
	}
	return Buffer.concat(chunks, length);
}
function account(auth: Auth) {
	const header = Object.entries(auth.headers ?? {}).find(([key]) => key.toLowerCase() === "chatgpt-account-id")?.[1];
	if (header) return header;
	try {
		return JSON.parse(Buffer.from(auth.apiKey!.split(".")[1]!, "base64url").toString())["https://api.openai.com/auth"]
			.chatgpt_account_id as string;
	} catch {
		return undefined;
	}
}
export function safe(message: unknown) {
	return String(message)
		.replace(/https?:\/\/\S+|Bearer\s+\S+|(?:sk-|eyJ)\S+/gi, "[redacted]")
		.slice(0, 500);
}
function parse(text: string, contentType: string | null) {
	try {
		if (contentType?.toLowerCase().includes("text/event-stream")) {
			for (const event of text.split(/\r?\n\r?\n/)) {
				const data = event
					.split(/\r?\n/)
					.filter((line) => line.startsWith("data:"))
					.map((line) => line.slice(5).trimStart())
					.join("\n");
				if (!data || data === "[DONE]") continue;
				const value = JSON.parse(data);
				if (value.id === 1) return value;
			}
			throw new Error("Missing JSON-RPC response.");
		}
		return JSON.parse(text);
	} catch {
		throw new Error("Invalid Codex response.");
	}
}
export class CodexTransport {
	readonly #cookies = new Map<string, string>();
	private readonly authorize: (access: Access) => Promise<Auth>;
	private readonly send: typeof fetch;
	private readonly signal?: AbortSignal;
	constructor(authorize: (access: Access) => Promise<Auth>, send: typeof fetch = fetch, signal?: AbortSignal) {
		this.authorize = authorize;
		this.send = send;
		this.signal = signal;
	}
	async #request(url: URL, init: RequestInit, authenticated = false) {
		if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid Codex asset URL.");
		const timeout = AbortSignal.timeout(300_000);
		const signal = this.signal ? AbortSignal.any([timeout, this.signal]) : timeout;
		for (let redirects = 0; redirects <= 3; redirects++) {
			let response: Response;
			try {
				response = await this.send(url.href, { ...init, redirect: "manual", signal });
			} catch {
				signal.throwIfAborted();
				throw new Error("Codex connection failed. The request may have completed; check results before retrying.");
			}
			if (authenticated)
				for (const cookie of response.headers.getSetCookie()) {
					const [pair] = cookie.split(";");
					if (pair && /^(?:__cf_bm|cf_clearance|_cfuvid)=/.test(pair))
						this.#cookies.set(pair.split("=")[0]!, pair);
				}
			if (response.ok) return response;
			await response.body?.cancel();
			const location = response.headers.get("location");
			if (
				!location ||
				!(
					[307, 308].includes(response.status) ||
					(init.method === "GET" && [301, 302, 303].includes(response.status))
				)
			)
				throw new Error(`Codex HTTP ${response.status}`);
			const next = new URL(location, url);
			if (next.origin !== url.origin || next.username || next.password)
				throw new Error("Refused cross-origin Codex redirect.");
			url = next;
		}
		throw new Error("Too many Codex redirects.");
	}
	async postJson<T>(
		path: string,
		body: unknown,
		access: Access = "subscription",
		turnId?: string,
		accept = "application/json",
	): Promise<T> {
		const auth = await this.authorize(access);
		if (!auth.apiKey) throw new Error(`Connect an OpenAI ${access} provider first.`);
		const headers = new Headers({
			"content-type": "application/json",
			accept,
			authorization: `Bearer ${auth.apiKey}`,
		});
		const chat = access === "subscription";
		if (chat) {
			const id = account(auth);
			if (!id) throw new Error("ChatGPT account ID missing. Sign in again.");
			headers.set("ChatGPT-Account-ID", id);
			headers.set("originator", "codex_cli_rs");
			headers.set("user-agent", "codex_cli_rs/0.179.0 (Pi Roam)");
			if (turnId) headers.set("x-codex-image-turn-id", turnId);
			if (this.#cookies.size) headers.set("cookie", [...this.#cookies.values()].join("; "));
		}
		const response = await this.#request(
			new URL((chat ? CHAT : API) + path),
			{ method: "POST", headers, body: JSON.stringify(body) },
			chat,
		);
		return parse((await read(response, 128 * 1024 * 1024)).toString(), response.headers.get("content-type")) as T;
	}
	async callMcp(name: string, args: object) {
		const rpc = await this.postJson<{ error?: { message: string }; result?: McpResult }>(
			"/ps/mcp",
			{
				jsonrpc: "2.0",
				id: 1,
				method: "tools/call",
				params: { name, arguments: args },
			},
			"subscription",
			undefined,
			"application/json, text/event-stream",
		);
		const result = rpc.result;
		if (!result || rpc.error) throw new Error(safe(rpc.error?.message ?? "Missing MCP result."));
		if (result.isError)
			throw new McpError(
				result.structuredContent?.error_code,
				result.structuredContent?.retry_after_seconds,
				safe(result.content?.find((b) => b.type === "text")?.text ?? "Codex tool failed."),
			);
		return result;
	}
	async uploadFile(name: string, data: Uint8Array) {
		if (data.length > 512 * 1024 * 1024) throw new Error("File exceeds 512 MiB.");
		const { file_id, upload_url, upload_headers } = await this.postJson<{
			file_id: string;
			upload_url: string;
			upload_headers?: Record<string, string>;
		}>("/files", { file_name: name, file_size: data.length, use_case: "codex" });
		const headers = new Headers(upload_headers);
		for (const header of ["authorization", "cookie", "chatgpt-account-id", "proxy-authorization"])
			headers.delete(header);
		headers.set("x-ms-blob-type", "BlockBlob");
		const response = await this.#request(new URL(upload_url), {
			method: "PUT",
			headers,
			body: data as Uint8Array<ArrayBuffer>,
		});
		await response.body?.cancel();
		for (let i = 0; i < 30; i++) {
			const { status, download_url } = await this.postJson<{ status: string; download_url?: string }>(
				`/files/${encodeURIComponent(file_id)}/uploaded`,
				{},
			);
			if (status === "success" && download_url) return { file_id, download_url };
			if (status === "failed") break;
			await wait(1000, undefined, { signal: this.signal });
		}
		throw new Error("Codex file upload did not complete.");
	}
	async downloadAsset(url: string) {
		return read(await this.#request(new URL(url), { method: "GET" }), 128 * 1024 * 1024);
	}
}
