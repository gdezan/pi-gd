// A shelf on the message box while a limit has stopped its conversation: when it resets, resume or auto-resume, and,
// unfolded, the provider's limits and other models to go on with. Pi Roam has no slot there, so a composer part, which
// knows its conversation, draws it into the dock that holds the composer (`data-main-foot`). It also calms the
// transcript's notices of that limit, which Pi Roam has no slot for either: a page hold watches every transcript.
import { Checkbox, Switch } from "@earendil-works/elanor-react";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice, type ConversationInfo } from "@earendil-works/pi-roam/v1/sessions";
import {
	CheckIcon,
	createPortal,
	ErrorLine,
	ExpandMoreIcon,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { type Account, type ArmedResume, armedKey, type ProviderCooldown, type Usage } from "./contract.ts";
import { limitsForModel, remainingOf } from "./limits.ts";
import {
	canScheduleResume,
	classifyLimitFailure,
	type LimitFailure,
	mayBeLimit,
	normalizeLimitDetail,
} from "./limits-detect.ts";
import { messages } from "./messages.ts";
import styles from "./recovery-dock.module.css";
import { LimitRow, StaleSample } from "./usage-card.tsx";
import { useUsageRecovery } from "./use-usage.ts";

const CONVERSATIONS = ["conversations"] as const;
const MODEL = ["model"] as const;
const OFFERED = 4;

export function RecoveryDock({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<Recovery conversation={conversation} key={`${session}:${conversation}`} session={session} />
	);
}

type Where = { readonly session: SessionId; readonly conversation: ConversationKey };

function Recovery({ session, conversation }: Where) {
	return <InConversation conversation={conversation} session={session} />;
}

function InConversation({ session, conversation }: Where) {
	const agent = useSessionAgent(session, CONVERSATIONS);
	if (agent.kind !== "ready") return null;
	const row = agent.held.data.conversations.rows.find((each) => each.conversation === conversation);
	if (row?.run.kind !== "failed" || row.run.reason !== "model_error") return null;
	return <Stopped conversation={conversation} detail={row.run.detail} row={row} session={session} />;
}

type StoppedProps = Where & {
	readonly row: ConversationInfo;
	readonly detail: string | undefined;
};

/** A conversation whose last run failed at its model: mounted until it runs again. */
function Stopped({ row, detail, session, conversation }: StoppedProps) {
	const recovery = useUsageRecovery();
	const chosen = useHeld(ConversationChoice, { session, conversation }, MODEL);
	const model = (chosen.kind === "ready" ? chosen.held.data.model : row.model) ?? null;
	const provider = model?.provider ?? null;
	const modelId = model?.model ?? null;
	const entry = recovery.armed[armedKey(session, conversation)];
	// What was set for an earlier failure says nothing about this one.
	const armed = entry?.failedAt === row.lastActivityAt ? entry : undefined;
	const [switching, setSwitching] = useState<Switching>();
	// The model chosen here may not be one the failure's words still name as limited.
	const classified = classifyLimitFailure({
		detail,
		failedAt: row.lastActivityAt,
		provider,
		model: modelId,
		accounts: recovery.usage?.accounts ?? [],
		cooldowns: recovery.cooldowns,
	});
	const armedFallback: LimitFailure | null =
		armed === undefined
			? null
			: {
					kind: "usage_limit",
					resetAt: armed.resetAt,
					resetSource: "usage",
					provider: armed.provider,
					detail: detail?.trim() ?? "",
				};
	const failure = switching?.failure ?? classified ?? armedFallback;
	const limitDetail = failure?.detail;
	useLayoutEffect(() => {
		if (limitDetail === undefined) return;
		noteLimit(conversation, { detail: limitDetail, provider, model: modelId });
	}, [conversation, limitDetail, provider, modelId]);
	const shown = failure !== null && !recovery.loading;
	const { probe, place } = useShelfPlace(shown);
	const shelfVisible = place !== undefined && failure !== null;
	useLayoutEffect(() => {
		if (!shelfVisible) return;
		return keepShelfShown(conversation);
	}, [conversation, shelfVisible]);
	// The reading may be from before the limit was hit, and then doesn't show that this failure is one.
	const stale = recovery.usage !== undefined && mayBeLimit(detail);
	const { refresh } = recovery;
	const refreshedFor = useRef<EpochMs>(undefined);
	useEffect(() => {
		if (!stale || refreshedFor.current === row.lastActivityAt) return;
		refreshedFor.current = row.lastActivityAt;
		refresh();
	}, [stale, row.lastActivityAt, refresh]);
	const activeProvider = provider ?? armed?.provider ?? null;
	const pausedOnProvider =
		activeProvider === null ? [] : Object.values(recovery.armed).filter((each) => each.provider === activeProvider);
	const currentPaused = pausedOnProvider.some(
		(each) => each.session === session && each.conversation === conversation,
	);

	return (
		<>
			<span hidden ref={probe} />
			{place === undefined || failure === null
				? null
				: createPortal(
						<Shelf
							armed={armed !== undefined}
							armedResetAt={armed?.resetAt}
							autoResume={recovery.autoResumeDefault === true}
							blocked={armed?.blocked === true}
							canEdit={recovery.canEdit}
							detail={detail}
							error={recovery.error}
							failedAt={row.lastActivityAt}
							failure={failure}
							longWait={armed?.longWait === true}
							model={model}
							onArm={(resetAt) =>
								recovery.arm({
									session,
									conversation,
									failedAt: row.lastActivityAt,
									resetAt,
								})
							}
							onDisarm={() => {
								if (armed !== undefined) recovery.disarm({ session, conversation, failedAt: armed.failedAt });
							}}
							onOpen={refresh}
							onResume={() => {
								setSwitching(undefined);
								recovery.resumeNow({ session, conversation });
							}}
							onSwitch={(to, all) => {
								if (failure !== null) setSwitching({ to, failure });
								if (all && activeProvider !== null) {
									recovery.resumeAll({ provider: activeProvider, model: to });
									if (!currentPaused) recovery.resumeNow({ session, conversation, model: to });
								} else {
									recovery.resumeNow({ session, conversation, model: to });
								}
							}}
							onAutoResume={recovery.setAutoResumeDefault}
							pausedOnProvider={pausedOnProvider.length}
							resuming={recovery.resuming}
							saving={recovery.pending}
							session={session}
							switching={recovery.resuming ? switching?.to : undefined}
							usage={recovery.usage}
						/>,
						place,
					)}
		</>
	);
}

type Switching = { readonly to: ModelChoice; readonly failure: LimitFailure };

const NEGATIVE = '[data-notice="negative"]';
const CALM = "data-provider-usage-limit-notice";
const REPEATED = "data-provider-usage-limit-dup";
const HIDDEN = "data-provider-usage-limit-hidden";
const LABEL = "data-provider-usage-limit-label";
const OPEN = "data-provider-usage-limit-open";
const FAILED_ROW = /^(?:fail|rf):/;
const RUN_END = /^(?:edge|gap:|e:|a:|m:|stop:|cmp:|q:)/;

type LimitNote = {
	readonly detail: string;
	readonly provider: ProviderId | null;
	readonly model: string | null;
};

const limitNotes = new Map<string, LimitNote>();
const shelvesShown = new Map<string, number>();
let markAgain: (() => void) | undefined;

function remeasure(): void {
	markAgain?.();
}

function noteLimit(conversation: string, next: LimitNote): void {
	const before = limitNotes.get(conversation);
	if (
		before !== undefined &&
		before.detail === next.detail &&
		before.provider === next.provider &&
		before.model === next.model
	)
		return;
	limitNotes.set(conversation, next);
	remeasure();
}

function keepShelfShown(conversation: string): () => void {
	const count = shelvesShown.get(conversation) ?? 0;
	shelvesShown.set(conversation, count + 1);
	if (count === 0) remeasure();
	let kept = true;
	return () => {
		if (!kept) return;
		kept = false;
		const left = (shelvesShown.get(conversation) ?? 1) - 1;
		if (left <= 0) {
			shelvesShown.delete(conversation);
			remeasure();
		} else shelvesShown.set(conversation, left);
	};
}

/** Whether the notice of a failed answer or run is of a limit: its last child holds the failure's words. */
function detailOf(notice: Element): string | undefined {
	const last = notice.lastElementChild;
	if (last === null || last.tagName === "SPAN") return undefined;
	const inner = last.firstElementChild;
	if (inner === null || inner.tagName === "BUTTON") return undefined;
	return inner.textContent?.trim() || undefined;
}

type LimitLookup = {
	readonly known: string | undefined;
	readonly accounts: readonly Account[];
	readonly cooldowns: Readonly<Record<string, ProviderCooldown>>;
	readonly provider: ProviderId | null;
	readonly model: string | null;
};

/** Whether a failure notice is of a limit: its words say so, or they match what the shelf already knew. */
function ofLimit(notice: Element, lookup: LimitLookup): boolean {
	const detail = detailOf(notice);
	if (detail === undefined || !mayBeLimit(detail)) return false;
	if (lookup.known !== undefined && normalizeLimitDetail(detail) === lookup.known) return true;
	return (
		classifyLimitFailure({
			detail,
			failedAt: 0 as EpochMs,
			provider: lookup.provider,
			model: lookup.model,
			accounts: lookup.accounts,
			cooldowns: lookup.cooldowns,
		}) !== null
	);
}

type CalmContext = {
	readonly accounts: readonly Account[];
	readonly armed: Readonly<Record<string, ArmedResume>>;
	readonly cooldowns: Readonly<Record<string, ProviderCooldown>>;
	readonly label: string;
};

type ClusterNote = { readonly notice: Element; readonly confirmed: boolean };

/** Marks every transcript's limit clusters: one calm notice after a resume, or none while its shelf is open. */
function markTranscript(section: Element, context: CalmContext): void {
	const conversation = section.getAttribute("data-transcript") ?? "";
	const known = limitNotes.get(conversation);
	const armedEntry = Object.values(context.armed)
		.filter((entry) => entry.conversation === conversation)
		.sort((a, b) => Number(a.isSubagent === true) - Number(b.isSubagent === true) || a.resetAt - b.resetAt)[0];
	const lookup: LimitLookup = {
		known: known !== undefined && known.detail !== "" ? normalizeLimitDetail(known.detail) : undefined,
		accounts: context.accounts,
		cooldowns: context.cooldowns,
		provider: known?.provider ?? armedEntry?.provider ?? null,
		model: known?.model ?? armedEntry?.model ?? null,
	};
	const rows = [...section.querySelectorAll("[data-row-key]")];
	const clusters: ClusterNote[][] = [];
	let run: ClusterNote[] = [];
	const flush = () => {
		if (run.length === 0) return;
		clusters.push(run);
		run = [];
	};
	for (const row of rows) {
		const key = row.getAttribute("data-row-key") ?? "";
		if (FAILED_ROW.test(key)) {
			const notice = row.querySelector(NEGATIVE);
			const detail = notice === null ? undefined : detailOf(notice);
			if (notice !== null && detail !== undefined && mayBeLimit(detail)) {
				run.push({ notice, confirmed: ofLimit(notice, lookup) });
			} else {
				flush();
			}
			continue;
		}
		if (RUN_END.test(key) || row.querySelector('[data-transcript-answer="final"]') !== null) flush();
	}
	flush();
	const limitClusters = clusters.filter((cluster) => cluster.some((entry) => entry.confirmed));
	const active = shelvesShown.has(conversation) ? limitClusters.at(-1) : undefined;
	const marks = new Map<Element, { readonly calm: boolean; readonly duplicate: boolean; readonly hidden: boolean }>();
	for (const cluster of clusters) {
		const limit = cluster.some((entry) => entry.confirmed);
		cluster.forEach((entry, index) => {
			const last = index === cluster.length - 1;
			marks.set(entry.notice, {
				calm: limit && last,
				duplicate: limit && !last,
				hidden: active === cluster,
			});
		});
	}
	for (const notice of section.querySelectorAll(`[${CALM}], [${REPEATED}], [${HIDDEN}]`)) {
		if (marks.has(notice)) continue;
		notice.removeAttribute(CALM);
		notice.removeAttribute(REPEATED);
		notice.removeAttribute(HIDDEN);
		notice.removeAttribute(LABEL);
		notice.removeAttribute(OPEN);
	}
	for (const [notice, mark] of marks) {
		notice.toggleAttribute(CALM, mark.calm);
		notice.toggleAttribute(REPEATED, mark.duplicate);
		notice.toggleAttribute(HIDDEN, mark.hidden);
		if (mark.calm) notice.setAttribute(LABEL, context.label);
		else notice.removeAttribute(LABEL);
		if (!mark.calm) notice.removeAttribute(OPEN);
	}
}

function elementOf(node: Node | null): Element | null {
	if (node === null) return null;
	return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function touchesTranscript(record: MutationRecord): boolean {
	if (record.type === "characterData") return elementOf(record.target)?.closest("[data-transcript]") !== null;
	const target = elementOf(record.target);
	if (target?.closest("[data-transcript]") !== null) return true;
	if (record.type === "attributes") return target?.matches("[data-transcript]") === true;
	for (const node of [...record.addedNodes, ...record.removedNodes]) {
		const element = elementOf(node);
		if (element === null) continue;
		if (element.matches("[data-transcript]") || element.querySelector("[data-transcript]") !== null) return true;
	}
	return false;
}

/** A page hold that calms limit notices in every transcript, also for read-only viewers and reopened conversations. */
export function TranscriptCalmer() {
	const recovery = useUsageRecovery();
	const { t } = useMessages(messages);
	const label = t("pausedAtLimit");
	const accounts = recovery.usage?.accounts;
	const { armed, cooldowns } = recovery;
	useLayoutEffect(() => {
		const context: CalmContext = { accounts: accounts ?? [], armed, cooldowns, label };
		const mark = () => {
			for (const section of document.querySelectorAll("[data-transcript]")) markTranscript(section, context);
		};
		const root = document.body ?? document.documentElement;
		const click = (event: MouseEvent) => {
			const notice = event.target instanceof Element ? event.target.closest(`[${CALM}]`) : null;
			if (notice !== null) notice.toggleAttribute(OPEN);
		};
		markAgain = mark;
		mark();
		const watch = new MutationObserver((records) => {
			if (records.some(touchesTranscript)) mark();
		});
		watch.observe(root, {
			childList: true,
			subtree: true,
			characterData: true,
			attributes: true,
			attributeFilter: ["data-notice", "data-semantic", "data-open"],
		});
		root.addEventListener("click", click);
		return () => {
			watch.disconnect();
			root.removeEventListener("click", click);
			if (markAgain === mark) markAgain = undefined;
			for (const notice of root.querySelectorAll(`[${CALM}], [${REPEATED}], [${HIDDEN}]`)) {
				notice.removeAttribute(CALM);
				notice.removeAttribute(REPEATED);
				notice.removeAttribute(HIDDEN);
				notice.removeAttribute(LABEL);
				notice.removeAttribute(OPEN);
			}
		};
	}, [accounts, armed, cooldowns, label]);
	return null;
}

/** A place directly on the message box, under what else stands over it. */
function useShelfPlace(shown: boolean) {
	const probe = useRef<HTMLSpanElement>(null);
	const [place, setPlace] = useState<HTMLElement>();
	useLayoutEffect(() => {
		const dock = probe.current?.closest("[data-main-foot]");
		let composer = dock?.querySelector("[data-composer]");
		if (!shown || !dock || !composer) return;
		while (composer.parentElement !== dock) composer = composer.parentElement as Element;
		const box = composer;
		const made = document.createElement("div");
		made.className = styles.dock ?? "";
		dock.insertBefore(made, box);
		// A question card or notice that arrives later goes above, not between the shelf and the box.
		const stay = new MutationObserver(() => {
			if (made.nextSibling !== box && box.parentElement === dock) dock.insertBefore(made, box);
		});
		stay.observe(dock, { childList: true });
		setPlace(made);
		return () => {
			stay.disconnect();
			made.remove();
			setPlace(undefined);
		};
	}, [shown]);
	return { probe, place };
}

type ShelfProps = {
	readonly session: SessionId;
	readonly failure: LimitFailure;
	readonly failedAt: ConversationInfo["lastActivityAt"];
	readonly detail: string | undefined;
	readonly model: ModelChoice | null;
	readonly usage: Usage | undefined;
	readonly armed: boolean;
	readonly armedResetAt: LimitFailure["resetAt"] | undefined;
	readonly autoResume: boolean;
	readonly blocked: boolean;
	readonly longWait: boolean;
	readonly pausedOnProvider: number;
	readonly canEdit: boolean;
	readonly saving: boolean;
	readonly resuming: boolean;
	readonly switching: ModelChoice | undefined;
	readonly error: string | undefined;
	readonly onArm: (resetAt: NonNullable<LimitFailure["resetAt"]>) => void;
	readonly onDisarm: () => void;
	readonly onResume: () => void;
	readonly onOpen: () => void;
	readonly onAutoResume: (enabled: boolean) => void;
	readonly onSwitch: (to: ModelChoice, all: boolean) => void;
};

function Shelf(props: ShelfProps) {
	const { failure, armed, saving, canEdit, usage, model, blocked } = props;
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const [raw, setRaw] = useState(false);
	// What a key opens appears at once; a press of a pointer unfolds. A key's click counts no presses.
	const [instant, setInstant] = useState(false);
	const { inner, height } = useHeight();
	const autoId = useId();
	const longWait = armed && !blocked && props.longWait;
	const resetAt = props.armedResetAt ?? failure.resetAt;
	const now = useSecondsUntil(resetAt);
	const phrase = useResetPhrase(resetAt, now, armed);
	const title = armed
		? blocked
			? t("autoResumeBlocked")
			: t("resuming")
		: failure.kind === "rate_limit"
			? t("rateLimited")
			: t("usageLimit");
	const schedulable =
		canEdit &&
		canScheduleResume(failure.resetAt, props.failedAt) &&
		failure.resetAt !== null &&
		failure.resetAt > now;
	const primary =
		armed && canEdit
			? blocked
				? { label: t("retryNow"), press: props.onResume }
				: { label: t("cancel"), press: props.onDisarm }
			: schedulable
				? { label: t("resumeAtReset"), press: () => props.onArm(failure.resetAt!) }
				: { label: failure.resetAt === null ? t("retryNow") : t("resumeNow"), press: props.onResume };
	const busy = saving || props.resuming;
	const account = usage?.accounts.find(({ provider }) => provider === model?.provider);
	return (
		<section
			aria-label={t("recovery")}
			className={styles.shelf}
			data-armed={armed}
			data-blocked={blocked ? "" : undefined}
			data-instant={instant ? "" : undefined}
			data-long-wait={longWait ? "" : undefined}
			data-provider-usage-recovery=""
		>
			<div className={styles.row} data-provider-usage-recovery-row="">
				<button
					aria-expanded={open}
					className={styles.disclosure}
					data-provider-usage-recovery-toggle=""
					onClick={(event) => {
						setInstant(event.detail === 0);
						if (!open) props.onOpen();
						setOpen(!open);
					}}
					type="button"
				>
					<span className={styles.icon}>{armed ? <ClockIcon /> : <GaugeIcon />}</span>
					<span className={styles.copy}>
						<span className={styles.title}>{title}</span>
						<span aria-hidden="true" className={styles.sep}>
							·
						</span>
						<span className={styles.time}>{phrase}</span>
						{longWait ? (
							<>
								<span aria-hidden="true" className={styles.sep}>
									·
								</span>
								<span className={styles.hint} data-provider-usage-recovery-hint="">
									{t("longWaitHint")}
								</span>
							</>
						) : null}
					</span>
					<span className={styles.chevron}>
						<ExpandMoreIcon />
					</span>
				</button>
				<button
					className={styles.chip}
					data-provider-usage-recovery-primary=""
					disabled={busy || !canEdit}
					onClick={primary.press}
					type="button"
				>
					{saving ? t("saving") : primary.label}
				</button>
			</div>
			{props.error === undefined ? null : (
				<div className={styles.error}>
					<ErrorLine text={props.error} />
				</div>
			)}
			<div
				className={styles.drawer}
				data-open={open || undefined}
				data-provider-usage-recovery-drawer=""
				inert={!open}
				style={{ blockSize: open ? height : 0 }}
			>
				<div className={styles.inner} ref={inner}>
					<div className={styles.body}>
						<Quota account={account} model={model} now={now} session={props.session} />
						<Models
							busy={busy}
							current={model}
							onSwitch={canEdit ? props.onSwitch : undefined}
							pausedOnProvider={props.pausedOnProvider}
							session={props.session}
							switching={props.switching}
							usage={usage}
						/>
						<div className={styles.foot} data-provider-usage-recovery-foot="">
							<label className={styles.auto} htmlFor={autoId}>
								<Switch.Root
									checked={props.autoResume}
									data-provider-usage-recovery-auto=""
									disabled={!canEdit || saving}
									id={autoId}
									onCheckedChange={props.onAutoResume}
								>
									<Switch.Thumb />
								</Switch.Root>
								<span>{t("autoResumeAfter")}</span>
							</label>
							<span className={styles.acts}>
								<button
									aria-expanded={raw}
									className={styles.quiet}
									data-provider-usage-recovery-raw=""
									onClick={(event) => {
										setInstant(event.detail === 0);
										setRaw(!raw);
									}}
									type="button"
								>
									{t("rawError")}
								</button>
								{armed && blocked ? (
									<button
										className={styles.quiet}
										data-provider-usage-recovery-cancel=""
										disabled={busy || !canEdit}
										onClick={props.onDisarm}
										type="button"
									>
										{t("cancel")}
									</button>
								) : (
									<button
										className={styles.quiet}
										data-provider-usage-recovery-now=""
										disabled={busy || !canEdit}
										onClick={props.onResume}
										type="button"
									>
										{t("resumeNow")}
									</button>
								)}
							</span>
						</div>
						{raw ? <pre className={styles.raw}>{props.detail}</pre> : null}
					</div>
				</div>
			</div>
		</section>
	);
}

/** The content's height, which the drawer moves to. */
function useHeight() {
	const inner = useRef<HTMLDivElement>(null);
	const [height, setHeight] = useState(0);
	useLayoutEffect(() => {
		const element = inner.current;
		if (element === null) return;
		const measure = () => setHeight(element.offsetHeight);
		measure();
		const watch = new ResizeObserver(measure);
		watch.observe(element);
		return () => watch.disconnect();
	}, []);
	return { inner, height };
}

/** The time, moved on each second while `resetAt` is ahead, then twice a minute. */
function useSecondsUntil(resetAt: number | null): number {
	const [now, setNow] = useState(Date.now);
	const ahead = resetAt !== null && resetAt > now;
	useEffect(() => {
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), ahead ? 1000 : 30_000);
		return () => clearInterval(timer);
	}, [ahead]);
	return now;
}

