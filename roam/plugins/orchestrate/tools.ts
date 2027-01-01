// The agents' side of Orchestrate: read and toggle on/off, worker/reader/reviewer overrides, opt-in experiments,
// prototypes, read-only git, and worktree integration.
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
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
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
	GuardAlert,
	isReaderThinking,
	OrchestrationKind,
	Overrides,
	type OverridesChange,
	Paused,
	ReaderChoice,
	ReviewerChoice,
	SessionOrchestration,
	WorkerChoice,
} from "./contract.ts";
import { makePrototype } from "./prototype.ts";
import { readGit } from "./read-git.ts";
import { endExperiment, readExperiment, recordAttempt, startExperiment } from "./relay.ts";
import { tryPrototype } from "./try-prototype.ts";
import { integrateWriter } from "./writers.ts";

type Here = SessionObjects["here"];
/** The server may first have to try a machine, and how the session works is known without it. */
const CONDITIONS_WITHIN = 5_000;
type Scope = Ctx<PiRoamPrincipal>;

const Status = obj({
	on: described(bool(), "Whether orchestration is on in this session (`false`: solo, `true`: orchestrate)"),
	overrides: described(
		Overrides,
		"Effective optional overrides for builders (`worker`), `read-` (`reader`), and `review-` (`reviewer`); `null` inherits the session model",
	),
	defaults: described(Overrides, "The default overrides used when a session sets none of its own"),
	paused: described(
		arr(Paused),
		"Subagents waiting for a provider usage limit (`resetAt`: ms since 1970; `null`: reset and waiting for a free slot)",
	),
	alerts: described(arr(GuardAlert), "Active timeout, loop, silence or runtime guardrail alerts"),
	experiment: described(union([str(), nul()]), "Goal of the active opt-in experiment, or `null` when none is active"),
	conditions: opt(
		described(
			union([SessionNow, nul()]),
			`Why your session (\`main\`) and each subagent that is not done goes on or doesn't. ${CONDITION_SAYS}. \`null\`: not known now. Only \`status\` gives it`,
		),
	),
});

export const orchestrationTools: KindToolsDeclaration = {
	description:
		"Orchestration: toggle this session on/off, optional worker/reader/reviewer overrides, opt-in experiment tracking, " +
		"design prototypes behind a picker, read-only git, and integrating a subagent's git worktree.",
	tools: ({ here, ...objects }) => [
		status(here),
		configure(here),
		startExperiment(),
		recordAttempt(),
		readExperiment(),
		endExperiment(),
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
			"Reads whether Orchestrate is on, its optional worker/reader/reviewer overrides, defaults, paused subagents, guardrail alerts, active experiment goal, and what holds up each agent.",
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
			"Changes Orchestrate settings, as the message box's menu does, and answers the new status. " +
			`\`on\` (boolean): only when the person asks. \`worker\`: \`null\` (same as session) or a model (${MODELS}) for build/edit subagents. ` +
			"`reader`: `null` (same as session), `{ thinking }` (lower effort on " +
			`the session model), or a model (${MODELS}). \`reviewer\`: \`null\` (same as session) or a model (${MODELS}). ` +
			"`reset` drops this session's own overrides. A subagent already started keeps its model.",
		parameters: obj({
			on: opt(bool()),
			worker: opt(WorkerChoice),
			reader: opt(ReaderChoice),
			reviewer: opt(ReviewerChoice),
			for: opt(
				described(
					oneOf("session", "default"),
					"Whose overrides: this session's (when left out), or the default of every session",
				),
			),
			reset: opt(bool()),
		}),
		structuredOutputSchema: Status,
		execute: async ({ on, worker, reader, reviewer, for: whose = "session", reset }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const overrides: OverridesChange | undefined =
						worker === undefined && reader === undefined && reviewer === undefined
							? undefined
							: {
									...(worker === undefined ? {} : { worker }),
									...(reader === undefined ? {} : { reader }),
									...(reviewer === undefined ? {} : { reviewer }),
								};
					if (on === undefined && overrides === undefined && reset !== true)
						throw invalid("args", "orchestrate: give `on`, `worker`, `reader`, `reviewer` or `reset`");
					if (overrides !== undefined) await checkOfferedOverrides(here, overrides, ctx);
					const session = withTicks(await sessionAt(here, ctx), "send");
					if (session === undefined) throw refused("change");
					if (reset === true) await session.choose({ overrides: null }, ctx);
					if (overrides !== undefined && whose === "default") await setDefaults(here, overrides, ctx);
					await session.choose(
						{
							...(on === undefined ? {} : { on }),
							...(overrides === undefined || whose === "default" ? {} : { overrides }),
						},
						ctx,
					);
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

/** The default overrides of every session and project that chose no other. */
export const defaultsOf = async (here: Here, ctx: Scope): Promise<Overrides> =>
	(await thingWith(here, "read", ctx)).overrides.value;

export async function setDefaults(here: Here, overrides: OverridesChange, ctx: Scope): Promise<void> {
	await (await thingWith(here, "edit", ctx)).setOverrides(overrides, ctx);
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
	const { on, overrides: chosen } = (await until(session.chosen, (now) => now !== null, ctx))!;
	const defaults = thing.overrides.value;
	const overrides: Overrides = { ...defaults, ...chosen };
	return {
		on,
		overrides,
		defaults,
		paused: [...session.paused.value],
		alerts: [...session.alerts.value],
		experiment: session.experiment.value,
	};
}

/** Refuses any model choice that the session's agents cannot use. */
export async function checkOfferedModels(
	here: Here,
	choices: readonly (ModelChoice | null | undefined)[],
	ctx: Scope,
): Promise<void> {
	const actual = choices.filter((each): each is ModelChoice => each != null);
	if (actual.length === 0) return;
	const models = await ctx.get(SessionModels, { workspace: here.info.value.workspace, agents: "own" });
	await until(models.complete, (complete) => complete, ctx);
	const rows = await withTicks(models, "worker")!.list({}, ctx);
	for (const choice of actual) {
		const row = rows.find(({ provider }) => provider === choice.provider);
		if (!row?.models.some(({ model }) => model === choice.model))
			throw invalid("args", `orchestrate: ${choice.model} is not offered here (${MODELS})`);
	}
}

export async function checkOfferedOverrides(here: Here, overrides: OverridesChange, ctx: Scope): Promise<void> {
	const readerModel =
		overrides.reader !== undefined && overrides.reader !== null && !isReaderThinking(overrides.reader)
			? overrides.reader
			: undefined;
	await checkOfferedModels(here, [overrides.worker, readerModel, overrides.reviewer], ctx);
}
