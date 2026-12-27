// Git for a helper that only reads: no shell, only the options listed here, and none of the programs a repository or a
// person's settings can make git start.
import { arr, described, int, invalid, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";

/** They can show changes, through programs that a repository's attributes name. */
const SHOWS_CHANGES = ["--no-ext-diff", "--no-textconv"];
const OF_CHANGES =
	/^(-p|--patch|--no-patch|-s|--stat|--numstat|--shortstat|--name-only|--name-status|--summary|--cached|--staged|--merge-base|-w|-b|-M|-C|--find-renames|-R|--exit-code|--check|--word-diff|--no-color|--full-index|-U\d+|--unified=\d+|--diff-filter=\w+)$/;
const OF_COMMITS =
	/^(-\d+|-n\d+|--max-count=\d+|--skip=\d+|--oneline|--graph|--decorate|--no-decorate|--all|--branches|--tags|--remotes|--merges|--no-merges|--first-parent|--reverse|--topo-order|--date-order|--follow|--left-right|--cherry-pick|--cherry-mark|--ancestry-path|--not|--count|--parents|--abbrev-commit|-i|-E|-F|--all-match|--pickaxe-all|--pickaxe-regex|-[SGL].+|--(since|until|after|before|author|committer|grep|format|pretty|date|abbrev)=.*)$/;

/**
 * The options of each verb. None takes the argument after it as its value, so the first `--` always ends the options, and
 * git's own shortened names are not among them.
 */
const VERBS: Readonly<Record<string, { readonly options: readonly RegExp[]; readonly adds?: readonly string[] }>> = {
	blame: { options: [/^(-L.+|-w|-M|-C|-s|-e|-l|-p|--porcelain|--date=.*)$/], adds: ["--no-textconv"] },
	"cat-file": { options: [/^-[tspe]$/] },
	describe: { options: [/^(--tags|--all|--always|--long|--contains|--abbrev=\d+|--match=.*)$/] },
	diff: { options: [OF_CHANGES], adds: [...SHOWS_CHANGES, "--ignore-submodules=all"] },
	grep: {
		options: [
			/^(-[aiInlLcwEFGPhHoqrvWz]+|-e.+|-[ABCm]\d+|--no-index|--cached|--untracked|--count|--and|--or|--not|--all-match|--heading|--break)$/,
		],
		adds: ["--no-textconv"],
	},
	log: { options: [OF_COMMITS, OF_CHANGES], adds: SHOWS_CHANGES },
	"ls-files": {
		options: [/^(-[cdmosuzt]+|--cached|--deleted|--modified|--others|--stage|--unmerged|--exclude-standard)$/],
	},
	"ls-tree": { options: [/^(-[rtdlz]+|--name-only|--long|--full-tree|--full-name)$/] },
	"merge-base": { options: [/^(-a|--all|--is-ancestor|--fork-point|--octopus|--independent)$/] },
	"rev-list": { options: [OF_COMMITS] },
	"rev-parse": {
		options: [
			/^(--short|--short=\d+|--verify|--quiet|--abbrev-ref|--symbolic-full-name|--show-toplevel|--show-prefix|--git-dir|--git-common-dir|--is-inside-work-tree)$/,
		],
	},
	shortlog: { options: [/^-[sne]+$/, OF_COMMITS] },
	show: { options: [OF_COMMITS, OF_CHANGES], adds: SHOWS_CHANGES },
	status: {
		options: [
			/^(-s|-b|-sb|-z|--short|--branch|--porcelain|--porcelain=v[12]|--ignored|-u(no|normal|all)|--show-stash)$/,
		],
		adds: ["--ignore-submodules=all"],
	},
};
const TIMEOUT_S = 60;
const MAX_CHARS = 200_000;

/** Settings that make git start a program, as those that start none. */
const QUIET: readonly (readonly [string, string])[] = [
	["core.fsmonitor", "false"],
	["core.hooksPath", "/dev/null"],
	["log.showSignature", "false"],
	...["gpg.program", "gpg.openpgp.program", "gpg.ssh.program", "gpg.x509.program"].map(
		(key) => [key, "false"] as const,
	),
];
/** The same for the filters with these `keys`, which git runs on changed files. */
const withoutFilters = (keys: readonly string[]) =>
	keys.map((key) => [key, key.endsWith(".required") ? "false" : ""] as const);

/** Above every settings file. A missing object is not fetched. */
const envOf = (settings: readonly (readonly [string, string])[]) => ({
	GIT_TERMINAL_PROMPT: "0",
	GIT_NO_LAZY_FETCH: "1",
	GIT_TRACE: "0",
	GIT_CONFIG_COUNT: String(settings.length),
	...Object.fromEntries(
		settings.flatMap(([key, value], at) => [
			[`GIT_CONFIG_KEY_${at}`, key],
			[`GIT_CONFIG_VALUE_${at}`, value],
		]),
	),
});

export const readGit = () =>
	defineTool({
		name: "read-git",
		description:
			`Runs one git command that only reads, in your folder or in \`folder\`: \`args\` is the verb (${Object.keys(VERBS).join(", ")}) ` +
			'and its arguments, as in ["diff", "main...HEAD", "--", "src"]. It is no shell, and takes git\'s common reading ' +
			'options, each with its value attached: "-n5", "-U3", "--format=%s". To search files git does not ' +
			'follow: ["grep", "--no-index", "-n", "word", "--", "dir"]. Answers `output`, cut at its end when it is long.',
		parameters: obj({
			args: arr(str(), { min: 1 }),
			folder: opt(described(str(), "A full path")),
		}),
		structuredOutputSchema: obj({ exitCode: int(), output: str() }),
		replay: "safe",
		execute: async ({ args, folder }, { env }, context) => {
			if (env === undefined) throw invalid("args", "orchestrate: your conversation works on no machine");
			const [name, ...rest] = args as [string, ...string[]];
			const verb = Object.hasOwn(VERBS, name) ? VERBS[name] : undefined;
			const end = rest.indexOf("--");
			const refused =
				verb === undefined
					? name
					: (end < 0 ? rest : rest.slice(0, end)).find(
							(arg) => arg.startsWith("-") && !verb.options.some((option) => option.test(arg)),
						);
			if (refused !== undefined)
				throw invalid(
					"args",
					`orchestrate: ${refused} is not offered here; this tool only reads, and a value is attached to its option, as in -n5`,
				);
			const run = async (
				git: readonly string[],
				settings: readonly (readonly [string, string])[],
				max = Number.POSITIVE_INFINITY,
			) => {
				let output = "";
				const ran = await env.exec(
					["git", "--no-pager", "--no-optional-locks", ...git],
					{
						cwd: folder ?? env.cwd,
						timeout: TIMEOUT_S,
						env: envOf(settings),
						onOutput: (text) => {
							if (output.length < max) output += text;
						},
					},
					context,
				);
				if (!ran.ok) throw ran.error;
				return { exitCode: ran.value.exitCode, output: output.slice(0, max) };
			};
			const filters = await run(
				["config", "--null", "--name-only", "--get-regexp", "^filter\\..*\\.(clean|smudge|process|required)$"],
				QUIET,
			);
			// 1: there are none.
			if (filters.exitCode > 1) throw invalid("args", `orchestrate: git can't read its settings: ${filters.output}`);
			const keys = filters.output.split("\0").filter(Boolean);
			return answered(
				await run(
					[name, ...(verb!.adds ?? []), ...rest],
					[...QUIET, ...withoutFilters([...new Set(keys)])],
					MAX_CHARS,
				),
			);
		},
	});
