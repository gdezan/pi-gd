import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	EditSquareIcon,
	homePath,
	SearchIcon,
	useLinkHref,
	useLocate,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandMenuButton } from "@earendil-works/pi-roam/v1/web/commands";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useOpenCommands } from "./command-menu.tsx";
import { drawer, PhoneBack } from "./drawer.ts";
import { useTouch } from "./layout.ts";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import styles from "./rail.module.css";
import { Collapse, HomeMark, RailButton } from "./rail-controls.tsx";
import { RailMore } from "./rail-more.tsx";
import { START } from "./session-acts.ts";
import { needYou } from "./session-list.tsx";

/** The sidebar's head: home, search and collapse, then New session; for a finger one line that titles the list. */
export function RailTop({ model }: { readonly model: RailModel }) {
	const home = useShows("home");
	const search = useShows("search");
	const { t } = useMessages(messages);
	const phone = useNarrowViewport();
	if (useTouch())
		return (
			<div className={`${styles.head} ${styles.line}`} data-gd-rail-top="">
				{phone ? <PhoneBack /> : null}
				<h2 className={styles.title}>{t("sessions")}</h2>
				<NeedYou />
				{/* A phone has no Ctrl+K, so Search stays with its switch off. */}
				<Search />
				<RailMore phone={phone} start={<NewSession model={model} />} />
			</div>
		);
	return (
		<div className={styles.head} data-gd-rail-top="">
			<div className={styles.top}>
				{home ? <HomeMark side="bottom" /> : null}
				<span className={styles.gap} />
				{search ? <Search /> : null}
				<Collapse collapsed={false} />
			</div>
			<NewSession model={model} />
		</div>
	);
}

/** How many sessions and tickets wait for you; a press shows the next one. */
function NeedYou() {
	const { t } = useMessages(messages);
	const waiting = needYou.use();
	if (waiting === undefined) return null;
	return (
		<button
			aria-label={t("needYou", waiting.count)}
			className={styles.needYou}
			data-gd-need-you={waiting.count}
			onClick={waiting.next}
			type="button"
		>
			<span>{t("needYou", waiting.count)}</span>
		</button>
	);
}

/** Opens the command menu; Pi Roam's own button where its own menu stays. */
function Search() {
	const { t } = useMessages(messages);
	const open = useOpenCommands();
	const close = drawer.use();
	if (open === undefined) return <CommandMenuButton onPress={close} tipSide="bottom" />;
	const press = () => {
		close?.();
		open();
	};
	return (
		<RailButton data-command-menu-button="" label={t("menuSearch")} onClick={press} side="bottom">
			<SearchIcon />
		</RailButton>
	);
}

/** Starts a session in the project shown; with none shown, where the sidebar starts. */
function NewSession({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const route = useRoute();
	const target = route.kind === "target" ? route.target : undefined;
	const located = useLocate(target);
	const path = located.kind === "ready" ? located.path : [];
	const place = path.findLast((row) => row.kind !== SessionWorkspace.name)?.workspace ?? model.root;
	const starting = route.kind !== "unknown" && route.piece[0] === START;
	const href = useLinkHref();
	const touch = useTouch();
	return (
		<a
			aria-current={starting ? "page" : undefined}
			aria-label={touch ? t("newSession") : undefined}
			className={styles.new}
			data-gd-new=""
			href={href(homePath([START, place], CodingApp))}
		>
			<EditSquareIcon />
			{touch ? null : t("newSession")}
		</a>
	);
}
