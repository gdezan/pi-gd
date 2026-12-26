// One check of every model provider that lives in Pi, as the server: each with its own sign-in, given by Pi for this use.
import {
	type Context,
	type Ctx,
	epochNow,
	type Host,
	idOf,
	isChordError,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	type ThingListRow,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import type { thingAs } from "@earendil-works/pi-roam/v1/server";
import { AGY_MS, readAntigravity } from "./antigravity-cli.ts";
import { readCodex } from "./codex-cli.ts";
import type { Account } from "./contract.ts";
import { NoReading, type Reading, readAnthropic, readOpenCodeGo } from "./readers.ts";

/** Holds a provider of any kind through the interface (`thingAs`), where it lives. */
export type OpenProvider = ReturnType<typeof thingAs<typeof ModelProvider>>;

const READ_MS = 15_000;

type Reader = {
	/** Whether only a subscription has limits; an API key is billed by use. */
	readonly subscription: boolean;
	/** The reading's time limit, where it isn't `READ_MS`. */
	readonly ms?: number;
	read(key: () => Promise<string>, signal: AbortSignal): Promise<Reading>;
};

const codex: Reader = { subscription: true, read: (_key, signal) => readCodex(signal) };
const READERS: Readonly<Record<string, Reader>> = {
	anthropic: { subscription: true, read: async (key, signal) => readAnthropic(await key(), signal) },
	openai: codex,
	"openai-codex": codex,
	// `agy` owns its login, whatever the provider's own sign-in says.
	antigravity: { subscription: false, ms: AGY_MS, read: (_key, signal) => readAntigravity(signal) },
	"opencode-go": { subscription: false, read: async (key, signal) => readOpenCodeGo(await key(), signal) },
};

/** The limits of the providers in `rows` now, without those that have none anyone can read (`READERS`). One that can't be read now keeps those of `before`, with a note. */
export function checkUsage(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	open: OpenProvider,
	rows: readonly ThingListRow[],
	before: readonly Account[],
	context: Context,
): Promise<Account[]> {
	return host.root(async (root) => {
		const accounts = rows.map(async (row): Promise<Account | undefined> => {
			const provider = idOf(ModelProvider, row);
			if (provider === undefined) return undefined;
			const account = { provider, kind: row.kind, name: row.name };
			try {
				const reading = await readProvider(open, provider, root);
				return reading === undefined ? undefined : { ...account, ...reading, sampledAt: epochNow() };
			} catch (error) {
				if (!(error instanceof NoReading)) reportError(`provider-usage: reading ${row.kind}`, error, root);
				const known = error instanceof NoReading ? error : new NoReading("Could not read its usage");
				const last = known.lasting ? undefined : before.find((each) => each.provider === provider);
				const none = { sampledAt: null, limits: [], plan: null, resetCredits: null };
				return { ...(last ?? none), ...account, note: known.message, link: known.link };
			}
		});
		return (await Promise.all(accounts)).filter((account) => account !== undefined);
	}, context);
}

async function readProvider(
	open: OpenProvider,
	thing: Account["provider"],
	root: Ctx<PiRoamPrincipal>,
): Promise<Reading | undefined> {
	const held = await open({ workspace: PI_WORKSPACE, thing }, root);
	const info = await until(withTicks(held, "read")!.info, () => true, root);
	const reader = READERS[info.providerType];
	if (reader === undefined) return undefined;
	if (reader.subscription && info.method !== "oauth")
		throw new NoReading("No limits with an API key", { lasting: true });
	if (info.status === "signInAgain") throw new NoReading("Sign in to it again");
	const key = async () => {
		const { auth } = await withTicks(held, "use")!
			.authorize({}, root)
			.catch((error: unknown) => {
				if (error instanceof PluginError || isChordError(error, "forbidden"))
					throw new NoReading("Pi could not use its sign-in");
				throw error;
			});
		if (auth.apiKey === undefined) throw new NoReading("Pi could not use its sign-in");
		return auth.apiKey;
	};
	const timeout = AbortSignal.timeout(reader.ms ?? READ_MS);
	const signal = root.abortSignal === undefined ? timeout : AbortSignal.any([root.abortSignal, timeout]);
	return reader.read(key, signal);
}
