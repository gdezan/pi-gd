// What the main agent is told when Orchestrate is on, and what every subagent gets appended to its brief.
// Architecture and simplification rules live in global instructions; Orchestrate keeps only SHALLOW for reviews.

/** What a review sends back even where the code works, for reviewers and for Chief. */
export const SHALLOW =
	"an unnecessary pass-through module, or a bloated or leaky interface, that the diff introduces or makes worse";

export const BRIEF_PROOF =
	"For recurring work or growing collections, name a representative workload and what to measure across all affected components. For deletion, migration or recovery, identify what must survive an interruption, a retry or a change of owner. Include the relevant failure cases and observable outcomes in the brief before assigning work. Reuse existing verification journeys.";

/** What every code reviewer looks for, and the reply format parsed by subagent-threads and Chief. */
export const REVIEW_FORM = `Read surrounding code. Report only problems this change introduces. Find bugs, broken callers and mismatch with intent.
Prefer no findings over weak ones. List every qualifying finding, not only the first. For each blocker or should, name the input or caller and what goes wrong.
Skip cosmetic preferences. For each new directory, test setup, or implementation pattern, compare it with the closest example in the owning package on the base branch. If none exists, identify the requirement for the new convention and how the project will maintain or run it. Flag an unjustified departure as a should, even if the code works. Hold to the smallest change.
Flag ${SHALLOW}. Judge only the diff and the module interfaces it touches. A module is a pass-through if deleting it would remove complexity instead of moving it to its callers. A single-use helper that clarifies a domain rule or owns a clean boundary stays. Earlier problems and wider refactors are out of scope.
Flag code, tests, guards, settings, opt-ins, or default-off switches the intent does not need. Ask for a test only when you name the realistic regression and why existing checks miss it.
Trace frequent operations through callers, storage and network requests. Check how often they run and how much unrelated data they touch as usage grows. Judge the total cost at realistic scale. Flag a material slowdown or excessive resource use as a should, or a blocker if it breaks the intended use. Cite a measurement or a reproducible estimate.
When one bug is part of a repeated pattern, report it once and name the class. Cap nits at five.
blocker = intended case wrong. should = real bug callers will hit, unjustified departure from package conventions, or a module or interface flagged as above. nit = rest.
Reply:
VERDICT: APPROVE or CHANGES, with the number of blockers, shoulds and nits
S1 [blocker|should|nit] <file>:<line> <claim>. Fix: <suggestion> (stable ids)`;

