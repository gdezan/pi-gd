// A shelf on the message box while a limit has stopped its conversation: when it resets, resume or auto-resume, and,
// unfolded, the provider's limits and other models to go on with. Pi Roam has no slot there, so a composer part, which
// knows its conversation, draws it into the dock that holds the composer (`data-main-foot`). It also calms the
// transcript's notices of that limit, which Pi Roam has no slot for either.
import { Switch } from "@earendil-works/elanor-react";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice, type ConversationInfo } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, ErrorLine, ExpandMoreIcon, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { type Account, armedKey, type Usage } from "./contract.ts";
import { limitsForModel, remainingOf } from "./limits.ts";
import { canScheduleResume, classifyLimitFailure, type LimitFailure, mayBeLimit } from "./limits-detect.ts";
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
	// A failure's words alone don't always say it was a limit; the provider's figures did.
	const [known, setKnown] = useState<string>();
	const probe = useCalmLimitNotices(conversation, known);
	return (
		<>
			<span hidden ref={probe} />
			<InConversation conversation={conversation} onLimit={setKnown} session={session} />
		</>
	);
}

type OnLimit = { readonly onLimit: (detail: string) => void };

function InConversation({ session, conversation, onLimit }: Where & OnLimit) {
	const agent = useSessionAgent(session, CONVERSATIONS);
	if (agent.kind !== "ready") return null;
	const row = agent.held.data.conversations.rows.find((each) => each.conversation === conversation);
	if (row?.run.kind !== "failed" || row.run.reason !== "model_error") return null;
	return <Stopped conversation={conversation} detail={row.run.detail} onLimit={onLimit} row={row} session={session} />;
}

type StoppedProps = Where &
	OnLimit & {
		readonly row: ConversationInfo;
		readonly detail: string | undefined;
	};

/** A conversation whose last run failed at its model: mounted until it runs again. */
function Stopped({ row, detail, session, conversation, onLimit }: StoppedProps) {
	const recovery = useUsageRecovery();
	const chosen = useHeld(ConversationChoice, { session, conversation }, MODEL);
	const model = (chosen.kind === "ready" ? chosen.held.data.model : row.model) ?? null;
	const failed = {
		detail,
		failedAt: row.lastActivityAt,
		provider: model?.provider ?? null,
		model: model?.model ?? null,
	};
	const entry = recovery.armed?.[armedKey(session, conversation)];
	// What was set for an earlier failure says nothing about this one.
	const armed = entry?.failedAt === row.lastActivityAt ? entry : undefined;
	const [switching, setSwitching] = useState<Switching>();
	// The model chosen here may not be one the failure's words still name as limited.
	const classified = classifyLimitFailure({ ...failed, accounts: recovery.usage?.accounts ?? [] });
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
	const limit = failure?.detail;
	useEffect(() => {
		if (limit !== undefined) onLimit(limit);
	}, [limit, onLimit]);
	const shown = failure !== null && !recovery.loading;
	const { probe, place } = useShelfPlace(shown);
	// The reading may be from before the limit was hit, and then doesn't show that this failure is one.
	const stale = recovery.usage !== undefined && mayBeLimit(detail);
	const { refresh } = recovery;
	const refreshedFor = useRef<EpochMs>(undefined);
	useEffect(() => {
		if (!stale || refreshedFor.current === row.lastActivityAt) return;
		refreshedFor.current = row.lastActivityAt;
		refresh();
	}, [stale, row.lastActivityAt, refresh]);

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
							canEdit={recovery.canEdit}
							detail={detail}
							error={recovery.error}
							failedAt={row.lastActivityAt}
							failure={failure}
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
							onSwitch={(to) => {
								if (failure !== null) setSwitching({ to, failure });
								recovery.resumeNow({ session, conversation, model: to });
							}}
							onAutoResume={recovery.setAutoResumeDefault}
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

/** Whether the notice of a failed answer or run is of a limit: its last part is the failure's words. */
function ofLimit(notice: Element, known: string | undefined): boolean {
	const detail = notice.lastElementChild?.textContent?.trim();
	if (detail === undefined) return false;
	if (detail === known) return true;
	return classifyLimitFailure({ detail, failedAt: 0 as EpochMs, provider: null, accounts: [] }) !== null;
}

/**
 * Marks the limit notices of the conversation's transcript: of those in a row, one per try, the last is drawn calm and
 * the others not at all. Returns the ref of an element in the same pane.
 */
function useCalmLimitNotices(conversation: ConversationKey, known: string | undefined) {
	const probe = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const pane = probe.current?.closest("[data-pane-body]") ?? document.body;
		const rows = `[data-transcript="${CSS.escape(conversation)}"] [data-row-key]`;
		const mark = () => {
			let last: Element | undefined;
			for (const row of pane.querySelectorAll(rows)) {
				const notice = row.querySelector(NEGATIVE);
				if (notice === null || !ofLimit(notice, known)) {
					last = undefined;
					continue;
				}
				last?.toggleAttribute(CALM, false);
				last?.toggleAttribute(REPEATED, true);
				notice.toggleAttribute(CALM, true);
				notice.toggleAttribute(REPEATED, false);
				last = notice;
			}
		};
		mark();
		const watch = new MutationObserver(mark);
		watch.observe(pane, { childList: true, subtree: true });
		return () => {
			watch.disconnect();
			for (const notice of pane.querySelectorAll(`[${CALM}], [${REPEATED}]`)) {
				notice.removeAttribute(CALM);
				notice.removeAttribute(REPEATED);
			}
		};
	}, [conversation, known]);
	return probe;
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
	readonly onSwitch: (to: ModelChoice) => void;
};

