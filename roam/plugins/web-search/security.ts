// The guard of everything `web_fetch` requests: no local, private or tailnet address unless its host is allowed. A
// name is resolved once and its connection goes to the addresses checked here, so it cannot answer differently in
// between (DNS rebinding).
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, isIPv4, isIPv6, type LookupFunction } from "node:net";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createUnzip, createZstdDecompress } from "node:zlib";

export type LookupFn = (hostname: string) => Promise<readonly { readonly address: string }[]>;

export const MAX_FETCH_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 8;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const PRIVATE_SUFFIXES = ["localhost", "local", "internal", "ts.net"];

const resolveAll: LookupFn = (hostname) => lookup(hostname, { all: true });

/** A URL's `hostname` as it is compared: lower case, no brackets around IPv6, no trailing dot. */
function bareHost(hostname: string): string {
	return hostname
		.trim()
		.toLowerCase()
		.replace(/^\[|\]$/g, "")
		.replace(/\.$/, "");
}

export function isHostAllowed(hostname: string, allowedHosts: readonly string[]): boolean {
	const host = bareHost(hostname);
	return allowedHosts.some((entry) => {
		const allowed = bareHost(entry).replace(/^\*(?=\.)/, "");
		if (!allowed.startsWith(".")) return allowed !== "" && host === allowed;
		return host === allowed.slice(1) || host.endsWith(allowed);
	});
}

function isPrivateIpv4(a: number, b: number): boolean {
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		a >= 224 ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168)
	);
}

/** The eight 16-bit groups of a valid IPv6 address. */
function ipv6Groups(ip: string): number[] {
	const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
	const hex = dotted
		? `${dotted[1]}${((+dotted[2]! << 8) | +dotted[3]!).toString(16)}:${((+dotted[4]! << 8) | +dotted[5]!).toString(16)}`
		: ip;
	const [head, tail] = hex.split("::");
	const parse = (part: string | undefined) => (part ? part.split(":").map((group) => Number.parseInt(group, 16)) : []);
	const left = parse(head);
	const right = parse(tail);
	return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
}

/** Whether an address is not a public one. What is no IP address at all counts as private. */
export function isPrivateOrReservedIp(ip: string): boolean {
	const address = bareHost(ip).replace(/%.*$/, "");
	if (isIPv4(address)) {
		const [a, b] = address.split(".").map(Number);
		return isPrivateIpv4(a!, b!);
	}
	if (!isIPv6(address)) return true;
	const groups = ipv6Groups(address);
	const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [number, number, number, number, number, number, number, number];
	const embedded = (high: number) => isPrivateIpv4(high >> 8, high & 0xff);
	const zeroTo = (end: number) => groups.slice(0, end).every((group) => group === 0);
	if (zeroTo(7) && g7 <= 1) return true;
	// IPv4-mapped, IPv4-compatible, translated, NAT64 and 6to4 addresses lead to the IPv4 address inside them.
	if (zeroTo(5) && (g5 === 0xffff || g5 === 0)) return embedded(g6);
	if (zeroTo(4) && g4 === 0xffff && g5 === 0) return embedded(g6);
	if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return embedded(g6);
	if (g0 === 0x2002) return embedded(g1);
	return (g0 & 0xff80) === 0xfe80 || (g0 & 0xfe00) === 0xfc00 || (g0 & 0xff00) === 0xff00;
}

/** A URL that may be requested, and the addresses its connection must go to. */
export type SafeUrl = { readonly url: URL; readonly addresses: readonly string[] };

