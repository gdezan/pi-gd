import {
	arr,
	bool,
	editor,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { gdUiPlugin } from "./plugin.ts";

export const ICONS = [
	"globe",
	"code",
	"terminal",
	"bot",
	"chip",
	"cloud",
	"bolt",
	"sparkles",
	"tools",
	"layers",
	"chart",
	"network",
	"book",
	"calendar",
	"chat",
	"team",
	"home",
	"key",
] as const;
export const IMAGE_SIZE = 64;
export const PNG_MAX_BASE64 = 32768;
const DirectIcon = union([
	oneOf(...ICONS),
	obj({ png: str({ max: PNG_MAX_BASE64, pattern: "^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$" }) }),
]);
const Path = str({ min: 1, max: 4096 });
export const ImageFile = obj({ path: Path });
export const IconChoice = union([DirectIcon, ImageFile]);
export const IMAGE_MAX = 256 * 1024;
const pictureFields = {
	path: Path,
	mime: oneOf("image/png", "image/jpeg", "image/webp", "image/gif", "image/x-icon", "image/svg+xml"),
	data: str({ max: 4 * Math.ceil(IMAGE_MAX / 3) }),
};
export const Picture = obj(pictureFields);
export const ToolPreview = obj({ ...pictureFields, revision: str() });
export const ToolIconChoice = union([DirectIcon, obj({ path: Path, revision: opt(str()) })]);
export type Picture = Static<typeof Picture>;
export const ProjectIcon = union([DirectIcon, Picture, nul()]);
export type Identity = NonNullable<Static<typeof ProjectIcon>>;
export const ImageQuery = obj({ query: opt(str({ max: 4096 })) });
export const ImageList = obj({ paths: arr(Path), truncated: bool() });
export const Preview = obj({ picture: Picture, revision: str() });

export const OldProjectIcon = union([DirectIcon, nul()]);
export const IdentityV1 = gdUiPlugin.thing("identity", {
	version: 1,
	override: true,
	state: { icon: OldProjectIcon },
	methods: { set: method(obj({ icon: DirectIcon })), reset: method(obj({})) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["icon"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set", "reset"],
			atLeast: { people: editor, agents: participant },
		},
	},
});

export const IdentityKind = IdentityV1.evolve((e) =>
	e
		.state("icon", ProjectIcon)
		.args("set", obj({ icon: IconChoice, revision: opt(str()) }))
		.addMethod("images", ImageQuery, ImageList)
		.addMethod("preview", ImageFile, Preview)
		.changeTick("edit", { gives: ["read", "set", "reset", "images", "preview"] }),
);
