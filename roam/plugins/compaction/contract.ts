// The compaction settings, one thing in Pi. Data only: every facet imports it.
import { bool, editor, int, method, obj, opt, participant, type Static, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { compactionPlugin } from "./plugin.ts";

export const LIMIT_MIN = 50_000;
export const LIMIT_MAX = 10_000_000;

const FIELDS = {
	on: bool(),
	/** The context size, in tokens, at which background compaction starts. */
	limit: int({ min: LIMIT_MIN, max: LIMIT_MAX }),
};

export const Settings = obj(FIELDS);
export type Settings = Static<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = { on: true, limit: 300_000 };

export const SettingsChange = obj({ on: opt(FIELDS.on), limit: opt(FIELDS.limit) });
export type SettingsChange = Static<typeof SettingsChange>;

export const CompactionKind = compactionPlugin.thing("settings", {
	version: 1,
	state: { settings: Settings },
	methods: { setFields: method(SettingsChange) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["settings"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setFields"],
			// A session's agents are Participants of what lives in Pi.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Compaction", input: {} },
});
