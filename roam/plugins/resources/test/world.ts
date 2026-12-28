// A real server whose sessions are real threads: each message can carry a script that the thread's agent then runs. Their
// machines use the real `heavy`, with a lock of the test's own.
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { LimitedProvider, scripted } from "../../../test/limited/contract.ts";
import { SecondMachine } from "../../../test/second-machine/contract.ts";
import { type LimitsChange, type Reservation, ResourcesKind } from "../contract.ts";
import { KEEP_MS } from "../heavy.ts";

const PLUGIN = join(import.meta.dirname, "..");
const TEST_PLUGINS = ["limited", "second-machine"].map((name) => join(PLUGIN, "../../test", name));

const heavy = [...(process.env.PATH ?? "").split(delimiter), join(homedir(), ".local/bin")]
	.map((folder) => join(folder, "heavy"))
	.find((path) => existsSync(path));
export const HEAVY_SKIP = heavy === undefined ? "this computer has no `heavy`" : false;

/**
 * The installed `heavy` with points where a test can hold it up, each a file in its lock folder: `gate` (before `renew`
 * and `hold`; `gated` says that one waits there; with `once` it closes again behind the next `hold`), `slow` (its slot's
 * keeper runs and is not recorded yet; `publishing` says so) and `broken` (`release` fails).
 */
function heavyWithStops(): string {
	const put = (text: string, at: string, added: string) => {
		if (text.split(at).length !== 2) throw new Error(`heavy changed: ${at}`);
		return text.replace(at, () => added);
	};
	// biome-ignore lint/suspicious/noTemplateCurlyInString: it is Bash.
	const start = 'case "${1:-}" in\n_watch)';
	const recorded = `  printf '%s %s\\n' "$!" "$session" >"$holder"`;
	const held = put(
		readFileSync(heavy!, "utf8"),
		start,
		`case "\${1:-}" in renew | hold) while [ -e "$dir/gate" ]; do touch "$dir/gated"; sleep 0.1; done ;; esac
if [ "\${1:-}" = hold ] && [ -e "$dir/once" ]; then mv "$dir/once" "$dir/gate"; fi
if [ "\${1:-}" = release ] && [ -e "$dir/broken" ]; then exit 1; fi
${start}`,
	);
	return put(
		held,
		recorded,
		`  if [ -e "$dir/slow" ]; then keeper=$!; touch "$dir/publishing"; sleep 3; printf '%s %s\\n' "$keeper" "$session" >"$holder"; else
${recorded}
  fi`,
	);
}

function heavyProcesses(folder: string): number[] {
	const find = `for pid in $(grep -lsFxz "HEAVY_DIR=$0" /proc/[0-9]*/environ | cut -d/ -f3); do
		if grep -qsxz -e hold -e heavy-hold "/proc/$pid/cmdline"; then echo "$pid"; fi
	done`;
	return spawnSync("bash", ["-c", find, folder], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).map(Number);
}

type Call = Ctx<PiRoamPrincipal>;
export type World = Awaited<ReturnType<typeof world>>;

