import { Button, IconButton } from "@earendil-works/elanor-react";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ErrorLine, RefreshIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useState } from "react";
import type { Account, ArmedResume, Limit, Usage } from "./contract.ts";
import { evenUsedOf, HIGH, staleSampleOf, usedOf } from "./limits.ts";
import { messages } from "./messages.ts";
import styles from "./usage-card.module.css";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type PausedGroup = {
	readonly provider: ProviderId | null;
	readonly entries: readonly ArmedResume[];
	readonly resetAt: ArmedResume["resetAt"];
	readonly longWait: boolean;
	readonly blocked: boolean;
};

export function UsageCard({
	usage: { accounts, checkedAt },
	armed,
	canEdit,
	refresh,
	resumeAll,
	disarmAll,
	checking,
	resuming,
	cancelling,
	pending,
	error,
}: {
	readonly usage: Usage;
	readonly armed: Readonly<Record<string, ArmedResume>>;
	readonly canEdit: boolean;
	readonly refresh: () => void;
	readonly resumeAll: (at: { readonly provider?: ProviderId }) => void;
	readonly disarmAll: (at: { readonly provider?: ProviderId }) => void;
	readonly checking: boolean;
	readonly resuming: boolean;
	readonly cancelling: boolean;
	readonly pending: boolean;
	readonly error: string | undefined;
}) {
	const { t } = useMessages(messages);
	const now = useNow(checkedAt);
	const minutes = Math.floor((now - checkedAt) / MINUTE);
	const first = checkedAt === 0;
	const paced = accounts.some(({ limits }) => limits.some((limit) => evenUsedOf(limit, now) !== null));
	const paused = groupPaused(armed);
	const pausedTotal = Object.values(armed).length;
	return (
		<div className={styles.card}>
			{pausedTotal === 0 ? null : (
				<section aria-label={t("pausedForReset")} className={styles.paused} data-provider-usage-paused="">
					<header className={styles.pausedHead}>{t("pausedForReset")}</header>
					{paused.map((group) => (
						<Paused
							accounts={accounts}
							canEdit={canEdit}
							cancelling={cancelling}
							disarmAll={disarmAll}
							group={group}
							key={group.provider ?? "unknown"}
							now={now}
							pending={pending}
							resumeAll={resumeAll}
							resuming={resuming}
						/>
					))}
					{paused.length > 1 ? (
						<div className={styles.pausedAll} data-provider-usage-paused-all="">
							<span>{t("pausedTotal", pausedTotal)}</span>
							<span className={styles.pausedActs}>
								<Button
									aria-label={t("resumeAllNamed", t("allProviders"))}
									className={styles.pausedButton}
									data-provider-usage-paused-all-resume=""
									density="compact"
									disabled={!canEdit || pending}
									hierarchy="secondary"
									onClick={() => resumeAll({})}
									pending={resuming}
								>
									{t("resumeAll")}
								</Button>
								<Button
									aria-label={t("cancelAllNamed", t("allProviders"))}
									className={styles.pausedButton}
									data-provider-usage-paused-all-cancel=""
									density="compact"
									disabled={!canEdit || pending}
									hierarchy="tertiary"
									onClick={() => disarmAll({})}
									pending={cancelling}
								>
									{t("cancelAll")}
								</Button>
							</span>
						</div>
					) : null}
				</section>
			)}
			{accounts.map((account) => (
				<Provider account={account} key={account.provider} now={now} />
			))}
			{accounts.length === 0 && !first ? <p className={styles.note}>{t("noProviders")}</p> : null}
			<ErrorLine text={error} />
			<footer className={styles.foot}>
				<span>{first ? t("checking") : minutes < 1 ? t("checkedNow") : t("checkedAgo", minutes)}</span>
				{paced ? (
					<span className={styles.key} title={t("evenPaceTip")}>
						{t("evenPace")}
					</span>
				) : null}
				<IconButton
					aria-busy={checking || first}
					aria-label={t("checkAgain")}
					className={styles.refresh}
					data-provider-usage-refresh=""
					density="compact"
					hierarchy="tertiary"
					onClick={refresh}
				>
					<RefreshIcon />
				</IconButton>
			</footer>
		</div>
	);
}

