import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AudioClipRef } from "./contract.ts";

// One directory per worker. File names are capabilities, never paths supplied by a model.
export class AudioCache {
	readonly #entries = new Map<string, { bytes: number; data?: Buffer }>();
	#total = 0;
	#pending: Promise<void> | undefined;
	private readonly dir?: string;
	private readonly limit: number;
	constructor(dir?: string, limit = 256 * 1024 * 1024) {
		this.dir = dir;
		this.limit = limit;
	}
	async #restore() {
		if (!this.dir) return;
		await mkdir(this.dir, { recursive: true, mode: 0o700 });
		const files = [];
		for (const key of await readdir(this.dir)) {
			if (!/^[0-9a-f-]{36}$/.test(key)) continue;
			const { size, mtimeMs } = await stat(join(this.dir, key));
			files.push({ key, size, mtimeMs });
		}
		for (const { key, size } of files.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
			this.#entries.set(key, { bytes: size });
			this.#total += size;
		}
	}
	#run<T>(fn: () => Promise<T>) {
		const work = (this.#pending ?? this.#restore()).then(fn);
		this.#pending = work.then(
			() => {},
			() => {},
		);
		return work;
	}
	put(data: Uint8Array, mimeType: string): Promise<AudioClipRef> {
		return this.#run(async () => {
			const bytes = data.byteLength,
				key = randomUUID();
			if (!bytes || bytes > this.limit) throw new Error("Audio exceeds cache capacity or is empty.");
			while (this.#total + bytes > this.limit) {
				const [old, entry] = this.#entries.entries().next().value!;
				if (this.dir)
					await unlink(join(this.dir, old)).catch((error) => {
						if (error.code !== "ENOENT") throw error;
					});
				this.#entries.delete(old);
				this.#total -= entry.bytes;
			}
			if (this.dir) await writeFile(join(this.dir, key), data, { flag: "wx", mode: 0o600 });
			this.#entries.set(key, this.dir ? { bytes } : { bytes, data: Buffer.from(data) });
			this.#total += bytes;
			return { key, mimeType, bytes };
		});
	}
	readDataUrl(ref: AudioClipRef) {
		return this.#run(async () => {
			const entry = this.#entries.get(ref.key);
			if (!entry || entry.bytes !== ref.bytes || !/^audio\/[\w.+-]+$/.test(ref.mimeType)) return;
			let data = entry.data;
			if (this.dir) {
				const path = join(this.dir, ref.key);
				data = await readFile(path);
				const now = new Date();
				await utimes(path, now, now);
			}
			if (!data || data.length !== entry.bytes) return;
			this.#entries.delete(ref.key);
			this.#entries.set(ref.key, entry);
			return `data:${ref.mimeType};base64,${data.toString("base64")}`;
		}).catch(() => undefined);
	}
}
