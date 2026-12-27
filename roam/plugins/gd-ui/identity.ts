import {
	editor,
	method,
	nul,
	obj,
	oneOf,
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
export const Identity = union([
	oneOf(...ICONS),
	obj({ png: str({ max: PNG_MAX_BASE64, pattern: "^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$" }) }),
]);
export type Identity = Static<typeof Identity>;
export const ProjectIcon = union([Identity, nul()]);

export const IdentityKind = gdUiPlugin.thing("identity", {
	version: 1,
	override: true,
	state: { icon: ProjectIcon },
	methods: { set: method(obj({ icon: Identity })), reset: method(obj({})) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["icon"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set", "reset"],
			atLeast: { people: editor, agents: participant },
		},
	},
});
