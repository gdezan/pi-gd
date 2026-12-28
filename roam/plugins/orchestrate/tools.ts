// The agents' side of the message box's button: what orchestration is set to, and changing it.
import {
	agentTool,
	arr,
	bool,
	type Ctx,
	described,
	forbidden,
	invalid,
	nul,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	sessionOf,
	str,
	union,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	type KindToolsDeclaration,
	ROLE_FIX,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CONDITION_SAYS, SessionConditions, SessionNow } from "./condition.ts";
import {
	MODES,
	Mode,
	OrchestrationKind,
	Paused,
	PRESET_NAME_MAX,
	Preset,
	SessionOrchestration,
	SLOTS,
	SlotModels,
	SlotModelsChange,
} from "./contract.ts";
import { BUILT_IN, isNamed, presetOf } from "./presets.ts";
import { makePrototype } from "./prototype.ts";
import { readGit } from "./read-git.ts";
import { readHandoff, recordLeg, startRelay } from "./relay.ts";
import { tryPrototype } from "./try-prototype.ts";
import { integrateWriter } from "./writers.ts";

type Here = SessionObjects["here"];
/** The server may first have to try a machine, and how the session works is known without it. */
const CONDITIONS_WITHIN = 5_000;
type Scope = Ctx<PiRoamPrincipal>;

const Status = obj({
	mode: described(
		Mode,
		"`solo`: one agent. `team`: independent parts at once. `relay`: fresh legs, one after another",
	),
	models: described(SlotModels, "The models in this session. `lead`: Default. `worker`: Simple. `reviewer`: Reviewer"),
	preset: described(union([str(), nul()]), "The preset with exactly these models"),
	defaults: described(SlotModels, "The models where a session chose no other"),
	presets: described(arr(Preset), "Every preset, the saved ones last"),
	paused: described(
		arr(Paused),
		"The subagents that wait for their provider's usage limit and go on by themselves. `resetAt`: when it resets, in " +
			"milliseconds since 1970; `null`: it has, and the subagent waits for one at work to end",
	),
	conditions: opt(
		described(
			union([SessionNow, nul()]),
			`Why your session (\`main\`) and each subagent that is not done goes on or doesn't. ${CONDITION_SAYS}. \`null\`: ` +
				"not known now. Only `status` gives it",
		),
	),
});

export const orchestrationTools: KindToolsDeclaration = {
	description:
		"Orchestration: how this session's agent works (solo, team or relay), its three models (Default, Simple, Reviewer) " +
		"and the presets that set them; read and change. Also a relay's handoffs, design prototypes " +
		"behind a picker, git that only reads, and taking over the work of a subagent from its own worktree.",
	tools: ({ here, ...objects }) => [
		status(here),
		configure(here),
		savePreset(here),
		removePreset(here),
		startRelay(),
		recordLeg(),
		readHandoff(),
		makePrototype(here),
		tryPrototype(),
		readGit(),
		integrateWriter({ here, ...objects }),
	],
};

function status(here: Here) {
	return defineTool({
		name: "status",
		description:
			"Reads your session's mode, its three models, the default ones, the presets, the paused subagents, and what holds up each agent.",
		parameters: obj({}),
		structuredOutputSchema: Status,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const [now, conditions] = await Promise.all([read(here, ctx), conditionsNow(here, ctx)]);
					return { ...now, conditions };
				}, context),
			),
	});
}

const MODELS = `\`provider\` and \`model\` from a row of ${agentTool(ModelProvider.name, "models")}`;

function configure(here: Here) {
	return defineTool({
		name: "configure",
		scope: "main",
		description:
			`Changes how your session works, as the message box's menu does, and answers the new status. \`mode\` (${MODES.join(", ")}): ` +
			"only when the person asks. `preset`: the name of one from `status`, which sets all three models; `models` sets " +
			`those given (${MODELS}), over the preset's. \`reset\` first drops the models your session chose. A subagent ` +
			"already started keeps its model.",
		parameters: obj({
			mode: opt(Mode),
			preset: opt(str()),
			models: opt(SlotModelsChange),
			for: opt(
				described(
					oneOf("session", "default"),
					"Whose models: this session's (when left out), or the default of every session",
				),
			),
			reset: opt(bool()),
		}),
		structuredOutputSchema: Status,
		execute: async ({ mode, preset, models: given, for: whose = "session", reset }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					if (mode === undefined && preset === undefined && given === undefined && reset !== true)
						throw invalid("args", "orchestrate: give `mode`, `preset`, `models` or `reset`");
					const models =
						preset === undefined ? given : { ...(await presetNamed(here, preset, ctx)).models, ...given };
					if (models !== undefined) await checkOffered(here, models, ctx);
					const session = withTicks(await sessionAt(here, ctx), "send");
					if (session === undefined) throw refused("change");
					if (reset === true) await session.choose({ models: null }, ctx);
					if (models !== undefined && whose === "default") await setDefaults(here, models, ctx);
					await session.choose(
						{
							...(mode === undefined ? {} : { mode }),
							...(models === undefined || whose === "default" ? {} : { models }),
						},
						ctx,
					);
					return read(here, ctx);
				}, context),
			),
	});
}

