// web_fetch against a real local HTTP server: the guard of private addresses, extraction, the size cap, paging,
// `find`, the cache, and PDFs through poppler.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, it } from "node:test";
import { gzipSync } from "node:zlib";
import { DEFAULT_SETTINGS } from "../contract.ts";
import { executeWebFetch, FetchCache, type WebFetchOutput, type WebFetchParams } from "../fetch.ts";

const PARAGRAPH = "The station records the tide every minute and keeps the readings until it can send them. ";
const PAGE = `<!doctype html><html><head><title>Tide notes</title><style>.x{color:red}</style></head><body>
<nav><a href="/elsewhere">Navigation link</a></nav>
<main>
<h1>Tide notes</h1>
<h2>Readings</h2>
<p>${PARAGRAPH.repeat(8)}See the <a href="/protocol">protocol</a>.</p>
<pre><code class="language-ts">const interval = 60_000;</code></pre>
<table><tr><th>Station</th><th>Depth</th></tr><tr><td>Atlas</td><td>4 m</td></tr></table>
<p>${Array.from({ length: 40 }, (_, index) => `Line ${index} of the log, sensor-${100 + index}.`).join("</p><p>")}</p>
</main>
<script>window.secret = "scripted";</script>
<footer>Footer words</footer>
</body></html>`;

/** A blog's page as many are built: blocks without <main>, <article> or a telling class on the noise. */
const UNMARKED = `<html><head><title>Mooring lines</title></head><body>
<div class="topbar"><a href="/">Home</a> <a href="/archive">Archive</a> <a href="/about">About the author</a></div>
<div class="wrapper">
<div class="side-column"><h4>Recent posts</h4>${Array.from({ length: 30 }, (_, index) => `<div><a href="/p${index}">Another post about knots, number ${index}, with a long title</a></div>`).join("")}</div>
<div class="entry"><h1>Mooring lines</h1>
<div><p>A mooring line stretches under load, and nylon stretches the most, which spares the cleats.</p>
<p>Polyester holds its length, so it keeps a boat still beside a pontoon, even in a swell.</p></div>
<div><p>Chafe guards belong wherever the line meets an edge, and they need a look after every storm.</p>
<p>Replace a line whose core shows, however sound the rest of it feels in the hand.</p></div>
</div>
</div>
<div class="legal">${"<a href='/terms'>Terms, privacy and the rest of the small print</a> ".repeat(12)}</div>
</body></html>`;

/** A one-page PDF that says `text`, with a correct cross-reference table. */
function pdf(text: string): Buffer {
	const content = `BT /F1 18 Tf 40 700 Td (${text}) Tj ET`;
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	let body = "%PDF-1.4\n";
	const offsets = objects.map((object, index) => {
		const at = body.length;
		body += `${index + 1} 0 obj\n${object}\nendobj\n`;
		return at;
	});
	const xref = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	body += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
	body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
}