function useResetPhrase(resetAt: number | null, now: number, armed: boolean): string {
	const { t } = useMessages(messages);
	if (resetAt === null) return t("noReset");
	const clock = clockTime(resetAt, now);
	const ms = resetAt - now;
	if (ms <= 0) return t("resetAt", clock);
	const seconds = Math.ceil(ms / 1000);
	const minutes = Math.floor(seconds / 60);
	const hours = Math.floor(minutes / 60);
	const wait =
		hours >= 24
			? t("days", Math.floor(hours / 24), hours % 24)
			: hours > 0
				? t("hours", hours, minutes % 60)
				: minutes > 0
					? t("shortMinutes", minutes, String(seconds % 60).padStart(2, "0"))
					: t("seconds", seconds);
	return armed ? `${clock} (${wait})` : `${t("resetsAt", clock)} · ${wait}`;
}

function clockTime(at: number, now: number): string {
	const date = new Date(at);
	const time: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
	if (date.toDateString() === new Date(now).toDateString())
		return new Intl.DateTimeFormat(undefined, time).format(date);
	const day: Intl.DateTimeFormatOptions =
		Math.abs(at - now) < 6 * 86_400_000 ? { weekday: "short" } : { month: "short", day: "numeric" };
	return new Intl.DateTimeFormat(undefined, { ...day, ...time }).format(date);
}

