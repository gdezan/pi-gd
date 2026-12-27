import { hostname } from "node:os";
import { bool, defineFacet, type EpochMs, int, invalid, map } from "@earendil-works/pi-roam/v1";
import { serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { GdUiKind, PinnedSessions, RecentSessions, Snooze } from "./contract.ts";
import { favoriteModelsServer } from "./favorite-models/server.ts";
import { foldersServer } from "./folders/server.ts";
import { iconPng } from "./icon-png.ts";
import { IdentityKind, ProjectIcon } from "./identity.ts";
import { lookOf } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";
import { resized, sizesOf } from "./sizes.ts";

/** The switches turned by hand, by piece. A map, as the pieces come and go without another version. */
const Stored = gdUiPlugin.thingValue(GdUiKind, "chosen", {
	version: 2,
	schema: map(bool()),
	empty: {},
	// Version 1 named each piece in its schema.
	migrate: (old) => old as Record<string, boolean>,
});

const Sizes = gdUiPlugin.thingValue(GdUiKind, "sizes", { version: 1, schema: map(map(int())), empty: {} });

const Snoozes = gdUiPlugin.thingValue(GdUiKind, "snoozes", { version: 1, schema: map(Snooze), empty: {} });

/** How long an ended snooze nobody looked at is kept: its session may be gone. */
const KEPT_MS = 30 * 86_400_000;

const Icon = gdUiPlugin.thingValue(IdentityKind, "icon", { version: 1, schema: ProjectIcon, empty: null });

export default defineFacet((host) => {
	serveSelections(host, [RecentSessions, PinnedSessions]);
	favoriteModelsServer(host);
	thingServer(host, IdentityKind, {
		values: [Icon],
		implement: ({ thing, self }) => {
			const stored = Icon.at(self, thing);
			return {
				icon: () => stored.value,
				set: ({ icon }, ctx) => {
					if (typeof icon !== "string") iconPng(icon.png);
					return stored.update(() => icon, ctx);
				},
				reset: (_, ctx) => stored.update(() => null, ctx),
			};
		},
	});
	foldersServer(host);
	thingServer(host, GdUiKind, {
		values: [Stored, Sizes, Snoozes],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			const sizes = Sizes.at(self, thing);
			const snoozes = Snoozes.at(self, thing);
			return {
				look: () => self.derive([stored.value], ([chosen]) => lookOf(chosen)),
				sizes: () => self.derive([sizes.value], ([chosen]) => sizesOf(chosen)),
				snoozes: () => snoozes.value,
				host: () => self.derive([], () => hostname().toLowerCase()),
				change: async ({ sizes: change, ...pieces }, ctx) => {
					if (Object.keys(pieces).length > 0) await stored.update((now) => ({ ...now, ...pieces }), ctx);
					if (change !== undefined) await sizes.update((now) => resized(now, change), ctx);
					return null;
				},
				snooze: ({ session, until }, ctx) => {
					const at = Date.now() as EpochMs;
					if (until <= at) throw invalid("args", "gd-ui: a snooze ends in the future");
					return snoozes.update(
						(now) => ({
							...Object.fromEntries(Object.entries(now).filter(([, each]) => each.until > at - KEPT_MS)),
							[session]: { until, at },
						}),
						ctx,
					);
				},
				wake: ({ session }, ctx) =>
					snoozes.update((now) => Object.fromEntries(Object.entries(now).filter(([id]) => id !== session)), ctx),
			};
		},
	});
});
