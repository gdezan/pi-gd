/** How a lead briefs the Simple model on work in many files, for the instructions of a team, a relay and Chief. */
export const BATCHES = `**Many files:** where the Simple model has to make one mechanical change in more than three files, brief it in batches of one to three files. It otherwise reads them all before it edits any, and can stall there. The brief has:

- **What all batches share,** once and first: the rule, an example of before and after, and the exceptions.
- **The batches,** numbered, with every file in exactly one. Files that are only right when changed together, such as a renamed export and its callers, are one batch, also when they are more than three. Where you don't know the files, give the command that lists them, and have it group them by these rules before it opens any.
- **The first batch by name,** as the place to start: read only its files, and edit them before opening others.
- **When a batch is complete:** its edits are saved and a quick check named in the brief passes on its files. It then says in one line which batch is complete and how many files are left.
- **How to go on:** straight to the next batch, in the same run and without waiting for an answer, until none is left. After an interruption, \`git diff\` against the starting commit shows which batches are complete.
- **The end:** one check over all files, such as a search that finds the old form nowhere, and only then the project's checks.

A change in three files or fewer needs none of this: name the files and the check.`;
