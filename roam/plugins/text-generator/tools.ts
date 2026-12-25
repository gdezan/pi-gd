// The agents' tools: the settings people change in Settings, a session's name written anew, and its suggested prompt.
import {
	agentKind,
	agentTool,
	type Ctx,
	forbidden,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	sessionOf,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	type KindToolsDeclaration,
	ROLE_FIX,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { SessionName, Settings, SettingsChange, SuggestedText, TextGeneratorKind } from "./contract.ts";
import { offeredConversationOnly } from "./conversation-only.ts";
import { PREFERRED_MODELS } from "./model-writer.ts";

type Here = SessionObjects["here"];

const SESSION_FROM = `\`session\` is the \`workspace\` of a row of ${agentTool(Workspace.name, "workspaces")} of kind \`${agentKind(SessionWorkspace.name)}\`; left out, your own`;
const FIELDS =
	"`model` (writes names and other short texts; `null`: automatic, the first offered of " +
	`${PREFERRED_MODELS.join(", ")}, else the session's own; never an Antigravity model, which only holds ` +
	"conversations), `names` (name new sessions), `suggestions` (suggest the next prompt, with each session's own " +
	"model, or for an Antigravity session with `model`) and `nameInstructions` (what the namer is told beside the " +
	"conversation)";

export const textGeneratorTools: KindToolsDeclaration = {
	description:
		"Text generator: names sessions with a small model and suggests the next prompt; its settings, and naming a session anew.",
	tools: ({ here }) => [config(here), configure(here), regenerate(here), suggestion(here)],
};

function config(here: Here) {
	return defineTool({
		name: "config",
		description: `Reads the text generator's settings, one set for the whole Pi: ${FIELDS}.`,
		parameters: obj({}),
		structuredOutputSchema: Settings,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await generator(here, "read", ctx)).settings.value, context)),
	});
}

function configure(here: Here) {
	return defineTool({
		name: "configure",
		description:
			`Changes the text generator's settings for the whole Pi: the fields you give change, the others stay. ${FIELDS}. ` +
			`A model's \`provider\` and \`model\` come from a row of ${agentTool(ModelProvider.name, "models")}. Answers the settings as written.`,
		parameters: SettingsChange,
		structuredOutputSchema: Settings,
		execute: async (change, _api, context) => {
			if (Object.keys(change).length === 0)
				throw invalid("args", "text-generator: give at least one field to change");
			return answered(
				await chord(async (ctx) => {
					const edit = await generator(here, "edit", ctx);
					if (change.model) await checkOffered(here, change.model, ctx);
					await edit.setFields(change, ctx);
					return edit.settings.value;
				}, context),
			);
		},
	});
}

function regenerate(here: Here) {
	return defineTool({
		name: "regenerate-name",
		description:
			"Names a session anew from its whole conversation, replacing also a name someone typed (needs Configure " +
			`there, Editor). ${SESSION_FROM}. Answers its new \`name\`. To set a name of your choice, rename the session instead.`,
		parameters: obj({ session: opt(WorkspaceId) }),
		structuredOutputSchema: SessionName,
		execute: async ({ session }, _api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await generator(here, "read", ctx)).regenerateName({ session: which(here, session) }, ctx),
					context,
				),
			),
	});
}

function suggestion(here: Here) {
	return defineTool({
		name: "suggestion",
		description:
			"Reads the next prompt suggested in a session's empty message box (`text`, `null`: none now). There is one " +
			`only between a session's answer and its next run, so your own has none while you work. ${SESSION_FROM}.`,
		parameters: obj({ session: opt(WorkspaceId) }),
		structuredOutputSchema: SuggestedText,
		replay: "safe",
		execute: async ({ session }, _api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await generator(here, "read", ctx)).readSuggestion({ session: which(here, session) }, ctx),
					context,
				),
			),
	});
}

const which = (here: Here, session: WorkspaceId | undefined) => sessionOf(session ?? here.info.value.workspace);

async function generator<T extends "read" | "edit">(here: Here, tick: T, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, TextGeneratorKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined) throw forbidden(`text-generator: you may not ${tick} its settings (${ROLE_FIX})`);
	return given;
}

async function checkOffered(here: Here, choice: NonNullable<SettingsChange["model"]>, ctx: Ctx<PiRoamPrincipal>) {
	const models = await ctx.get(SessionModels, { workspace: here.info.value.workspace, agents: "own" });
	await until(models.complete, (complete) => complete, ctx);
	const rows = await withTicks(models, "worker")!.list({}, ctx);
	if (!rows.some((row) => row.provider === choice.provider && row.models.some(({ model }) => model === choice.model)))
		throw invalid("args", `text-generator: ${choice.model} is not offered here`);
	if (await offeredConversationOnly(models, choice, ctx))
		throw invalid("args", `text-generator: ${choice.model} only holds conversations, so it can't write`);
}
