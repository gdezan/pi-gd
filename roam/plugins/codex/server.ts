import { defineFacet, forbidden, invalid } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { Http, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import {
	ASTRA,
	CodexKind,
	CodexToolsKind,
	codex,
	DEFAULT_SETTINGS,
	keyOf,
	MEDIA_TOOLS,
	matches,
	Next,
	Settings,
} from "./contract.ts";

const Start = codex.thingValue(CodexKind, "start", { version: 1, schema: Next, empty: {} });
const Stored = codex.thingValue(CodexKind, "settings", { version: 1, schema: Settings, empty: DEFAULT_SETTINGS });
const Switches = codex.thingValue(CodexToolsKind, "switches", switchesValue(MEDIA_TOOLS));
export default defineFacet((host, self) => {
	self.contribute(Http, { csp: { "media-src": ["blob:"] } });
	serveToolSwitches(host, CodexToolsKind, MEDIA_TOOLS, Switches);
	thingServer(host, CodexKind, {
		values: [Start, Stored],
		implement: ({ thing, self, caller }) => {
			const next = Start.at(self, thing);
			const saved = Stored.at(self, thing);
			return {
				settings: () => saved.value,
				setFields: async (change, ctx) => {
					await saved.update((now) => ({ ...now, ...change }), ctx);
					return saved.value.value;
				},
				next: () =>
					self.derive([next.value], ([all]) =>
						Object.fromEntries(
							Object.entries(all).filter(
								([key]) => caller.kind === "person" && key.startsWith(`${caller.person}:`),
							),
						),
					),
				pending: async ({ workspace, choice, person }, ctx) => {
					const owner = caller.kind === "person" ? caller.person : person;
					if (!owner) throw forbidden("No person started this turn.");
					const key = keyOf(owner, workspace);
					if (choice === undefined) return next.value.value[key] ?? null;
					if (choice && choice.model !== ASTRA) throw invalid("args", "Persistent mode requires GPT-6.3 Astra.");

					await next.update(({ [key]: _old, ...others }) => (choice ? { ...others, [key]: choice } : others), ctx);
					return choice;
				},
				take: async ({ workspace, person, choice }, ctx) => {
					const key = keyOf(person, workspace);
					if (!matches(next.value.value[key], choice)) return false;
					let taken = false;
					await next.update((all) => {
						const { [key]: current, ...others } = all;
						taken = matches(current, choice);
						return taken ? others : all;
					}, ctx);
					return taken;
				},
			};
		},
	});
});
