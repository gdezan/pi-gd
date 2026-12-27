import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, defineFacet, type IdOf, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { IdentityKind, IdentityV1, OldProjectIcon, ProjectIcon } from "../identity.ts";
import { gdUiPlugin } from "../plugin.ts";
import server, { StoredIcon } from "../server.ts";

it("opens a project icon saved before project files were available", async () => {
	const previous = gdUiPlugin.thingValue(IdentityV1, "icon", { version: 1, schema: OldProjectIcon, empty: null });
	const old = defineFacet((host) => {
		thingServer(host, IdentityV1, {
			values: [previous],
			implement: ({ self, thing }) => {
				const icon = previous.at(self, thing);
				return {
					icon: () => icon.value,
					set: ({ icon: value }, ctx) => icon.update(() => value, ctx),
					reset: (_, ctx) => icon.update(() => null, ctx),
				};
			},
		});
	});
	const k = await kindServer({ name: gdUiPlugin.name, root: import.meta.dirname, server: old }, IdentityKind, context);
	try {
		const place = await k.workspace(ids.session("project"));
		const thing = await k.thingIn(place);
		await k.host.root((ctx) => previous.start(thing, "globe", ctx), context);
		const Inspect = gdUiPlugin.local("test-project-icon", {
			version: 1,
			params: { thing: str<IdOf<typeof IdentityKind>>() },
			members: { stored: ProjectIcon },
		});
		await k.world.reload(
			gdUiPlugin.name,
			context,
			defineFacet((host, self) => {
				server.setup(host, self);
				host.serve(Inspect, ({ thing }, own) => ({ stored: StoredIcon.at(own, thing).value }));
			}),
		);
		await k.host.root(async (ctx) => {
			const ref = await ctx.get(Inspect, { thing });
			assert.equal(ref.stored.value, "globe");
		}, context);
	} finally {
		await k.close();
	}
});
