// A relay's record: what each leg left, kept with the session, and the handoff that every fresh subagent gets of it.
// The best result is worked out here, so a later, worse leg can't take its place.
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

const PER_LEG = 8;
const SETTLED_MAX = 40;
/** Of the results, so that a long relay's handoff stays short: the best one and the start have lines of their own. */
const RESULTS_KEPT = 6;
/** Characters in the facts, guesses, open questions and failed tries together. Nothing of them is dropped unasked. */
const NOTES_MAX = 6_000;

/** One line, so that no log or transcript fits. */
const line = (max: number) => str({ min: 1, max, pattern: "^[^\\r\\n\\u2028\\u2029]*\\S[^\\r\\n\\u2028\\u2029]*$" });
const Line = line(300);
const Lines = arr(Line, { max: PER_LEG });
/** A branch moves on; a commit stays. */
const Commit = str({ pattern: "^[0-9a-f]{7,64}$" });

const NOTES = {
	facts: opt(
		described(
			arr(obj({ fact: Line, proof: Line }), { max: PER_LEG }),
			"What was checked and holds at the best result, each with the test, measurement or file that proves it",
		),
	),
	guesses: opt(described(Lines, "What is believed and not checked")),
	open: opt(described(Lines, "Questions and problems that are not solved")),
	failed: opt(described(arr(obj({ tried: Line, why: Line }), { max: PER_LEG }), "Approaches that did not work")),
};
const Start = obj({
	goal: Line,
	commit: described(Commit, "The commit the first leg starts from"),
	measure: opt(
		described(
			obj({ what: Line, unit: line(40), better: oneOf("lower", "higher"), start: num() }),
			"What is improved: how it is measured, and its value at `commit`. Left out where the work has phases and no number",
		),
	),
	...NOTES,
});
const Leg = obj({
	leg: described(line(80), "The subagent's name"),
	tried: described(Line, "What it changed or tried"),
	accepted: described(bool(), "Whether its commit was kept after the review"),
	why: described(Line, "What the evidence showed"),
	commit: opt(described(Commit, "Its commit; needed when accepted")),
	value: opt(described(num(), "The measured value at its commit; needed when accepted and the relay has a measure")),
	settled: opt(
		described(
			arr(Line, { max: SETTLED_MAX }),
			"Earlier facts, guesses, open questions and failed tries (its `tried`) that no longer stand or that you say shorter now, word for word",
		),
	),
	...NOTES,
});
type Start = Static<typeof Start>;
type Leg = Static<typeof Leg>;
type Notes = { [K in keyof typeof NOTES]: NonNullable<Start[K]> };
type Relay = {
	goal: string;
	measure: NonNullable<Start["measure"]> | null;
	start: string;
	best: { value: number | null; said: string };
	/** The newest ones, and how many there were. */
	results: { leg: string; said: string }[];
	legs: number;
	previous: string | null;
	notes: Notes;
};

const RelayDoc = defineDoc<{ relay: Relay | null; before: Relay | null }>({
	kind: orchestratePlugin.id("relay"),
	version: 1,
	scope: "session",
	/** `before`: as it was without the newest leg, which can be corrected. */
	initial: () => ({ relay: null, before: null }),
	checkpointWhen: () => true,
});

/** The handoff as it stands; `undefined` before a relay was started. */
export async function handoffNow(api: Pick<HookApi, "snapshot">, context: Context): Promise<string | undefined> {
	const relay = (await api.snapshot(RelayDoc, context))?.relay;
	return relay ? handoffOf(relay) : undefined;
}

const Handoff = obj({ handoff: described(str(), "What the next subagent gets with its brief") });

export function startRelay() {
	return defineTool({
		name: "start-relay",
		scope: "main",
		description:
			"Starts the record of a relay, in place of the one before, and answers its handoff. From then on every subagent " +
			"you start in relay mode, reviewers aside, gets the handoff with its brief. Call it once for each goal, before the first leg. " +
			"Each text is one line, without secrets.",
		parameters: Start,
		structuredOutputSchema: Handoff,
		execute: async (start, api, context) => {
			refuseSecrets(start);
			const relay = started(start);
			refuseTooLong(relay.notes);
			await api.commit(async (tx) => {
				Object.assign(await tx.doc(RelayDoc), { relay, before: null });
			}, context);
			return answered({ handoff: handoffOf(relay) });
		},
	});
}

export function recordLeg() {
	return defineTool({
		name: "record-leg",
		scope: "main",
		description:
			"Adds what a finished leg left to the relay's record, and answers the handoff for the next one. The best result is " +
			"kept by itself: a leg that was not accepted, or measured worse, becomes a failed try. The newest `leg` " +
			`again replaces what it said. Refused when all facts, guesses, open questions and failed tries together pass ${NOTES_MAX} ` +
			"characters: put those that matter less in `settled`, or several as one shorter line. Each text is one line in your own words: no logs, transcripts, probe scripts or secrets.",
		parameters: Leg,
		structuredOutputSchema: Handoff,
		execute: async (leg, api, context) => {
			refuseSecrets(leg);
			const relay = await api.commit(async (tx) => {
				const doc = await tx.doc(RelayDoc);
				if (doc.relay === null) throw invalid("args", "orchestrate: there is no relay yet; call start_relay first");
				const corrects = doc.relay.results.at(-1)?.leg === leg.leg;
				// A copy: the draft and all in it end with the commit.
				const before = JSON.parse(JSON.stringify(corrects ? doc.before : doc.relay)) as Relay;
				if (before.results.some((each) => each.leg === leg.leg))
					throw invalid(
						"args",
						`orchestrate: ${leg.leg} is recorded already, and only the newest leg can be corrected`,
					);
				const next = withLeg(before, leg);
				refuseTooLong(next.notes);
				Object.assign(doc, { relay: next, before });
				return next;
			}, context);
			return answered({ handoff: handoffOf(relay) });
		},
	});
}

