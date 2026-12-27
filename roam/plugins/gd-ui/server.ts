import { hostname } from "node:os";
import {
	bool,
	type Context,
	defineFacet,
	type EpochMs,
	int,
	invalid,
	map,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, serveSelections, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { GdUiKind, PinnedSessions, RecentSessions, Snooze } from "./contract.ts";
import { favoriteModelsServer } from "./favorite-models/server.ts";
import { reacher } from "./folders/machine.ts";
import { foldersServer } from "./folders/server.ts";
import { iconPng } from "./icon-png.ts";
import { IdentityKind, ProjectIcon } from "./identity.ts";
import { lookOf } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";
import { listImages, projectImage } from "./project-images.ts";
import { sessionWordsServer } from "./session-words.server.ts";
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

export const StoredIcon = gdUiPlugin.thingValue(IdentityKind, "icon", {
	version: 2,
	schema: ProjectIcon,
	empty: null,
	migrate: (old) => old as Static<typeof ProjectIcon>,
});

export default defineFacet((host) => {
	serveSelections(host, [RecentSessions, PinnedSessions]);
	favoriteModelsServer(host);
	sessionWordsServer(host);
	thingServer(host, IdentityKind, {
		values: [StoredIcon],
		accepts: {
			1: {
				state: { icon: (value) => (value && typeof value === "object" && "path" in value ? null : value) },
				methods: { set: { args: (old) => old } },
			},
		},
		implement: ({ thing, self, workspace, caller }) => {
			const stored = StoredIcon.at(self, thing);
			const runtime = self.registry(ServerRuntime);
			const keep = self.registry(MachineConnections);
			const reach = reacher(self.get(Things, {}), () => keep.value);
			const project = async (ctx: Context) => {
				const { location } = await runtime.value.host.root((own) => nearestDefaults(workspace, own), ctx);
				if (location?.kind !== "folder") throw invalid("args", "This project has no folder.");
				const { machine, folder } = location.location;
				const { env } = await reach(workspace, machine, caller, ctx);
				return { env, folder };
			};
			const preview = async ({ path }: { path: string }, ctx: Context) =>
				projectImage(await project(ctx), path, ctx);
			return {
				icon: () => stored.value,
				images: async ({ query }, ctx) => listImages(await project(ctx), query ?? "", ctx),
				preview,
				set: async ({ icon, revision }, ctx) => {
					if (typeof icon !== "string" && "path" in icon) {
						const current = await preview(icon, ctx);
						if (revision !== current.revision) throw invalid("args", "The image changed. Select it again.");
						return stored.update(() => current.picture, ctx);
					}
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
