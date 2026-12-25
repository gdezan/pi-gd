// The branch's line in gd-ui's card of a session: how the work stands, and the header button's next step.
import { plugin } from "@earendil-works/pi-roam/v1";
import { OpenInNewIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { CardSection, CardSections as GdUiSections } from "../gd-ui/contract.web.ts";
import styles from "./commits.module.css";
import { messages } from "./messages.ts";
import { useNextStep } from "./next-step.ts";
import { CommitIcon } from "./parts.tsx";
import { resultWords } from "./run-words.ts";

// Named here, not imported: a build without gd-ui installed can't read its files, and Commits works without it.
export const CardSections: typeof GdUiSections = plugin("gdezan.gd-ui").registry("card-sections", { version: 1 });

export const BranchSection: CardSection["component"] = ({ session, Section }) => {
	const { t } = useMessages(messages);
	const { repository, run, watched, step } = useNextStep(session);
	if (repository === undefined) return null;
	// Until the person dismisses its notice.
	const failed = run?.state === "failed" && run.id === watched ? run : undefined;
	if (step === undefined && failed === undefined) return null;
	const { branch, dirty, ahead, pull } = repository;
	const stands = () => {
		if (step?.kind === "running") return step.words;
		if (failed !== undefined) return resultWords(t, failed);
		if (dirty) return t("notCommitted");
		if (ahead > 0) return t("toPush", ahead);
		return pull === null ? t("noPull") : t("pullOpen", pull.number);
	};
	const action = () => {
		if (step === undefined || step.kind === "running") return undefined;
		return step.kind === "pull"
			? { label: step.words, href: step.pull.url }
			: { label: step.words, onPress: step.press };
	};
	// The card holds nothing to unfold until a run failed or a pull request stands beside another step.
	const link = pull !== null && step?.kind !== "pull" ? pull : undefined;
	const problem = failed?.problem;
	return (
		<Section
			action={action()}
			attention={failed && resultWords(t, failed)}
			facts={stands()}
			icon={<CommitIcon />}
			lead={branch === "" ? t("noBranch") : branch}
		>
			{link === undefined && !problem ? undefined : (
				<>
					{problem ? <pre className={styles.sectionProblem}>{problem}</pre> : null}
					{link === undefined ? null : (
						<a className={styles.sectionLink} href={link.url} rel="noreferrer" target="_blank">
							<span>{t("viewPull", link.number)}</span>
							<OpenInNewIcon />
						</a>
					)}
				</>
			)}
		</Section>
	);
};
