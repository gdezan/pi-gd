// The pictures and videos a thread shows its work with: copied from its machine into the server's own store when it
// reports, and served from there to whoever may read the board. Nobody is ever given a path of that machine.
import {
	and,
	arr,
	BACKGROUND_CONTEXT,
	Caller,
	type Ctx,
	checkValue,
	contribute,
	eq,
	type FacetHost,
	forbidden,
	int,
	invalid,
	isChordError,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	type Reference,
	resolvedPath,
	SessionId,
	str,
	ThingId,
	union,
	uuidv7,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	type MachineHost,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { ChiefKind, type ProofFile, ReportVisual, type Ticket, VisualAsked } from "./contract.ts";
import { PAGE_FRAME, PAGE_READY } from "./design-page.ts";
import { filesOf, mediaOf } from "./design-rounds.ts";
import { messages } from "./messages.ts";
import { chiefPlugin } from "./plugin.ts";
import type { Call, ChiefThingId } from "./project-board.ts";
import { locationOf } from "./thread.ts";

const MIB = 1024 * 1024;
const FILE_MAX = { picture: 10 * MIB, video: 25 * MIB } as const satisfies Record<ProofFile["kind"], number>;
/** All files of one report. */
const REPORT_MAX = 60 * MIB;
/** One stored piece: a request reads only those its range touches. */
const PIECE = 192 * 1024;
export const COPY_WITHIN = 120_000;

const ascii = (head: Uint8Array, from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
const starts = (head: Uint8Array, ...magic: readonly number[]) => magic.every((byte, at) => head[at] === byte);

/** What a file is by its first bytes, whatever its name says; only what every browser draws and nothing that can hold code. */
export function typeOf(head: Uint8Array): Pick<ProofFile, "kind" | "mime"> | undefined {
	const picture = (mime: string) => ({ kind: "picture", mime }) as const;
	if (starts(head, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return picture("image/png");
	if (starts(head, 0xff, 0xd8, 0xff)) return picture("image/jpeg");
	if (/^GIF8[79]a/.test(ascii(head, 0, 6))) return picture("image/gif");
	if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WEBP") return picture("image/webp");
	if (ascii(head, 4, 8) === "ftyp") {
		const brand = ascii(head, 8, 12);
		if (brand === "avif" || brand === "avis") return picture("image/avif");
		if (/^(?:iso[m2-9]|mp4[12]|avc1|M4V |dash|MSNV)$/.test(brand)) return { kind: "video", mime: "video/mp4" };
	}
	if (starts(head, 0x1a, 0x45, 0xdf, 0xa3) && ascii(head, 0, 64).includes("webm"))
		return { kind: "video", mime: "video/webm" };
	return undefined;
}

export const idsOf = (visuals?: readonly ReportVisual[]): string[] => filesOf(visuals).map(({ id }) => id);

const Files = chiefPlugin.table("proof-files", {
	version: 1,
	columns: { thing: str<ThingId>(), file: str(), mime: str(), size: int() },
	key: ["thing", "file"],
});
const Pieces = chiefPlugin.table("proof-pieces", {
	version: 1,
	/** `data`: base64, as a column holds no bytes. */
	columns: { thing: str<ThingId>(), file: str(), piece: int(), data: str() },
	key: ["thing", "file", "piece"],
});

const OneFile = obj({ thing: ThingId, file: str() });

/** Server code of this plugin only: it checks no caller. */
export const ProofStore = chiefPlugin.local("proof-store", {
	version: 1,
	params: {},
	members: {
		/** Copies what the thread `caller` shows from the machine it works on: all of it or nothing. */
		keep: method(
			obj({ thing: ThingId, session: SessionId, caller: Caller, visuals: arr(VisualAsked) }),
			arr(ReportVisual),
		),
		/** A copy of a prototype's page. */
		keepPage: method(obj({ thing: ThingId, html: str() }), obj({ id: str(), size: int() })),
		info: method(OneFile, union([obj({ mime: str(), size: int() }), nul()])),
		piece: method(obj({ thing: ThingId, file: str(), piece: int() }), str()),
		remove: method(obj({ thing: ThingId, files: arr(str()) })),
		clear: method(obj({ thing: ThingId })),
	},
});
type Store = Reference<typeof ProofStore>;

const gone = () => invalid("args", "chief: there is no such proof", { message: messages.message("errorProofGone") });
const cannotKeep = (why: string) => invalid("args", `chief: ${why}`, { message: messages.message("errorProof", why) });

/** `length` bytes of a file from `offset`; fewer at its end. */
async function readFrom(store: Store, thing: ThingId, file: string, offset: number, length: number, ctx: Ctx) {
	const first = Math.floor(offset / PIECE);
	const last = Math.floor((offset + length - 1) / PIECE);
	const pieces: Buffer[] = [];
	for (let piece = first; piece <= last; piece++)
		pieces.push(Buffer.from(await store.piece({ thing, file, piece }, ctx), "base64"));
	const from = offset - first * PIECE;
	return new Uint8Array(Buffer.concat(pieces).subarray(from, from + length));
}

/**
 * Where the signed-in person who calls loads each picture and video `ticket` keeps for a day. A prototype's page has no
 * address: its scripts could read it, and it is good for a day. See `PAGE_FRAME`.
 */
export async function urlsOf(ticket: Ticket, workspace: WorkspaceId, thing: ThingId, ctx: Call) {
	const { principal } = ctx;
	if (principal?.kind !== "person" || principal.signIn === undefined)
		throw forbidden("chief: only a signed-in person's browser loads proof by address", {
			message: messages.message("errorNoSignIn"),
		});
	const { signIn } = principal;
	const signIns = await ctx.get(SignIns, {});
	return Object.fromEntries(
		await Promise.all(
			mediaOf(ticket).map(async ({ id }) => {
				const path = [PROOF_PATH, workspace, thing, id].join("/");
				return [id, (await signIns.urlToken({ signIn, path, lasts: "day" }, ctx)).url] as const;
			}),
		),
	);
}

/** One file `ticket` keeps, whole. */
export async function fileOf(ticket: Ticket, thing: ThingId, file: string, ctx: Call) {
	const pages = (ticket.designRounds ?? []).flatMap(({ page }) => (page ? [{ ...page, mime: PAGE }] : []));
	const found = [...mediaOf(ticket), ...pages].find(({ id }) => id === file);
	if (found === undefined) throw gone();
	return { mime: found.mime, data: await readFrom(await ctx.get(ProofStore, {}), thing, file, 0, found.size, ctx) };
}

const PROOF_PATH = chiefPlugin.route("proof");
const PAGE = "text/html";
/**
 * What an agent wrote runs in it, so it gets what Pi Roam gives a widget: an origin of its own without the person's
 * sign-in, and nothing of Pi's.
 */
const PAGE_CSP = [
	"default-src 'none'",
	"script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https:",
	"style-src 'unsafe-inline' https:",
	"img-src data: blob: https:",
	"font-src data: https:",
	"media-src data: blob: https:",
	"connect-src https:",
	"worker-src blob:",
	"frame-src 'none'",
	"object-src 'none'",
	"base-uri 'none'",
	"form-action 'none'",
	"sandbox allow-scripts allow-modals",
].join("; ");
/**
 * An empty page that becomes the one its parent hands it. It is the same for everybody and has no sign-in in its
 * address, so what runs in it finds none. Who may read a prototype is asked where the parent gets it, in `proofFile`.
 */
const FRAME = `<!doctype html><script>(() => {
	addEventListener("message", ({ source, data }) => {
		if (source !== parent || typeof data?.html !== "string") return;
		document.open();
		document.write(data.html);
		document.close();
	});
	parent.postMessage(${JSON.stringify(PAGE_READY)}, "*");
})()</script>`;

const framed = async ({ framer }: HttpRequest): Promise<HttpResponse> => ({
	kind: "html",
	body: FRAME,
	headers: {
		"Content-Security-Policy": `${PAGE_CSP}; frame-ancestors 'self'${framer === undefined ? "" : ` ${framer}`}`,
		"Referrer-Policy": "no-referrer",
		...(framer === undefined ? { "X-Frame-Options": "SAMEORIGIN" } : {}),
	},
});

export function serveProof(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ProofStore, (_params, self) => {
		const files = self.table(Files);
		const pieces = self.table(Pieces);
		const things = self.get(Things, {});
		const machines = self.registry(MachineConnections);
		const runtime = self.registry(ServerRuntime);

		const remove = (thing: ThingId, ids: readonly string[], ctx: Ctx) =>
			self.tx(async (tx) => {
				for (const file of ids) {
					tx.delete(files, { thing, file });
					tx.deleteWhere(pieces, (row) => and(eq(row.thing, thing), eq(row.file, file)));
				}
				return null;
			}, ctx);

		/** One file of `at`, copied. The bytes come from the file that was opened and checked, whatever its path names later. */
		const copy = async (
			thing: ThingId,
			at: MachineHost,
			folder: string,
			path: string,
			id: string,
			left: number,
			ctx: Ctx,
		): Promise<ProofFile> => {
			const full = resolvedPath(folder, path);
			const info = full === undefined ? undefined : await at.env.fileInfo(full, ctx);
			// Only a file is opened: a pipe would wait for ever.
			if (full === undefined || !info?.ok || info.value.kind !== "file")
				throw cannotKeep(`${path} is no file on the thread's machine`);
			const opened = await at.env.openBinaryReader(full, { noFollow: true }, ctx);
			if (!opened.ok) throw cannotKeep(`${path} can't be read`);
			const reader = opened.value;
			try {
				const read = async (offset: number, length: number) => {
					const result = await reader.read(offset, length, ctx);
					if (!result.ok) throw cannotKeep(`${path} can't be read`);
					return result.value;
				};
				const about = await reader.info(ctx);
				if (!about.ok) throw cannotKeep(`${path} can't be read`);
				const { size } = about.value;
				const head = await read(0, Math.min(PIECE, size));
				const type = typeOf(head);
				if (type === undefined) throw cannotKeep(`${path} is no PNG, JPEG, GIF, WebP, AVIF, MP4 or WebM`);
				const max = FILE_MAX[type.kind];
				if (size > max) throw cannotKeep(`${path} is larger than ${max / MIB} MB, the most for a ${type.kind}`);
				if (size > left)
					throw cannotKeep(`the files of one report are larger than ${REPORT_MAX / MIB} MB together`);
				await self.tx(async (tx) => {
					tx.put(files, { thing, file: id, mime: type.mime, size });
				}, ctx);
				for (let piece = 0; piece * PIECE < size; piece++) {
					const length = Math.min(PIECE, size - piece * PIECE);
					const data = piece === 0 ? head : await read(piece * PIECE, length);
					if (data.length !== length) throw cannotKeep(`${path} changed while it was copied`);
					await self.tx(async (tx) => {
						tx.put(pieces, { thing, file: id, piece, data: Buffer.from(data).toString("base64") });
					}, ctx);
				}
				return { id, ...type, size };
			} finally {
				await reader.close(BACKGROUND_CONTEXT);
			}
		};

		return {
			keep: async ({ thing, session, caller, visuals: asked }, ctx) => {
				const location = await locationOf(session, ctx);
				if (location === undefined) throw cannotKeep("the thread works on no machine");
				const { machine, folder } = location;
				// The copy reads as the server, so the thread must reach the machine itself.
				checkMachine(machine, caller, await machineAnswer(things, session, machine, caller, ctx));
				const at = await reachMachine(things, machines.value, session, machine, ctx);
				if (at === undefined) throw cannotKeep("the thread's machine can't be reached");
				const ids: string[] = [];
				let left = REPORT_MAX;
				const next = async (path: string) => {
					const id = uuidv7();
					ids.push(id);
					const file = await copy(thing, at, folder, path, id, left, ctx);
					left -= file.size;
					return file;
				};
				try {
					const visuals: ReportVisual[] = [];
					for (const { caption, path, before } of asked)
						visuals.push({
							caption,
							file: await next(path),
							...(before === undefined ? {} : { before: await next(before) }),
						});
					return visuals;
				} catch (error) {
					// Also after a time limit, which ended `ctx`.
					await runtime.value.host.root((root) => remove(thing, ids, root), BACKGROUND_CONTEXT);
					throw error;
				}
			},
			keepPage: async ({ thing, html }, ctx) => {
				const id = uuidv7();
				const bytes = Buffer.from(html);
				const size = bytes.length;
				try {
					await self.tx(async (tx) => {
						tx.put(files, { thing, file: id, mime: PAGE, size });
					}, ctx);
					for (let piece = 0; piece * PIECE < size; piece++) {
						const data = bytes.subarray(piece * PIECE, (piece + 1) * PIECE).toString("base64");
						await self.tx(async (tx) => {
							tx.put(pieces, { thing, file: id, piece, data });
						}, ctx);
					}
					return { id, size };
				} catch (error) {
					await runtime.value.host.root((root) => remove(thing, [id], root), BACKGROUND_CONTEXT);
					throw error;
				}
			},
			info: (key, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(files, key);
					return row === undefined ? null : { mime: row.mime, size: row.size };
				}, ctx),
			piece: (key, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(pieces, key);
					if (row === undefined) throw gone();
					return row.data;
				}, ctx),
			remove: ({ thing, files: ids }, ctx) => remove(thing, ids, ctx),
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(files, (row) => eq(row.thing, thing));
					tx.deleteWhere(pieces, (row) => eq(row.thing, thing));
					return null;
				}, ctx),
		};
	});
	contribute(host, chiefPlugin.id("proof-route"), (self) => {
		self.contribute(Http, {
			csp: { "frame-src": ["'self'"] },
			routes: {
				[`GET ${PROOF_PATH}/:workspace/:thing/:file`]: { handler: served },
				[`GET ${PAGE_FRAME}`]: { public: true, handler: framed },
			},
		});
	});
}

/**
 * One file, for a person who may read the board now. A navigation to it saves it, so nothing opens as a page of Pi's.
 * What a prototype's scripts run in never has such an address, so its page is refused here.
 */
async function served({ params }: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const { workspace, thing, file } = params;
	if (checkValue(WorkspaceId, workspace) !== undefined || checkValue(ThingId, thing) !== undefined || !file)
		return { kind: "error", status: 400 };
	const key = { thing: thing as ChiefThingId, file };
	try {
		const board = await ctx.get(ChiefKind.contract, { workspace: workspace as WorkspaceId, thing: key.thing });
		if (withTicks(board, "read") === undefined) return { kind: "error", status: 403 };
	} catch (error) {
		if (isChordError(error, "forbidden")) return { kind: "error", status: 403 };
		throw error;
	}
	const store = await ctx.get(ProofStore, {});
	const info = await store.info(key, ctx);
	if (info === null || info.mime === PAGE) return { kind: "error", status: 404 };
	return {
		kind: "bytes",
		...info,
		ranges: true,
		download: `proof.${info.mime.split("/")[1]}`,
		read: (offset, length, own) => readFrom(store, key.thing, file, offset, length, own),
	};
}
