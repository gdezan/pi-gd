// Web search's tools on a real session's agent, and `web_search`'s own work with the providers' answers stubbed: what
// each provider's stream holds is read the way the real ones send it.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type AssistantMessage,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type Model,
} from "@earendil-works/pi-roam/v1/worker";
import { DEFAULT_SETTINGS, WebSearchToolsKind } from "../contract.ts";
import type { SearchSource } from "../providers.ts";
import { executeWebSearch, SearchCache, type WebSearchParams } from "../search.ts";

const PLUGIN = join(import.meta.dirname, "..");
/** An OpenAI login with one model that has no web search, and an endpoint without it. */
const MODELS_FILE = JSON.stringify({
	providers: {
		openai: { apiKey: "sk-test", models: [{ id: "legacy-chat", api: "openai-completions" }] },
		ollama: {
			baseUrl: "http://127.0.0.1:9/v1",
			api: "openai-completions",
			apiKey: "none",
			models: [{ id: "local-coder" }],
		},
	},
});

describe("a session's agent", () => {
	const PAGE = `<html><head><title>Station log</title></head><body><main><h1>Station log</h1>
${Array.from({ length: 60 }, (_, index) => `<p>Entry ${index}: the sensor-${100 + index} reading arrived.</p>`).join("")}
</main></body></html>`;
	let web: Server;
	let url: string;
	let t: TestServer;
	let h: TestHarness;
	before(async () => {
		web = createServer((_request, response) => {
			response.writeHead(200, { "content-type": "text/html" });
			response.end(PAGE);
		});
		await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
		url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/log`;
	});
	after(() => {
		web.closeAllConnections();
		web.close();
	});
	beforeEach(async () => {
		t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
		h = await testHarness(
			t,
			{
				plugins: [PLUGIN, builtInPlugin("providers"), builtInPlugin("mentions"), builtInPlugin("tools")],
				settings: "agent thing",
			},
			context,
		);
	});
	afterEach(async () => {
		try {
			await h?.close(context);
		} finally {
			await t?.close(context);
		}
	});

	const says = (text: string) => fauxAssistantMessage([fauxText(text)]);
	/** The text of the result of the agent calling `tool`. */
	async function call(tool: string, args: Record<string, unknown>) {
		h.respond([fauxAssistantMessage([fauxToolCall(tool, args as never)], { stopReason: "toolUse" }), says("Done.")]);
		assert.equal((await h.ask("Go on.", context)).status, "done");
		return h.results().at(-1)!;
	}
	async function script(code: string): Promise<Record<string, unknown>> {
		const { text } = await call("codemode", { code });
		assert.match(text, /^Script completed/);
		return JSON.parse(text.slice(text.indexOf("Output:") + 7)) as Record<string, unknown>;
	}
	const MINE = "const mine = tools.gdezan.web_search.settings;";

	/** A person makes the session's agent Admin of `workspace`. */
	async function makeAdmin(workspace: WorkspaceId) {
		const person = await owner(t, context);
		await (await t.client(person, context)).root(async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
			await share.setRole({ party: { kind: "agent", session: h.session }, role: "admin" }, ctx);
		}, context);
	}
	/** Pi, and the switches seeded in it. */
	const seededSwitches = () =>
		t.host.root(async (ctx) => {
			const pi = await (await ctx.get(Things, {})).pi({}, ctx);
			const list = await ctx.get(ThingsList, { workspace: pi, kind: WebSearchToolsKind.name, from: "" });
			const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("the switches", ctx))).rows;
			return { pi, thing: idOf(WebSearchToolsKind, row!)! };
		}, context);

	it("reads and changes the settings, and reads a page whose host it allowed", async () => {
		const blocked = await call("web_fetch", { url });
		assert.equal(blocked.isError, true);
		assert.match(blocked.text, /Blocked 127\.0\.0\.1/);

		// The session's agent may not open private hosts by itself: that takes an Admin's role.
		const refused = await script(`${MINE}
			return await mine.configure({ allowedHosts: ["127.0.0.1"] })
				.then(() => ({ set: true }), (error) => ({ error: String(error) }));`);
		assert.match(String(refused.error), /may not edit/);
		assert.match((await call("web_fetch", { url })).text, /Blocked 127\.0\.0\.1/);
		await makeAdmin((await seededSwitches()).pi);

		const changed = await script(`${MINE}
			const before = await mine.config({});
			const after = await mine.configure({ allowedHosts: ["127.0.0.1"], maxResults: 5 });
			const invalid = await mine.configure({ maxResults: 999 }).then(() => "set", () => "refused");
			const empty = await mine.configure({}).then(() => "set", String);
			return { before, after, invalid, empty, read: (await mine.config({})).settings };`);
		const after = { ...DEFAULT_SETTINGS, allowedHosts: ["127.0.0.1"], maxResults: 5 };
		assert.deepEqual(changed.before, {
			settings: DEFAULT_SETTINGS,
			searchModels: [],
			cache: { searchEntries: 0, fetchEntries: 0 },
		});
		assert.deepEqual([changed.after, changed.read, changed.invalid], [after, after, "refused"]);
		assert.match(String(changed.empty), /at least one field/);

		const first = await call("web_fetch", { url, limit: 500 });
		assert.equal(first.isError, false, first.text);
		assert.match(first.text, /^# Station log\nURL: .*\nSource: html/);
		const next = Number(/call again with offset=(\d+)/.exec(first.text)![1]);
		assert.match((await call("web_fetch", { url, offset: next, limit: 500 })).text, /sensor-11\d/);
		assert.match((await call("web_fetch", { url, find: "SENSOR-15" })).text, /10 matches/);
		// A script gets the page too.
		const scripted =
			await script(`const page = await tools.web_fetch({ url: ${JSON.stringify(url)}, find: "Entry 7:" });
			return { matchCount: page.matchCount, cached: page.cached };`);
		assert.deepEqual(scripted, { matchCount: 1, cached: true });

		const cleared = await script(`${MINE}
			const cleared = await mine.clear_cache({});
			return { cleared, after: (await mine.config({})).cache };`);
		assert.deepEqual(cleared, {
			cleared: { clearedSearch: 0, clearedFetch: 1 },
			after: { searchEntries: 0, fetchEntries: 0 },
		});
		assert.deepEqual(h.errors, []);
	});

	it("offers as search models only those that can search", async () => {
		await writeFile(join(t.dataDir, "models.json"), MODELS_FILE);
		let offered: string[] = [];
		for (let tries = 0; tries < 20 && offered.length === 0; tries++) {
			const { searchModels } = await script(`${MINE} return await mine.config({});`);
			offered = (searchModels as { model: string }[]).map(({ model }) => model);
		}
		assert.ok(offered.includes("gpt-6-luna"), offered.join());
		assert.ok(!offered.includes("legacy-chat"), "a model of an API without web search");
		assert.ok(!offered.includes("local-coder"), "a provider without web search");
	});

	it("overrides the switches in its own session and leaves Pi's as they are", async () => {
		const { thing } = await seededSwitches();
		const make = () =>
			script(`return await tools.gdezan.web_search.tools.make({ workspace: "${h.session}", disabled: ["web_fetch"] })
				.catch((error) => ({ refused: String(error) }));`);
		assert.match(String((await make()).refused), /Admin|may not/);
		await makeAdmin(h.session);

		const made = await make();
		assert.equal(made.applies, "in-effect", JSON.stringify(made));
		const read = await script(`const read = (thing) => tools.gdezan.web_search.tools.config({ thing });
			return { mine: await read(${JSON.stringify(made.thing)}), pi: await read("${thing}") };`);
		assert.deepEqual(read, { mine: { disabled: ["web_fetch"] }, pi: { disabled: [] } });
		// The switch's own refusal: a tool that still ran would answer that the private host is blocked, an error too.
		const off = await call("web_fetch", { url });
		assert.equal(off.isError, true);
		assert.equal(off.text, "<harness>\n[error] Tool web_fetch is not available\n</harness>");
		assert.deepEqual(h.errors, []);
	});

	it("loses a tool that is switched off and gets it back, with a role that may switch", async () => {
		const { pi, thing } = await seededSwitches();
		const flip = (tool: string, on: boolean) =>
			script(`return await tools.gdezan.web_search.tools.switch({ thing: "${thing}", tool: "${tool}", on: ${on} })
				.catch((error) => ({ refused: String(error) }));`);

		assert.match(String((await flip("web_fetch", false)).refused), /Admin/);
		await makeAdmin(pi);

		assert.deepEqual(await flip("web_fetch", false), { disabled: ["web_fetch"] });
		assert.deepEqual(await flip("web_search", false), { disabled: ["web_search", "web_fetch"] });
		for (const tool of ["web_fetch", "web_search"]) {
			const refused = await call(tool, { url, query: "tides" });
			assert.equal(refused.isError, true, refused.text);
			assert.match(refused.text, /switched off|not available|not found|unavailable|no tool/i);
		}

		await flip("web_fetch", true);
		await flip("web_search", true);
		// The harness gives the tools again a moment after the switch.
		let back = await call("web_fetch", { url });
		for (let tries = 0; tries < 20 && /Tool .*web_fetch/.test(back.text); tries++) {
			await new Promise((resolve) => setTimeout(resolve, 100));
			back = await call("web_fetch", { url });
		}
		assert.match(back.text, /Blocked 127\.0\.0\.1/, "the tool runs again, and its guard refuses the host");
		// No model here can search, which the tool says.
		assert.match((await call("web_search", { query: "tides" })).text, /No model here can search the web/);
		assert.deepEqual(h.errors, []);
	});
});

describe("web_search with stubbed providers", () => {
	const MODELS = {
		openai: { id: "gpt-6-luna", provider: "openai", api: "openai-responses" },
		anthropic: { id: "claude-haiku-5-5", provider: "anthropic", api: "anthropic-messages" },
	} as const;
	type Stub = NonNullable<SearchSource["executeStream"]>;

	/** A search source offering both providers, whose requests `stream` answers. */
	function source(stream: Stub): SearchSource {
		const offered = Object.entries(MODELS);
		const session = {
			granted: new Set(["worker"]),
			complete: {
				watch: async () => ({ value: true, start: () => {}, stop: async () => {}, closed: new Promise(() => {}) }),
			},
			list: async () => offered.map(([provider, { id }]) => ({ provider, models: [{ model: id }] })),
			definition: async ({ provider }: { provider: keyof typeof MODELS }) => MODELS[provider],
		};
		return {
			host: { root: (run: (ctx: unknown) => unknown) => run({ get: async () => session }) },
			session: "session",
			providers: () => [],
			code: () => new Map(),
			models: () => undefined,
			executeStream: stream,
		} as unknown as SearchSource;
	}

	const message = (model: Model<never>, more: Partial<AssistantMessage> = {}): AssistantMessage => ({
		...fauxAssistantMessage([]),
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 100,
			output: 20,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 120,
			cost: { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0, total: 0.003 },
		},
		...more,
	});

	const page = (host: string) => ({ url: `https://${host}/a`, title: `${host} page`, snippet: `About ${host}.` });

	/** OpenAI's events: the search call with its pages, then the message with its citations. */
	async function openai(options: Parameters<Stub>[2], model: Model<never>, text: string, annotations: unknown[] = []) {
		const emit = (event: unknown) => options.onProviderStreamEvent!(event, model);
		await emit({
			type: "response.output_item.done",
			output_index: 0,
			item: {
				type: "web_search_call",
				results: [{ ...page("example.com"), url: "https://example.com/a?utm_source=openai&v=2" }],
				action: { sources: [page("blocked.test"), page("other.org")] },
			},
		});
		await emit({
			type: "response.output_item.done",
			output_index: 1,
			item: { type: "message", content: [{ type: "output_text", text, annotations }] },
		});
	}

	const search = (args: WebSearchParams, stream: Stub, cache = new SearchCache()) =>
		executeWebSearch(args, { source: source(stream), settings: DEFAULT_SETTINGS, cache }, context);

	it("runs queries at once, keeps only returned pages, filters domains, and caches", async () => {
		const payloads: Record<string, unknown>[] = [];
		let running = 0;
		let most = 0;
		const stream: Stub = async (model, _request, options) => {
			payloads.push((await options.onPayload!({ model: model.id }, model)) as Record<string, unknown>);
			most = Math.max(most, ++running);
			await new Promise((resolve) => setTimeout(resolve, 20));
			running--;
			const listed = [
				{
					...page("example.com"),
					url: "https://example.com/a?v=2",
					snippet: "Ranked first, with what the page says about tides.",
				},
				page("made-up.test"),
			];
			await openai(options, model as Model<never>, JSON.stringify(listed));
			return message(model as Model<never>);
		};
		const cache = new SearchCache();
		const args: WebSearchParams = { queries: ["tides", "swell"], blocked_domains: ["blocked.test"], depth: "high" };
		const first = await search(args, stream, cache);

		assert.equal(most, 2);
		assert.deepEqual(
			first.structuredOutput.results.map(({ url }) => url),
			["https://example.com/a?v=2", "https://other.org/a"],
		);
		assert.equal(first.structuredOutput.results[0]!.snippet, "Ranked first, with what the page says about tides.");
		assert.deepEqual(payloads[0]!.tools, [{ type: "web_search", search_context_size: "high" }]);
		assert.equal(first.details.provider, "openai");
		assert.equal(first.usage!.totalTokens, 240);
		assert.equal(first.details.cached, undefined);

		const again = await search(args, stream, cache);
		assert.equal(again.details.cached, true);
		assert.equal(again.usage, undefined);
		assert.equal(payloads.length, 2);
		await search({ ...args, fresh: true }, stream, cache);
		assert.equal(payloads.length, 4);
	});

	it("numbers an OpenAI answer's citations and drops tracking parameters", async () => {
		const link = "([example.com](https://example.com/a?v=2&utm_source=openai))";
		const text = `The tide turns twice a day. ${link}`;
		const stream: Stub = async (model, _request, options) => {
			await options.onPayload!({}, model);
			await openai(options, model as Model<never>, text, [
				{
					type: "url_citation",
					url: "https://example.com/a?v=2&utm_source=openai",
					start_index: text.indexOf(link),
					end_index: text.length,
				},
			]);
			return message(model as Model<never>);
		};
		const { structuredOutput } = await search({ query: "tides", mode: "answer" }, stream);
		assert.equal(
			structuredOutput.answer,
			"The tide turns twice a day. [1]\n\nSources:\n[1] example.com page - https://example.com/a?v=2",
		);
	});

	it("keeps links to filtered domains out of an answer and its sources", async () => {
		const text =
			"Tides turn twice ([example.com](https://example.com/a?v=2)) ([blocked.test](https://blocked.test/a)). " +
			"See [the tables](https://sub.blocked.test/t) and [a mirror](https://other.org/a).";
		const stream: Stub = async (model, _request, options) => {
			await openai(options, model as Model<never>, text);
			return message(model as Model<never>);
		};
		const blocked = await search({ query: "tides", mode: "answer", blocked_domains: ["blocked.test"] }, stream);
		assert.equal(
			blocked.structuredOutput.answer,
			"Tides turn twice [1]. See the tables and a mirror [2].\n\nSources:\n" +
				"[1] example.com page - https://example.com/a?v=2\n[2] other.org page - https://other.org/a",
		);
		const allowed = await search({ query: "tides", mode: "answer", allowed_domains: ["example.com"] }, stream);
		assert.equal(
			allowed.structuredOutput.answer,
			"Tides turn twice [1]. See the tables and a mirror.\n\nSources:\n[1] example.com page - https://example.com/a?v=2",
		);
		for (const { details } of [blocked, allowed])
			assert.doesNotMatch(JSON.stringify([details.answer, details.results]), /blocked\.test/);
	});

	it("filters links with titles and angle brackets too", async () => {
		const text =
			'See [the tables](https://blocked.test/a "Tables"), [charts](<https://blocked.test/b>), ' +
			'[notes](https://blocked.test/c \'Notes\'), [logs](https://blocked.test/d "The \\"old\\" logs"), ' +
			"[maps](https://blocked.test/e 'A map,\\nit\\'s old'), [a mirror](<https://other.org/a> \"Mirror\") and " +
			'[the source](https://example.com/a?v=2 "Source").';
		const stream: Stub = async (model, _request, options) => {
			await openai(options, model as Model<never>, text);
			return message(model as Model<never>);
		};
		const blocked = await search({ query: "tides", mode: "answer", blocked_domains: ["blocked.test"] }, stream);
		assert.equal(
			blocked.structuredOutput.answer,
			"See the tables, charts, notes, logs, maps, a mirror [1] and the source [2].\n\nSources:\n" +
				"[1] other.org page - https://other.org/a\n[2] example.com page - https://example.com/a?v=2",
		);
		const allowed = await search({ query: "tides", mode: "answer", allowed_domains: ["example.com"] }, stream);
		assert.equal(
			allowed.structuredOutput.answer,
			"See the tables, charts, notes, logs, maps, a mirror and the source [1].\n\nSources:\n" +
				"[1] example.com page - https://example.com/a?v=2",
		);
	});

	/** An OpenAI search call that did not finish, and text the model wrote all the same. */
	async function unsearched(options: Parameters<Stub>[2], model: Model<never>, status: string) {
		const emit = (event: unknown) => options.onProviderStreamEvent!(event, model);
		await emit({
			type: "response.output_item.done",
			output_index: 0,
			item: { type: "web_search_call", status, action: { sources: [page("never.test")] } },
		});
		await emit({
			type: "response.output_item.done",
			output_index: 1,
			item: { type: "message", content: [{ type: "output_text", text: "Invented.", annotations: [] }] },
		});
	}

	it("fails over when OpenAI's search call failed, counting what the failed try cost", async () => {
		for (const status of ["failed", "incomplete"]) {
			const payloads: Record<string, unknown>[] = [];
			const claude = anthropic("Twice a day.", payloads);
			const stream: Stub = async (model, request, options) => {
				if (model.provider !== "openai") return claude(model, request, options);
				await unsearched(options, model as Model<never>, status);
				return message(model as Model<never>);
			};
			const cache = new SearchCache();
			const answered = await search({ query: "tides", mode: "answer" }, stream, cache);
			assert.equal(answered.details.provider, "anthropic", status);
			assert.match(answered.details.failover!, new RegExp(`a search call ended ${status}`));
			assert.doesNotMatch(JSON.stringify(answered.structuredOutput), /Invented|never\.test/);
			// OpenAI's failed try, and both requests of Claude's paused turn.
			assert.equal(answered.usage!.totalTokens, 360);
			assert.equal(answered.details.usage!.totalTokens, 360);
			assert.equal((await search({ query: "tides", mode: "answer" }, stream, cache)).usage, undefined);
		}
	});

	it("fails over when one of OpenAI's search calls failed although another completed", async () => {
		for (const status of ["failed", "incomplete"]) {
			const claude = anthropic("Twice a day.");
			const stream: Stub = async (model, request, options) => {
				if (model.provider !== "openai") return claude(model, request, options);
				await openai(options, model as Model<never>, "Half searched.");
				await unsearched(options, model as Model<never>, status);
				return message(model as Model<never>);
			};
			const { structuredOutput, details } = await search({ query: "tides", mode: "answer" }, stream);
			assert.equal(details.provider, "anthropic", status);
			assert.match(details.failover!, new RegExp(`a search call ended ${status}`));
			assert.doesNotMatch(JSON.stringify(structuredOutput), /Half searched|Invented/);
		}
	});

	it("keeps a listed page only with a provider's result or citation behind it, at the provider's address", async () => {
		/** A search that returned `sources`, and a list the model wrote with an address of its own. */
		const listing =
			(sources: unknown[], annotations: unknown[]): Stub =>
			async (model, _request, options) => {
				const emit = (event: unknown) => options.onProviderStreamEvent!(event, model);
				await emit({
					type: "response.output_item.done",
					output_index: 0,
					item: { type: "web_search_call", status: "completed", action: { sources } },
				});
				const listed = [{ ...page("cited.test"), url: "http://cited.test/a" }, page("made-up.test")];
				await emit({
					type: "response.output_item.done",
					output_index: 1,
					item: {
						type: "message",
						content: [{ type: "output_text", text: JSON.stringify(listed), annotations }],
					},
				});
				return message(model as Model<never>);
			};
		const none = await search({ query: "tides" }, listing([], []));
		assert.deepEqual(none.structuredOutput.results, []);
		assert.equal(none.output[0]!.text, "No results.");

		const theirs = "https://www.cited.test/a/";
		for (const stream of [
			listing([{ url: theirs }], []),
			listing([], [{ type: "url_citation", url: theirs, title: "cited.test page" }]),
		]) {
			const { structuredOutput } = await search({ query: "tides" }, stream);
			assert.deepEqual(structuredOutput.results, [{ ...page("cited.test"), url: theirs, domain: "cited.test" }]);
		}
	});

	it("strips OpenAI's markup from snippets, reads the date in them, and drops `trk`", async () => {
		const results = [
			{
				url: "https://nodejs.org/en/blog/release/v26.0.0?trk=article-ssr",
				title: "Node.js 26",
				snippet:
					"\uE200citeturn629426search9\uE201 [wordlim: 200] Published: May 6, 2025; Crawled: yesterday; Node.js 26 enables Temporal.",
			},
			{
				url: "https://example.com/own-date",
				title: "Own date",
				date: "2025-04-01",
				snippet: "\uE200cite\uE202turn1view0\uE201Published: May 6, 2025; Cite your sources\uE203.",
			},
		];
		const stream: Stub = async (model, _request, options) => {
			await options.onProviderStreamEvent!(
				{ type: "response.output_item.done", output_index: 0, item: { type: "web_search_call", results } },
				model,
			);
			return message(model as Model<never>);
		};
		const { structuredOutput } = await search({ query: "node 26" }, stream);
		assert.deepEqual(structuredOutput.results, [
			{
				url: "https://nodejs.org/en/blog/release/v26.0.0",
				title: "Node.js 26",
				domain: "nodejs.org",
				snippet: "Node.js 26 enables Temporal.",
				date: "May 6, 2025",
			},
			{
				url: "https://example.com/own-date",
				title: "Own date",
				domain: "example.com",
				snippet: "Cite your sources.",
				date: "2025-04-01",
			},
		]);
	});

	it("counts what a search cost that failed on every model", async () => {
		const stream: Stub = async (model, _request, options) => {
			await unsearched(options, model as Model<never>, "failed");
			return message(model as Model<never>, { stopReason: "error", errorMessage: "cut off" });
		};
		const { isError, usage } = await search({ query: "tides" }, stream);
		assert.equal(isError, true);
		assert.equal(usage!.totalTokens, 240);
	});

	/** Anthropic's events for one content block. */
	function block(options: Parameters<Stub>[2], model: Model<never>) {
		let index = 0;
		return async (content_block: Record<string, unknown>, ...deltas: unknown[]) => {
			const at = index++;
			const emit = (event: unknown) => options.onProviderStreamEvent!(event, model);
			await emit({ type: "content_block_start", index: at, content_block });
			for (const delta of deltas) await emit({ type: "content_block_delta", index: at, delta });
			await emit({ type: "content_block_stop", index: at });
		};
	}

	/** Anthropic pauses after its search, then answers from the turn it is given back. */
	function anthropic(text: string, payloads: Record<string, unknown>[] = [], sent: object = {}): Stub {
		return async (model, _request, options) => {
			payloads.push(
				structuredClone(
					(await options.onPayload!({ messages: ["asked"], ...sent }, model)) as Record<string, unknown>,
				),
			);
			const emit = block(options, model as Model<never>);
			if (payloads.length === 1) {
				await emit(
					{ type: "server_tool_use", id: "s1", name: "web_search", input: {} },
					{ type: "input_json_delta", partial_json: '{"query":"tides"}' },
				);
				await emit({
					type: "web_search_tool_result",
					tool_use_id: "s1",
					content: [{ type: "web_search_result", url: "https://example.org/tides", title: "Tides" }],
				});
				return message(model as Model<never>, { rawStopReason: "pause_turn" });
			}
			await emit(
				{ type: "text", text: "" },
				{ type: "text_delta", text },
				{ type: "citations_delta", citation: { url: "https://example.org/tides", title: "Tides" } },
			);
			return message(model as Model<never>);
		};
	}

	it("continues Anthropic's paused turn, searching and answering", async () => {
		const withOpenaiDown = (answer: Stub): Stub => {
			return async (model, request, options) =>
				model.provider === "openai"
					? message(model as Model<never>, { stopReason: "error", errorMessage: "Bearer sk-secretsecret down" })
					: answer(model, request, options);
		};
		const payloads: Record<string, unknown>[] = [];
		const answered = await search(
			{ query: "tides", mode: "answer" },
			withOpenaiDown(anthropic("Twice a day.", payloads)),
		);
		const turn = (payloads[1]!.messages as { role: string; content: { type: string; input?: unknown }[] }[])[1]!;
		assert.equal(turn.role, "assistant");
		assert.deepEqual(
			turn.content.map(({ type }) => type),
			["server_tool_use", "web_search_tool_result"],
		);
		assert.deepEqual(turn.content[0]!.input, { query: "tides" });
		// The search is forced once; a continued turn and a thinking model, which may refuse it, are left to choose.
		assert.deepEqual(
			payloads.map((payload) => payload.tool_choice),
			[{ type: "tool", name: "web_search" }, undefined],
		);
		const thinking: Record<string, unknown>[] = [];
		await search(
			{ query: "waves" },
			withOpenaiDown(anthropic("Waves.", thinking, { thinking: { type: "adaptive" } })),
		);
		assert.equal(thinking[0]!.tool_choice, undefined);
		assert.equal(
			answered.structuredOutput.answer,
			"Twice a day.[1]\n\nSources:\n[1] Tides - https://example.org/tides",
		);
		assert.equal(answered.details.provider, "anthropic");
		assert.match(answered.details.failover!, /gpt-6-luna error/);
		assert.doesNotMatch(answered.details.failover!, /secretsecret/);

		const listed = await search(
			{ query: "tides", mode: "search" },
			withOpenaiDown(anthropic('[{"url":"https://example.org/tides","title":"Tides","snippet":"Twice."}]')),
		);
		assert.deepEqual(listed.structuredOutput.results, [
			{ url: "https://example.org/tides", title: "Tides", domain: "example.org", snippet: "Twice." },
		]);
	});

	it("reports the queries that fail on every model", async () => {
		const stream: Stub = async (model) =>
			message(model as Model<never>, { stopReason: "error", errorMessage: "overloaded" });
		const { isError, details } = await search({ query: "tides" }, stream);
		assert.equal(isError, true);
		assert.match(details.error!, /Search failed for "tides": .*gpt-6-luna.*claude-haiku-5-5/);
	});
});
