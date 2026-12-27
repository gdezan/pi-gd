import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	ImageIcon,
	SearchField,
	useAction,
	useMessages,
	type useThing,
} from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import panel from "./folders/panel.module.css";
import { Act, Spinner } from "./folders/parts.tsx";
import type { IdentityKind, ImageList, Picture, Preview } from "./identity.ts";
import { messages } from "./messages.ts";
import styles from "./project-icon.module.css";

type Held = Extract<ReturnType<typeof useThing<typeof IdentityKind, readonly ["icon"]>>, { kind: "ready" }>["held"];
type Browse = {
	readonly edit: NonNullable<Held["can"]["edit"]>;
	readonly back: (picked?: Static<typeof Preview>) => void;
};
export const pictureURL = ({ mime, data }: Picture) => `data:${mime};base64,${data}`;

export function ProjectImages({ edit, back }: Browse) {
	const { t } = useMessages(messages);
	const [request, search] = useState({ query: "" });
	const { query } = request;
	const [list, setList] = useState<Static<typeof ImageList>>();
	const [at, point] = useState(0);
	const box = useRef<HTMLDivElement>(null);
	const { overlap } = useAction(edit);
	const [error, refused] = useState<string>();
	useEffect(() => {
		box.current?.querySelector("input")?.focus({ preventScroll: true });
	}, []);
	useEffect(() => {
		const { query } = request;
		let current = true;
		const timer = setTimeout(
			async () => {
				const result = await overlap((ctx) => edit.images({ query }, ctx));
				if (!current) return;
				if (result.kind === "done") setList(result.value);
				else refused(result.error);
			},
			query ? 180 : 0,
		);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [edit, request, overlap]);
	const keys = (event: KeyboardEvent) => {
		if (event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement) || !list?.paths.length) return;
		const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
		const rows = box.current!.querySelectorAll<HTMLButtonElement>("[data-gd-image]");
		if (step) {
			event.preventDefault();
			for (let offset = 1; offset <= rows.length; offset++) {
				const next = (at + step * offset + rows.length) % rows.length;
				const row = rows[next]!;
				if (row.disabled) continue;
				point(next);
				row.scrollIntoView({ block: "nearest" });
				break;
			}
		} else if (event.key === "Enter") {
			event.preventDefault();
			rows[at]?.click();
		}
	};
	return (
		<div className={panel.body}>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: The search field handles arrows and Enter here. */}
			<div ref={box} className={styles.browse} onKeyDown={keys}>
				<SearchField
					autoFocus={false}
					placeholder={t("iconSearch")}
					clearLabel={t("screenClear")}
					value={query}
					onChange={(next) => {
						search({ query: next });
						refused(undefined);
						setList(undefined);
						point(0);
					}}
					data={{ "data-gd-image-search": "" }}
				/>
				<div className={styles.results} data-gd-images="">
					{list ? (
						<>
							{list.paths.length === 0 && (
								<div className={panel.quiet} data-selectable="">
									{t(query.trim() ? "iconNone" : "iconEmpty")}
								</div>
							)}
							{list.paths.map((path, i) => (
								<Candidate
									key={path}
									path={path}
									edit={edit}
									active={i === at}
									highlight={() => point(i)}
									back={back}
								/>
							))}
							{list.truncated && (
								<div className={panel.quiet} data-selectable="">
									{t("iconPartial")}
								</div>
							)}
						</>
					) : error ? (
						<div data-gd-images-error="">
							<ErrorLine text={error} />
							<Act
								onClick={() => {
									refused(undefined);
									search({ query });
								}}
							>
								{t("retry")}
							</Act>
						</div>
					) : (
						<output className={panel.quiet}>
							<Spinner /> {t(query.trim() ? "iconSearching" : "iconIndex")}
						</output>
					)}
				</div>
			</div>
			<footer className={styles.footer}>
				<Act onClick={() => back()} data-gd-image-back="">
					{t("iconBack")}
				</Act>
			</footer>
		</div>
	);
}

function Candidate({
	edit,
	path,
	active,
	highlight,
	back,
}: Browse & { readonly path: string; readonly active: boolean; readonly highlight: () => void }) {
	const { t } = useMessages(messages);
	const row = useRef<HTMLButtonElement>(null);
	const [preview, show] = useState<Static<typeof Preview>>();
	const [ready, loaded] = useState(false);
	const [broken, fail] = useState(false);
	const { overlap, error } = useAction(edit);
	useEffect(() => {
		const observer = new IntersectionObserver(
			(entries) => {
				if (!entries.some((entry) => entry.isIntersecting)) return;
				observer.disconnect();
				void overlap((ctx) => edit.preview({ path }, ctx)).then((result) => {
					if (result.kind === "done") show(result.value);
				});
			},
			{ root: row.current!.parentElement, rootMargin: "64px 0px" },
		);
		observer.observe(row.current!);
		return () => observer.disconnect();
	}, [edit, path, overlap]);
	const problem = error ?? (broken ? t("iconProblem") : undefined);
	return (
		<button
			ref={row}
			type="button"
			className={styles.result}
			data-gd-image={path}
			data-active={active && ready ? "" : undefined}
			onPointerMove={ready ? highlight : undefined}
			onFocus={highlight}
			disabled={!ready}
			onClick={() => back(preview)}
			title={path}
		>
			{preview && !problem ? (
				<img
					alt=""
					src={pictureURL(preview.picture)}
					onLoad={() => loaded(true)}
					onError={() => fail(true)}
					draggable={false}
				/>
			) : (
				<ImageIcon />
			)}
			<span className={styles.label}>
				<span>{path.slice(path.lastIndexOf("/") + 1)}</span>
				<span className={styles.path}>{problem ?? path}</span>
			</span>
		</button>
	);
}