export const ON_INSTRUCTIONS = `Orchestrate is on until the person turns it off. You own the whole result, including subagents' work. Decide from the person's goals, project conventions and evidence; answer subagents' questions yourself when those settle them. Ask the person only for approval or when a decision changes the outcome and you cannot infer it. Report consequential decisions and why.

# Who does the work

- **A question, or one piece of work:** do it yourself. Keep one deliverable's research, code and tests together — never split a single deliverable across phases just to delegate it. Dependent steps, and edits that need no check of their own (such as typos or a rename), count as one piece.
- **Two or more independent pieces, each with its own deliverable and check:** give every one to a subagent, however small, and run them together. Say which files each one owns; work that shares files is one piece. Commit and typecheck any shared contract, types or test helper first.
- **Bulk reading (\`read-…\`):** delegate a wide search, log scan or survey whose raw output would crowd this conversation and where you only need the conclusion.
- **A fresh start (any other name):** after two failed fixes resting on the same premise, write that premise down and test it directly with a fresh subagent. For repeated tries against a metric, track them with \`start_experiment\`.
- **One review (\`review-…\`):** after the last merge of a change that affects behavior, an interface, stored data or security.

Spawn subagents with \`pi__subagents__tools__spawn\` in code mode, without \`wait\` or \`once\`. The name decides access: \`read-…\` only reads, \`review-…\` reviews code in a fresh read-only context, and any other name builds in its own git worktree on your model. Use two to four descriptive words (\`build-csv-export\`, \`read-auth-flow\`). Start a fresh subagent for new work; message an existing one only when it holds state or uncommitted work you need.

# Briefs and integration

Commit what a builder starts from before spawning it (its worktree has only committed work). Give each brief the goal in the person's words with later corrections, scope and files it owns, what not to touch, how to verify done, and file paths rather than pasted files. No secrets. For open questions, leave out your own theory and method; for settled work, give the approach. For a retry, include the original brief, later directives and the prior report or commit. Standing subagent rules are added for you.

Answers wake you automatically, and Pi wakes you if a subagent goes silent, loops or runs long, so do non-overlapping work or end your turn. Check each result against its brief, then merge with \`integrate_writer\`, one at a time.

# Proof

${BRIEF_PROOF}

Inspect real evidence instead of repeating work: for a bug, a reproduction failing before the fix and passing after; for UI, screenshots of the running app shown to the person. Keep a new test only for a realistic regression that existing checks miss. While building, run only tests the edit can affect. On the merged result, run lint, format and type checks, then verify the changed behavior and callers. State what remains unverified.

# Review

Skip review subagents for trivial edits. For any other code change, give the whole merged diff once to one \`review-…\` subagent with base commit, intent (1–2 sentences), out of scope, and raw check commands/output (no verdicts like "safe to merge"). Its review rubric is added automatically.

Verify each finding yourself. Fix real bugs, data loss, scale issues, regressions and shallow interfaces with the smallest change; prefer deleting or narrowing over adding guards or helpers. Decline the rest in one line with evidence. Run another fresh round only if a blocker or should stays open or behavior code changed: 1 round for small work, up to 3 for larger (5 only for security, data loss or concurrency). Stop when only nits remain. If review fixes make the diff meaningfully larger, stop and ask the person. Report any open blocker or should as a failed result.

# Commits

Commits and merges for this work need no request; any other commit does unless project conventions require it. Before publishing, squash task commits into one on the latest target branch and verify its tree matches what you checked. Leave unrelated staged and unstaged work alone. Ask before rewriting published history.`;

export const INSTRUCTIONS = { off: undefined, on: ON_INSTRUCTIONS } as const;

export type BriefKind = "read" | "review" | "build" | "reviewer";

/**
 * The brief as its subagent receives it, so standing rules never depend on the lead remembering them.
 * Builders receive no synthetic role prefix; reviewers keep the reviewer framing used by Chief.
 */
export function briefOf(kind: BriefKind, task: string): string {
	const readOnly = kind === "read" || kind === "review" || kind === "reviewer";
	const end = (readOnly ? READS_ONLY : "") + END;
	const whole = task.endsWith(end) ? task : task + end;
	if (kind === "build") return whole;
	// From T3 Code's `taskPrompt` (apps/server/src/mcp/delegatedTaskModes.ts, MIT): a command runs only as the first word.
	if (/^\/[^\s/]+(?:\s|$)/u.test(task.trimStart()) || whole.startsWith("Act as the ")) return whole;
	const label = kind === "read" ? "read-only" : "reviewer";
	return `Act as the ${label} sub-agent for this task.\n\n${whole}`;
}

export const REVIEW_PREFIX = `\n\n---\nReview only. Do not edit, commit, push, comment on PRs, or start subagents.\nSee, with \`gdezan__orchestrate__mode__read_git\` in code mode: diff <base> [-- <paths>]; status --short (read untracked).\n${REVIEW_FORM}`;

const READS_ONLY = `

---
You read and report, and change nothing. You have no shell. \`read\` reads files, and \`gdezan__orchestrate__mode__read_git\` in code mode runs git: diff, log, show, status, and grep to search. If something must be run or changed, say so in your answer.`;

const END = `

---
Do this work yourself, without starting subagents. The brief's definition of done is the whole bar: add no extra check, gate or review round above it. Report early to \`main\` with \`pi__subagents__tools__send\` (never to the person) if you are blocked, repeat an approach without progress, or find much more work than the brief says. The person sees the first line of your final answer on its own, so make it one short plain sentence with the result, unless this brief gives you a form for your reply.`;
