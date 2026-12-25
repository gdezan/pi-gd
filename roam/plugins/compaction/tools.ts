import { type Ctx, forbidden, invalid, obj, type PiRoamPrincipal, withTicks } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	type KindToolsDeclaration,
	ROLE_FIX,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CompactionKind, Settings, SettingsChange } from "./contract.ts";

type Here = SessionObjects["here"];

const FIELDS =
	"`on` (off: each model compacts when its own window is almost full) and `limit` (the context size in tokens at " +
	"which a model with a larger window starts to summarize in the background; the agent stops to compact about 33,000 " +
	"tokens later)";

export const compactionTools: KindToolsDeclaration = {
	description: "Compaction: the context size at which models with a large window summarize a conversation.",
	tools: ({ here }) => [config(here), configure(here)],
};

function config(here: Here) {
	return defineTool({
		name: "config",
		description: `Reads the compaction settings, one set for the whole Pi: ${FIELDS}.`,
		parameters: obj({}),
		structuredOutputSchema: Settings,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await compaction(here, "read", ctx)).settings.value, context)),
	});
}

function configure(here: Here) {
	return defineTool({
		name: "configure",
		description:
			"Changes the compaction settings for every session of the whole Pi, from each one's next request: the fields " +
			`you give change, the others stay. ${FIELDS}. Answers the settings as written.`,
		parameters: SettingsChange,
		structuredOutputSchema: Settings,
		execute: async (change, _api, context) => {
			if (Object.keys(change).length === 0) throw invalid("args", "compaction: give at least one field to change");
			return answered(
				await chord(async (ctx) => {
					const edit = await compaction(here, "edit", ctx);
					await edit.setFields(change, ctx);
					return edit.settings.value;
				}, context),
			);
		},
	});
}

async function compaction<T extends "read" | "edit">(here: Here, tick: T, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, CompactionKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined) throw forbidden(`compaction: you may not ${tick} its settings (${ROLE_FIX})`);
	return given;
}
