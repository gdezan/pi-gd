// How far a run can go from a repository's state: one rule for the dialog, the header and the worker's own check.
import type { Repository, UpTo } from "./contract.ts";

export type Refusal = "nothing" | "behind" | "detached" | "noRemote" | "notGithub" | "noGh" | "signedOut" | "hasPull";

/** Why a run with `commits` new commits can't go as far as `upTo`; `undefined` when it can. */
export function refusalOf(repository: Repository, upTo: UpTo, commits: number): Refusal | undefined {
	const { branch, remote, behind, ahead, beyondBase, onBase, pulls, pull } = repository;
	if (upTo === "commit") return commits > 0 ? undefined : "nothing";
	if (remote === "") return "noRemote";
	if (upTo === "push") {
		if (branch === "") return "detached";
		if (behind > 0) return "behind";
		return commits + ahead > 0 ? undefined : "nothing";
	}
	if (pull !== null) return "hasPull";
	if (pulls === "not-github") return "notGithub";
	if (pulls === "no-gh") return "noGh";
	if (pulls === "signed-out") return "signedOut";
	if (behind > 0 && !onBase) return "behind";
	return commits + beyondBase > 0 ? undefined : "nothing";
}

const LESS: Record<UpTo, readonly UpTo[]> = {
	pull: ["pull", "push", "commit"],
	push: ["push", "commit", "pull"],
	commit: ["commit", "push", "pull"],
};

/** `wanted`, or the nearest thing that can be done; `undefined` when nothing can. */
export function reachable(repository: Repository, wanted: UpTo, commits: number): UpTo | undefined {
	return LESS[wanted].find((upTo) => refusalOf(repository, upTo, commits) === undefined);
}

/** Whether a pull request from here needs a branch of its own. */
export const needsBranch = ({ onBase, branch }: Repository): boolean => onBase || branch === "";
