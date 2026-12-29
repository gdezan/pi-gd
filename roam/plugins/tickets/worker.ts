// Tickets on a session's worker: Linear-style ticket tools for every session, plus automatic prompt context for
// sessions linked to open tickets.
import { contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type HookApi, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, SessionSettings, thingHarness, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { TrackerKind } from "./contract.ts";
import { ticketsPlugin } from "./plugin.ts";
import { linkedTicketsPrompt, TICKET_TOOLS } from "./tools.ts";

export default defineFacet((host, facet) => {
	thingTools(facet, TrackerKind, TICKET_TOOLS);

	contribute(host, ticketsPlugin.id("linked-context"), (self) => {
		const settings = self.registry(SessionSettings);
		const { session } = self.registry(WorkerRuntime).value;
		const isMain = (conversation: HookApi["conversationId"]) => {
			const now = settings.value;
			return now?.known === true && !now.ended && conversationKey(conversation) === now.main;
		};

		thingHarness(self, TrackerKind, (held) => {
			const boards = held.flatMap(({ ref }) => withTicks(ref, "read")?.board ?? []);
			const nearest = boards.at(-1);
			if (nearest === undefined) return {};
			return {
				prompt: [
					{
						key: "tickets-linked",
						render: ({ conversationId }: Pick<HookApi, "conversationId">) =>
							isMain(conversationId) ? linkedTicketsPrompt(nearest.value, session) : undefined,
					},
				],
				again: againWhen([nearest], (board) => linkedTicketsPrompt(board, session) ?? ""),
			};
		});
	});
});
