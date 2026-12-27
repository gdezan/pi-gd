// The agents' side of the message box's button: what orchestration is set to, and changing it.
import {
	agentTool,
	bool,
	type Ctx,
	described,
	forbidden,
	invalid,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	sessionOf,
	until,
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
import { OrchestrationKind, ROLES, RoleModels, RoleModelsChange, SessionOrchestration } from "./contract.ts";

type Here = SessionObjects["here"];

const Status = obj({
	on: bool(),
	roles: described(RoleModels, "The model each role gets in this session"),
	defaults: described(RoleModels, "The model each role gets where a session chose no other"),
});

export const orchestrationTools: KindToolsDeclaration = {
	description:
		"Orchestration mode: whether this session's agent delegates to subagents by role, and the model of each role; read and change.",
	tools: ({ here }) => [status(here), configure(here)],
};

function status(here: Here) {
	return defineTool({
		name: "status",
		description: "Reads whether orchestration is on in your session, and the roles' models.",
		parameters: obj({}),
		structuredOutputSchema: Status,
		replay: "safe",
		execute: async (_args, _api, context) => answered(await chord((ctx) => read(here, ctx), context)),
	});
}

function configure(here: Here) {
	return defineTool({
		name: "configure",
		description:
			"Changes orchestration as the message box's Orchestration menu does, and answers the new status: `on` switches " +
			"your session's mode, only when the person asks; `roles` gives roles a model (`provider` and `model` from a row " +
			`of ${agentTool(ModelProvider.name, "models")}); \`reset\` drops the models your session chose. A subagent ` +
			"already started keeps its model.",
		parameters: obj({
			on: opt(bool()),
			roles: opt(RoleModelsChange),
			for: opt(
				described(
					oneOf("session", "default"),
					"Whose `roles`: this session's (when left out), or the default of every session",
				),
			),
			reset: opt(bool()),
		}),
		structuredOutputSchema: Status,
		execute: async ({ on, roles, for: whose = "session", reset }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					if (on === undefined && roles === undefined && reset !== true)
						throw invalid("args", "orchestrate: give `on`, `roles` or `reset`");
					if (roles !== undefined) await checkOffered(here, roles, ctx);
					const session = withTicks(await sessionAt(here, ctx), "send");
					if (session === undefined) throw refused("change");
					if (reset === true) await session.resetRoles({}, ctx);
					if (roles !== undefined)
						await (whose === "default" ? setDefaultRoles(here, roles, ctx) : session.setRoles(roles, ctx));
					if (on !== undefined) await session.switch({ on }, ctx);
					return read(here, ctx);
				}, context),
			),
	});
}

const refused = (what: string) => forbidden(`orchestrate: you may not ${what} orchestration (${ROLE_FIX})`);

const sessionAt = (here: Here, ctx: Ctx<PiRoamPrincipal>) =>
	ctx.get(SessionOrchestration, { session: sessionOf(here.info.value.workspace) });

async function thingAt(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, OrchestrationKind, ctx);
	if (thing === undefined) throw refused("read");
	return thing;
}

/** The model each role gets in every session that chose no other. */
export async function defaultRoles(here: Here, ctx: Ctx<PiRoamPrincipal>): Promise<RoleModels> {
	const thing = withTicks(await thingAt(here, ctx), "read");
	if (thing === undefined) throw refused("read");
	return thing.roles.value;
}

export async function setDefaultRoles(here: Here, roles: RoleModelsChange, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const thing = withTicks(await thingAt(here, ctx), "edit");
	if (thing === undefined) throw refused("change");
	await thing.setRoles(roles, ctx);
}

async function read(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const defaults = await defaultRoles(here, ctx);
	const session = withTicks(await sessionAt(here, ctx), "read");
	if (session === undefined) throw refused("read");
	const { on, roles } = (await until(session.chosen, (now) => now !== null, ctx))!;
	return { on, roles: { ...defaults, ...roles }, defaults };
}

/** Refuses a model that the session's agents can't use. */
export async function checkOffered(here: Here, roles: RoleModelsChange, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const models = await ctx.get(SessionModels, { workspace: here.info.value.workspace, agents: "own" });
	await until(models.complete, (complete) => complete, ctx);
	const rows = await withTicks(models, "worker")!.list({}, ctx);
	for (const role of ROLES) {
		const choice = roles[role];
		if (choice === undefined) continue;
		const row = rows.find(({ provider }) => provider === choice.provider);
		if (!row?.models.some(({ model }) => model === choice.model))
			throw invalid(
				"args",
				`orchestrate: ${choice.model} is not offered here (\`provider\` and \`model\` come from ${agentTool(ModelProvider.name, "models")})`,
			);
	}
}