function Paused({
	group,
	accounts,
	now,
	canEdit,
	resumeAll,
	disarmAll,
	resuming,
	cancelling,
	pending,
}: {
	readonly group: PausedGroup;
	readonly accounts: readonly Account[];
	readonly now: number;
	readonly canEdit: boolean;
	readonly resumeAll: (at: { readonly provider?: ProviderId }) => void;
	readonly disarmAll: (at: { readonly provider?: ProviderId }) => void;
	readonly resuming: boolean;
	readonly cancelling: boolean;
	readonly pending: boolean;
}) {
	const { t } = useMessages(messages);
	const name =
		accounts.find(({ provider }) => provider === group.provider)?.name ?? group.provider ?? t("unknownProvider");
	const clock = clockTime(group.resetAt, now);
	const when = group.resetAt > now ? t("resumesClock", clock) : t("resetPassed", clock);
	const provider = group.provider ?? "";
	const warm = group.blocked ? t("autoResumeBlocked") : group.longWait ? t("longWait") : undefined;
	return (
		<div
			className={styles.pausedGroup}
			data-blocked={group.blocked ? "" : undefined}
			data-long-wait={group.longWait && !group.blocked ? "" : undefined}
			data-provider-usage-paused-provider={provider}
		>
			<p className={styles.pausedLine}>
				<b>{name}</b>
				<span aria-hidden="true" className={styles.pausedSep}>
					·
				</span>
				<span>{t("pausedCount", group.entries.length)}</span>
				<span aria-hidden="true" className={styles.pausedSep}>
					·
				</span>
				<span className={styles.pausedTime}>{when}</span>
				{warm === undefined ? null : (
					<>
						<span aria-hidden="true" className={styles.pausedSep}>
							·
						</span>
						<span className={styles.pausedWarm}>{warm}</span>
					</>
				)}
			</p>
			{group.provider === null ? null : (
				<div className={styles.pausedActs}>
					<Button
						aria-label={t("resumeAllNamed", name)}
						className={styles.pausedButton}
						data-provider-usage-paused-resume={provider}
						density="compact"
						disabled={!canEdit || pending}
						hierarchy="secondary"
						onClick={() => resumeAll({ provider: group.provider! })}
						pending={resuming}
					>
						{t("resumeAll")}
					</Button>
					<Button
						aria-label={t("cancelAllNamed", name)}
						className={styles.pausedButton}
						data-provider-usage-paused-cancel={provider}
						density="compact"
						disabled={!canEdit || pending}
						hierarchy="tertiary"
						onClick={() => disarmAll({ provider: group.provider! })}
						pending={cancelling}
					>
						{t("cancelAll")}
					</Button>
				</div>
			)}
		</div>
	);
}

function groupPaused(armed: Readonly<Record<string, ArmedResume>>): PausedGroup[] {
	const groups = new Map<string, ArmedResume[]>();
	for (const entry of Object.values(armed)) {
		const key = entry.provider ?? "";
		const list = groups.get(key);
		if (list === undefined) groups.set(key, [entry]);
		else list.push(entry);
	}
	return [...groups.values()]
		.map((entries) => ({
			provider: entries[0]?.provider ?? null,
			entries,
			resetAt: Math.min(...entries.map((entry) => entry.resetAt)) as ArmedResume["resetAt"],
			longWait: entries.some((entry) => entry.longWait === true),
			blocked: entries.some((entry) => entry.blocked === true),
		}))
		.sort((a, b) => a.resetAt - b.resetAt);
}

