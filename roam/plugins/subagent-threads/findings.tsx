// A review on its line: the verdict with how many findings of each level, and unfolded, the findings.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useFileLink } from "@earendil-works/pi-roam/v1/web/files";
import { Fragment, useState } from "react";
import type { Line } from "./contract.ts";
import styles from "./findings.module.css";
import { messages } from "./messages.ts";
import { type Finding, LEVELS, type Review } from "./review.ts";

export function Verdict({ of: verdict }: { readonly of: NonNullable<Line["review"]> }) {
	const { t } = useMessages(messages);
	const levels = LEVELS.filter((level) => verdict[level] > 0);
	return (
		<span data-subagent-verdict={verdict.approved ? "approve" : "changes"}>
			{t(verdict.approved ? "approved" : "wantsChanges")}
			{levels.map((level, at) => (
				<Fragment key={level}>
					{at === 0 ? ": " : ", "}
					<span className={styles.count} data-level={level}>
						{t("levelCount", level, verdict[level])}
					</span>
				</Fragment>
			))}
		</span>
	);
}

export function Findings({ of: { findings, rest } }: { readonly of: Review }) {
	return (
		<>
			<ul className={styles.findings}>
				{findings.map((finding, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a finding never moves.
					<Row finding={finding} key={at} />
				))}
			</ul>
			{rest === "" ? null : (
				<div className={styles.rest}>
					<Markdown text={rest} />
				</div>
			)}
		</>
	);
}

function Row({ finding }: { readonly finding: Finding }) {
	const { t } = useMessages(messages);
	const [shown, show] = useState(false);
	const { level, claim, why, fix, file, line } = finding;
	const more = why !== "" || fix !== "";
	return (
		<li className={styles.finding} data-subagent-finding={level}>
			<span className={styles.badge} data-level={level}>
				{t("level", level)}
			</span>
			<div>
				{more ? (
					<button aria-expanded={shown} className={styles.claim} onClick={() => show(!shown)} type="button">
						{claim}
					</button>
				) : (
					claim
				)}
				{shown ? (
					<div className={styles.detail}>
						{why === "" ? null : <Markdown text={why} />}
						{fix === "" ? null : <Markdown text={`${t("fix")} ${fix}`} />}
					</div>
				) : null}
			</div>
			{file === undefined ? null : <File line={line} path={file} />}
		</li>
	);
}

function File({ path, line }: { readonly path: string; readonly line: number | undefined }) {
	const { t } = useMessages(messages);
	const open = useFileLink(path);
	const at = (name: string | undefined) => (line === undefined ? name : `${name}:${line}`);
	const words = at(path.split(/[\\/]/).at(-1));
	return open === undefined ? (
		<span className={styles.file} title={at(path)}>
			{words}
		</span>
	) : (
		<button
			aria-label={t("open", at(path)!)}
			className={styles.file}
			onClick={(event) => open(line, event.currentTarget)}
			title={at(path)}
			type="button"
		>
			{words}
		</button>
	);
}
