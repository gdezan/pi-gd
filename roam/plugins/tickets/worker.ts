// Tickets on a session's worker: Linear-style ticket tools for every session, plus automatic prompt context for
// sessions linked to open tickets.
import { contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { HookApi } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, SessionSettings, thingHarness, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { TrackerKind } from "./contract.ts";
import { ticketsPlugin } from "./plugin.ts";
import { TICKET_TOOLS } from "./tools.ts";

export default defineFacet((host, facet) => {
	thingTools(facet, TrackerKind, TICKET_TOOLS);

	contribute(host, ticketsPlugin.id("linked-context"), (self) => {
		const settings = self.registry(SessionSettings);
		const isMain = (conversation: HookApi["conversationId"]) => {
			const now = settings.value;
			return now?.known === true && !now.ended && conversationKey(conversation) === now.main;
		};

		thingHarness(self, TrackerKind, (held) => {
			const prompts = held.flatMap(({ ref }) => withTicks(ref, "read")?.linkedPrompt ?? []);
			const nearest = prompts.at(-1);
			if (nearest === undefined) return {};
			return {
				prompt: [
					{
						key: "tickets-linked",
						render: ({ conversationId }: Pick<HookApi, "conversationId">) =>
							isMain(conversationId) ? (nearest.value ?? undefined) : undefined,
					},
				],
				again: againWhen([nearest], (prompt) => prompt ?? ""),
			};
		});
	});
});
