export function pcm(input: Uint8Array) {
	const wav = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
	if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE")
		throw new Error("Expected a RIFF WAV file.");
	let valid = false;
	for (let pos = 12; pos + 8 <= wav.length; ) {
		const chunk = wav.toString("ascii", pos, pos + 4),
			size = wav.readUInt32LE(pos + 4);
		pos += 8;
		if (pos + size > wav.length) break;
		if (chunk === "fmt ")
			valid =
				size >= 16 &&
				wav.readUInt16LE(pos) === 1 &&
				wav.readUInt16LE(pos + 2) === 2 &&
				wav.readUInt32LE(pos + 4) === 48000 &&
				wav.readUInt16LE(pos + 12) === 4 &&
				wav.readUInt16LE(pos + 14) === 16;
		if (chunk === "data" && valid && size % 4 === 0) return wav.subarray(pos, pos + size);
		pos += size + (size % 2);
	}
	throw new Error("Stitching requires complete 48 kHz stereo 16-bit PCM WAV files.");
}
export function stitch(base: Buffer, extension: Buffer) {
	const bytes = base.length + extension.length;
	const header = Buffer.from(
		"524946460000000057415645666d7420100000000100020080bb000000ee0200040010006461746100000000",
		"hex",
	);
	header.writeUInt32LE(bytes + 36, 4);
	header.writeUInt32LE(bytes, 40);
	return Buffer.concat([header, base, extension]);
}
