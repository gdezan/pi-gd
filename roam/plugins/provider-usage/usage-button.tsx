import { IconButton } from "@earendil-works/elanor-react";
import { Popover, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { Account, Limit, Usage } from "./contract.ts";
import { HIGH, mostUsedOf, usedOf } from "./limits.ts";
import { messages } from "./messages.ts";
import cardStyles from "./usage-card.module.css";
import { UsageCard } from "./usage-card.tsx";
import { useUsage } from "./use-usage.ts";

type MostUsed = { readonly account: Account; readonly limit: Limit };

/** One bar per provider with limits, for its most used one, and every limit in the card it opens on hover, press or focus. */
export function UsageButtonView({ side }: { readonly side: "top" | "inline-end" }) {
	const { t } = useMessages(messages);
	const usageState = useUsage();
	const { usage, armed } = usageState;
	if (usage === undefined) return null;
	const paused = Object.values(armed);
	const pausedCount = paused.length;
	const pausedWarm = paused.some((entry) => entry.blocked === true || entry.longWait === true);
	const mostUsed = mostUsedLimits(usage);
	const worst = mostUsed.reduce<MostUsed | undefined>(
		(most, each) => (most === undefined || usedOf(each.limit) > usedOf(most.limit) ? each : most),
		undefined,
	);
	const baseLabel =
		worst === undefined ? t("usage") : t("usageMost", worst.account.name, worst.limit.label, usedOf(worst.limit));
	const label = pausedCount === 0 ? baseLabel : `${baseLabel}, ${t("pausedCount", pausedCount)}`;
	return (
		<Popover.Root>
			<Popover.Trigger
				closeDelay={140}
				delay={90}
				openOnHover
				render={
					<IconButton
						aria-label={label}
						className={cardStyles.usageTrigger}
						data-provider-usage=""
						data-provider-usage-paused-count={pausedCount > 0 ? pausedCount : undefined}
						density="compact"
						hierarchy="tertiary"
					>
						<Bars limits={mostUsed} />
						{pausedCount > 0 ? (
							<span
								aria-hidden="true"
								className={cardStyles.pausedDot}
								data-provider-usage-paused-dot=""
								data-warm={pausedWarm ? "" : undefined}
							/>
						) : null}
					</IconButton>
				}
			/>
			<Popover.Portal>
				<Popover.Positioner align="center" collisionPadding={8} side={side} sideOffset={8}>
					<Popover.Popup aria-label={t("kindTitle")} data-provider-usage-card="">
						<UsageCard
							armed={armed}
							canEdit={usageState.canEdit}
							cancelling={usageState.cancelling}
							checking={usageState.checking}
							disarmAll={usageState.disarmAll}
							error={usageState.error}
							pending={usageState.pending}
							refresh={usageState.refresh}
							resumeAll={usageState.resumeAll}
							resuming={usageState.resuming}
							usage={usage}
						/>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

const mostUsedLimits = ({ accounts }: Usage): MostUsed[] =>
	accounts.flatMap((account) => {
		const limit = mostUsedOf(account);
		return limit === undefined ? [] : [{ account, limit }];
	});

const SIZE = 18;
const BAR = 2.5;
const TALL = 12;

function Bars({ limits }: { readonly limits: readonly MostUsed[] }) {
	// Three empty bars before the first reading, so the button is itself from the start.
	const bars = limits.length === 0 ? [undefined, undefined, undefined] : limits;
	const step = Math.min(4.75, (SIZE - BAR) / Math.max(1, bars.length - 1));
	const start = (SIZE - BAR - step * (bars.length - 1)) / 2;
	return (
		<svg aria-hidden="true" height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE}>
			{bars.map((bar, at) => {
				const x = start + at * step;
				const used = bar === undefined ? 0 : usedOf(bar.limit);
				const tall = Math.max(BAR, (used / 100) * TALL);
				return (
					<g key={bar?.account.provider ?? at}>
						<rect fill="currentColor" height={TALL} opacity={0.28} rx={BAR / 2} width={BAR} x={x} y={3} />
						{used === 0 ? null : (
							<rect
								fill={used >= HIGH ? "var(--semantic-color-icon-warning)" : "currentColor"}
								height={tall}
								rx={BAR / 2}
								width={BAR}
								x={x}
								y={3 + TALL - tall}
							/>
						)}
					</g>
				);
			})}
		</svg>
	);
}
