// The way back to the app Settings was opened from, where that app draws no Settings of its own (Home).
import {
	Apps,
	ChevronLeftIcon,
	homePath,
	useLinkHref,
	useMessageText,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import styles from "./screen.module.css";

export function BackToApp() {
	const route = useRoute();
	const apps = useRegistry(Apps);
	const href = useLinkHref();
	const text = useMessageText();
	const from = route.kind === "target" && route.face.kind === "settings" ? route.face.from : undefined;
	const app = from === undefined ? undefined : apps?.byId.get(from)?.value;
	if (app === undefined) return null;
	return (
		<a className={styles.up} data-gd-settings-back-to={app.id} href={href(homePath([], app.id))}>
			<ChevronLeftIcon />
			{text(app.title)}
		</a>
	);
}
