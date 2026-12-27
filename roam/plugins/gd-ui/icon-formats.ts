import { crc32 } from "node:zlib";

export const fits = (width: number, height: number) => width > 0 && height > 0 && width * height <= 16_000_000;

export function pngImage(bytes: Buffer) {
	if (
		bytes.length < 57 ||
		bytes.toString("latin1", 0, 8) !== "\x89PNG\r\n\x1a\n" ||
		bytes.readUInt32BE(8) !== 13 ||
		bytes.toString("latin1", 12, 16) !== "IHDR" ||
		!fits(bytes.readUInt32BE(16), bytes.readUInt32BE(20))
	)
		return false;
	const depth = bytes[24]!;
	const type = bytes[25]!;
	if (
		![0, 2, 3, 4, 6].includes(type) ||
		![1, 2, 4, 8, 16].includes(depth) ||
		(type === 3 ? depth === 16 : type !== 0 && depth < 8) ||
		bytes[26] !== 0 ||
		bytes[27] !== 0 ||
		bytes[28]! > 1
	)
		return false;
	let data = false;
	let palette = false;
	for (let at = 8; at + 12 <= bytes.length; ) {
		const size = bytes.readUInt32BE(at);
		const end = at + 8 + size;
		if (end + 4 > bytes.length || crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)) return false;
		const name = bytes.toString("latin1", at + 4, at + 8);
		if (name === "PLTE") palette = true;
		if (name === "IDAT" && size > 0) data = true;
		if (name === "IEND") return size === 0 && end + 4 === bytes.length && data && (type !== 3 || palette);
		at = end + 4;
	}
	return false;
}

function bitmap(bytes: Buffer, width: number, height: number) {
	if (bytes.length < 40) return false;
	const header = bytes.readUInt32LE(0);
	const bits = bytes.readUInt16LE(14);
	// ICO stores the color bitmap and its 1-bit transparency mask together, each row padded to 32 bits.
	if (
		![40, 108, 124].includes(header) ||
		bytes.readUInt32LE(4) !== width ||
		bytes.readUInt32LE(8) !== 2 * height ||
		bytes.readUInt16LE(12) !== 1 ||
		![1, 4, 8, 16, 24, 32].includes(bits) ||
		bytes.readUInt32LE(16) !== 0
	)
		return false;
	const colors = bytes.readUInt32LE(32) || (bits <= 8 ? 2 ** bits : 0);
	const rows = (depth: number) => Math.ceil((width * depth) / 32) * 4 * height;
	return header + colors * 4 + rows(bits) + rows(1) <= bytes.length;
}

export function iconFile(bytes: Buffer) {
	if (bytes.length < 6 || bytes.readUInt32LE(0) !== 0x10000) return false;
	const count = bytes.readUInt16LE(4);
	const directory = 6 + count * 16;
	if (!count || directory > bytes.length) return false;
	const entries = [];
	for (let at = 6; at < directory; at += 16) {
		const size = bytes.readUInt32LE(at + 8);
		const offset = bytes.readUInt32LE(at + 12);
		if (bytes[at + 3] !== 0 || size < 40 || offset < directory || offset + size > bytes.length) return false;
		entries.push({ offset, size, width: bytes[at] || 256, height: bytes[at + 1] || 256 });
	}
	let last = directory;
	for (const { offset, size, width, height } of entries.sort((a, b) => a.offset - b.offset)) {
		if (offset < last) return false;
		last = offset + size;
		const image = bytes.subarray(offset, last);
		if (image[0] === 0x89) {
			if (!pngImage(image) || image.readUInt32BE(16) !== width || image.readUInt32BE(20) !== height) return false;
		} else if (!bitmap(image, width, height)) return false;
	}
	return true;
}

const paletteBytes = (packed: number) => (packed & 0x80 ? 3 * (2 << (packed & 7)) : 0);

export function gifImage(bytes: Buffer) {
	if (bytes.length < 14 || !/^GIF8[79]a/.test(bytes.toString("latin1", 0, 6))) return false;
	const width = bytes.readUInt16LE(6);
	const height = bytes.readUInt16LE(8);
	if (!fits(width, height)) return false;
	const global = paletteBytes(bytes[10]!);
	let frame = false;
	let at = 13 + global;
	while (at < bytes.length) {
		const block = bytes[at++];
		if (block === 0x3b) return frame && at === bytes.length;
		if (block === 0x2c) {
			if (at + 9 > bytes.length) return false;
			const w = bytes.readUInt16LE(at + 4);
			const h = bytes.readUInt16LE(at + 6);
			if (!w || !h || bytes.readUInt16LE(at) + w > width || bytes.readUInt16LE(at + 2) + h > height) return false;
			const local = paletteBytes(bytes[at + 8]!);
			if (!local && !global) return false;
			at += 9 + local;
			const codeSize = bytes[at++];
			if (!codeSize || codeSize < 2 || codeSize > 8 || !bytes[at]) return false;
			frame = true;
		} else if (block === 0x21) {
			const label = bytes[at++];
			if (label === 0xf9 && (bytes[at] !== 4 || bytes[at + 5] !== 0)) return false;
			if (label === 0xff && bytes[at] !== 11) return false;
			if (label === 0x01 && bytes[at] !== 12) return false;
		} else return false;
		// Both extension and raster data use size-prefixed sub-blocks and a zero terminator.
		while (bytes[at]) at += 1 + bytes[at]!;
		if (bytes[at++] !== 0) return false;
	}
	return false;
}
