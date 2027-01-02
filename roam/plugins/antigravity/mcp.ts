// Pi's tools for one Antigravity turn, as an MCP server on the target machine alone, with an address and a token that end
// with the turn. After davidgasquez's Antigravity plugin (MIT), see the README.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import { type Json, record } from "./acp.ts";
import type { Target } from "./target.ts";

/** agy names our tools `mcp_pi_<tool>`. */
export const PI_SERVER = "pi";
export type PiTool = "tool_search" | "tool_call" | "tool_result";
export const isPiTool = (name: string) => TOOLS.some((tool) => name === `mcp_${PI_SERVER}_${tool.name}`);
export type McpAnswer = {
	readonly content: readonly (
		| { readonly type: "text"; readonly text: string }
		| { readonly type: "image"; readonly data: string; readonly mimeType: string }
	)[];
	readonly isError?: boolean;
};

const string = { type: "string" };
const TOOLS = [
	{
		name: "tool_search",
		description:
			"Finds tools of this Pi session: its conversation history, documents, subagents, other sessions, plugins and " +
			"more. Without a query it lists the namespaces; with keywords, a namespace or a tool's exact name it gives the " +
			"tools' input schemas.",
		inputSchema: { type: "object", properties: { query: string } },
	},
	{
		name: "tool_call",
		description:
			"Runs a tool of this Pi session by its exact name from tool_search, with arguments that fit its schema. A slow " +
			"tool answers `still running` with an id for tool_result.",
		inputSchema: {
			type: "object",
			properties: { name: string, arguments: { type: "object" } },
			required: ["name", "arguments"],
		},
	},
	{
		name: "tool_result",
		description: "Waits for a tool_call that was still running, by the id it gave, and returns its result.",
		inputSchema: { type: "object", properties: { id: string }, required: ["id"] },
	},
];

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

export type McpServer = {
	/** Its entry in ACP's `mcpServers`. */
	readonly entry: Json;
	close(): void;
};

type Reply = { status: number; body: string };
type Handler = (body: string) => Promise<Reply>;
type Call = (tool: PiTool, args: Json) => Promise<McpAnswer>;
async function handleMcp(body: string, call: Call): Promise<Reply> {
	const say = (answer: Json) => ({ status: 200, body: JSON.stringify({ jsonrpc: "2.0", ...answer }) });
	let frame: Json;
	try {
		frame = record(JSON.parse(body));
	} catch {
		return say({ id: null, error: { code: -32700, message: "Parse error" } });
	}
	const { id, method } = frame;
	const params = record(frame.params);
	if (id === undefined) return { status: 202, body: "" };
	switch (method) {
		case "initialize":
			return say({
				id,
				result: {
					protocolVersion: VERSIONS.find((each) => each === params.protocolVersion) ?? VERSIONS[0],
					capabilities: { tools: {} },
					serverInfo: { name: PI_SERVER, version: "0.1.0" },
				},
			});
		case "ping":
			return say({ id, result: {} });
		case "tools/list":
			return say({ id, result: { tools: TOOLS } });
		case "tools/call": {
			const tool = TOOLS.find(({ name }) => name === params.name);
			if (tool === undefined) return say({ id, error: { code: -32602, message: "No such tool" } });
			return say({ id, result: await call(tool.name as PiTool, record(params.arguments)) });
		}
		default:
			return say({ id, error: { code: -32601, message: "Method not found" } });
	}
}

