import {
	type Ctx,
	constant,
	defineFacet,
	epochNow,
	forbidden,
	invalid,
	type JsonValue,
	method,
	nul,
	obj,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	PluginError,
	union,
	unknown,
	until,
} from "@earendil-works/pi-roam/v1";
import {
	ModelId,
	type ModelProviderInfo,
	ModelsRefreshedAt,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { callerKey, OwnerAccess, RolePersons, serveRequestTypes, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
} from "@earendil-works/pi-roam/v1/server/providers";
import {
	AntigravityKind,
	ApprovalRequest,
	Cli,
	PROVIDER_TYPE,
	Settings,
	STARTING_SETTINGS,
	Stopped,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { type AntigravityModel, isGemini, readModels } from "./models.ts";
import { antigravityPlugin } from "./plugin.ts";

const StoredSettings = antigravityPlugin.thingValue(AntigravityKind, "settings", {
	version: 1,
	schema: Settings,
	empty: STARTING_SETTINGS,
});
const StoredStop = antigravityPlugin.thingValue(AntigravityKind, "stopped", {
	version: 1,
	schema: union([Stopped, nul()]),
	empty: null,
});

/** The signed-in agy's models, one list for the Pi. */
const Catalog = antigravityPlugin.local("catalog", {
	version: 1,
	params: {},
	members: {
		cli: Cli,
		gemini: ModelRows,
		all: ModelRows,
		refreshed: ModelsRefreshedAt,
		refresh: method(obj({})),
		definition: method(obj({ model: ModelId }), unknown()),
	},
});

type Listing = {
	readonly cli: Cli;
	readonly models: readonly AntigravityModel[];
	readonly refreshed: ModelsRefreshedAt;
};
const EMPTY: Listing = { cli: "checking", models: [], refreshed: { kind: "never" } };

export default defineFacet((host, self) => {
	host.serve(
		Catalog,
		(_params, self) => {
			const persons = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons;
			const listing = self.writable<Listing>(EMPTY);
			let reading: AbortController | undefined;
			const refresh = async (ctx: Ctx<PiRoamPrincipal>): Promise<Cli | "superseded"> => {
				reading?.abort();
				if (persons.value.length !== 1) {
					listing.set({ ...EMPTY, cli: "shared" });
					return "shared";
				}
				const mine = new AbortController();
				reading = mine;
				const signal =
					ctx.abortSignal === undefined ? mine.signal : AbortSignal.any([ctx.abortSignal, mine.signal]);
				const models = await readModels(signal);
				if (mine.signal.aborted) return "superseded";
				if (models.length > 0)
					listing.set({ cli: "ready", models, refreshed: { kind: "refreshed", at: epochNow() } });
				else if (listing.value.models.length === 0) listing.set({ ...EMPTY, cli: "unavailable" });
				return models.length > 0 ? "ready" : "unavailable";
			};
			self.on(persons, async (_now, ctx) => void (await refresh(ctx)));
			const rows = (only: (model: AntigravityModel) => boolean) =>
				modelRows(
					self,
					self.derive([listing], ([{ models }]) => models.filter(only).map(modelInfo)),
				);
			return {
				cli: self.derive([listing], ([{ cli }]) => cli),
				gemini: rows(({ id }) => isGemini(id)),
				all: rows(() => true),
				refreshed: self.derive([listing], ([{ refreshed }]) => refreshed),
				refresh: async (_args, ctx) => {
					const came = await refresh(ctx);
					ctx.abortSignal?.throwIfAborted();
					if (came !== "ready") throw notReady(came);
					return null;
				},
				definition: async ({ model }) => {
					const found = listing.value.models.find(({ id }) => id === model);
					return found === undefined ? null : modelDefinition(found);
				},
			};
		},
		{ linger: 600_000 },
	);
	self.contribute(ModelDefinitions, [
		{
			kind: AntigravityKind.name,
			definition: async (_provider, model, ctx) => {
				const catalog = await ctx.get(Catalog, {});
				return ((await catalog.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
			},
		},
	]);
	serveRequestTypes(self, [ApprovalRequest]);
	thingServer(host, AntigravityKind, {
		policy: { restrict: {} },
		values: [StoredSettings, StoredStop],
		making: async ({ by }, ctx) => {
			await soleOwner(ctx, by);
		},
		implement: ({ thing, self }) => {
			const catalog = self.get(Catalog, {});
			const settings = StoredSettings.at(self, thing);
			const stopped = StoredStop.at(self, thing);
			const gemini = self.list("gemini", catalog.gemini).value;
			const all = self.list("all", catalog.all).value;
			return {
				cli: self.derive([catalog.cli], ([cli]) => cli),
				settings: settings.value,
				stopped: stopped.value,
				info: self.derive(
					[catalog.cli],
					([cli]): ModelProviderInfo => ({
						providerType: PROVIDER_TYPE as ProviderTypeId,
						providerName: "Antigravity",
						method: "oauth",
						status: cli === "ready" || cli === "checking" ? "signedIn" : "signInAgain",
						catalog: { kind: "listed" },
					}),
				),
				models: self.derive([settings.value, gemini, all], ([{ claude }, some, every]) => (claude ? every : some)),
				modelsRefreshedAt: self.derive([catalog.refreshed], ([at]) => at),
				refreshModels: (_args, ctx) => catalog.refresh({}, ctx),
				refresh: (ctx) => catalog.refresh({}, ctx),
				configure: (change, ctx) => settings.update((now) => ({ ...now, ...change }), ctx),
				stop: ({ reason }, ctx) => stopped.update((now) => now ?? { reason, at: epochNow() }, ctx),
				clearStop: (ctx) => stopped.update(() => null, ctx),
				authorize: async (_args, ctx) => {
					const cli = await until(catalog.cli, (now) => now !== "checking", ctx);
					await soleOwner(ctx);
					if (stopped.value.value !== null) throw stoppedByGoogle(stopped.value.value.reason);
					if (cli !== "ready") throw notReady(cli ?? "unavailable");
					return { auth: { baseUrl: "acp://antigravity" }, source: "Antigravity CLI" };
				},
				signInAgain: async () => {
					throw invalid("args", "antigravity: sign in with agy", { message: messages.message("unavailable") });
				},
				// A turn is work, so no request of Pi's own may repeat one.
				promptCache: constant({ retention: "short" as const, warm: false }),
				setPromptCache: async () => {
					throw invalid("args", "antigravity: agy keeps its own cache", { message: messages.message("cache") });
				},
			};
		},
	});
});

/** The one person of this Pi, whose Google plan agy uses. */
async function soleOwner(ctx: Ctx<PiRoamPrincipal>, by?: { readonly kind: string; readonly person?: PersonId }) {
	const { persons } = await ctx.get(RolePersons, { workspace: PI_WORKSPACE });
	const [person] = persons.value;
	if (person !== undefined && persons.value.length === 1 && (by === undefined || by.person === person)) {
		const access = await ctx.get(OwnerAccess, { callerKey: callerKey({ kind: "person", person, name: "" }) });
		if (access.owner.value) return;
	}
	throw forbidden("antigravity: this Pi has more than one person", { message: messages.message("shared") });
}

function notReady(cli: Cli | "superseded") {
	const word = cli === "superseded" || cli === "shared" ? cli : "unavailable";
	return new PluginError(antigravityPlugin.id(word), `antigravity: ${word}`, { message: messages.message(word) });
}

function stoppedByGoogle(reason: string) {
	return new PluginError(antigravityPlugin.id("stopped"), `Antigravity is stopped: ${reason}`, {
		message: messages.message("stopped", reason),
	});
}
