// The agents' side of Antigravity's Settings and of the session's agy session.
import {
	arr,
	type Ctx,
	forbidden,
	nul,
	obj,
	type PiRoamPrincipal,
	sessionOf,
	str,
	union,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	type KindToolsDeclaration,
	ROLE_FIX,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { AgySession, AntigravityKind, Cli, SessionAntigravity, Settings, SettingsChange, Stopped } from "./contract.ts";

type Here = SessionObjects["here"];
type Scope = Ctx<PiRoamPrincipal>;

const Status = obj({
	cli: Cli,
	models: arr(obj({ model: str(), name: str() })),
	refreshedAt: union([str(), nul()]),
	stopped: union([Stopped, nul()]),
});
const ASKS =
	"`approvals`: whether its commands and edits ask a person (`ask`), only its commands (`edits`), or nothing (`all`); " +
	"`claude`: whether Claude models from Antigravity show too";

export const antigravityTools: KindToolsDeclaration = {
	description:
		"Antigravity: Gemini through Google's own CLI; its state and settings, and this conversation's session in it.",
	tools: ({ here }) => [
		defineTool({
			name: "status",
			description:
				"Reads whether Antigravity can be used (`cli`: `ready`, else why not), its models, when they were read, and " +
				"`stopped`: why Google stopped it, which only a person can clear.",
			parameters: obj({}),
			structuredOutputSchema: Status,
			replay: "safe",
			execute: async (_args, _api, context) => answered(await chord((ctx) => status(here, ctx), context)),
		}),
		defineTool({
			name: "refresh",
			description: "Asks Antigravity's CLI for its models again, and answers the new status.",
			parameters: obj({}),
			structuredOutputSchema: Status,
			execute: async (_args, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const check = withTicks(await thingAt(here, ctx), "check");
						if (check === undefined) throw refused("refresh");
						await check.refresh(ctx);
						return status(here, ctx);
					}, context),
				),
		}),
		defineTool({
			name: "config",
			description: `Reads Antigravity's settings, one set for the whole Pi. ${ASKS}.`,
			parameters: obj({}),
			structuredOutputSchema: Settings,
			replay: "safe",
			execute: async (_args, _api, context) =>
				answered(await chord(async (ctx) => settingsOf(await thingAt(here, ctx), ctx), context)),
		}),
		defineTool({
			name: "configure",
			description: `Changes the settings you give, for the whole Pi, and answers them all. ${ASKS}. Needs Admin, which a person gives.`,
			parameters: SettingsChange,
			structuredOutputSchema: Settings,
			execute: async (change, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const thing = await thingAt(here, ctx);
						const edit = withTicks(thing, "edit");
						if (edit === undefined) throw refused("change");
						await edit.configure(change, ctx);
						return { ...(await settingsOf(thing, ctx)), ...change };
					}, context),
				),
		}),
		defineTool({
			name: "session",
			description:
				"Reads this conversation's session in Antigravity: its `id` there (empty: the next message starts a fresh one), " +
				"its `folder`, `sent` (the last entry of this conversation it was given), and whether a turn is `running`. " +
				"`null`: this conversation never used Antigravity.",
			parameters: obj({}),
			structuredOutputSchema: union([AgySession, nul()]),
			replay: "safe",
			execute: async (_args, { conversationId }, context) =>
				answered(
					await chord(async (ctx) => {
						const read = withTicks(await sessionAt(here, ctx), "read");
						if (read === undefined) throw refused("read");
						const all = await until(read.conversations, () => true, ctx);
						return all?.[conversationKey(conversationId)] ?? null;
					}, context),
				),
		}),
		defineTool({
			name: "start-fresh",
			description:
				"Has this conversation's next message to an Antigravity model start a fresh session there, for when the old one " +
				"is stuck or full. Nothing is sent now, and nothing already sent is sent again: the fresh one can read this " +
				"conversation in Pi. Refused while an Antigravity turn runs, so also from inside one.",
			parameters: obj({}),
			structuredOutputSchema: obj({}),
			execute: async (_args, { conversationId }, context) => {
				await chord(async (ctx) => {
					const send = withTicks(await sessionAt(here, ctx), "send");
					if (send === undefined) throw refused("change");
					await send.startFresh({ conversation: conversationKey(conversationId) }, ctx);
				}, context);
				return answered({});
			},
		}),
	],
};

const refused = (what: string) => forbidden(`antigravity: you may not ${what} it (${ROLE_FIX})`);

const sessionAt = (here: Here, ctx: Scope) =>
	ctx.get(SessionAntigravity, { session: sessionOf(here.info.value.workspace) });

async function thingAt(here: Here, ctx: Scope) {
	const thing = await inEffectAt(here, undefined, AntigravityKind, ctx);
	if (thing === undefined) throw forbidden("antigravity: a person has not added Antigravity here");
	return thing;
}
type Thing = Awaited<ReturnType<typeof thingAt>>;

const settingsOf = async (thing: Thing, ctx: Scope) => (await until(thing.settings, () => true, ctx))!;

async function status(here: Here, ctx: Scope) {
	const thing = await thingAt(here, ctx);
	const cli = await until(thing.cli, (now) => now !== "checking", ctx);
	const { rows } = await until(thing.models, () => true, ctx);
	const refreshed = await until(thing.modelsRefreshedAt, () => true, ctx);
	return {
		cli,
		models: rows.map(({ model, name }) => ({ model, name })),
		refreshedAt: refreshed.kind === "refreshed" ? new Date(refreshed.at).toISOString() : null,
		stopped: await until(thing.stopped, () => true, ctx),
	};
}
