// A session's head on a phone, in place of Pi Roam's strip of tabs: the same head a desktop's sheet has, over the one
// view a phone shows. The bar above it has the session's name (title-bar.tsx).
import { IconButton } from "@earendil-works/elanor-react";
import {
	AddIcon,
	ChoiceRow,
	ErrorLine,
	RowList,
	RowSheet,
	useKindIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useSharedPhoneBar } from "@earendil-works/pi-roam/v1/web/chrome";
import type { SessionTabPick, SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { PaneTabActions, PaneTabModel } from "@earendil-works/pi-roam/v1/web/layout";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { CHANGES } from "./changes-button.tsx";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import styles from "./phone.module.css";
import { useSessionAround } from "./session-name.tsx";
import { SessionPlace, SessionTitle } from "./session-title.tsx";
import { Head, HeaderParts, useHeadChanges } from "./view-tabs.tsx";

const NO_DRAG = () => {};

export function PhoneHead({ tabs }: { readonly tabs: SessionTabs }) {
	const probe = useRef<HTMLDivElement>(null);
	const session = useSessionAround(probe);
	const views = tabs.views.length;
	// biome-ignore lint/correctness/useExhaustiveDependencies: another number of views is another strip.
	useLayoutEffect(() => {
		const strip = probe.current?.querySelector("[data-strip]");
		if (!strip) return;
		const mark = () => {
			strip.toggleAttribute("data-before", strip.scrollLeft > 1);
			strip.toggleAttribute("data-after", strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1);
		};
		const resized = new ResizeObserver(() => {
			strip
				.querySelector(`[data-pane-tab="${CSS.escape(tabs.shown)}"]`)
				?.scrollIntoView({ block: "nearest", inline: "nearest" });
			mark();
		});
		resized.observe(strip);
		strip.addEventListener("scroll", mark, { passive: true });
		return () => {
			resized.disconnect();
			strip.removeEventListener("scroll", mark);
		};
	}, [tabs.shown, views, session]);
	return (
		<div data-gd-phone-head="" ref={probe}>
			{session === undefined ? null : <InSession session={session} tabs={tabs} />}
		</div>
	);
}

function InSession({
	session,
	tabs,
}: {
	readonly session: NonNullable<ReturnType<typeof useSessionAround>>;
	readonly tabs: SessionTabs;
}) {
	const { repository, changes } = useHeadChanges(session);
	const nameless = useSharedPhoneBar();
	const addView = useShows("addView");
	const { views, show, close, keep } = tabs;
	const listed = useMemo(
		() =>
			views.map(
				({ shown, ...view }): PaneTabModel => ({ ...view, active: shown, mark: { "data-pane-tab": view.pane } }),
			),
		[views],
	);
	const actions = useMemo<PaneTabActions>(() => ({ show, close, keep, drag: NO_DRAG }), [show, close, keep]);
	const alone = listed.length === 1;
	const at = { branch: repository?.branch, session };
	const named = <SessionTitle {...at} fallback={listed[0]!.title} />;
	return (
		<>
			{nameless && !alone ? <div className={styles.named}>{named}</div> : null}
			<div className={styles.head}>
				<Head
					actions={actions}
					end={addView ? <AddView tabs={tabs} /> : null}
					facts={
						<>
							{changes}
							<span className={styles.parts} data-gd-brief={alone ? undefined : ""}>
								<HeaderParts session={session} />
							</span>
						</>
					}
					insertBefore={undefined}
					listed={listed}
					// Its button above says all its tab would, and closes it.
					tabs={changes === undefined ? listed : listed.filter(({ pane }) => pane !== CHANGES)}
					title={!alone ? undefined : nameless ? named : <SessionPlace {...at} />}
				/>
			</div>
		</>
	);
}

/** The +, with the choices of Pi Roam's own strip in the same sheet. */
function AddView({ tabs }: { readonly tabs: SessionTabs }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const { entries, things, make } = tabs;
	const unopened = things.kind === "ready" && things.rows.length > 0;
	const making = useRef(false);
	if (entries.length === 0 && !unopened && things.kind !== "failed" && make === undefined) return null;
	return (
		<>
			<IconButton
				aria-haspopup="dialog"
				aria-label={t(unopened ? "addViewUnopened" : "addView")}
				className={styles.add}
				data-coding-add=""
				hierarchy="tertiary"
				onClick={() => setOpen(true)}
			>
				<AddIcon />
				{unopened ? <span aria-hidden="true" className={styles.dot} data-coding-add-unopened="" /> : null}
			</IconButton>
			{open ? (
				<RowSheet
					Icon={AddIcon}
					line={null}
					onClose={() => {
						setOpen(false);
						// Making one opens a sheet of its own, which takes the history entry this one leaves.
						if (making.current) make?.();
						making.current = false;
					}}
					title={t("add")}
				>
					{({ close }) => (
						<Choices
							choose={(pick) => {
								close();
								tabs.open(pick);
							}}
							make={() => {
								making.current = true;
								close();
							}}
							tabs={tabs}
						/>
					)}
				</RowSheet>
			) : null}
		</>
	);
}

function Choices({
	tabs: { entries, things, make },
	choose,
	make: makeOne,
}: {
	readonly tabs: SessionTabs;
	readonly choose: (pick: SessionTabPick) => void;
	readonly make: () => void;
}) {
	const { t } = useMessages(messages);
	const iconOf = useKindIcon();
	return (
		<div className={styles.choices} data-coding-add-menu="">
			<RowList>
				{entries.map(({ part, title, icon }) => (
					<ChoiceRow
						data={{ "data-coding-add-item": part }}
						Icon={icon}
						key={part}
						name={title}
						onChoose={() => choose({ kind: "part", part })}
					/>
				))}
				{things.kind !== "ready"
					? null
					: things.rows.map(({ thing, name, kind }) => (
							<ChoiceRow
								data={{ "data-coding-add-thing": thing }}
								Icon={iconOf(kind)}
								key={thing}
								name={name}
								onChoose={() => choose({ kind: "thing", thing })}
							/>
						))}
				{make === undefined ? null : (
					<ChoiceRow data={{ "data-coding-add-new": "" }} Icon={AddIcon} name={t("addNew")} onChoose={makeOne} />
				)}
			</RowList>
			{things.kind === "failed" ? <ErrorLine text={things.error} /> : null}
		</div>
	);
}
