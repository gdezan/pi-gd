import { invalid } from "@earendil-works/pi-roam/v1";
import { IMAGE_SIZE } from "./identity.ts";

/** Bound the dimensions before decoding in the worker and before storing on the server. */
export function iconPng(data: string) {
	const png = Buffer.from(data, "base64");
	if (
		png.length < 57 ||
		png.toString("ascii", 12, 16) !== "IHDR" ||
		png.readUInt32BE(16) !== IMAGE_SIZE ||
		png.readUInt32BE(20) !== IMAGE_SIZE ||
		png.toString("ascii", png.length - 8, png.length - 4) !== "IEND"
	)
		throw invalid("args", `Expected a ${IMAGE_SIZE} × ${IMAGE_SIZE} PNG.`);
	return png;
}