/** What is left of the limit on `model` that is nearest to stopping its requests. */
const leftOf = (account: Account | undefined, model: string | undefined): number | undefined => {
	if (account === undefined) return undefined;
	const limits = limitsForModel(account, model);
	return limits.length === 0 ? undefined : Math.min(...limits.map(remainingOf));
};

function Quota({
	account,
	model,
	now,
	session,
}: {
	readonly account: Account | undefined;
	readonly model: ModelChoice | null;
	readonly now: number;
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	const name = useProviderName(session, model?.provider);
	const left = leftOf(account, model?.model);
	const who = account?.name ?? name ?? model?.provider ?? "";
	return (
		<div className={styles.column} data-provider-usage-recovery-quota="">
			<div className={styles.head}>
				<span>{account?.plan ? `${who} · ${account.plan}` : who}</span>
				{left === undefined ? null : <span>{t("left", left)}</span>}
			</div>
			{account === undefined || account.limits.length === 0 ? (
				<p className={styles.note}>{account?.note ?? t("noFigures", who)}</p>
			) : (
				<div className={styles.limits}>
					<StaleSample account={account} now={now} />
					{account.limits.map((limit) => (
						<LimitRow key={limit.id} limit={limit} now={now} />
					))}
					{account.note === null ? null : <p className={styles.note}>{account.note}</p>}
				</div>
			)}
		</div>
	);
}

function useProviderName(session: SessionId, provider: ProviderId | undefined): string | undefined {
	const offered = useSessionModels(session, "own");
	return offered.kind === "ready" ? offered.rows.find((row) => row.provider === provider)?.name : undefined;
}

function Models({
	session,
	current,
	usage,
	busy,
	switching,
	onSwitch,
	pausedOnProvider,
}: {
	readonly session: SessionId;
	readonly current: ModelChoice | null;
	readonly usage: Usage | undefined;
	readonly busy: boolean;
	readonly switching: ModelChoice | undefined;
	readonly onSwitch: ((to: ModelChoice, all: boolean) => void) | undefined;
	readonly pausedOnProvider: number;
}) {
	const { t } = useMessages(messages);
	const [switchAll, setSwitchAll] = useState(false);
	const switchAllId = useId();
	const offered = useSessionModels(session, "own");
	const options = offered.kind === "ready" ? otherModels(offered.rows, current, usage?.accounts ?? []) : undefined;
	const multiple = pausedOnProvider > 1;
	const note =
		offered.kind === "loading"
			? t("loadingModels")
			: offered.kind === "unavailable"
				? offered.why
				: options?.length === 0
					? t("noOtherModel")
					: undefined;
	return (
		<div className={styles.column}>
			<div className={styles.head}>
				<span>{t("continueOn")}</span>
			</div>
			{multiple ? (
				<label className={styles.switchAll} htmlFor={switchAllId}>
					<Checkbox.Root
						aria-label={t("switchAllPaused", pausedOnProvider)}
						checked={switchAll}
						className={styles.check}
						data-provider-usage-recovery-switch-all=""
						disabled={busy || onSwitch === undefined}
						id={switchAllId}
						onCheckedChange={setSwitchAll}
					>
						<Checkbox.Indicator keepMounted>
							<CheckIcon />
						</Checkbox.Indicator>
					</Checkbox.Root>
					<span>{t("switchAllPaused", pausedOnProvider)}</span>
				</label>
			) : null}
			{note === undefined ? null : <p className={styles.note}>{note}</p>}
			<ErrorLine text={offered.kind === "failed" ? offered.error : undefined} />
			<div className={styles.models} data-provider-usage-recovery-models="">
				{options?.map(({ provider, providerName, model, name, left }) => (
					<button
						className={styles.model}
						data-provider-usage-recovery-model={model}
						disabled={busy || onSwitch === undefined}
						key={`${provider}\n${model}`}
						onClick={() =>
							onSwitch?.({ provider, model, thinking: current?.thinking ?? "medium" }, multiple && switchAll)
						}
						type="button"
					>
						<span className={styles.modelName}>{name}</span>
						<span className={styles.modelProvider}>{providerName}</span>
						{switching?.provider === provider && switching.model === model ? (
							<span className={styles.left}>{t("switching")}</span>
						) : left === undefined ? null : (
							<span className={styles.left} data-spent={left === 0 || undefined}>
								{t("left", left)}
							</span>
						)}
					</button>
				))}
			</div>
		</div>
	);
}

type Offer = {
	readonly provider: ProviderId;
	readonly providerName: string;
	readonly model: ModelChoice["model"];
	readonly name: string;
	readonly left: number | undefined;
};

const SMALL = /\b(mini|nano|lite|haiku|spark)\b/i;
const versionOf = (name: string) => Number(/\d+(\.\d+)?/.exec(name)?.[0] ?? 0);

/**
 * A few models to go on with: each other provider's newest full-size one whose limits aren't spent, the model with
 * most left first, then their next ones. The same provider's models only where no other provider offers any.
 */
function otherModels(
	rows: readonly ProviderRows[],
	current: ModelChoice | null,
	accounts: readonly Account[],
): Offer[] {
	const all = rows.map(({ provider, name, models }) => {
		const account = accounts.find((each) => each.provider === provider);
		return models
			.filter((info) => provider !== current?.provider || info.model !== current.model)
			.map((info) => ({
				provider,
				providerName: name,
				model: info.model,
				name: info.name,
				left: leftOf(account, info.model),
			}))
			.toSorted(
				(a, b) =>
					Number(a.left === 0) - Number(b.left === 0) ||
					Number(SMALL.test(a.name)) - Number(SMALL.test(b.name)) ||
					versionOf(b.name) - versionOf(a.name) ||
					a.name.localeCompare(b.name),
			);
	});
	const offering = all.filter((each) => each.length > 0);
	const others = offering.filter(([first]) => first!.provider !== current?.provider);
	// A model whose figures aren't known stands between those with some left and those with none.
	const from = (others.length > 0 ? others : offering).toSorted(([a], [b]) => (b!.left ?? 0.5) - (a!.left ?? 0.5));
	const offers: Offer[] = [];
	for (let at = 0; offers.length < OFFERED && from.some((models) => models.length > at); at++)
		for (const models of from) {
			const offer = models[at];
			if (offer !== undefined && offers.length < OFFERED) offers.push(offer);
		}
	return offers;
}

function GaugeIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="14"
			stroke="currentColor"
			strokeLinecap="round"
			viewBox="0 0 16 16"
			width="14"
		>
			<path d="M3 12.5a6 6 0 1 1 10 0" strokeWidth="1.5" />
			<path d="m8 9 2.6-2.8" strokeWidth="1.5" />
		</svg>
	);
}

function ClockIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="14"
			stroke="currentColor"
			strokeLinecap="round"
			viewBox="0 0 16 16"
			width="14"
		>
			<circle cx="8" cy="8" r="6" strokeWidth="1.5" />
			<path d="M8 4.8V8l2.2 1.5" strokeWidth="1.5" />
		</svg>
	);
}
