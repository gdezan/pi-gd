// A stand-in for Google's `agy` that does what a test's script says, and the real Antigravity plugin on top of it.
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Context, PiRoamPrincipal, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { ids, type TestServer } from "@earendil-works/pi-roam/v1/testing";
import { AntigravityKind } from "../../plugins/antigravity/contract.ts";

const plugins = join(import.meta.dirname, "..", "..", "plugins");
/** What a `testServer` loads for it. */
export const TEST_ANTIGRAVITY = [join(plugins, "antigravity"), join(plugins, "questions")] as const;

export type Step = { readonly [step: string]: unknown };
export type Frame = {
	readonly t: number;
	readonly pid: number;
	readonly dir: "in" | "out" | "note";
	// biome-ignore lint/suspicious/noExplicitAny: a frame is whatever JSON the two sides sent.
	readonly frame: any;
};

let fake: string;
const ENV = ["FAKE_AGY", "ANTIGRAVITY_TEST_PACE", "PATH"] as const;
let before: Partial<Record<(typeof ENV)[number], string | undefined>> | undefined;

/** Puts the stand-in on the PATH; call it before the server starts, whose workers inherit it, and `dropAgy` after. */
export async function fakeAgy(pace = 1): Promise<void> {
	before = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
	fake = await mkdtemp(join(tmpdir(), "fake-agy-"));
	const bin = join(fake, "bin");
	await mkdir(bin);
	const script = join(import.meta.dirname, "fake-agy.mjs");
	await writeFile(join(bin, "agy"), `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`);
	await chmod(join(bin, "agy"), 0o755);
	await writeFile(join(fake, "frames.jsonl"), "");
	process.env.FAKE_AGY = fake;
	process.env.ANTIGRAVITY_TEST_PACE = String(pace);
	process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;
}

/** Takes the stand-in away again, once the server is closed. */
export async function dropAgy(): Promise<void> {
	if (before === undefined) return;
	for (const name of ENV) {
		if (before[name] === undefined) delete process.env[name];
		else process.env[name] = before[name];
	}
	before = undefined;
	await rm(fake, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** Makes every hook take `seconds` to answer, as every other command does then. */
export async function slowHooks(seconds: number): Promise<void> {
	const shell = join(fake, "bin", "sh");
	await writeFile(shell, `#!/bin/sh\ntouch '${join(fake, "proving")}'\nsleep ${seconds}\nexec /bin/sh "$@"\n`);
	await chmod(shell, 0o755);
}
/** Resolves once a hook runs slowly. */
export async function proving(): Promise<void> {
	while (!(await readFile(join(fake, "proving")).then(Boolean, () => false)))
		await new Promise((resolve) => setTimeout(resolve, 20));
}
/** `lose-hooks`: the hook file is gone once the session is open; `slow`: how many ms a session takes to open. */
export const trouble = (what: "lose-hooks" | "slow", value = "") => writeFile(join(fake, what), value);

/** What the stand-in does, one list of steps for each prompt. */
export const script = (...turns: readonly (readonly Step[])[]) =>
	writeFile(join(fake, "script.json"), JSON.stringify(turns));
export const frames = async (): Promise<Frame[]> =>
	(await readFile(join(fake, "frames.jsonl"), "utf8"))
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line) as Frame);
/** What Pi sent as `method`. */
export const sent = async (method: string) =>
	(await frames())
		.filter(({ dir, frame }) => dir === "in" && frame.method === method)
		.map(({ frame }) => frame.params);
/** The text of each prompt. */
export const prompts = async (): Promise<string[]> =>
	(await sent("session/prompt")).map(({ prompt }) =>
		prompt.map((block: { text?: string }) => block.text ?? "[image]").join("\n"),
	);
type Request = { model?: { modelId: string }; tools?: string[]; callable?: string[]; background?: string };
/** What each request of any model was given, by the probe plugin. */
export const requests = async (): Promise<Request[]> =>
	(await readFile(join(fake, "requests.jsonl"), "utf8"))
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
/** What Pi's tools answered. */
export const answers = async (): Promise<string[]> =>
	(await readFile(join(fake, "pi.jsonl"), "utf8"))
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line) as string);

/** Adds Antigravity to `workspace` as a person who accepted its notice, and gives a model of it. */
export async function makeAntigravity(
	server: Pick<TestServer, "host">,
	workspace: WorkspaceId,
	{ person }: Extract<PiRoamPrincipal, { kind: "person" }>,
	context: Context,
): Promise<ModelChoice> {
	const input = { accepted: true } as const;
	const by = { kind: "person", person } as const;
	const { thing } = await server.host.root(
		async (ctx) =>
			makeThing(await ctx.get(Things, {}), AntigravityKind, { workspace, name: "Antigravity", input, by }, ctx),
		context,
	);
	return { provider: thing, model: ids.model("gemini-helium"), thinking: "low" };
}
