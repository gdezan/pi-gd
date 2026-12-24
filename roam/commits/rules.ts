// What is written about commits where a session works: the files its agents read (AGENTS.md and the like, found as Pi
// Roam finds them), the instructions people wrote in Pi, and the repository's own setup for commit messages.
import { type Context, withTicks } from "@earendil-works/pi-roam/v1";
import { AgentsFilesKind, type AgentsFilesSwitches, InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { type ExecutionEnv, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing, Holding } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Machine } from "./git.ts";

/** Pi Roam's names for an agents file, in its order: a folder's first one counts. */
const AGENTS_FILES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];
const GLOBAL = "~/.config/pi";
const COMMITLINT = [
	".commitlintrc",
	".commitlintrc.json",
	".commitlintrc.yaml",
	".commitlintrc.yml",
	".commitlintrc.js",
	".commitlintrc.cjs",
	".commitlintrc.mjs",
	".commitlintrc.ts",
	"commitlint.config.js",
	"commitlint.config.cjs",
	"commitlint.config.mjs",
	"commitlint.config.ts",
];
const CONTRIBUTING = ["CONTRIBUTING.md", ".github/CONTRIBUTING.md", "docs/CONTRIBUTING.md"];
const RULES_MAX = 12_000;

export type Rule = { readonly from: string; readonly text: string };

type Held = Holding | undefined | null;

// What the agents hold is read, never taken on as a harness part: a kind has one part, and a second one would take the
// prompt plugin's place, and with it these texts out of the agents' own prompt.
const NO_FILES: AgentsFilesSwitches = { serverGlobal: false, machineGlobal: false, workingFolder: false };

/** A kind's slot holds only things of that kind, which the registry's type can't say. */
const heldOf = <K extends typeof AgentsFilesKind | typeof InstructionsKind>(held: Held, kind: K) =>
	(held?.things.get(kind.name) ?? []) as unknown as readonly HeldThing<K>[];

/** Which agents files count, as the session's nearest AGENTS.md files setting has it. */
export function switchesIn(held: Held): AgentsFilesSwitches {
	const nearest = heldOf(held, AgentsFilesKind).at(-1);
	const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
	if (read === undefined) return NO_FILES;
	return {
		serverGlobal: read.serverGlobal.value,
		machineGlobal: read.machineGlobal.value,
		workingFolder: read.workingFolder.value,
	};
}

/** The instructions people wrote in Pi for the agents here, the farthest place's first. */
export function writtenIn(held: Held): readonly Rule[] {
	return heldOf(held, InstructionsKind)
		.toSorted((a, b) => b.depth - a.depth)
		.map(({ ref }) => ({ from: ref.name.value, text: withTicks(ref, "read")?.text.value ?? "" }));
}

/** The rules for commits in the repository at `root` for work in `folder`, from the widest to the nearest. */
export async function rulesFor(
	git: Machine,
	{ root, folder }: { readonly root: string; readonly folder: string },
	written: readonly Rule[],
	switches: AgentsFilesSwitches,
	context: Context,
): Promise<readonly Rule[]> {
	const env = git.files;
	const here = new NodeExecutionEnv({ cwd: "/" });
	const [server, machine, folders, own] = await Promise.all([
		switches.serverGlobal ? agentsFile(here, GLOBAL, context) : undefined,
		switches.machineGlobal && env.id !== here.id ? agentsFile(env, GLOBAL, context) : undefined,
		switches.workingFolder ? foldersTo(env, folder, context) : [],
		repositoryRules(git, root, context),
	]);
	const near = await Promise.all(folders.map((each) => agentsFile(env, each, context)));
	const agents = [server, machine, ...near].filter((rule) => rule !== undefined);
	const global = agents.filter((rule) => rule === server || rule === machine);
	const known = new Set(global.map(({ from }) => from));
	const local = agents.filter((rule) => !global.includes(rule) && !known.has(rule.from));
	const all = [...global, ...written, ...local]
		.map(({ from, text }) => ({ from, text: aboutCommits(text) }))
		.concat(own)
		.filter(({ text }) => text !== "");
	// The nearest are the ones that decide, so what doesn't fit goes from the widest.
	const kept: Rule[] = [];
	let room = RULES_MAX;
	for (const { from, text } of all.reverse()) {
		if (room <= 0) break;
		kept.unshift({ from, text: text.slice(0, room) });
		room -= text.length;
	}
	return kept;
}

