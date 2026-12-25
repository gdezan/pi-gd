// Settings' Text size group: each size for a computer and for a phone, both changeable from either, and a preview.
import { IconButton } from "@earendil-works/elanor-react";
import {
	AddIcon,
	RestartAltIcon,
	RowHeading,
	RowList,
	RowNote,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { startTransition, useOptimistic, useState } from "react";
import { RemoveIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import type { Look } from "./pieces.ts";
import { AREAS, type Area, DEVICES, type Device, SIZES, type Sizes } from "./sizes.ts";
import styles from "./text-sizes.module.css";

type Resize = (area: Area, device: Device, value: number) => Promise<unknown>;

export function TextSizes({
	sizes,
	look,
	resize,
}: {
	readonly sizes: Sizes;
	readonly look: Look;
	/** Sets one size; without it they are read only. */
	readonly resize: Resize | undefined;
}) {
	const { t } = useMessages(messages);
	const here: Device = useNarrowViewport() ? "phone" : "computer";
	const [previewed, setPreviewed] = useState<Device>();
	const [shown, guess] = useOptimistic(sizes, (now: Sizes, [area, device, value]: [Area, Device, number]) => ({
		...now,
		[area]: { ...now[area], [device]: value },
	}));
	const set =
		resize &&
		((area: Area, device: Device, value: number) => {
			setPreviewed(device);
			startTransition(async () => {
				guess([area, device, value]);
				await resize(area, device, value);
			});
		});
	const device = previewed ?? here;
	const size = (area: Area) => ({ fontSize: `${shown[area][device] / 16}rem` });
	return (
		<>
			<RowHeading>{t("sizeGroup")}</RowHeading>
			<RowNote>{t("sizeNote")}</RowNote>
			<RowList>
				{AREAS.map((area) => (
					<li className={styles.size} data-gd-size={area} key={area}>
						<div className={styles.words}>
							<span>{t(`${area}Size`)}</span>
							<span className={styles.quiet}>{t(`${area}Covers`)}</span>
							{area === "conversation" ? (
								<>
									<span className={styles.quiet}>{t("sizeIos")}</span>
									{look.chat && look.box ? null : <span className={styles.quiet}>{t("sizeOwn")}</span>}
								</>
							) : null}
						</div>
						<div className={styles.values}>
							{DEVICES.map((each) => {
								const value = shown[area][each];
								const { min, max, [each]: designed } = SIZES[area];
								const what = t(each === "phone" ? "sizeOnPhone" : "sizeOnComputer", { size: t(`${area}Size`) });
								return (
									<div className={styles.value} data-gd-device={each} key={each}>
										<span className={styles.device}>
											{t(each)}
											{each === here ? <span className={styles.quiet}>{t("sizeHere")}</span> : null}
										</span>
										<span className={styles.reset}>
											{value === designed || set === undefined ? null : (
												<IconButton
													aria-label={t("sizeReset", { what, px: designed })}
													className={styles.button}
													data-gd-reset
													hierarchy="tertiary"
													onClick={() => set(area, each, designed)}
												>
													<RestartAltIcon />
												</IconButton>
											)}
										</span>
										<IconButton
											aria-label={t("sizeSmaller", { what })}
											className={styles.button}
											data-gd-smaller
											disabled={set === undefined || value <= min}
											hierarchy="secondary"
											onClick={() => set?.(area, each, value - 1)}
										>
											<RemoveIcon />
										</IconButton>
										<output className={styles.px}>{value} px</output>
										<IconButton
											aria-label={t("sizeBigger", { what })}
											className={styles.button}
											data-gd-bigger
											disabled={set === undefined || value >= max}
											hierarchy="secondary"
											onClick={() => set?.(area, each, value + 1)}
										>
											<AddIcon />
										</IconButton>
									</div>
								);
							})}
						</div>
					</li>
				))}
			</RowList>
			<figure className={styles.preview} data-gd-preview={device}>
				<figcaption className={styles.quiet}>
					{t(device === "phone" ? "previewPhone" : "previewComputer")}
				</figcaption>
				<span className={styles.row} style={size("interface")}>
					{t("previewSession")}
				</span>
				<p style={size("conversation")}>{t("previewMessage")}</p>
				<pre style={size("code")}>
					<code>{'const buffer = keep("24h"); // 0O 1lI'}</code>
				</pre>
			</figure>
		</>
	);
}
