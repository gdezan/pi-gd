import { Tooltip } from "@earendil-works/elanor-react";
import { useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute, PersonInitial } from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { messages } from "./messages.ts";
import styles from "./rail.module.css";

let feet = 0;
const watchers = new Set<() => void>();
const watch = (changed: () => void) => {
	watchers.add(changed);
	return () => watchers.delete(changed);
};
const step = (by: 1 | -1) => {
	feet += by;
	for (const changed of watchers) changed();
};

/** Whether the sidebar shows the person, so the title bar needn't. */
export const useAccountInRail = () => useSyncExternalStore(watch, () => feet > 0);

/** The person signed in, at the sidebar's foot: their name beside their initial, or the initial alone. */
export function RailAccount({ compact }: { readonly compact: boolean }) {
	const { t } = useMessages(messages);
	const me = useMe();
	const href = useModalRouteHref();
	const name = me?.kind === "person" ? me.name : undefined;
	const shown = name !== undefined;
	useLayoutEffect(() => {
		if (!shown) return;
		step(1);
		return () => step(-1);
	}, [shown]);
	if (name === undefined) return null;
	const link = (
		<a aria-label={t("account", name)} className={styles.account} data-account="" href={href(MeModalRoute)}>
			<PersonInitial name={name} size="small" />
			{compact ? null : <span>{name}</span>}
		</a>
	);
	if (!compact) return link;
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={link} />
			<Tooltip.Portal>
				<Tooltip.Positioner side="inline-end">
					<Tooltip.Popup>{name}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
