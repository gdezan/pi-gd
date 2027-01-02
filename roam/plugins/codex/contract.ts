import {
	admin,
	bool,
	int,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import type { ModelProviderInfo } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { codex } from "./plugin.ts";
export { codex, messages };
export const MEDIA_TOOLS = ["codex_image", "codex_sound", "codex_video"] as const;
export const CodexToolsKind = codex.thing("tools", toolSwitches(MEDIA_TOOLS, "Codex tools"));
export const Speed = oneOf("default", "priority");
export const Verbosity = oneOf("default", "low", "medium", "high");
export const Quality = oneOf("auto", "low", "medium", "high", "xhigh", "max");
export const Complexity = oneOf("low", "medium", "high");
export const ImageModel = oneOf("gpt-image-2.6-flare", "gpt-image-2.6-sunburst");
const fields = {
	defaultSpeed: Speed,
	defaultVerbosity: Verbosity,
	imageAccess: oneOf("subscription", "api"),
	imageApiModel: ImageModel,
	imageApiQuality: Quality,
	imageApiComplexity: Complexity,
	videoBackend: oneOf("auto", "hosted", "local"),
	mediaDir: str({ min: 1, max: 2048 }),
};
export const Settings = obj(fields);
export type Settings = Static<typeof Settings>;
export const DEFAULT_SETTINGS: Settings = {
	defaultSpeed: "default",
	defaultVerbosity: "default",
	imageAccess: "subscription",
	imageApiModel: "gpt-image-2.6-flare",
	imageApiQuality: "auto",
	imageApiComplexity: "medium",
	videoBackend: "auto",
	mediaDir: ".pi/media",
};
export const SettingsChange = obj({
	defaultSpeed: opt(Speed),
	defaultVerbosity: opt(Verbosity),
	imageAccess: opt(fields.imageAccess),
	imageApiModel: opt(ImageModel),
	imageApiQuality: opt(Quality),
	imageApiComplexity: opt(Complexity),
	videoBackend: opt(fields.videoBackend),
	mediaDir: opt(fields.mediaDir),
});
export const ASTRA = "gpt-6.3-astra";
export function connection(info: ModelProviderInfo | undefined) {
	if (info?.status !== "signedIn") return;
	if (info.providerType === "openai-codex" && info.method === "oauth") return "codexOAuth";
	if (info.providerType !== "openai") return;
	if (info.method === "oauth") return "openaiOAuth";
	if (info.method === "api_key") return "openaiApiKey";
}
export function supported(info: ModelProviderInfo | undefined) {
	const kind = connection(info);
	return kind === "openaiOAuth" || kind === "codexOAuth";
}
export function matches(choice: ModelChoice | undefined | null, other: ModelChoice | undefined | null) {
	return (
		choice != null &&
		choice.model === ASTRA &&
		choice.provider === other?.provider &&
		choice.model === other.model &&
		choice.thinking === other.thinking
	);
}

export const Next = map(ModelChoice);
export const keyOf = (person: string, workspace: string) => `${person}:${workspace}`;
export const Choice = union([ModelChoice, nul()]);
export const CodexKind = codex.thing("codex", {
	version: 1,
	state: { settings: Settings, next: Next },
	methods: {
		setFields: method(SettingsChange, Settings),
		pending: method(obj({ workspace: WorkspaceId, person: opt(PersonId), choice: opt(Choice) }), Choice),
		take: method(obj({ workspace: WorkspaceId, person: PersonId, choice: ModelChoice }), bool()),
	},
	ticks: {
		read: { label: messages.message("read"), gives: ["settings"], atLeast: viewer },
		configure: { label: messages.message("configure"), gives: ["read", "setFields"], atLeast: admin },
		start: { label: messages.message("start"), for: "people", gives: ["next", "pending"], atLeast: viewer },
		use: { label: messages.message("use"), for: "agents", gives: ["read", "take", "pending"], atLeast: viewer },
	},
	seed: { name: "Codex", input: {} },
});
const overrides = { speed: union([Speed, nul()]), verbosity: union([Verbosity, nul()]) };
export const Config = obj({ persistent: Choice, ...overrides });
export type Config = Static<typeof Config>;
export const EMPTY_CONFIG: Config = { persistent: null, speed: null, verbosity: null };
export const Change = obj({
	persistent: opt(bool()),
	speed: opt(overrides.speed),
	verbosity: opt(overrides.verbosity),
});
export type Change = Static<typeof Change>;
const RequestInfo = obj({
	number: int(),
	effort: union([str(), nul()]),
	deadline: union([str(), nul()]),
	speed: Speed,
	verbosity: Verbosity,
	audioClips: int(),
	omitted: int(),
});
export const Status = obj({
	available: bool(),
	persistent: bool(),
	model: Choice,
	config: Config,
	lastRequest: union([RequestInfo, nul()]),
});
export type Status = Static<typeof Status>;
export const ConversationCodex = codex.remote("conversation", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { config: Config },
	methods: { status: method(obj({}), Status), change: method(Change, Status) },
	ticks: { read: { gives: ["config", "status"] }, configure: { gives: ["read", "change"] } },
});
export type AudioClipRef = { key: string; mimeType: string; bytes: number };
export type CodexImageDetails = {
	path: string;
	model: string;
	access: Settings["imageAccess"];
	format: string;
	bytes: number;
	size: string;
	references: number;
};
export type CodexSoundDetails = {
	action: string;
	taskId?: string;
	path?: string;
	latents?: string;
	extension?: string;
	audio: AudioClipRef[];
	duration?: number;
	status?: string;
};
export type CodexVideoDetails = {
	analysis?: { model: string; audioClips: number };
	path: string;
	backend: "hosted" | "local";
	duration?: number;
	frames: number;
	audio: AudioClipRef[];
	nextCursor?: string;
	note?: string;
};
