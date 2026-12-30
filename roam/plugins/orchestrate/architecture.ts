/** What a review sends back even where the code works, for reviewers and for Chief. */
export const SHALLOW =
	"an unnecessary pass-through module, or a bloated or leaky interface, that the diff introduces or makes worse";

export const ARCHITECTURE_TITLE = "Architecture and simplification";

/** How code is held to one design standard: for whoever writes it, in every mode, in a brief and on a Chief ticket. */
export const ARCHITECTURE = `# ${ARCHITECTURE_TITLE}

Hold project code that you write or change to this standard, within the diff and the modules it touches. Where these skills are available, load \`codebase-design\` before you shape a module or its interface, and \`simplify\` once the change works.

- **Check scale before choosing the design.** For repeated work, estimate calls and bytes per action at realistic data sizes, including downstream reads and writes. Verify the estimate on that workload before review.
- **Deepen modules and simplify interfaces:** more behavior behind fewer entry points, parameters and facts that a caller must know. Where deleting a module would remove complexity instead of moving it to its callers, delete it.
- **Inline single-use helpers.** Keep one only where it clarifies a domain rule or owns a clean boundary.
- **Flatten nesting:** merge and invert conditionals.
- **Remove redundant defensive checks.** Assert proven internal invariants, and validate at trust boundaries.
- **Improve a shared helper together with its callers,** so that both get simpler.

The change is ready when each module, helper and check it adds passes these rules.`;
