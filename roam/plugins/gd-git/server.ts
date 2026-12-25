import { defineFacet, type EpochMs, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	CommitsKind,
	DEFAULT_PROJECT_WORKTREE_OVERRIDES,
	DEFAULT_SETTINGS,
	Settings,
	type WorktreeRecord,
	WorktreesKind,
} from "./contract.ts";
import { gitPlugin } from "./plugin.ts";

const Stored = gitPlugin.thingValue(CommitsKind, "chosen", {
	version: 1,
	schema: Settings,
	empty: DEFAULT_SETTINGS,
});

export default defineFacet((host) => {
	thingServer(host, CommitsKind, {
		values: [Stored],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			return {
				settings: () => stored.value,
				setFields: (change, ctx) => stored.update((now) => ({ ...now, ...change }), ctx),
			};
		},
	});
	thingServer(host, WorktreesKind, {
		implement: ({ self }) => ({
			settings: () => self.derive([], () => DEFAULT_PROJECT_WORKTREE_OVERRIDES),
			worktrees: () => self.derive([], (): WorktreeRecord[] => []),
			lastSweepAt: () => self.derive([], (): EpochMs | null => null),
			branches: notYet,
			list: async () => [],
			create: notYet,
			attachSession: notYet,
			remove: notYet,
			restore: notYet,
			cleanup: notYet,
			setSettings: notYet,
		}),
	});
});

const notYet = async (): Promise<never> => {
	throw invalid("args", "git: worktrees are not available yet");
};