let server: Server;
let origin: string;
let requests = 0;
before(async () => {
	server = createServer((request, response) => {
		requests++;
		const send = (type: string, body: string | Buffer) => {
			response.writeHead(200, { "content-type": type });
			response.end(body);
		};
		if (request.url === "/page") send("text/html; charset=utf-8", PAGE);
		else if (request.url === "/unmarked") send("text/html", UNMARKED);
		else if (request.url === "/host") send("text/plain", `Host: ${request.headers.host}`);
		else if (request.url === "/padded")
			// Little to read, much to load.
			send(
				"text/html",
				`<html><body><p>Small visible text.</p><!--${"a".repeat(10.5 * 1024 * 1024)}--></body></html>`,
			);
		else if (request.url === "/bomb") {
			response.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
			response.end(gzipSync(Buffer.alloc(11 * 1024 * 1024, "a")));
		} else if (request.url === "/notes.pdf") send("application/pdf", pdf("Tide readings from the PDF"));
		else if (request.url === "/redirect") {
			const { port } = server.address() as AddressInfo;
			response.writeHead(302, { location: `http://127.0.0.1:${port}/page` });
			response.end();
		} else if (request.url === "/huge") {
			// No content-length: only counting what arrives stops it.
			response.writeHead(200, { "content-type": "text/plain" });
			const chunk = Buffer.alloc(1024 * 1024, "a");
			for (let sent = 0; sent < 11; sent++) response.write(chunk);
			response.end();
		} else {
			response.writeHead(404);
			response.end();
		}
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
	server.closeAllConnections();
	server.close();
});

const settings = { ...DEFAULT_SETTINGS, allowedHosts: ["127.0.0.1"], browserFallback: false };
const fetchPage = (args: WebFetchParams, cache = new FetchCache(), with_ = settings) =>
	executeWebFetch(args, { settings: with_, cache });

it("blocks private addresses, also behind a redirect, unless the host is allowed", async () => {
	const { port } = server.address() as AddressInfo;
	const none = { ...settings, allowedHosts: [] };
	requests = 0;
	for (const url of [`${origin}/page`, `http://localhost:${port}/page`, "http://[::1]/", "http://10.0.0.8/"]) {
		const refused = await fetchPage({ url }, new FetchCache(), none);
		assert.equal(refused.isError, true, url);
		assert.match(refused.output, /Blocked/, url);
	}
	assert.equal(requests, 0, "nothing was requested");

	const redirected = await fetchPage({ url: `http://localhost:${port}/redirect` }, new FetchCache(), {
		...settings,
		allowedHosts: ["localhost"],
	});
	assert.match(redirected.output, /Blocked 127\.0\.0\.1/);
	assert.equal(requests, 1, "the redirect's target was never requested");

	assert.equal((await fetchPage({ url: `${origin}/page` })).isError, false);
});

it("reads a page's main content as Markdown", async () => {
	const { structuredOutput } = await fetchPage({ url: `${origin}/page` });
	const { content, title, source } = structuredOutput;
	assert.deepEqual([title, source], ["Tide notes", "html"]);
	assert.match(content, /^# Tide notes$/m);
	assert.match(content, /^## Readings$/m);
	assert.ok(content.includes(`[protocol](${origin}/protocol)`));
	assert.ok(content.includes("```ts\nconst interval = 60_000;\n```"));
	assert.ok(content.includes("| Station | Depth |\n| --- | --- |\n| Atlas | 4 m |"));
	assert.doesNotMatch(content, /Navigation link|Footer words|scripted|color:red/);
});

it("connects to the address it checked, under the URL's own name", async () => {
	const { port } = server.address() as AddressInfo;
	// No DNS knows the name: only the checked address can reach it.
	const result = await executeWebFetch(
		{ url: `http://station.invalid:${port}/host` },
		{
			settings: { ...settings, allowedHosts: ["station.invalid"] },
			cache: new FetchCache(),
			lookupFn: async () => [{ address: "127.0.0.1", family: 4 }],
		},
	);
	assert.equal(result.structuredOutput.content, `Host: station.invalid:${port}`, result.output);
});

it("chooses the article of a page with no <main> or <article>", async () => {
	const { structuredOutput } = await fetchPage({ url: `${origin}/unmarked` });
	const { content } = structuredOutput;
	assert.match(content, /^# Mooring lines$/m);
	assert.match(content, /nylon stretches the most/);
	assert.match(content, /Replace a line whose core shows/);
	assert.doesNotMatch(content, /Recent posts|Another post|Archive|small print/);
});

it("refuses a body over 10 MB, also one that only unpacks to that", async () => {
	for (const path of ["huge", "bomb"]) {
		const { isError, output } = await fetchPage({ url: `${origin}/${path}` });
		assert.equal(isError, true, path);
		assert.match(output, /larger than 10 MB/, path);
	}
});

it("refuses a browser's page over 10 MB", async () => {
	const bin = await mkdtemp(join(tmpdir(), "web-search-browser-"));
	const path = process.env.PATH;
	try {
		await writeFile(
			join(bin, "agent-browser"),
			`#!/bin/sh\ncase "$*" in *" read") head -c 11000000 /dev/zero | tr '\\0' a ;; *) echo '{"data":{}}' ;; esac\n`,
			{ mode: 0o755 },
		);
		process.env.PATH = `${bin}${delimiter}${path}`;
		const { isError, output } = await fetchPage({ url: `${origin}/page`, render: "browser" });
		assert.equal(isError, true, output.slice(0, 200));
		assert.match(output, /The page in the browser is larger than 10 MB/);
	} finally {
		process.env.PATH = path;
		await rm(bin, { recursive: true, force: true });
	}
});

const NO_BROWSER = spawnSync("agent-browser", ["--version"]).error ? "needs agent-browser" : false;

it("refuses a page over 10 MB that Chrome loaded, however little of it reads", { skip: NO_BROWSER }, async () => {
	const { isError, output } = await fetchPage({ url: `${origin}/padded`, render: "browser" });
	assert.equal(isError, true, output.slice(0, 200));
	assert.match(output, /: The page in the browser is larger than 10 MB$/);
});

it("checks a cached page's final address against the allowed hosts as they are now", async () => {
	const { port } = server.address() as AddressInfo;
	const cache = new FetchCache();
	const url = `http://localhost:${port}/redirect`;
	const both = { ...settings, allowedHosts: ["localhost", "127.0.0.1"] };
	assert.equal((await fetchPage({ url }, cache, both)).isError, false);
	assert.equal((await fetchPage({ url }, cache, both)).structuredOutput.cached, true);
	const revoked = await fetchPage({ url }, cache, { ...settings, allowedHosts: ["localhost"] });
	assert.equal(revoked.isError, true, revoked.output);
	assert.match(revoked.output, /Blocked 127\.0\.0\.1/);
});

it("pages through a cached page and finds text in it", async () => {
	const cache = new FetchCache();
	const url = `${origin}/page`;
	requests = 0;
	const first = (await fetchPage({ url, limit: 500 }, cache)).structuredOutput;
	assert.equal(first.truncated, true);
	assert.equal(first.cached, false);
	// The page ends at a line's end, short of the limit: `nextOffset` says where.
	assert.equal(first.nextOffset, first.content.length);
	let read = first.content;
	for (let at: number | undefined = first.nextOffset; at !== undefined; ) {
		const next: WebFetchOutput = (await fetchPage({ url, offset: at, limit: 500 }, cache)).structuredOutput;
		assert.equal(next.cached, true);
		read += next.content;
		assert.equal(next.nextOffset, next.truncated ? read.length : undefined);
		at = next.nextOffset;
	}
	assert.equal(read.length, first.totalChars);
	assert.ok(read.endsWith("Line 39 of the log, sensor-139."));
	assert.equal(requests, 1, "one request for every page of it");

	const literal = await fetchPage({ url, find: "LINE 17 OF" }, cache);
	assert.equal(literal.structuredOutput.matchCount, 1);
	assert.match(literal.structuredOutput.content, /sensor-117/);
	// Text, never a pattern: what would be one matches only itself.
	assert.equal((await fetchPage({ url, find: "sensor-117." }, cache)).structuredOutput.matchCount, 1);
	assert.equal((await fetchPage({ url, find: "/sensor-13\\d/" }, cache)).structuredOutput.matchCount, 0);
	assert.equal((await fetchPage({ url, find: "(a+)+$" }, cache)).structuredOutput.matchCount, 0);

	assert.equal((await fetchPage({ url, fresh: true }, cache)).structuredOutput.cached, false);
	assert.equal(requests, 2);
});

it("reads a PDF with pdftotext", async () => {
	const { structuredOutput, output } = await fetchPage({ url: `${origin}/notes.pdf` });
	assert.equal(structuredOutput.source, "pdf", output);
	assert.equal(structuredOutput.content, "Tide readings from the PDF");
});
