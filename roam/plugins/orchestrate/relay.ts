// Opt-in experiment record: tracks repeated attempts toward a goal or measured metric, computes the best commit in
// code, and injects a compact handoff into general builder subagents while active. Calling `end_experiment` clears it.
import {
	arr,
	bool,
	type Context,
	described,
	invalid,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { defineDoc, type HookApi } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { orchestratePlugin } from "./plugin.ts";

const PER_ATTEMPT = 8;
const SETTLED_MAX = 40;
/** Keep the newest results so a long experiment's handoff stays short; start and best have their own lines. */
const RESULTS_KEPT = 6;
/** Characters in facts, guesses, open questions and failed tries together. Nothing is dropped unasked. */
const NOTES_MAX = 6_000;

/** One line, so that no log or transcript fits. */
const line = (max: number) => str({ min: 1, max, pattern: "^[^\\r\\n\\u2028\\u2029]*\\S[^\\r\\n\\u2028\\u2029]*$" });
const Line = line(300);
const Lines = arr(Line, { max: PER_ATTEMPT });
/** A branch moves on; a commit stays. */
const Commit = str({ pattern: "^[0-9a-f]{7,64}$" });

const NOTES = {
	facts: opt(
		described(
			arr(obj({ fact: Line, proof: Line }), { max: PER_ATTEMPT }),
			"What was checked and holds at the best result, each with the test, measurement or file that proves it",
		),
	),
	guesses: opt(described(Lines, "What is believed and not checked")),
	open: opt(described(Lines, "Questions and problems that are not solved")),
	failed: opt(described(arr(obj({ tried: Line, why: Line }), { max: PER_ATTEMPT }), "Approaches that did not work")),
};

const Start = obj({
	goal: Line,
	commit: described(Commit, "The commit the first attempt starts from"),
	measure: opt(
		described(
			obj({ what: Line, unit: line(40), better: oneOf("lower", "higher"), start: num() }),
			"What is improved: how it is measured, and its value at `commit`. Left out when tracking a stuck bug with no number",
		),
	),
	...NOTES,
});

const Attempt = obj({
	attempt: described(line(80), "The subagent's name"),
	tried: described(Line, "What it changed or tried"),
	accepted: described(bool(), "Whether its commit was kept after checking"),
	why: described(Line, "What the evidence showed"),
	commit: opt(described(Commit, "Its commit; needed when accepted")),
	value: opt(
		described(num(), "The measured value at its commit; needed when accepted and the experiment has a measure"),
	),
	settled: opt(
		described(
			arr(Line, { max: SETTLED_MAX }),
			"Earlier facts, guesses, open questions and failed tries (its `tried`) that no longer stand or that you say shorter now, word for word",
		),
	),
	...NOTES,
});

type Start = Static<typeof Start>;
type Attempt = Static<typeof Attempt>;
type Notes = { [K in keyof typeof NOTES]: NonNullable<Start[K]> };
type Experiment = {
	goal: string;
	measure: NonNullable<Start["measure"]> | null;
	start: string;
	best: { commit: string; value: number | null; said: string };
	results: { attempt: string; said: string }[];
	attempts: number;
	previous: string | null;
	notes: Notes;
};

// Keeps its doc kind "relay" so existing session stores migrate cleanly; v2 drops pre-upgrade relay records so stale
// goals from the retired relay mode never leak into opt-in experiments or block builder spawns.
const ExperimentDoc = defineDoc<{ relay: Experiment | null; before: Experiment | null }>({
	kind: orchestratePlugin.id("relay"),
	version: 2,
	scope: "session",
	initial: () => ({ relay: null, before: null }),
	migrate: () => ({ relay: null, before: null }),
	checkpointWhen: () => true,
});

export type ActiveExperiment = {
	readonly goal: string;
	readonly bestCommit: string;
	readonly handoff: string;
};

/** The active experiment, if any; `undefined` before `start_experiment` or after `end_experiment`. */
export async function experimentNow(
	api: Pick<HookApi, "snapshot">,
	context: Context,
): Promise<ActiveExperiment | undefined> {
	const current = (await api.snapshot(ExperimentDoc, context))?.relay;
	if (!current) return undefined;
	return { goal: current.goal, bestCommit: current.best.commit, handoff: handoffOf(current) };
}

const Handoff = obj({ handoff: described(str(), "What the next builder subagent gets with its brief") });

export function startExperiment() {
	return defineTool({
		name: "start-experiment",
		scope: "main",
		description:
			"Opens an opt-in record for repeated attempts at a stuck bug or a metric to optimize (one change, one measurement, " +
			"keep or revert). While active, every general builder subagent you spawn gets its compact handoff automatically " +
			"(never `read-` or `review-`). Integrate each accepted best commit before spawning the next try, and call " +
			"`end_experiment` when done so old goals never leak into unrelated subagents. Each text is one line without secrets.",
		parameters: Start,
		structuredOutputSchema: Handoff,
		execute: async (start, api, context) => {
			refuseSecrets(start);
			const experiment = started(start);
			refuseTooLong(experiment.notes);
			await api.commit(async (tx) => {
				Object.assign(await tx.doc(ExperimentDoc), { relay: experiment, before: null });
			}, context);
			return answered({ handoff: handoffOf(experiment) });
		},
	});
}

export function recordAttempt() {
	return defineTool({
		name: "record-attempt",
		scope: "main",
		description:
			"Records one finished attempt (including failed tries) before starting the next subagent, and answers the updated " +
			"handoff. Best result is computed here: an unaccepted or worse attempt becomes a failed try and never replaces best. " +
			"A fact names its proof; anything else is a guess. Re-recording the newest `attempt` corrects it. Refused past " +
			`${NOTES_MAX} characters in notes: settle old items or shorten them. One line per entry, no logs or secrets.`,
		parameters: Attempt,
		structuredOutputSchema: Handoff,
		execute: async (attempt, api, context) => {
			refuseSecrets(attempt);
			const experiment = await api.commit(async (tx) => {
				const doc = await tx.doc(ExperimentDoc);
				if (doc.relay === null)
					throw invalid("args", "orchestrate: there is no active experiment; call start_experiment first");
				const corrects = doc.relay.results.at(-1)?.attempt === attempt.attempt;
				const before = JSON.parse(JSON.stringify(corrects ? doc.before : doc.relay)) as Experiment;
				if (before.results.some((each) => each.attempt === attempt.attempt))
					throw invalid(
						"args",
						`orchestrate: ${attempt.attempt} is recorded already, and only the newest attempt can be corrected`,
					);
				const next = withAttempt(before, attempt);
				refuseTooLong(next.notes);
				Object.assign(doc, { relay: next, before });
				return next;
			}, context);
			return answered({ handoff: handoffOf(experiment) });
		},
	});
}

export function readExperiment() {
	return defineTool({
		name: "read-experiment",
		description:
			"Reads the active experiment handoff as the next builder subagent receives it; empty when no experiment is active.",
		parameters: obj({}),
		structuredOutputSchema: obj({ handoff: opt(str()) }),
		replay: "safe",
		execute: async (_args, api, context) => {
			const active = await experimentNow(api, context);
			return answered({ ...(active === undefined ? {} : { handoff: active.handoff }) });
		},
	});
}

export function endExperiment() {
	return defineTool({
		name: "end-experiment",
		scope: "main",
		description:
			"Closes and clears the active experiment record so later unrelated subagents do not receive its handoff. " +
			"Answers the closing summary (`goal`, `best`, `attempts`) or `{ ended: false }` if none was active.",
		parameters: obj({}),
		structuredOutputSchema: obj({
			ended: bool(),
			goal: opt(str()),
			best: opt(str()),
			attempts: opt(num()),
		}),
		execute: async (_args, api, context) => {
			const prior = await api.commit(async (tx) => {
				const doc = await tx.doc(ExperimentDoc);
				const current = doc.relay ? (JSON.parse(JSON.stringify(doc.relay)) as Experiment) : null;
				Object.assign(doc, { relay: null, before: null });
				return current;
			}, context);
			if (prior === null) return answered({ ended: false });
			return answered({
				ended: true,
				goal: prior.goal,
				best: prior.best.said,
				attempts: prior.attempts,
			});
		},
	});
}

const resultOf = (measure: Experiment["measure"] | undefined, value: number | undefined, commit: string | undefined) =>
	[value === undefined || !measure ? undefined : `${value} ${measure.unit}`, commit && `commit \`${commit}\``]
		.filter(Boolean)
		.join(" at ") || "not measured";

function started({ goal, commit, measure, facts = [], guesses = [], open = [], failed = [] }: Start): Experiment {
	const start = resultOf(measure, measure?.start, commit);
	return {
		goal,
		measure: measure ?? null,
		start,
		best: { commit, value: measure?.start ?? null, said: `${start} (the start)` },
		results: [],
		attempts: 0,
		previous: null,
		notes: { facts, guesses, open, failed },
	};
}

function withAttempt(before: Experiment, attempt: Attempt): Experiment {
	const { measure, best, notes } = before;
	if (attempt.accepted && attempt.commit === undefined)
		throw invalid("args", "orchestrate: an accepted attempt needs its `commit`");
	if (attempt.accepted && measure && attempt.value === undefined)
		throw invalid("args", "orchestrate: an accepted attempt of this experiment needs its measured `value`");
	const known = [
		...notes.facts.map(({ fact }) => fact),
		...notes.guesses,
		...notes.open,
		...notes.failed.map(({ tried }) => tried),
	];
	const unknown = attempt.settled?.find((text) => !known.includes(text));
	if (unknown !== undefined)
		throw invalid("args", `orchestrate: the handoff has no fact, guess, open question or failed try "${unknown}"`);

	const worse =
		measure && attempt.value !== undefined && best.value !== null
			? measure.better === "lower"
				? attempt.value > best.value
				: attempt.value < best.value
			: false;
	const isBest = attempt.accepted && !worse;
	const verdict = attempt.accepted ? (worse ? "accepted, but worse than the best" : "accepted") : "not accepted";
	const result = resultOf(measure, attempt.value, attempt.commit);
	const stands = (text: string) => attempt.settled?.includes(text) !== true;
	return {
		...before,
		best: isBest
			? {
					commit: attempt.commit!,
					value: attempt.value ?? null,
					said: `${result} (${attempt.attempt}: ${attempt.tried})`,
				}
			: best,
		results: [...before.results, { attempt: attempt.attempt, said: `${result}, ${verdict}` }].slice(-RESULTS_KEPT),
		attempts: before.attempts + 1,
		previous: `${attempt.attempt}: ${attempt.tried}. Result: ${result}, ${verdict}. Why: ${attempt.why}`,
		notes: {
			facts: [...notes.facts.filter(({ fact }) => stands(fact)), ...(attempt.facts ?? [])],
			guesses: [...notes.guesses.filter(stands), ...(attempt.guesses ?? [])],
			open: [...notes.open.filter(stands), ...(attempt.open ?? [])],
			failed: [
				...notes.failed.filter(({ tried }) => stands(tried)),
				...(attempt.failed ?? []),
				...(isBest ? [] : [{ tried: attempt.tried, why: attempt.why }]),
			],
		},
	};
}

const list = (title: string, lines: readonly string[]) =>
	lines.length === 0 ? [] : [`**${title}**\n${lines.map((each) => `- ${each}`).join("\n")}`];

const notesOf = ({ facts, guesses, open, failed }: Notes) => [
	...list(
		"Verified facts",
		facts.map(({ fact, proof }) => `${fact} (proof: ${proof})`),
	),
	...list("Guesses, not verified: check one before you build on it", guesses),
	...list("Open questions", open),
	...list(
		"Failed tries: don't repeat one without a new reason",
		failed.map(({ tried, why }) => `${tried}: ${why}`),
	),
];

function refuseTooLong(notes: Notes): void {
	const { length } = notesOf(notes).join("\n\n");
	if (length > NOTES_MAX)
		throw invalid(
			"args",
			`orchestrate: the facts, guesses, open questions and failed tries would have ${length} characters, and ${NOTES_MAX} fit; put what matters less in \`settled\`, or say several as one shorter line`,
		);
}

function handoffOf({ goal, measure, start, best, results, attempts, previous, notes }: Experiment): string {
	const omitted = attempts - results.length;
	return [
		"# Handoff from earlier attempts",
		`**Goal:** ${goal}`,
		...(measure ? [`**Measure:** ${measure.what}, in ${measure.unit}. A ${measure.better} value is better.`] : []),
		`**Best result so far:** ${best.said}. Changes start from this commit, unless the brief above names another.`,
		...(previous === null ? [] : [`**Previous attempt:** ${previous}`]),
		...list("Results, in order", [
			`Start: ${start}`,
			...(omitted === 0 ? [] : [`${omitted} earlier ${omitted === 1 ? "attempt" : "attempts"} left out`]),
			...results.map(({ attempt, said }) => `${attempt}: ${said}`),
		]),
		...notesOf(notes),
	].join("\n\n");
}

const NAMED = "(?:pass(?:word|wd|phrase)|pwd|secret|token(?!s)|credential|(?:api|access|private)[-_ ]?key)";
const SECRETS = [
	/-----BEGIN [A-Z ]*PRIVATE KEY/,
	/\b(?:gh[pousr]_|github_pat_|glpat-|sk-|xox[abprs]-|AKIA|AIza)[\w-]{16,}/,
	/\beyJ[\w-]{10,}\.[\w-]+/,
	/:\/\/[^\s/:@]*:[^\s/@]+@/,
	/\bBearer\s+[\w.~+/-]{16,}/i,
	/\bauthorization["'`]?\s*[:=]\s*\S/i,
	new RegExp(`${NAMED}[\\w-]*["'\`]?\\s*[:=]\\s*\\S`, "i"),
	/(?<![a-z])pass["'`]?\s*[:=]\s*\S/i,
	/[a-z]Pass["'`]?\s*[:=]\s*\S/,
	/(?:^|[\s"'`])(?:-[a-zA-Z]*[uU][\s=]+|-u|--(?:proxy-)?user[\s=]+)["']?[^\s:]*:[^\s"']/,
	new RegExp(`--[\\w-]*${NAMED}[\\w-]*\\s+\\S`, "i"),
];
const hasBasic = (text: string) =>
	[...text.matchAll(/\bbasic\s+([\w+/-]{4,})/gi)].some(([, coded]) =>
		/^[^\p{Cc}\ufffd]*:[^\p{Cc}\ufffd]*$/u.test(Buffer.from(coded!, "base64").toString()),
	);
const textsIn = (given: unknown): string[] =>
	typeof given === "string"
		? [given]
		: typeof given === "object" && given !== null
			? Object.values(given).flatMap(textsIn)
			: [];

/** The record goes to every later builder and its provider, so a key in it would spread. */
function refuseSecrets(given: Start | Attempt): void {
	if (textsIn(given).some((text) => hasBasic(text) || SECRETS.some((secret) => secret.test(text))))
		throw invalid(
			"args",
			"orchestrate: this looks like it has a password, token or key; leave it out, or say it without `:` or `=` after such a word",
		);
}