function savePreset(here: Here) {
	return defineTool({
		name: "save-preset",
		scope: "main",
		description:
			"Saves three models under a name, for every session and project, and answers the status. A name " +
			`that is taken is refused. \`models\` (${MODELS}): one left out is this session's now.`,
		parameters: obj({ name: str({ min: 1, max: PRESET_NAME_MAX }), models: opt(SlotModelsChange) }),
		structuredOutputSchema: Status,
		execute: async ({ name, models = {} }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					await checkOffered(here, models, ctx);
					const now = await read(here, ctx);
					const thing = await thingWith(here, "edit", ctx);
					await thing.savePreset({ name, models: { ...now.models, ...models } }, ctx);
					return read(here, ctx);
				}, context),
			),
	});
}

function removePreset(here: Here) {
	return defineTool({
		name: "remove-preset",
		scope: "main",
		description:
			"Deletes a saved preset and answers the status. The models it set stay. Only when the person asks. Those every Pi " +
			"has can't be deleted.",
		parameters: obj({ name: str() }),
		structuredOutputSchema: Status,
		execute: async ({ name }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const thing = await thingWith(here, "edit", ctx);
					if (!thing.presets.value.some((preset) => isNamed(preset, name)))
						throw invalid("args", `orchestrate: there is no saved preset ${name}`);
					await thing.removePreset({ name }, ctx);
					return read(here, ctx);
				}, context),
			),
	});
}

const refused = (what: string) => forbidden(`orchestrate: you may not ${what} orchestration (${ROLE_FIX})`);

const sessionAt = (here: Here, ctx: Scope) =>
	ctx.get(SessionOrchestration, { session: sessionOf(here.info.value.workspace) });

async function thingWith<T extends "read" | "edit">(here: Here, tick: T, ctx: Scope) {
	const thing = withTicks(await inEffectAt(here, undefined, OrchestrationKind, ctx), tick);
	if (thing === undefined) throw refused(tick === "edit" ? "change" : "read");
	return thing;
}

/** The models of every session and project that chose no other. */
export const defaultsOf = async (here: Here, ctx: Scope): Promise<SlotModels> =>
	(await thingWith(here, "read", ctx)).models.value;

export async function setDefaults(here: Here, models: SlotModelsChange, ctx: Scope): Promise<void> {
	await (await thingWith(here, "edit", ctx)).setModels(models, ctx);
}

export const presetsOf = async (here: Here, ctx: Scope): Promise<readonly Preset[]> => [
	...BUILT_IN,
	...(await thingWith(here, "read", ctx)).presets.value,
];

/** The preset an agent names. */
export async function presetNamed(here: Here, name: string, ctx: Scope): Promise<Preset> {
	const all = await presetsOf(here, ctx);
	const found = all.find((preset) => isNamed(preset, name));
	if (found === undefined)
		throw invalid(
			"args",
			`orchestrate: there is no preset ${name}; there are ${all.map((preset) => preset.name).join(", ")}`,
		);
	return found;
}

/** `null`: not known now. */
async function conditionsNow(here: Here, ctx: Scope): Promise<SessionNow | null> {
	const { now } = await ctx.get(SessionConditions, { session: sessionOf(here.info.value.workspace) });
	try {
		return await until(now, (each) => each !== null, withAbortSignal(AbortSignal.timeout(CONDITIONS_WITHIN), ctx));
	} catch {
		ctx.abortSignal?.throwIfAborted();
		return null;
	}
}

async function read(here: Here, ctx: Scope) {
	const thing = await thingWith(here, "read", ctx);
	const session = withTicks(await sessionAt(here, ctx), "read");
	if (session === undefined) throw refused("read");
	const { mode, models: chosen } = (await until(session.chosen, (now) => now !== null, ctx))!;
	const defaults = thing.models.value;
	const presets = [...BUILT_IN, ...thing.presets.value];
	const models = { ...defaults, ...chosen };
	return {
		mode,
		models,
		preset: presetOf(presets, models)?.name ?? null,
		defaults,
		presets,
		paused: [...session.paused.value],
	};
}

/** Refuses a model that the session's agents can't use. */
export async function checkOffered(here: Here, chosen: SlotModelsChange, ctx: Scope): Promise<void> {
	const models = await ctx.get(SessionModels, { workspace: here.info.value.workspace, agents: "own" });
	await until(models.complete, (complete) => complete, ctx);
	const rows = await withTicks(models, "worker")!.list({}, ctx);
	for (const slot of SLOTS) {
		const choice = chosen[slot];
		if (choice === undefined) continue;
		const row = rows.find(({ provider }) => provider === choice.provider);
		if (!row?.models.some(({ model }) => model === choice.model))
			throw invalid("args", `orchestrate: ${choice.model} is not offered here (${MODELS})`);
	}
}
