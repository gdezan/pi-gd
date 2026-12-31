// What a sequence holds: each image's label, where its bytes are, and the call it came from. Data only.
import { arr, int, lit, nul, obj, type Static, str, union } from "@earendil-works/pi-roam/v1";

export const SHOW_TOOL = "show_image_sequence";
export const LIST_TOOL = "list_conversation_images";
export const IMAGES_MIN = 2;
export const IMAGES_MAX = 12;

/** A file name that a browser draws as an image. */
export const IMAGE_FILE = /\.(?:png|jpe?g|webp|gif|avif|bmp|svg)$/i;

/** Where an image's bytes are: in a committed entry of the conversation, in a file, or nowhere that was found. */
export const Picture = union([
	obj({
		kind: lit("entry"),
		entry: int({ min: 1 }),
		message: int({ min: 0 }),
		part: int({ min: 0 }),
		mimeType: str(),
	}),
	obj({ kind: lit("file"), modified: int({ min: 0 }) }),
	obj({ kind: lit("missing") }),
]);
export type Picture = Static<typeof Picture>;

/** What an image came from: a tool call, or a message the person sent. */
export const Source = union([
	obj({ kind: lit("call"), entry: int({ min: 1 }), call: str(), tool: str() }),
	obj({ kind: lit("message"), entry: int({ min: 1 }) }),
]);
export type Source = Static<typeof Source>;

export const Item = obj({
	label: str(),
	/** The file the image is, as a full path. */
	path: union([str(), nul()]),
	picture: Picture,
	source: union([Source, nul()]),
});
export type Item = Static<typeof Item>;

export const Sequence = obj({
	title: str(),
	/** The call that shows it, and its conversation. */
	call: str(),
	conversation: str(),
	items: arr(Item),
});
export type Sequence = Static<typeof Sequence>;
