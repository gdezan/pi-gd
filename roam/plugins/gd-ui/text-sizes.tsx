// Settings' Text size table: each size for a computer and for a phone, both changeable from either, and a preview.
import { IconButton } from "@earendil-works/elanor-react";
import { AddIcon, RestartAltIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { startTransition, useOptimistic, useState } from "react";
import { RemoveIcon } from "./icons.tsx";
import { useTouch } from "./layout.ts";
import { messages } from "./messages.ts";
import type { Look } from "./pieces.ts";
import page from "./settings.module.css";
import { AREAS, type Area, DEVICES, type Device, SIZES, type Sizes } from "./sizes.ts";
import styles from "./text-sizes.module.css";

type Resize = (area: Area, device: Device, value: number) => Promise<unknown>;

/** The sizes with what was just pressed in them: a second press before the store answers steps on from the first. */
export function useOptimisticSizes<S extends Sizes | undefined>(sizes: S, resize: Resize | undefined) {
	const [shown, guess] = useOptimistic(sizes, (now: S, [area, device, value]: [Area, Device, number]) =>
		now === undefined ? now : { ...now, [area]: { ...now[area], [device]: value } },
	);
	const set =
		resize &&
		((area: Area, device: Device, value: number) =>
			startTransition(async () => {
				guess([area, device, value]);
				await resize(area, device, value);
			}));
	return [shown, set] as const;
}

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
	const here: Device = useTouch() ? "phone" : "computer";
	const [previewed, setPreviewed] = useState<Device>();
	const [shown, write] = useOptimisticSizes(sizes, resize);
	const set =
		write &&
		((area: Area, device: Device, value: number) => {
			setPreviewed(device);
			write(area, device, value);
		});
	const device = previewed ?? here;
	const size = (area: Area) => ({ fontSize: `${shown[area][device] / 16}rem` });
	return (
		<section>
			<h3 className={page.heading}>{t("sizeGroup")}</h3>
			<div className={`${page.card} ${styles.card}`}>
				<table aria-label={t("sizeGroup")} className={styles.table}>
					<thead>
						<tr className={styles.sizes}>
							<td />
							{DEVICES.map((each) => (
								<th className={styles.device} data-gd-column={each} key={each} scope="col">
									{t(each)}
									{each === here ? <span className={styles.here}>{t("sizeHere")}</span> : null}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{AREAS.map((area) => (
							<tr className={styles.sizes} data-gd-size={area} key={area}>
								<th className={styles.words} scope="row">
									<span>{t(`${area}Size`)}</span>
									<span className={styles.quiet}>{t(`${area}Covers`)}</span>
									{area === "conversation" && !(look.chat && look.box) ? (
										<span className={styles.quiet}>{t("sizeOwn")}</span>
									) : null}
								</th>
								{DEVICES.map((each) => {
									const value = shown[area][each];
									const { min, max, [each]: designed } = SIZES[area];
									const what = t(each === "phone" ? "sizeOnPhone" : "sizeOnComputer", {
										size: t(`${area}Size`),
									});
									return (
										<td data-gd-device={each} key={each}>
											<div className={styles.value}>
												<span className={styles.reset}>
													{set === undefined || value === designed ? null : (
														<IconButton
															aria-label={t("sizeReset", { what, px: designed })}
															className={styles.button}
															data-gd-reset
															hierarchy="tertiary"
															onClick={(event) => {
																event.currentTarget
																	.closest("td")
																	?.querySelector<HTMLElement>(
																		value > designed ? "[data-gd-smaller]" : "[data-gd-bigger]",
																	)
																	?.focus();
																set(area, each, designed);
															}}
														>
															<RestartAltIcon />
														</IconButton>
													)}
												</span>
												{set === undefined ? null : (
													<IconButton
														aria-label={t("sizeSmaller", { what })}
														className={styles.button}
														data-gd-smaller
														disabled={value <= min}
														hierarchy="tertiary"
														onClick={() => set(area, each, value - 1)}
													>
														<RemoveIcon />
													</IconButton>
												)}
												<output className={styles.px}>{value} px</output>
												{set === undefined ? null : (
													<IconButton
														aria-label={t("sizeBigger", { what })}
														className={styles.button}
														data-gd-bigger
														disabled={value >= max}
														hierarchy="tertiary"
														onClick={() => set(area, each, value + 1)}
													>
														<AddIcon />
													</IconButton>
												)}
											</div>
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
				<figure className={styles.preview} data-gd-preview={device}>
					<figcaption className={styles.quiet}>
						{t(device === "phone" ? "previewPhone" : "previewComputer")}
					</figcaption>
					<span className={styles.session} style={size("interface")}>
						{t("previewSession")}
					</span>
					<p style={size("conversation")}>{t("previewMessage")}</p>
					<pre style={size("code")}>
						<code>{'const buffer = keep("24h"); // 0O 1lI'}</code>
					</pre>
				</figure>
			</div>
			<p className={styles.foot}>{t("sizeNote")}</p>
		</section>
	);
}
