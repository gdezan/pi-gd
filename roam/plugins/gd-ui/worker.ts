// The agents' tools: the same switches people turn in Settings, and the snoozes they set in the sidebar.
import {
	arr,
	bool,
	type Ctx,
	defineFacet,
	described,
	type EpochMs,
	forbidden,
	int,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	SessionId,
	str,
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
import { citationsWorker } from "./citations/worker.ts";
import { GdUiKind, LookChange, LookValue } from "./contract.ts";
import { favoriteModelsWorker } from "./favorite-models/worker.ts";
import { foldersWorker } from "./folders/worker.ts";
import { PIECES_FOR_AGENTS } from "./piece-words.ts";
import { providerUsageWorker } from "./provider-usage/worker.ts";

type Here = SessionObjects["here"];

export default defineFacet((_host, self) => {
	thingTools(self, GdUiKind, {
		description:
			"gd-ui, the look of Pi Roam's Coding app: read and turn on or off each of its pieces, and snooze sessions in its sidebar.",
		tools: ({ here }) => [config(here), configure(here), snoozed(here), snooze(here), wake(here)],
	});
	favoriteModelsWorker(self);
	foldersWorker(self);
	providerUsageWorker(self);
	citationsWorker(self);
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

const Session = described(
	SessionId,
	"The session: the `workspace` of a row of pi__things__workspace__workspaces of kind `pi__sessions__session`.",
);
const Snoozed = obj({
	sessions: arr(
		obj({
			session: SessionId,
			until: described(str(), "When it comes back, as an ISO 8601 time."),
			ended: described(bool(), "That time has come, and nobody has opened the session since."),
		}),
	),
});

function snoozed(here: Here) {
	return defineTool({
		name: "snoozed",
		description:
			"Lists the snoozed sessions, the next to come back first. A snoozed session is folded away in the sidebar until " +
			"its time, or until it asks something or fails. Its agents keep working.",
		parameters: obj({}),
		structuredOutputSchema: Snoozed,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const { snoozes } = await look(here, "read", ctx);
					const now = Date.now();
					const sessions = Object.entries(snoozes.value)
						.sort(([, a], [, b]) => a.until - b.until)
						.map(([session, { until }]) => ({
							session: session as SessionId,
							until: new Date(until).toISOString(),
							ended: until <= now,
						}));
					return { sessions };
				}, context),
			),
	});
}

function snooze(here: Here) {
	return defineTool({
		name: "snooze",
		description:
			"Folds a session away in the sidebar until a time, for everyone in this Pi. It comes back then, or sooner if it " +
			"asks something or fails. Give `minutes` or `until`. Only when you were asked to.",
		parameters: obj({
			session: Session,
			minutes: opt(described(int({ min: 1, max: 525_600 }), "How long from now.")),
			until: opt(described(str({ max: 40 }), "An ISO 8601 time with its offset: 2027-01-04T09:00:00+01:00.")),
		}),
		structuredOutputSchema: obj({ until: str() }),
		execute: async ({ session, minutes, until }, _api, context) => {
			if ((minutes === undefined) === (until === undefined))
				throw invalid("args", "gd-ui: give either `minutes` or `until`");
			const end = minutes === undefined ? Date.parse(until!) : Date.now() + minutes * 60_000;
			if (Number.isNaN(end)) throw invalid("args", "gd-ui: `until` is no ISO 8601 time");
			await chord(
				async (ctx) => (await look(here, "edit", ctx)).snooze({ session, until: end as EpochMs }, ctx),
				context,
			);
			return answered({ until: new Date(end).toISOString() });
		},
	});
}

function wake(here: Here) {
	return defineTool({
		name: "wake",
		description: "Ends a session's snooze: it is back in the sidebar now.",
		parameters: obj({ session: Session }),
		structuredOutputSchema: obj({}),
		execute: async ({ session }, _api, context) => {
			await chord(async (ctx) => (await look(here, "edit", ctx)).wake({ session }, ctx), context);
			return answered({});
		},
	});
}

async function look<T extends "read" | "edit">(here: Here, tick: T, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, GdUiKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined) throw forbidden(`gd-ui: you may not ${tick} its look (${ROLE_FIX})`);
	return given;
}
