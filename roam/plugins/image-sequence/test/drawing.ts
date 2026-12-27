// PNG screenshots of a small page, drawn without a browser: what a tool would have written to a file.
import { crc32, deflateSync } from "node:zlib";

type Box = readonly [x: number, y: number, width: number, height: number, color: number];

const WIDTH = 1440;
const HEIGHT = 900;

function png(boxes: readonly Box[], width: number, height: number): Buffer {
	const rows = Buffer.alloc((width * 3 + 1) * height);
	for (const [left, top, wide, high, color] of boxes)
		for (let y = top; y < Math.min(top + high, height); y++)
			for (let x = left; x < Math.min(left + wide, width); x++)
				rows.writeUIntBE(color, y * (width * 3 + 1) + 1 + x * 3, 3);
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const head = Buffer.alloc(4);
		head.writeUInt32BE(data.length);
		const check = Buffer.alloc(4);
		check.writeUInt32BE(crc32(body));
		return Buffer.concat([head, body, check]);
	};
	const size = Buffer.alloc(13);
	size.writeUInt32BE(width, 0);
	size.writeUInt32BE(height, 4);
	size.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", size),
		chunk("IDAT", deflateSync(rows)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

/** A list of notes in cards of `card` color, its button at `button`. */
function page(ground: number, card: number, accent: number, button: number, rows: number): Buffer {
	const boxes: Box[] = [
		[0, 0, WIDTH, HEIGHT, ground],
		[0, 0, 280, HEIGHT, card],
		[32, 36, 150, 20, accent],
		[button, 32, 140, 44, accent],
		[340, 40, 320, 28, 0x4a4f5a],
	];
	for (let row = 0; row < 6; row++) boxes.push([32, 100 + row * 44, 130 + ((row * 37) % 80), 12, 0x9aa1ad]);
	for (let row = 0; row < rows; row++) {
		const top = 120 + row * 148;
		boxes.push(
			[340, top, 1060, 124, card],
			[364, top + 26, 260 + ((row * 83) % 220), 18, 0x4a4f5a],
			[364, top + 62, 760 - ((row * 61) % 300), 12, 0x9aa1ad],
			[364, top + 86, 540 + ((row * 47) % 200), 12, 0x9aa1ad],
		);
	}
	return png(boxes, WIDTH, HEIGHT);
}

export const BEFORE = page(0xeceef2, 0xffffff, 0x8a93a3, 340, 3);
export const DESIGN = page(0xf4f1ea, 0xffffff, 0xc4552d, 1260, 5);
export const RESULT = page(0xf4f1ea, 0xfffdf8, 0xb84a26, 1244, 5);
export const LOGO = png([[0, 0, 200, 200, 0x2f6f4f]], 200, 200);
