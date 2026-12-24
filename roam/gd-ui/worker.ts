// The agents' tools: the same switches people turn in Settings.
import {
	type Ctx,
	defineFacet,
	forbidden,
	invalid,
	obj,
	type PiRoamPrincipal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	ROLE_FIX,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { GdUiKind, LookChange, LookValue } from "./contract.ts";
import { PIECES_FOR_AGENTS } from "./piece-words.ts";

type Here = SessionObjects["here"];

export default defineFacet((_host, self) => {
	thingTools(self, GdUiKind, {
		description: "gd-ui, the look of Pi Roam's Coding app: read and turn on or off each of its pieces.",
		tools: ({ here }) => [config(here), configure(here)],
	});
});

function config(here: Here) {
	return defineTool({
		name: "config",
		description: `Reads which pieces of gd-ui are on, one set for the whole Pi. ${PIECES_FOR_AGENTS}`,
		parameters: obj({}),
		structuredOutputSchema: LookValue,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await look(here, "read", ctx)).look.value, context)),
	});
}

function configure(here: Here) {
	return defineTool({
		name: "configure",
		description:
			"Turns pieces of gd-ui on or off for the whole Pi: those you give change, the others stay. Every open page " +
			`follows at once. ${PIECES_FOR_AGENTS} Answers them all as they are now.`,
		parameters: LookChange,
		structuredOutputSchema: LookValue,
		execute: async (change, _api, context) => {
			if (Object.keys(change).length === 0) throw invalid("args", "gd-ui: give at least one piece to change");
			return answered(
				await chord(async (ctx) => {
					const edit = await look(here, "edit", ctx);
					await edit.change(change, ctx);
					return edit.look.value;
				}, context),
			);
		},
	});
}

async function look<T extends "read" | "edit">(here: Here, tick: T, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, GdUiKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined) throw forbidden(`gd-ui: you may not ${tick} its look (${ROLE_FIX})`);
	return given;
}
