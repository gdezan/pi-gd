import { agentTool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { SubagentsBar } from "@earendil-works/pi-roam/v1/web/subagents";
import { type CardCall, SenderLine, type ToolCard, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ALL_WELL } from "./contract.ts";
import { nameIn, SendLine, SpawnLine } from "./line.tsx";
import { messages } from "./messages.ts";
import { Pill } from "./pill.tsx";
import { Sender, Well } from "./sender.tsx";

export default defineFacet((_host, self) => {
	// Pi Roam keeps the first card of a tool by plugin name, so these stand in for its own of the same two tools.
	toolCard(self, agentTool(SubagentToolsKind.name, "spawn"), spawnCard);
	toolCard(self, agentTool(SubagentToolsKind.name, "send"), sendCard);
	// A row of its own, never shown: it tells the page that the turn before it ended well.
	toolCard(self, ALL_WELL, { standalone: true, item: Well });
	self.contribute(Components, [
		componentOf(SenderLine, Sender, { replaces: true }),
		componentOf(SubagentsBar, Pill, { replaces: true }),
	]);
	self.contribute(Translations, messages.translations);
});

const words = (
	call: CardCall,
	named: "started" | "starting" | "messaged" | "messaging",
	unnamed: "startedSome" | "messagedSome",
) => {
	const name = nameIn(call.args);
	return name === undefined
		? { kind: "agent" as const, verb: messages.message(unnamed) }
		: { kind: "agent" as const, verb: messages.message(named, name), object: name };
};

const spawnCard: ToolCard = {
	describe: (call) => words(call, "started", "startedSome"),
	running: (call) => words(call, "starting", "startedSome"),
	summary: (count, place) => ({ message: messages.message("startedTimes", count, place), count }),
	standalone: true,
	item: SpawnLine,
};

const sendCard: ToolCard = {
	describe: (call) => words(call, "messaged", "messagedSome"),
	running: (call) => words(call, "messaging", "messagedSome"),
	summary: (count, place) => ({ message: messages.message("messagedTimes", count, place), count }),
	standalone: true,
	item: SendLine,
};
