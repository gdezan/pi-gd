// How a clone stands, the same wherever it shows: the notice, the popover of its row, the card and Folders.

import {
	CheckIcon,
	CloseIcon,
	ErrorIcon,
	ErrorLine,
	Popover,
	useAction,
	useMessages,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { BlockIcon } from "../icons.tsx";
import { messages } from "../messages.ts";
import type { MachineSeen } from "../session-feeds.tsx";
import type { Clone, CloneStage } from "./contract.ts";
import styles from "./folders.module.css";
import own from "./notice.module.css";
import { Act, cx, Ring, Tool } from "./parts.tsx";
import type { FolderCalls } from "./use-folders.tsx";

/** As long as git may stay silent before the page says that the clone stalled. */
const STALL_MS = 20_000;

export const running = (clone: Clone) => clone.state === "running" || clone.state === "cancelling";

/** `files`: the folder is in use, and some of the ignored files are not in it. */
export type Phase = Clone["state"] | "files";

export function phaseOf(clone: Clone): Phase {
	if (running(clone)) return clone.state;
	if (clone.saved !== null && (clone.state !== "done" || clone.failed.length > 0)) return "files";
	return clone.state;
}

/** Whether there is still something to follow or to answer. */
export const needsSight = (clone: Clone) => phaseOf(clone) !== "done";

/** A run of the failed files alone: the folder stays in use. */
const again = (clone: Clone) => running(clone) && clone.saved !== null;

/** Each stage's part of the whole ring. */
const SHARE: Readonly<Record<CloneStage, readonly [number, number]>> = {
	connecting: [0, 0.02],
	counting: [0.02, 0.06],
	receiving: [0.06, 0.86],
	resolving: [0.86, 0.95],
	checkout: [0.95, 1],
	files: [1, 1],
};

const STAGE_WORDS = {
	connecting: "stageConnecting",
	counting: "stageCounting",
	receiving: "stageReceiving",
	resolving: "stageResolving",
	checkout: "stageCheckout",
	files: "stageFiles",
} as const;

/** How far each attempt's ring has come: git counts some stages twice, and the ring never goes back. */
const reached = new Map<string, number>();

function useSeconds(on: boolean): number {
	const [now, tick] = useState(() => Date.now());
	useEffect(() => {
		if (!on) return;
		tick(Date.now());
		const timer = setInterval(() => tick(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [on]);
	return now;
}

export type CloneProgress = {
	/** "Receiving objects · 40% · 18.5 MiB · 6.4 MiB/s"; without the amounts while it stalls. */
	readonly words: string;
	/** For a menu's row. */
	readonly brief: string;
	readonly overall: number;
	readonly percent: number;
	readonly copying: boolean;
	readonly unknown: boolean;
	/** Seconds since git last said something, once that is long. */
	readonly stalled: number | undefined;
};

export function useProgress(clone: Clone): CloneProgress {
	const { t } = useMessages(messages);
	const now = useSeconds(clone.state === "running");
	const { stage, percent, detail, fellBack, protocol, heard, copied, failed, total } = clone;
	const copying = again(clone) || stage === "files";
	const attempt = `${clone.id}:${fellBack}`;
	const [from, to] = SHARE[copying ? "files" : stage];
	const overall = Math.max(reached.get(attempt) ?? 0, from + (to - from) * ((percent ?? 0) / 100));
	reached.set(attempt, overall);
	const quiet = now - heard;
	const stalled = clone.state === "running" && !copying && quiet >= STALL_MS ? Math.floor(quiet / 1000) : undefined;
	const all = { overall, percent: Math.round(overall * 100), copying, unknown: false, stalled };
	if (clone.state === "cancelling") return { ...all, words: t("cancelling"), brief: t("cancelling") };
	if (copying) {
		const at = Math.min(total, copied + failed.length + 1);
		const words = total === 0 ? t("stageFiles") : again(clone) ? t("filesAt", at, total) : t("copyStage", at, total);
		return { ...all, words, brief: t("stageFiles") };
	}
	const unknown = stage === "connecting" && percent === null;
	if (fellBack && percent === null && (stage === "connecting" || stage === "counting")) {
		const used = protocol.toUpperCase();
		const words = t("tryingOther", protocol === "https" ? "SSH" : "HTTPS", used);
		return { ...all, unknown, words, brief: stalled === undefined ? t("trying", used) : t("isStalled") };
	}
	const name = t(STAGE_WORDS[stage]);
	const share = percent === null ? [] : [`${percent}%`];
	const amounts = stalled !== undefined || detail === "" ? [] : [detail.replaceAll(" | ", " · ")];
	return {
		...all,
		unknown,
		words: [name, ...share, ...amounts].join(" · "),
		brief: stalled === undefined ? [name, ...share].join(" · ") : t("isStalled"),
	};
}

const useWords = () => useMessages(messages);
type Words = ReturnType<typeof useWords>["t"];

function titleOf(t: Words, clone: Clone, project: string, machine: string): string {
	const phase = phaseOf(clone);
	if (phase === "failed") return t("cloneFailedTitle", project, machine);
	if (phase === "cancelled") return t("cloneCancelledTitle", project, machine);
	if (phase === "done" || phase === "files") return t("cloned", project, machine);
	return again(clone) ? t("copyingTo", machine) : t("cloningTo", project, machine);
}

/** What is announced, once each: the start, a second attempt and the end. */
export function saidOf(t: Words, clone: Clone, project: string, machine: string): string {
	if (running(clone) && clone.fellBack)
		return t("tryingOther", clone.protocol === "https" ? "SSH" : "HTTPS", clone.protocol.toUpperCase());
	return titleOf(t, clone, project, machine);
}

/** Read out as it changes; not to be seen. */
export const Said = ({ text }: { readonly text: string }) => <output className={own.said}>{text}</output>;

/** How far a running clone is: a progress bar in words, which isn't announced at each step. */
export function CloneLine({ clone, label }: { readonly clone: Clone; readonly label: string }) {
	const { t } = useMessages(messages);
	const { words, percent, stalled } = useProgress(clone);
	const long = stalled === undefined ? undefined : t("stalledFor", stalled);
	return (
		<span
			aria-label={label}
			aria-valuemax={100}
			aria-valuemin={0}
			aria-valuenow={percent}
			aria-valuetext={long === undefined ? words : `${words} · ${long}`}
			className={styles.quiet}
			role="progressbar"
		>
			{words}
			{long === undefined ? null : <span className={styles.warm}> · {long}</span>}
		</span>
	);
}

export function CloneSign({ clone }: { readonly clone: Clone }) {
	const progress = useProgress(clone);
	const phase = phaseOf(clone);
	if (running(clone))
		return <Ring overall={progress.overall} stalled={progress.stalled !== undefined} unknown={progress.unknown} />;
	if (phase === "done") return <CheckIcon className={styles.done} />;
	if (phase === "cancelled") return <BlockIcon />;
	if (phase === "files") return <WarningIcon className={styles.warm} />;
	return <ErrorIcon className={styles.failed} />;
}

/** Git's message, or the files that were not copied; after both attempts on GitHub, how to sign in there. */
export function CloneProblem({ clone, machine }: { readonly clone: Clone; readonly machine: string }) {
	const { t } = useMessages(messages);
	const phase = phaseOf(clone);
	if (phase !== "failed" && phase !== "files") return null;
	const files = clone.failed.map(({ path, problem }) => `${path}: ${problem}`).join("\n");
	const onGitHub = clone.state === "failed" && clone.fellBack && clone.problem.includes("github.com");
	return (
		<>
			{/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long message scrolls, also by keyboard. */}
			<pre className={styles.problem} tabIndex={0}>
				{phase === "files" && files !== "" ? files : clone.problem}
			</pre>
			{onGitHub ? <p className={styles.hint}>{t("loginHint", machine)}</p> : null}
		</>
	);
}

export type ClonePlace = "session" | "start" | "popover";

export type CloneBodyProps = {
	readonly clone: Clone;
	readonly place: ClonePlace;
	/** The project's name. */
	readonly project: string;
	/** The machine that gets the clone. */
	readonly machine: MachineSeen | undefined;
	readonly calls: FolderCalls | undefined;
	/** In the session that asked: where it still runs, and the way to the new folder. */
	readonly move?: { readonly from: string; readonly changed: boolean; readonly go: () => void } | undefined;
	readonly onClose?: (() => void) | undefined;
};

export function CloneBody({ clone, place, project, machine, calls, move, onClose }: CloneBodyProps) {
	const { t } = useMessages(messages);
	const { copying } = useProgress(clone);
	const action = useAction(calls);
	const phase = phaseOf(clone);
	const name = machine?.name ?? "";
	const title = titleOf(t, clone, project, name);
	// The button that had the focus goes with its state: the next state's main one takes it.
	const acts = useRef<HTMLDivElement>(null);
	const had = useRef(false);
	const was = useRef(phase);
	useEffect(() => {
		if (was.current !== phase && had.current && !acts.current?.contains(document.activeElement))
			(acts.current?.querySelector<HTMLElement>("[data-main]") ?? acts.current?.querySelector("button"))?.focus();
		was.current = phase;
	}, [phase]);
	const call = (run: "cancel" | "rerun" | "dismiss") => () => {
		if (calls !== undefined) void action.run((ctx) => calls[run]({ id: clone.id }, ctx));
	};
	const count = clone.failed.length || clone.total;
	const line: ReactNode =
		phase === "running" ? (
			<CloneLine clone={clone} label={title} />
		) : phase === "cancelling" ? (
			<span className={styles.quiet}>{t("cancelling")}</span>
		) : phase === "cancelled" ? (
			<span className={styles.quiet}>{t("cancelledLine")}</span>
		) : phase === "files" ? (
			<span className={cx(styles.quiet, styles.warm)}>{t("copyFailed", count)}</span>
		) : phase === "done" && move !== undefined ? (
			<span className={styles.quiet}>
				{t("stillOn", move.from)}
				{move.changed ? ` ${t("filesStayThere")}` : ""}
			</span>
		) : null;
	const close =
		onClose === undefined ? null : (
			<Tool label={t("closeIt")} onClick={onClose}>
				<CloseIcon />
			</Tool>
		);
	const go =
		move === undefined ? null : (
			<Act key="move" main onClick={move.go}>
				{t("continueOn", name)}
			</Act>
		);
	// Who may not change the folders gets the words alone.
	const off = machine?.off !== false;
	const buttons = running(clone) ? (
		copying || calls === undefined ? null : (
			<Act
				aria-disabled={phase === "cancelling"}
				key="cancel"
				onClick={phase === "cancelling" ? undefined : call("cancel")}
			>
				{t("cancel")}
			</Act>
		)
	) : phase === "done" ? (
		<>
			{go}
			{close}
		</>
	) : phase === "files" ? (
		<>
			{place === "popover" && calls !== undefined ? (
				<Act key="dismiss" onClick={call("dismiss")}>
					{t("dismiss")}
				</Act>
			) : null}
			{calls === undefined ? null : (
				<Act disabled={off} key="files" main={go === null} onClick={call("rerun")}>
					{t("tryAgain")}
				</Act>
			)}
			{go}
			{close}
		</>
	) : (
		<>
			{calls === undefined ? null : (
				<>
					<Act key="remove" onClick={call("dismiss")}>
						{t("removeFromProject")}
					</Act>
					<Act disabled={off} key="retry" main onClick={call("rerun")}>
						{t("retry")}
					</Act>
				</>
			)}
			{close}
		</>
	);
	return (
		<>
			<div className={styles.line} data-gd-clone-phase={phase}>
				<span className={styles.mark}>
					<CloneSign clone={clone} />
				</span>
				<div className={styles.words}>
					<span className={styles.titleLine}>
						<strong>{title}</strong>
						{place === "start" && phase === "running" && !again(clone) ? (
							<span className={styles.quiet}>{t("chosenWhenDone")}</span>
						) : null}
					</span>
					{line}
				</div>
				{/* biome-ignore lint/a11y/noStaticElementInteractions: it only notes where the focus is. */}
				<div
					className={styles.acts}
					onBlur={(event) => {
						if (event.relatedTarget !== null) had.current = false;
					}}
					onFocus={() => {
						had.current = true;
					}}
					ref={acts}
				>
					{buttons}
				</div>
			</div>
			<CloneProblem clone={clone} machine={name} />
			<ErrorLine text={action.error} />
		</>
	);
}

/** The popover of a clone's row, in the sidebar or at a machine's row: it focuses itself, so that no press cancels by itself. */
export function ClonePopup({
	label,
	anchor,
	...body
}: Omit<CloneBodyProps, "place" | "move" | "onClose"> & {
	readonly label: string;
	/** In place of the popover's own trigger: it hangs from there, and the focus goes back to it. */
	readonly anchor?: RefObject<HTMLElement | null> | undefined;
}) {
	const popup = useRef<HTMLDivElement>(null);
	return (
		<Popover.Portal>
			<Popover.Positioner align="start" side="bottom" sideOffset={6} {...(anchor ? { anchor } : {})}>
				<Popover.Popup
					aria-label={label}
					className={styles.pop}
					data-gd-clone-popup=""
					finalFocus={anchor ?? true}
					initialFocus={popup}
					// On the start screen it hangs in the composer's entry, which would cancel the press.
					onMouseDown={(event) => event.stopPropagation()}
					ref={popup}
					tabIndex={-1}
				>
					<CloneBody {...body} place="popover" />
				</Popover.Popup>
			</Popover.Positioner>
		</Popover.Portal>
	);
}
