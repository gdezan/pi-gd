// Pi's tools for one Antigravity turn, as an MCP server on this computer alone, with an address and a token that end
// with the turn. After davidgasquez's Antigravity plugin (MIT), see the README.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { type Json, record } from "./acp.ts";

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

const BODY_MAX = 1024 * 1024;
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

export type McpServer = {
	/** Its entry in ACP's `mcpServers`. */
	readonly entry: Json;
	close(): void;
};

export async function listenMcp(call: (tool: PiTool, args: Json) => Promise<McpAnswer>): Promise<McpServer> {
	const token = Buffer.from(`Bearer ${randomBytes(32).toString("base64url")}`);
	let address = "";
	const answer = async (request: IncomingMessage, response: ServerResponse) => {
		const { headers } = request;
		if (headers.origin !== undefined || headers.host !== address) return response.writeHead(403).end();
		const given = Buffer.from(headers.authorization ?? "");
		if (given.length !== token.length || !timingSafeEqual(given, token)) return response.writeHead(401).end();
		if (request.method !== "POST") return response.writeHead(405, { Allow: "POST" }).end();
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of request as AsyncIterable<Buffer>) {
			size += chunk.length;
			if (size > BODY_MAX) return response.writeHead(413, { Connection: "close" }).end();
			chunks.push(chunk);
		}
		const say = (body: Json) =>
			response
				.writeHead(200, { "Content-Type": "application/json" })
				.end(JSON.stringify({ jsonrpc: "2.0", ...body }));
		let frame: Json;
		try {
			frame = record(JSON.parse(Buffer.concat(chunks).toString()));
		} catch {
			return say({ id: null, error: { code: -32700, message: "Parse error" } });
		}
		const { id, method } = frame;
		const params = record(frame.params);
		if (id === undefined) return response.writeHead(202).end();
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
	};
	const server = createServer((request, response) => {
		answer(request, response).catch(() => response.destroy());
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const at = server.address();
	if (at === null || typeof at === "string") throw new Error("antigravity: the MCP server has no address");
	address = `127.0.0.1:${at.port}`;
	return {
		entry: {
			type: "http",
			name: PI_SERVER,
			url: `http://${address}/mcp`,
			headers: [{ name: "Authorization", value: token.toString() }],
		},
		close: () => {
			server.close();
			server.closeAllConnections();
		},
	};
}
