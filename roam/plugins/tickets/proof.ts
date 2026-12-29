// Server-stored proof attachments for Tickets: magic-byte type checks, chunked table storage, signed 24-hour HTTP
// serving, session-machine file copy, and raw bytes storage (for browser uploads and Chief migration).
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
	idOf,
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
	ThingsList,
	union,
	until,
	uuidv7,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { Http, type HttpRequest, type HttpResponse, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	type MachineHost,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { RawProofUpload, type Ticket, type TicketAttachment, type TicketProofFile, TrackerKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { ticketsPlugin } from "./plugin.ts";
import type { Call, TrackerThingId } from "./store.ts";

const MIB = 1024 * 1024;
const FILE_MAX = { picture: 10 * MIB, video: 25 * MIB } as const satisfies Record<TicketProofFile["kind"], number>;
const BATCH_MAX = 60 * MIB;
const PIECE = 192 * 1024;
const PROOF_PATH = ticketsPlugin.route("proof");

const ascii = (head: Uint8Array, from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
const starts = (head: Uint8Array, ...magic: readonly number[]) => magic.every((byte, at) => head[at] === byte);

/** Identifies allowed browser-safe image/video types strictly by leading magic bytes. */
export function typeOf(head: Uint8Array): Pick<TicketProofFile, "kind" | "mime"> | undefined {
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

const Files = ticketsPlugin.table("proof-files", {
	version: 1,
	columns: { thing: str<ThingId>(), file: str(), mime: str(), size: int() },
	key: ["thing", "file"],
});

const Pieces = ticketsPlugin.table("proof-pieces", {
	version: 1,
	columns: { thing: str<ThingId>(), file: str(), piece: int(), data: str() },
	key: ["thing", "file", "piece"],
});

export const TicketProofStore = ticketsPlugin.local("proof-store", {
	version: 1,
	params: {},
	members: {
		keepRaw: method(
			obj({ thing: ThingId, upload: RawProofUpload }),
			obj({
				caption: str(),
				file: obj({ id: str(), kind: str(), mime: str(), size: int() }),
				before: union([obj({ id: str(), kind: str(), mime: str(), size: int() }), nul()]),
			}),
		),
		keepFileFromMachine: method(
			obj({ thing: ThingId, session: SessionId, caller: Caller, path: str() }),
			obj({ id: str(), kind: str(), mime: str(), size: int() }),
		),
		info: method(obj({ thing: ThingId, file: str() }), union([obj({ mime: str(), size: int() }), nul()])),
		piece: method(obj({ thing: ThingId, file: str(), piece: int() }), str()),
		remove: method(obj({ thing: ThingId, files: arr(str()) })),
		clear: method(obj({ thing: ThingId })),
	},
});
type Store = Reference<typeof TicketProofStore>;

const gone = () => invalid("args", "tickets: proof file not found", { message: messages.message("errorProofGone") });
const cannotKeep = (why: string) =>
	invalid("args", `tickets: ${why}`, { message: messages.message("errorProof", why) });

async function readFrom(store: Store, thing: ThingId, file: string, offset: number, length: number, ctx: Ctx) {
	const first = Math.floor(offset / PIECE);
	const last = Math.floor((offset + length - 1) / PIECE);
	const pieces: Buffer[] = [];
	for (let piece = first; piece <= last; piece++)
		pieces.push(Buffer.from(await store.piece({ thing, file, piece }, ctx), "base64"));
	const from = offset - first * PIECE;
	return new Uint8Array(Buffer.concat(pieces).subarray(from, from + length));
}

async function sessionLocation(session: SessionId, ctx: Ctx): Promise<Location | undefined> {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const { rows } = await until(things.list, () => true, ctx);
	const row = rows[0];
	if (row === undefined) return undefined;
	const held = withTicks(
		await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row)! }),
		"read",
	);
	if (held === undefined) return undefined;
	return (await until(held.location, () => true, ctx)) ?? undefined;
}

export function mediaFilesOf(ticket: Pick<Ticket, "attachments">): TicketProofFile[] {
	return ticket.attachments.flatMap((each) => (each.before ? [each.file, each.before] : [each.file]));
}

export async function urlsOf(ticket: Ticket, workspace: WorkspaceId, thing: ThingId, ctx: Call) {
	const { principal } = ctx;
	if (principal?.kind !== "person" || principal.signIn === undefined)
		throw forbidden("tickets: only a signed-in person's browser loads proof by address", {
			message: messages.message("errorNoSignIn"),
		});
	const { signIn } = principal;
	const signIns = await ctx.get(SignIns, {});
	return Object.fromEntries(
		await Promise.all(
			mediaFilesOf(ticket).map(async ({ id }) => {
				const path = [PROOF_PATH, workspace, thing, id].join("/");
				return [id, (await signIns.urlToken({ signIn, path, lasts: "day" }, ctx)).url] as const;
			}),
		),
	);
}

export async function fileOf(ticket: Ticket, thing: ThingId, file: string, ctx: Call) {
	const found = mediaFilesOf(ticket).find(({ id }) => id === file);
	if (found === undefined) throw gone();
	return {
		mime: found.mime,
		data: await readFrom(await ctx.get(TicketProofStore, {}), thing, file, 0, found.size, ctx),
	};
}

export async function keepVisualsFromMachine(
	thing: ThingId,
	session: SessionId,
	caller: Caller,
	visuals: readonly { readonly caption: string; readonly path: string; readonly before?: string }[],
	ctx: Call,
): Promise<readonly { readonly caption: string; readonly file: TicketProofFile; readonly before?: TicketProofFile }[]> {
	const store = await ctx.get(TicketProofStore, {});
	const kept: { caption: string; file: TicketProofFile; before?: TicketProofFile }[] = [];
	let total = 0;
	for (const each of visuals) {
		const file = (await store.keepFileFromMachine(
			{ thing, session, caller, path: each.path },
			ctx,
		)) as TicketProofFile;
		total += file.size;
		if (total > BATCH_MAX) throw cannotKeep(`proof files exceed ${BATCH_MAX / MIB} MB together`);
		const before =
			each.before === undefined
				? undefined
				: ((await store.keepFileFromMachine(
						{ thing, session, caller, path: each.before },
						ctx,
					)) as TicketProofFile);
		if (before !== undefined) {
			total += before.size;
			if (total > BATCH_MAX) throw cannotKeep(`proof files exceed ${BATCH_MAX / MIB} MB together`);
		}
		kept.push({ caption: each.caption, file, ...(before ? { before } : {}) });
	}
	return kept;
}

export function attachmentFrom(
	kept: { readonly caption: string; readonly file: TicketProofFile; readonly before?: TicketProofFile },
	by: string,
	at: TicketAttachment["at"],
): TicketAttachment {
	return {
		id: uuidv7(),
		caption: kept.caption,
		file: kept.file,
		...(kept.before ? { before: kept.before } : {}),
		by,
		at,
	};
}

export function serveTicketProof(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TicketProofStore, (_params, self) => {
		const files = self.table(Files);
		const pieces = self.table(Pieces);
		const things = self.get(Things, {});
		const machines = self.registry(MachineConnections);

		const storeBytes = async (
			thing: ThingId,
			preferredId: string | undefined,
			bytes: Uint8Array,
			ctx: Ctx,
		): Promise<TicketProofFile> => {
			const type = typeOf(bytes.subarray(0, Math.min(PIECE, bytes.length)));
			if (type === undefined) throw cannotKeep("file is not PNG, JPEG, GIF, WebP, AVIF, MP4, or WebM");
			const max = FILE_MAX[type.kind];
			if (bytes.length > max) throw cannotKeep(`file exceeds ${max / MIB} MB limit for ${type.kind}`);
			const file = preferredId ?? uuidv7();
			await self.tx(async (tx) => {
				tx.put(files, { thing, file, mime: type.mime, size: bytes.length });
			}, ctx);
			for (let piece = 0; piece * PIECE < bytes.length; piece++) {
				const slice = bytes.subarray(piece * PIECE, Math.min(bytes.length, (piece + 1) * PIECE));
				const data = Buffer.from(slice).toString("base64");
				await self.tx(async (tx) => {
					tx.put(pieces, { thing, file, piece, data });
				}, ctx);
			}
			return { id: file, ...type, size: bytes.length };
		};

		const copyFromMachine = async (
			thing: ThingId,
			at: MachineHost,
			folder: string,
			path: string,
			ctx: Ctx,
		): Promise<TicketProofFile> => {
			const full = resolvedPath(folder, path);
			const info = full === undefined ? undefined : await at.env.fileInfo(full, ctx);
			if (full === undefined || !info?.ok || info.value.kind !== "file")
				throw cannotKeep(`${path} is not a readable file on the session's machine`);
			const opened = await at.env.openBinaryReader(full, { noFollow: true }, ctx);
			if (!opened.ok) throw cannotKeep(`${path} could not be opened`);
			const reader = opened.value;
			try {
				const read = async (offset: number, length: number) => {
					const result = await reader.read(offset, length, ctx);
					if (!result.ok) throw cannotKeep(`${path} could not be read`);
					return result.value;
				};
				const about = await reader.info(ctx);
				if (!about.ok) throw cannotKeep(`${path} could not be inspected`);
				const { size } = about.value;
				const head = await read(0, Math.min(PIECE, size));
				const type = typeOf(head);
				if (type === undefined) throw cannotKeep(`${path} is not PNG, JPEG, GIF, WebP, AVIF, MP4, or WebM`);
				const max = FILE_MAX[type.kind];
				if (size > max) throw cannotKeep(`${path} exceeds ${max / MIB} MB limit for ${type.kind}`);
				const file = uuidv7();
				await self.tx(async (tx) => {
					tx.put(files, { thing, file, mime: type.mime, size });
				}, ctx);
				for (let piece = 0; piece * PIECE < size; piece++) {
					const offset = piece * PIECE;
					const length = Math.min(PIECE, size - offset);
					const data = offset === 0 ? head.subarray(0, length) : await read(offset, length);
					if (data.length !== length) throw cannotKeep(`${path} changed while copying`);
					await self.tx(async (tx) => {
						tx.put(pieces, { thing, file, piece, data: Buffer.from(data).toString("base64") });
					}, ctx);
				}
				return { id: file, ...type, size };
			} finally {
				await reader.close(BACKGROUND_CONTEXT);
			}
		};

		return {
			keepFileFromMachine: async ({ thing, session, caller, path }, ctx) => {
				const location = await sessionLocation(session, ctx);
				if (location === undefined) throw cannotKeep("session works on no machine");
				checkMachine(location.machine, caller, await machineAnswer(things, session, location.machine, caller, ctx));
				const at = await reachMachine(things, machines.value, session, location.machine, ctx);
				if (at === undefined) throw cannotKeep("session's machine cannot be reached");
				return copyFromMachine(thing, at, location.folder, path, ctx);
			},
			keepRaw: async ({ thing, upload }, ctx) => {
				const file = await storeBytes(thing, upload.fileId, upload.data, ctx);
				const before = upload.before ? await storeBytes(thing, upload.beforeId, upload.before, ctx) : null;
				return { caption: upload.caption, file, before };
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
			remove: ({ thing, files: ids }, ctx) =>
				self.tx(async (tx) => {
					for (const file of ids) {
						tx.delete(files, { thing, file });
						tx.deleteWhere(pieces, (row) => and(eq(row.thing, thing), eq(row.file, file)));
					}
					return null;
				}, ctx),
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(files, (row) => eq(row.thing, thing));
					tx.deleteWhere(pieces, (row) => eq(row.thing, thing));
					return null;
				}, ctx),
		};
	});

	contribute(host, ticketsPlugin.id("proof-route"), (self) => {
		self.contribute(Http, {
			routes: {
				[`GET ${PROOF_PATH}/:workspace/:thing/:file`]: { handler: served },
			},
		});
	});
}

async function served({ params }: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const { workspace, thing, file } = params;
	if (checkValue(WorkspaceId, workspace) !== undefined || checkValue(ThingId, thing) !== undefined || !file)
		return { kind: "error", status: 400 };
	const key = { thing: thing as TrackerThingId, file };
	try {
		const tracker = await ctx.get(TrackerKind.contract, { workspace: workspace as WorkspaceId, thing: key.thing });
		if (withTicks(tracker, "read") === undefined) return { kind: "error", status: 403 };
	} catch (error) {
		if (isChordError(error, "forbidden")) return { kind: "error", status: 403 };
		throw error;
	}
	const store = await ctx.get(TicketProofStore, {});
	const info = await store.info(key, ctx);
	if (info === null) return { kind: "error", status: 404 };
	return {
		kind: "bytes",
		...info,
		ranges: true,
		download: `proof.${info.mime.split("/")[1]}`,
		read: (offset, length, own) => readFrom(store, key.thing, file, offset, length, own),
	};
}
