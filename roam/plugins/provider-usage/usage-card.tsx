import { IconButton } from "@earendil-works/elanor-react";
import { ErrorLine, RefreshIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useState } from "react";
import type { Account, Limit, Usage } from "./contract.ts";
import { evenUsedOf, HIGH, staleSampleOf, usedOf } from "./limits.ts";
import { messages } from "./messages.ts";
import styles from "./usage-card.module.css";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function UsageCard({
	usage: { accounts, checkedAt },
	refresh,
	checking,
	error,
}: {
	readonly usage: Usage;
	readonly refresh: () => void;
	readonly checking: boolean;
	readonly error: string | undefined;
}) {
	const { t } = useMessages(messages);
	const now = useNow(checkedAt);
	const minutes = Math.floor((now - checkedAt) / MINUTE);
	const first = checkedAt === 0;
	const paced = accounts.some(({ limits }) => limits.some((limit) => evenUsedOf(limit, now) !== null));
	return (
		<div className={styles.card}>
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