async function agentsFile(env: ExecutionEnv, folder: string, context: Context): Promise<Rule | undefined> {
	const at = await env.absolutePath(folder, context);
	if (!at.ok) return undefined;
	for (const name of AGENTS_FILES) {
		const found = await fileAt(env, at.value, name, context);
		if (found !== undefined) return found;
	}
	return undefined;
}

async function fileAt(env: ExecutionEnv, folder: string, name: string, context: Context): Promise<Rule | undefined> {
	const path = await env.joinPath([folder, name], context);
	const read = path.ok ? await env.readTextFile(path.value, context) : undefined;
	return path.ok && read?.ok ? { from: path.value, text: read.value } : undefined;
}

/** `folder` and every folder above it, the topmost first. */
async function foldersTo(env: ExecutionEnv, folder: string, context: Context): Promise<readonly string[]> {
	const folders = [folder];
	for (;;) {
		const parent = await env.joinPath([folders[0]!, ".."], context);
		if (!parent.ok || parent.value === folders[0]) return folders;
		folders.unshift(parent.value);
	}
}

async function repositoryRules(git: Machine, root: string, context: Context): Promise<readonly Rule[]> {
	const first = async (names: readonly string[]) =>
		(await Promise.all(names.map((name) => fileAt(git.files, root, name, context)))).find(
			(rule) => rule !== undefined,
		);
	const [contributing, lint, manifest, template] = await Promise.all([
		first(CONTRIBUTING),
		first(COMMITLINT),
		fileAt(git.files, root, "package.json", context),
		git.ask(["config", "--path", "--get", "commit.template"], context),
	]);
	const message = template === undefined ? undefined : await fileAt(git.files, root, template, context);
	return [
		...(contributing === undefined ? [] : [{ from: contributing.from, text: aboutCommits(contributing.text) }]),
		...(message === undefined ? [] : [message]),
		...(lint === undefined ? [] : [lint]),
		...(manifest === undefined
			? []
			: [{ from: `${manifest.from}, "commitlint"`, text: commitlintIn(manifest.text) }]),
	];
}

function commitlintIn(manifest: string): string {
	try {
		const { commitlint } = JSON.parse(manifest) as { readonly commitlint?: unknown };
		return commitlint === undefined ? "" : JSON.stringify(commitlint);
	} catch {
		return "";
	}
}

const SECTION = /\b(git|commits?|committing|branch(es)?|pull requests?|PRs?|version control)\b/i;
const MENTION = /\b(commits?|committing|branch(es)?|pull requests?|PRs?)\b/i;

/**
 * What a file for agents says about commits: the sections about them whole, and single paragraphs and list items
 * elsewhere. The rest is about how to work, and only costs time here.
 */
export function aboutCommits(text: string): string {
	const kept: string[] = [];
	let within = Number.POSITIVE_INFINITY;
	for (const section of text.replaceAll("\r\n", "\n").split(/^(?=#{1,6} )/m)) {
		const [heading = "", ...rest] = section.split("\n");
		const level = /^#+(?= )/.exec(heading)?.[0].length ?? 0;
		if (level > 0 && level <= within) within = Number.POSITIVE_INFINITY;
		if (level > 0 && SECTION.test(heading)) within = Math.min(within, level);
		if (level > 0 && level >= within) {
			kept.push(section.trim());
			continue;
		}
		const parts = (level > 0 ? rest.join("\n") : section)
			.split(/\n\s*\n|\n(?=[-*+] |\d+\. )/)
			.filter((part) => MENTION.test(part));
		if (parts.length > 0) kept.push([...(level > 0 ? [heading] : []), ...parts].join("\n").trim());
	}
	return kept.join("\n\n");
}