export async function world() {
	const base = realpathSync.native(mkdtempSync(join(tmpdir(), "resources-")));
	const places = {
		here: join(base, "heavy"),
		there: join(base, "heavy-there"),
		home: join(base, "home"),
		bin: join(base, "bin"),
	};
	for (const place of Object.values(places)) mkdirSync(place);
	const before = { ...process.env };
	Object.assign(process.env, {
		HEAVY_DIR: places.here,
		HEAVY_MIN_FREE_GB: "0",
		PATH: `${places.bin}${delimiter}${process.env.PATH}`,
	});
	if (heavy !== undefined) {
		writeFileSync(join(places.bin, "heavy"), heavyWithStops());
		chmodSync(join(places.bin, "heavy"), 0o755);
	}
	delete process.env.T3CODE_THREAD_ID;
	delete process.env.PI_SESSION_ID;

	/** The scheduler's waits until it makes sure of a held slot again: nothing else here waits exactly that long. */
	const checks = new Set<() => void>();
	const { setTimeout: setTimer } = globalThis;
	globalThis.setTimeout = Object.assign(
		(run: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
			const timer = setTimer(run, ms, ...args);
			if (ms === KEEP_MS)
				checks.add(() => {
					clearTimeout(timer);
					run(...args);
				});
			return timer;
		},
		{ __promisify__: setTimer.__promisify__ },
	) as typeof setTimeout;

	let t: TestServer = await testServer({ plugins: [PLUGIN, ...TEST_PLUGINS] }, context);
	const person = await owner(t, context);
	const by = { kind: "person", person: person.person } as const;
	const asServer = <T>(run: (ctx: Call) => Promise<T>) => t.host.root(run, context);
	const as = async <T>(run: (ctx: Call) => Promise<T>) => (await t.client(person, context)).root(run, context);
	const { pi, model } = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const workspace = await things.pi({}, ctx);
		const input = { type: "anthropic", token: "claude-token" };
		const made = await makeThing(things, LimitedProvider, { workspace, name: "Claude", input, by }, ctx);
		const choice: ModelChoice = {
			provider: made.thing as ProviderId,
			model: ids.model("claude-sonnet-4-6"),
			thinking: "off",
		};
		const second = { home: places.home, heavyDir: places.there };
		await makeThing(things, SecondMachine, { workspace, name: "Second", input: second, by }, ctx);
		return { pi: workspace, model: choice };
	});

	const mainOf = async (session: SessionId, ctx: Call) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the agent", ctx));
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
		return (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	};

	/** The queue as a person may read it, once `done`. */
	const queue = (what: string, done: (list: readonly Reservation[]) => boolean) =>
		as(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: pi, kind: ResourcesKind.name, from: "" });
			const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the queue", ctx));
			const thing = await ctx.get(ResourcesKind.contract, { workspace: pi, thing: idOf(ResourcesKind, rows[0]!)! });
			return until(withTicks(thing, "read")!.reservations, done, within(what, ctx));
		});

	/**
	 * Calls `see` with the queue at each change, until the answered function is called. It watches inside the server: a
	 * client may miss a state that lasts a few milliseconds.
	 */
	const watchQueue = async (see: (list: readonly Reservation[]) => void) => {
		const over = Promise.withResolvers<void>();
		const started = Promise.withResolvers<void>();
		const done = asServer(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: pi, kind: ResourcesKind.name, from: "" });
			const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the queue", ctx));
			const thing = await ctx.get(ResourcesKind.contract, { workspace: pi, thing: idOf(ResourcesKind, rows[0]!)! });
			const watch = await withTicks(thing, "read")!.reservations.watch(ctx);
			watch.start(async (call) => {
				if (call.kind === "value") see(call.value);
			});
			started.resolve();
			await over.promise;
			await watch.stop();
		});
		await Promise.race([started.promise, done]);
		return () => {
			over.resolve();
			return done;
		};
	};

	/** A conversation's messages as `role: text`, once `done`. */
	const lines = (session: SessionId, what: string, done: (all: readonly string[]) => boolean, of?: ConversationKey) =>
		as(async (ctx) => {
			const conversation = of ?? (await mainOf(session, ctx));
			const held = withTicks(await ctx.get(AgentConversation, { session, conversation }), "read")!;
			const linesOf = (view: unknown) =>
				((view as ConversationView | null)?.entries ?? []).flatMap((entry) =>
					(entry.model ?? []).map((message) => {
						const { content } = message as { content?: string | { type: string; text?: string }[] };
						const text = typeof content === "string" ? content : content?.map((part) => part.text ?? "").join("");
						return `${message.role}: ${text}`;
					}),
				);
			return linesOf(await until(held.view, (now) => done(linesOf(now)), within(what, ctx)));
		});

	const say = (session: SessionId, text: string) =>
		as(async (ctx) => {
			const conversation = await ctx.get(AgentConversation, { session, conversation: await mainOf(session, ctx) });
			await withTicks(conversation, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});

	/** Runs `code` as the session's agent, with the plugin's tools as `t`, and answers what it returned. */
	const run = async <T>(session: SessionId, code: string): Promise<T> => {
		const mark = `run-${uuidv7()}`;
		const whole = `const t = tools.gdezan.resources.machines; const failed = (call) => call.then(() => "done", String);
			const value = await (async () => { ${code} })(); return { mark: "${mark}", value };`;
		await say(session, scripted({ code: whole }));
		const isAnswer = (line: string) => line.startsWith("toolResult:") && line.includes(mark);
		const line = (await lines(session, `the answer of ${code}`, (all) => all.some(isAnswer))).find(isAnswer)!;
		return (JSON.parse(line.slice(line.indexOf("{"))) as { value: T }).value;
	};

	const heavyEnv = { ...process.env, HEAVY_WAIT: "0" };
	return {
		pi: pi as WorkspaceId,
		places,
		thread: (name: string) =>
			asServer(async (ctx) => {
				const made = { workspace: pi, name, input: { model }, by };
				return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, made, ctx)).workspace);
			}),
		archive: (session: SessionId, archived = true) =>
			as(async (ctx) => {
				const above = withTicks(await ctx.get(Workspace, { workspace: pi }), "move")!;
				await above.archiveWorkspace({ workspace: session, archived }, ctx);
			}),
		/** A person's Stop. */
		stopAgent: (session: SessionId) =>
			as(async (ctx) => {
				const conversation = await ctx.get(AgentConversation, {
					session,
					conversation: await mainOf(session, ctx),
				});
				await withTicks(conversation, "stop")!.abort(ctx);
			}),
		/** A person takes This device from a session's agents. */
		revoke: (session: SessionId) =>
			as(async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: pi, kind: Machine.name, from: "" });
				const { rows } = await until(things.list, (now) => now.rows.length > 1, within("the machines", ctx));
				const { thing } = rows.find(({ name }) => name !== "Second")!;
				const share = withTicks(await ctx.get(Workspace, { workspace: pi }), "share")!;
				await share.setRole({ party: { kind: "agent", session }, role: "none", thing }, ctx);
			}),
		/**
		 * What becomes of the session workers that start from now on: none can, or each hangs until `normal`
		 * (`normal-from-now` leaves those hanging).
		 */
		startWorkers: (how: "normal" | "normal-from-now" | "fail" | "hang") => {
			const hang = join(base, "hang");
			writeFileSync(`${hang}.cjs`, `while (require("node:fs").existsSync(${JSON.stringify(hang)}));`);
			if (how === "hang") writeFileSync(hang, "");
			if (how === "normal") rmSync(hang, { force: true });
			const options =
				how === "fail" ? "--no-such-option" : how === "hang" ? `--require ${hang}.cjs` : before.NODE_OPTIONS;
			if (options === undefined) delete process.env.NODE_OPTIONS;
			else process.env.NODE_OPTIONS = options;
		},
		startingWorkers: async () =>
			Object.values(await t.workers(context)).filter(({ status }) => status === "starting").length,
		/** Waits until only `count` sessions' workers are awake. */
		workersLeft: async (count: number) => {
			while (Object.keys(await t.workers(context)).length > count) await sleep(100);
		},
		/** Lets the check of a held slot, due every ten minutes, come now. */
		checkSlots: async () => {
			while (checks.size === 0) await sleep(20);
			for (const run of checks) run();
			checks.clear();
		},
		/** What `heavy` recorded, such as `held` and `released`, in order. */
		heavyEvents: () =>
			readFileSync(join(places.here, "heavy.log"), "utf8")
				.split("\n")
				.map((line) => line.split("\t")[1]),
		/** A person changes limits on This device: the server looks at the queue at once. */
		setLimits: (change: LimitsChange) =>
			as(async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: pi, kind: ResourcesKind.name, from: "" });
				const { rows } = await until(things.list, (now) => now.rows.length > 0, within("the queue", ctx));
				const thing = await ctx.get(ResourcesKind.contract, {
					workspace: pi,
					thing: idOf(ResourcesKind, rows[0]!)!,
				});
				const machines = await ctx.get(ThingsList, { workspace: pi, kind: Machine.name, from: "" });
				const all = await until(machines.list, (now) => now.rows.length > 1, within("the machines", ctx));
				const machine = idOf(Machine, all.rows.find(({ name }) => name !== "Second")!)!;
				await withTicks(thing, "edit")!.setLimits({ machine, change }, ctx);
			}),
		/** Holds `heavy` up at a point of `heavyWithStops`, or lets it go on. */
		point: (name: "gate" | "once" | "slow" | "broken", on: boolean) =>
			on ? writeFileSync(join(places.here, name), "") : rmSync(join(places.here, name), { force: true }),
		/** The processes that wait for this test's `heavy` slot or keep it. */
		heavyProcesses: () => heavyProcesses(places.here),
		queue,
		watchQueue,
		lines,
		say,
		run,
		/** `heavy` as another program on the machine runs it, outside Pi. */
		outside: (...args: string[]) => {
			const { status, stdout, stderr } = spawnSync("heavy", args, { cwd: base, env: heavyEnv, encoding: "utf8" });
			return { status, said: `${stdout}${stderr}`.trim() };
		},
		/** The same, left waiting until `heavy` lets it run. */
		outsideWaiting: (...command: string[]): ChildProcess =>
			spawn("heavy", ["run", "--wait", ...command], { cwd: base, env: heavyEnv, stdio: "ignore" }),
		/** The errors the server reported. */
		errors: () => t.errors,
		stop: () => t.stop(context),
		restart: async (meanwhile: () => void = () => {}) => {
			await t.stop(context);
			meanwhile();
			t = await t.restart(context);
		},
		/** Ends every hold of `heavy`, as a crash or a restart of the machine's services does. */
		loseSlot: () => {
			execFileSync("bash", ["-c", 'kill "$(cut -d" " -f1 "$0")"', join(places.here, "heavy.holder")]);
		},
		close: async () => {
			try {
				await t.close(context);
			} finally {
				for (const pid of [places.here, places.there].flatMap(heavyProcesses)) process.kill(pid, "SIGKILL");
				globalThis.setTimeout = setTimer;
				process.env = before;
				rmSync(base, { recursive: true, force: true });
			}
		},
	};
}
