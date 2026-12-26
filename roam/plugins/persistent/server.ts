import { defineFacet, forbidden, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ASTRA, keyOf, Mode, matches, Next, persistent } from "./contract.ts";

const Start = persistent.thingValue(Mode, "start", { version: 1, schema: Next, empty: {} });
export default defineFacet((host) => {
	thingServer(host, Mode, {
		values: [Start],
		implement: ({ thing, self, caller }) => {
			const next = Start.at(self, thing);
			return {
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