export function readHandoff() {
	return defineTool({
		name: "read-handoff",
		scope: "main",
		description: "Reads the relay's handoff as the next subagent gets it; without `handoff` before `start-relay`.",
		parameters: obj({}),
		structuredOutputSchema: obj({ handoff: opt(str()) }),
		replay: "safe",
		execute: async (_args, api, context) => {
			const handoff = await handoffNow(api, context);
			return answered({ ...(handoff === undefined ? {} : { handoff }) });
		},
	});
}

const resultOf = (measure: Relay["measure"] | undefined, value: number | undefined, commit: string | undefined) =>
	[value === undefined || !measure ? undefined : `${value} ${measure.unit}`, commit && `commit \`${commit}\``]
		.filter(Boolean)
		.join(" at ") || "not measured";

function started({ goal, commit, measure, facts = [], guesses = [], open = [], failed = [] }: Start): Relay {
	const start = resultOf(measure, measure?.start, commit);
	return {
		goal,
		measure: measure ?? null,
		start,
		best: { value: measure?.start ?? null, said: `${start} (the start)` },
		results: [],
		legs: 0,
		previous: null,
		notes: { facts, guesses, open, failed },
	};
}

function withLeg(before: Relay, leg: Leg): Relay {
	const { measure, best, notes } = before;
	if (leg.accepted && leg.commit === undefined)
		throw invalid("args", "orchestrate: an accepted leg needs its `commit`");
	if (leg.accepted && measure && leg.value === undefined)
		throw invalid("args", "orchestrate: an accepted leg of this relay needs its measured `value`");
	const known = [
		...notes.facts.map(({ fact }) => fact),
		...notes.guesses,
		...notes.open,
		...notes.failed.map(({ tried }) => tried),
	];
	const unknown = leg.settled?.find((text) => !known.includes(text));
	if (unknown !== undefined)
		throw invalid("args", `orchestrate: the handoff has no fact, guess, open question or failed try "${unknown}"`);

	const worse =
		measure && leg.value !== undefined && best.value !== null
			? measure.better === "lower"
				? leg.value > best.value
				: leg.value < best.value
			: false;
	const isBest = leg.accepted && !worse;
	const verdict = leg.accepted ? (worse ? "accepted, but worse than the best" : "accepted") : "not accepted";
	const result = resultOf(measure, leg.value, leg.commit);
	const stands = (text: string) => leg.settled?.includes(text) !== true;
	return {
		...before,
		best: isBest ? { value: leg.value ?? null, said: `${result} (${leg.leg}: ${leg.tried})` } : best,
		results: [...before.results, { leg: leg.leg, said: `${result}, ${verdict}` }].slice(-RESULTS_KEPT),
		legs: before.legs + 1,
		previous: `${leg.leg}: ${leg.tried}. Result: ${result}, ${verdict}. Why: ${leg.why}`,
		notes: {
			facts: [...notes.facts.filter(({ fact }) => stands(fact)), ...(leg.facts ?? [])],
			guesses: [...notes.guesses.filter(stands), ...(leg.guesses ?? [])],
			open: [...notes.open.filter(stands), ...(leg.open ?? [])],
			failed: [
				...notes.failed.filter(({ tried }) => stands(tried)),
				...(leg.failed ?? []),
				...(isBest ? [] : [{ tried: leg.tried, why: leg.why }]),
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

function handoffOf({ goal, measure, start, best, results, legs, previous, notes }: Relay): string {
	const omitted = legs - results.length;
	return [
		"# Handoff from the legs before",
		`**Goal:** ${goal}`,
		...(measure ? [`**Measure:** ${measure.what}, in ${measure.unit}. A ${measure.better} value is better.`] : []),
		`**Best result so far:** ${best.said}. Changes start from this commit, unless the brief above names another.`,
		...(previous === null ? [] : [`**Previous leg:** ${previous}`]),
		...list("Results, in order", [
			`Start: ${start}`,
			...(omitted === 0 ? [] : [`${omitted} earlier ${omitted === 1 ? "leg" : "legs"} left out`]),
			...results.map(({ leg, said }) => `${leg}: ${said}`),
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
/** `Basic` and base64 of `user:password`; words such as "basic authentication" don't decode to that. */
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

/** The record goes to every later subagent and its provider, so a key in it would spread. */
function refuseSecrets(given: Start | Leg): void {
	if (textsIn(given).some((text) => hasBasic(text) || SECRETS.some((secret) => secret.test(text))))
		throw invalid(
			"args",
			"orchestrate: this looks like it has a password, token or key; leave it out, or say it without `:` or `=` after such a word",
		);
}
