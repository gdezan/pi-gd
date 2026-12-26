import {
	bool,
	int,
	map,
	method,
	nul,
	obj,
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
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ModelProviderInfo } from "@earendil-works/pi-roam/v1/providers";

import { persistentPlugin as persistent } from "./plugin.ts";
export { persistent };
export const messages = persistent.messages({
	en: {
		title: "Persistent reasoning",
		start: "Choose Persistent for a new conversation",
		use: "Use Persistent reasoning",
	},
});
export const ASTRA = "gpt-6.3-astra";
export function supported(info: ModelProviderInfo | undefined) {
	return info?.providerType === "openai" && info.method === "oauth" && info.status === "signedIn";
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
export const Mode = persistent.thing("mode", {
	version: 2,
	state: { next: Next },
	methods: {
		pending: method(obj({ workspace: WorkspaceId, person: opt(PersonId), choice: opt(Choice) }), Choice),
		take: method(obj({ workspace: WorkspaceId, person: PersonId, choice: ModelChoice }), bool()),
	},
	ticks: {
		start: { label: messages.message("start"), for: "people", gives: ["next", "pending"], atLeast: viewer },
		use: { label: messages.message("use"), for: "agents", gives: ["take", "pending"], atLeast: viewer },
	},
	seed: { name: "Persistent reasoning", input: {} },
});
const RequestInfo = obj({ number: int(), effort: union([str(), nul()]), deadline: union([str(), nul()]) });
export const Status = obj({ available: bool(), on: bool(), model: Choice, lastRequest: union([RequestInfo, nul()]) });
export type Status = Static<typeof Status>;
export const ConversationMode = persistent.remote("conversation", {
	version: 2,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { chosen: Choice },
	methods: { status: method(obj({}), Status), change: method(obj({ on: bool() }), Status) },
	ticks: { read: { gives: ["chosen", "status"] }, configure: { gives: ["read", "change"] } },
});
