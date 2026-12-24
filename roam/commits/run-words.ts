import type { Repository, Run, UpTo } from "./contract.ts";
import type { messages } from "./messages.ts";
import { needsBranch } from "./reach.ts";

type T = ReturnType<typeof messages.in>;

const commitsOf = (run: Run) => run.steps.filter(({ kind }) => kind === "commit");

/** What the main button does with `commits` commits to make. */
export function actionWords(t: T, repository: Repository, upTo: UpTo, commits: number): string {
	if (commits === 0) {
		if (upTo !== "pull") return t("onlyPush");
		return t(repository.ahead > 0 || needsBranch(repository) ? "onlyPull" : "justPull");
	}
	const all = commits > 1;
	if (upTo === "commit") return t(all ? "doCommitAll" : "doCommit");
	if (upTo === "push") return t(all ? "doPushAll" : "doPush");
	return t(all ? "doPullAll" : "doPull");
}

/** What a run is doing. */
export function progressWords(t: T, run: Run): string {
	const at = run.steps.findIndex(({ state }) => state !== "done");
	const step = run.steps[at] ?? run.steps.at(-1);
	if (step?.kind === "push") return t("pushing");
	if (step?.kind === "pull") return t("opening");
	const all = commitsOf(run).length;
	return all > 1 ? t("committingOf", at + 1, all) : t("committing");
}

/** What a run made, or where it stopped. */
export function resultWords(t: T, run: Run): string {
	const commits = commitsOf(run);
	const failed = run.steps.findIndex(({ state }) => state === "failed");
	if (run.state === "failed") {
		const kind = run.steps[failed]?.kind;
		if (kind === "push") return t("pushFailed");
		if (kind === "pull") return t("pullFailed");
		return commits.length > 1 ? t("commitFailedOf", failed + 1, commits.length) : t("commitFailed");
	}
	const last = run.steps.at(-1)?.kind;
	if (last === "pull" && run.pull !== null) return t("madePull", run.pull.number);
	if (last === "push") return t("madePush", commits.length, run.branch);
	return t("madeCommits", commits.length, run.branch);
}

export const madeCount = (run: Run): number => commitsOf(run).filter(({ state }) => state === "done").length;