const http = { createServer, timingSafeEqual, once };
// Shipped to Node as source, so all dependencies enter as arguments.
async function loopback({ createServer, timingSafeEqual, once }: typeof http, secret: string, handle: Handler) {
	const token = Buffer.from(`Bearer ${secret}`);
	let address = "";
	const answer = async (request: IncomingMessage, response: ServerResponse) => {
		const { headers } = request;
		if (headers.origin !== undefined || headers.host !== address || request.url !== "/mcp")
			return response.writeHead(403).end();
		const given = Buffer.from(headers.authorization ?? "");
		if (given.length !== token.length || !timingSafeEqual(given, token)) return response.writeHead(401).end();
		if (request.method !== "POST") return response.writeHead(405, { Allow: "POST" }).end();
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of request as AsyncIterable<Buffer>) {
			size += chunk.length;
			if (size > 1024 * 1024) return response.writeHead(413, { Connection: "close" }).end();
			chunks.push(chunk);
		}

		const result = await handle(Buffer.concat(chunks).toString());
		response.writeHead(result.status, { "Content-Type": "application/json" }).end(result.body);
	};
	const server = createServer((req, res) => {
		answer(req, res).catch(() => res.destroy());
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const at = server.address();
	if (!at || typeof at === "string") throw new Error("No MCP address");
	address = `127.0.0.1:${at.port}`;
	return {
		port: at.port,
		close() {
			server.close();
			server.closeAllConnections();
		},
	};
}

function lines(input: NodeJS.ReadableStream, receive: (line: string) => void) {
	let pending = "";
	input.setEncoding("utf8").on("data", (chunk: string) => {
		const frames = chunk.split("\n");
		frames[0] = pending + frames[0];
		pending = frames.pop()!;
		for (const frame of frames) receive(frame);
	});
}

function relay(listen: typeof loopback, modules: typeof http, parse: typeof lines) {
	const waiting = new Map<number, (reply: Reply) => void>();
	let next = 0;
	const send = (message: Json) => process.stdout.write(`${JSON.stringify(message)}\n`);
	process.stdin.on("end", () => process.exit(0));
	parse(process.stdin, async (line) => {
		const message = JSON.parse(line);
		if (message.type === "init") {
			const { port } = await listen(
				modules,
				message.token,
				(body) =>
					new Promise((resolve) => {
						const id = ++next;
						waiting.set(id, resolve);
						send({ type: "req", id, body });
					}),
			);
			send({ type: "ready", port });
		} else if (message.type === "res") {
			waiting.get(message.id)?.(message);
			waiting.delete(message.id);
		}
	});
}

async function remote(target: Target, token: string, handle: Handler, fail: (message: string) => void) {
	const node = await target.resolveNode();
	const script = target.path.join(target.scratchDir, `mcp-relay-${randomBytes(8).toString("hex")}.cjs`);
	await target.writeAtomic(
		script,
		`(${relay})(${loopback}, {
 createServer:require("node:http").createServer,
 timingSafeEqual:require("node:crypto").timingSafeEqual,
 once:require("node:events").once
},${lines});`,
	);
	const ready = Promise.withResolvers<number>();
	const stdout = new PassThrough();
	let closed = false;
	const lost = () => {
		if (closed) return;
		const message = `Lost the Pi tools connection on ${target.machineName}.`;
		ready.reject(new Error(message));
		fail(message);
	};
	const receive = async (line: string) => {
		const frame = JSON.parse(line);
		if (frame.type === "ready") return ready.resolve(frame.port);
		if (frame.type !== "req") throw new Error("Unexpected relay message");
		const reply = await handle(frame.body).catch(() => ({ status: 500, body: "" }));
		if (!closed) proc.write(`${JSON.stringify({ type: "res", id: frame.id, ...reply })}\n`);
	};
	lines(stdout, (line) => void receive(line).catch(lost));
	const proc = await target
		.startProcess([node, script], { onStdout: (bytes) => stdout.write(bytes) })
		.catch(async (error) => {
			await target.removeScratch(script);
			throw error;
		});
	const close = () => {
		closed = true;
		stdout.end();
		proc.close();
		void target.removeScratch(script);
	};
	void proc.exited.then(lost, lost);
	const timer = setTimeout(
		() => ready.reject(new Error(`Timed out starting Pi tools on ${target.machineName}.`)),
		15000,
	);
	try {
		proc.write(`${JSON.stringify({ type: "init", token })}\n`);
		return { port: await ready.promise, close };
	} catch (error) {
		close();
		throw error;
	} finally {
		clearTimeout(timer);
	}
}

export async function listenMcp(target: Target, call: Call, fail: (message: string) => void): Promise<McpServer> {
	const token = randomBytes(32).toString("base64url");
	const handle = (body: string) => handleMcp(body, call);
	const { port, close } = await (target.isLocal ? loopback(http, token, handle) : remote(target, token, handle, fail));
	return {
		entry: {
			type: "http",
			name: PI_SERVER,
			url: `http://127.0.0.1:${port}/mcp`,
			headers: [{ name: "Authorization", value: `Bearer ${token}` }],
		},
		close,
	};
}