function clockTime(at: number, now: number): string {
	const date = new Date(at);
	const time: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
	if (date.toDateString() === new Date(now).toDateString())
		return new Intl.DateTimeFormat(undefined, time).format(date);
	const gap = Math.abs(at - now);
	const day: Intl.DateTimeFormatOptions = gap < 6 * DAY ? { weekday: "short" } : { month: "short", day: "numeric" };
	return new Intl.DateTimeFormat(undefined, { ...day, ...time }).format(date);
}

function Provider({ account, now }: { readonly account: Account; readonly now: number }) {
	const { t } = useMessages(messages);
	const time = useTimeUntil(now);
	const { kind, name, plan, limits, resetCredits, note, link } = account;
	const noteInHead = limits.length === 0 && link === null;
	const credits = resetCredits === null ? undefined : t("credits", resetCredits.count);
	const expires = resetCredits?.nextExpiresAt;
	return (
		<section aria-label={name} data-provider-usage-of={kind}>
			<header className={styles.head}>
				<ProviderMark kind={kind} name={name} size="16px" />
				<b>{name}</b>
				<span>{noteInHead ? note : plan}</span>
			</header>
			<StaleSample account={account} now={now} />
			{limits.map((limit) => (
				<LimitRow key={limit.id} limit={limit} now={now} />
			))}
			{credits === undefined ? null : (
				<p className={styles.note}>
					{expires === null || expires === undefined ? credits : t("creditsExpire", credits, time(expires))}
				</p>
			)}
			{note === null || noteInHead ? null : (
				<p className={styles.note}>
					{note}
					{link === null ? null : (
						<>
							{" · "}
							<a href={link} rel="noreferrer" target="_blank">
								{t("viewUsage")}
							</a>
						</>
					)}
				</p>
			)}
		</section>
	);
}

export function StaleSample({ account, now }: { readonly account: Account; readonly now: number }) {
	const { t } = useMessages(messages);
	const at = staleSampleOf(account);
	if (at === null) return null;
	const date = new Date(at);
	return (
		<time className={styles.stale} dateTime={date.toISOString()} title={date.toLocaleString()}>
			{t("stale", Math.floor((now - at) / MINUTE))}
		</time>
	);
}

export function LimitRow({ limit, now }: { readonly limit: Limit; readonly now: number }) {
	const { t } = useMessages(messages);
	const time = useTimeUntil(now);
	const used = usedOf(limit);
	const even = evenUsedOf(limit, now);
	const high = used >= HIGH ? "" : undefined;
	const resets = limit.resetsAt === null ? undefined : time(limit.resetsAt);
	return (
		<div className={styles.row} data-high={high} data-provider-usage-limit={limit.id}>
			<span title={limit.label}>{limit.label}</span>
			<span aria-label={t("limitSpoken", limit.label, used)} className={styles.bar} role="img">
				<i style={{ inlineSize: `${used}%` }} />
				{even === null ? null : <u style={{ insetInlineStart: `${even}%` }} />}
			</span>
			<span>{t("used", used)}</span>
			<span title={resets === undefined ? undefined : t("resetsIn", resets)}>{resets}</span>
		</div>
	);
}

function useTimeUntil(now: number): (at: number) => string {
	const { t } = useMessages(messages);
	return (at) => {
		const ms = at - now;
		if (ms <= 0) return t("resetsNow");
		const hours = Math.floor((ms % DAY) / HOUR);
		if (ms >= DAY) return t("days", Math.floor(ms / DAY), hours);
		const minutes = Math.floor((ms % HOUR) / MINUTE);
		return ms >= HOUR ? t("hours", hours, minutes) : t("minutes", Math.max(1, minutes));
	};
}

/** The time while the card is open, moved on twice a minute and at each reading. */
function useNow(checkedAt: number): number {
	const [now, setNow] = useState(Date.now);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new reading is what moves the time.
	useEffect(() => {
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), MINUTE / 2);
		return () => clearInterval(timer);
	}, [checkedAt]);
	return now;
}