function Shelf(props: ShelfProps) {
	const { failure, armed, saving, canEdit, usage, model } = props;
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const [raw, setRaw] = useState(false);
	// What a key opens appears at once; a press of a pointer unfolds. A key's click counts no presses.
	const [instant, setInstant] = useState(false);
	const { inner, height } = useHeight();
	const autoId = useId();
	const resetAt = props.armedResetAt ?? failure.resetAt;
	const now = useSecondsUntil(resetAt);
	const phrase = useResetPhrase(resetAt, now, armed);
	const title = armed ? t("resuming") : failure.kind === "rate_limit" ? t("rateLimited") : t("usageLimit");
	const schedulable =
		canEdit &&
		canScheduleResume(failure.resetAt, props.failedAt) &&
		failure.resetAt !== null &&
		failure.resetAt > now;
	const primary =
		armed && canEdit
			? { label: t("cancel"), press: props.onDisarm }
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
			data-instant={instant ? "" : undefined}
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
								<button
									className={styles.quiet}
									data-provider-usage-recovery-now=""
									disabled={busy || !canEdit}
									onClick={props.onResume}
									type="button"
								>
									{t("resumeNow")}
								</button>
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
}: {
	readonly session: SessionId;
	readonly current: ModelChoice | null;
	readonly usage: Usage | undefined;
	readonly busy: boolean;
	readonly switching: ModelChoice | undefined;
	readonly onSwitch: ((to: ModelChoice) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const offered = useSessionModels(session, "own");
	const options = offered.kind === "ready" ? otherModels(offered.rows, current, usage?.accounts ?? []) : undefined;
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
			{note === undefined ? null : <p className={styles.note}>{note}</p>}
			<ErrorLine text={offered.kind === "failed" ? offered.error : undefined} />
			<div className={styles.models} data-provider-usage-recovery-models="">
				{options?.map(({ provider, providerName, model, name, left }) => (
					<button
						className={styles.model}
						data-provider-usage-recovery-model={model}
						disabled={busy || onSwitch === undefined}
						key={`${provider}\n${model}`}
						onClick={() => onSwitch?.({ provider, model, thinking: current?.thinking ?? "medium" })}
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