export async function assertSafeUrl(
	rawUrl: string,
	allowedHosts: readonly string[],
	lookupFn: LookupFn = resolveAll,
): Promise<SafeUrl> {
	const url = URL.parse(rawUrl);
	if (!url) throw new Error(`Invalid URL: ${rawUrl}`);
	if (url.protocol !== "http:" && url.protocol !== "https:")
		throw new Error(`Only http and https URLs can be fetched, not ${url.protocol}`);
	if (url.username || url.password) throw new Error("URLs with a user name or password are not allowed");
	const host = bareHost(url.hostname);
	const allowed = isHostAllowed(host, allowedHosts);

	const refuse = (why: string) =>
		new Error(
			`Blocked ${host}: ${why}. Web search's "Allowed private hosts" setting can allow it, if the person wants that.`,
		);
	if (!allowed && PRIVATE_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`)))
		throw refuse("it is a local or tailnet name");
	if (isIP(host)) {
		if (!allowed && isPrivateOrReservedIp(host)) throw refuse("it is a private or reserved address");
		return { url, addresses: [host] };
	}
	let found: Awaited<ReturnType<LookupFn>>;
	try {
		found = await lookupFn(host);
	} catch (error) {
		throw new Error(`Could not resolve ${host}`, { cause: error });
	}
	if (found.length === 0) throw new Error(`Could not resolve ${host}`);
	const addresses = found.map(({ address }) => address);
	if (!allowed && addresses.some(isPrivateOrReservedIp)) throw refuse("it resolves to a private or reserved address");
	return { url, addresses };
}

export const tooLarge = (what: string, maxBytes = MAX_FETCH_BYTES) =>
	new Error(`${what} is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`);

/** One GET that connects to `addresses` only, under the URL's own name for `Host` and TLS. */
function get(
	{ url, addresses }: SafeUrl,
	headers: Record<string, string> | undefined,
	signal: AbortSignal,
): Promise<IncomingMessage> {
	const pinned: LookupFunction = (_hostname, options, callback) => {
		const found = addresses.map((address) => ({ address, family: isIP(address) }));
		if (options.all) callback(null, found);
		else callback(null, found[0]!.address, found[0]!.family);
	};
	return new Promise((resolve, reject) => {
		const send = url.protocol === "https:" ? httpsRequest : httpRequest;
		const request = send(url, {
			// A pooled connection may have been made to an address nothing checked.
			agent: false,
			lookup: pinned,
			headers: { "accept-encoding": "gzip, deflate, br", ...headers },
			signal,
		});
		request.on("response", resolve).on("error", reject).end();
	});
}

/** The response's body as the server meant it: the size cap counts it decompressed. */
function decoded(response: IncomingMessage): Readable {
	const encoding = response.headers["content-encoding"]?.trim().toLowerCase();
	const decoder =
		encoding === "gzip" || encoding === "x-gzip" || encoding === "deflate"
			? createUnzip()
			: encoding === "br"
				? createBrotliDecompress()
				: encoding === "zstd"
					? createZstdDecompress()
					: undefined;
	if (decoder === undefined) return response;
	// A failure of either stream reaches the reader as the decoder's.
	pipeline(response, decoder, () => {});
	return decoder;
}

async function readCapped(response: IncomingMessage, maxBytes: number): Promise<Uint8Array> {
	if (Number(response.headers["content-length"]) > maxBytes) {
		response.destroy();
		throw tooLarge("The response", maxBytes);
	}
	const chunks: Buffer[] = [];
	let size = 0;
	// Leaving the loop by a throw destroys the stream.
	for await (const chunk of decoded(response) as AsyncIterable<Buffer>) {
		size += chunk.byteLength;
		if (size > maxBytes) throw tooLarge("The response", maxBytes);
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

export async function safeFetch(
	rawUrl: string,
	opts: {
		readonly allowedHosts: readonly string[];
		readonly timeoutMs: number;
		readonly maxBytes?: number;
		readonly headers?: Record<string, string>;
		readonly signal?: AbortSignal | undefined;
		readonly maxRedirects?: number;
		readonly lookupFn?: LookupFn | undefined;
	},
): Promise<{ finalUrl: string; status: number; contentType: string; bytes: Uint8Array }> {
	const { allowedHosts, timeoutMs, maxBytes = MAX_FETCH_BYTES, maxRedirects = MAX_REDIRECTS } = opts;
	const timeout = AbortSignal.timeout(timeoutMs);
	const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
	let next = rawUrl;
	try {
		for (let hop = 0; ; hop++) {
			const safe = await assertSafeUrl(next, allowedHosts, opts.lookupFn);
			signal.throwIfAborted();
			const response = await get(safe, opts.headers, signal);
			const status = response.statusCode!;
			const { location } = response.headers;
			if (REDIRECT_STATUSES.has(status) && location !== undefined) {
				response.destroy();
				if (hop >= maxRedirects) throw new Error(`More than ${maxRedirects} redirects`);
				const target = new URL(location, safe.url);
				target.hash ||= safe.url.hash;
				next = target.href;
				continue;
			}
			return {
				finalUrl: safe.url.href,
				status,
				contentType: response.headers["content-type"] ?? "",
				bytes: await readCapped(response, maxBytes),
			};
		}
	} catch (error) {
		opts.signal?.throwIfAborted();
		if (timeout.aborted) throw new Error(`No answer within ${timeoutMs} ms`, { cause: error });
		// A failed connection; several addresses fail as one error without a message of its own.
		const failed = error instanceof AggregateError ? error.errors[0] : error;
		if (typeof (failed as NodeJS.ErrnoException).syscall === "string")
			throw new Error(`Could not connect: ${(failed as Error).message}`, { cause: error });
		throw error;
	}
}
