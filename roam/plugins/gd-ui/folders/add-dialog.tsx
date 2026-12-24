// "Add to another machine", after T3 Code's AddProjectToMachineDialog: clone the project's repository to a machine that
// lacks it, with the files Git does not track, or use a folder there that has it already.
import { Dropdown, SegmentedControl } from "@earendil-works/elanor-react";
import { appendedPath, type Context, lastName, parentPath, type Static } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	CloseIcon,
	CloudOffIcon,
	ComputerIcon,
	ErrorLine,
	FolderOpenIcon,
	SearchIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { keyOf, type MachineSeen, useMachineList } from "../session-feeds.tsx";
import { type Checked, FILE_MAX, IGNORED_MAX, type Ignored, type Plan } from "./contract.ts";
import styles from "./folders.module.css";
import { Frame, useFolderPage, useShort } from "./frame.tsx";
import { useSmoothHeight } from "./motion.ts";
import type { AddRequest } from "./open.ts";
import panel from "./panel.module.css";
import { Act, Check, cx, Path, Solid, Spinner, Tool } from "./parts.tsx";
import { chosenAtFirst, type Protocol } from "./remote.ts";
import { type FolderCalls, type LookedAt, type ProjectFolders, pending, useFolders, useFound } from "./use-folders.tsx";

/** After typing stops, before what is typed is asked about. */
const PAUSE_MS = 250;
const NBSP = "\u00a0";

export function AddDialog({
	request,
	opener,
	onClose,
}: {
	readonly request: AddRequest;
	readonly opener: HTMLElement | null;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const folders = useFolders(request.place);
	const page = useFolderPage(request.place);
	return (
		<Frame hidden={page.choosing} onClose={onClose} opener={opener} title={t("addTitle")}>
			{(close) => (
				<>
					{folders?.feeds}
					{folders?.calls === undefined ? (
						<div className={panel.body}>
							<Spinner />
						</div>
					) : (
						<Form calls={folders.calls} choose={page.choose} close={close} folders={folders} request={request} />
					)}
				</>
			)}
		</Frame>
	);
}

type Answer<T> = { readonly key: string; readonly value?: T; readonly error?: string };

/** `call`'s answer for `key`, asked again as `key` changes; the last one stays until the next is there. */
function useAnswer<T>(
	calls: FolderCalls,
	key: string | undefined,
	call: (ctx: Context) => Promise<T>,
	pause = 0,
): { readonly answer: Answer<T> | undefined; readonly ask: () => Promise<Answer<T>> } {
	const [answer, setAnswer] = useState<Answer<T>>();
	const { overlap } = useAction(calls);
	const newest = useRef(0);
	const ask = async (): Promise<Answer<T>> => {
		const asked = key ?? "";
		const turn = ++newest.current;
		const result = await overlap(call);
		const next = result.kind === "done" ? { key: asked, value: result.value } : { key: asked, error: result.error };
		// An older question can answer after a newer one.
		if (turn === newest.current) setAnswer(next);
		return next;
	};
	const later = useEffectEvent(ask);
	useEffect(() => {
		if (key === undefined) return;
		const timer = setTimeout(() => void later(), pause);
		return () => clearTimeout(timer);
	}, [key, pause]);
	return { answer, ask };
}

const sizeOf = (bytes: number) =>
	bytes < 1000
		? `${bytes} B`
		: bytes < 1_000_000
			? `${(bytes / 1000).toFixed(bytes < 10_000 ? 1 : 0)} kB`
			: `${(bytes / 1_000_000).toFixed(1)} MB`;

type Planned = Static<typeof Plan>;
type What = Static<typeof Checked>;
type Listed = Static<typeof Ignored>;
type File = Listed["files"][number];

function Form({
	request,
	folders,
	calls,
	close,
	choose,
}: {
	readonly request: AddRequest;
	readonly folders: ProjectFolders;
	readonly calls: FolderCalls;
	readonly close: () => void;
	readonly choose: ReturnType<typeof useFolderPage>["choose"];
}) {
	const { t } = useMessages(messages);
	const id = useId();
	const machines = useMachineList(request.place) ?? [];
	const { found } = useFound(folders);
	const action = useAction(calls);

	const source = useSource(calls, folders, machines);
	const sourceMachine = machines.find((each) => each.id === source?.machine);
	const has = new Set<string>([
		...folders.all.map((each) => each.machine),
		...folders.clones.filter(pending).map((each) => each.machine),
	]);
	const targets = machines.filter((each) => each.usable && (each.id === request.machine || !has.has(each.id)));
	const usable = targets.filter((each) => !each.off);
	const [targetId, setTarget] = useState(request.machine);
	const target = usable.find((each) => each.id === targetId) ?? usable[0];
	const [typed, setTyped] = useState<string>();
	const [error, setError] = useState<string>();
	const [asked, setAsked] = useState(false);
	// What was typed for a machine means nothing on another, however the form came to that one.
	const [typedFor, setTypedFor] = useState<MachineId>();
	if (target !== undefined && target.id !== typedFor) {
		setTypedFor(target.id);
		setTyped(undefined);
		setError(undefined);
		setAsked(false);
	}

	const short = useShort(request.place, target?.id);
	const shortSource = useShort(request.place, source?.machine);

	const planning = source === undefined || target === undefined ? undefined : `${keyOf(source)}\n${target.id}`;
	const planned = useAnswer<Planned>(calls, planning, (ctx) =>
		calls.plan({ from: source!, machine: target!.id }, ctx),
	).answer;
	const plan = planned?.key === planning ? planned?.value : undefined;
	const seen = found.find((each) => each.machine === target?.id);
	const standard = seen !== undefined ? short(seen.folder) : plan === undefined ? "" : short(plan.path);
	const path = typed ?? standard;

	const [chosenProtocol, setProtocol] = useState<Protocol>();
	const protocol = chosenProtocol ?? plan?.protocol;
	const url = protocol === undefined ? undefined : (plan?.[protocol] ?? undefined);

	const type = (value: string) => {
		setTyped(value);
		setError(undefined);
	};

	// What is at the typed path.
	const between = source === undefined || target === undefined ? undefined : `${keyOf(source)}\n${target.id}\n`;
	const checking = between === undefined || path.trim() === "" ? undefined : `${between}${path.trim()}`;
	const checks = useAnswer<What>(
		calls,
		checking,
		(ctx) => calls.check({ from: source!, machine: target!.id, path: path.trim() }, ctx),
		PAUSE_MS,
	);
	// The last path's stays while this one's is out; what a press does waits for this one's.
	const shownCheck =
		between !== undefined && checking !== undefined && checks.answer?.key.startsWith(between)
			? checks.answer
			: undefined;
	const checked = shownCheck?.value;
	const here = checked?.is === "repository";

	const listing = useIgnored(calls, source);
	const [starting, setStarting] = useState(false);
	const body = useRef<HTMLDivElement>(null);
	useSmoothHeight(body, `${here} ${listing.state} ${checked?.is} ${error} ${shownCheck?.error}`);
	const field = useRef<HTMLInputElement>(null);

	const free = checked?.is === "new" || checked?.is === "empty";
	const unknown = checking !== undefined && checks.answer?.key !== checking;
	const can =
		target !== undefined &&
		!starting &&
		(here || ((free || unknown) && listing.state !== "loading" && plan !== undefined));
	const empty = target !== undefined && path.trim() === "";

	const use = async (at: Location, saved: boolean) => {
		if (!saved) {
			const added = await action.run((ctx) => calls.add({ machine: at.machine, folder: at.folder }, ctx));
			if (added.kind !== "done") return void (added.kind === "failed" && setError(added.error));
		}
		request.onUse?.(at);
		close();
	};

	// A checkout picked for a project in a subfolder stands for that subfolder, as a typed one does.
	const pick = async (at: Location) => {
		const result =
			source &&
			(await action.run((ctx) => calls.check({ from: source, machine: at.machine, path: at.folder }, ctx)));
		const answer = result?.kind === "done" && result.value.is === "repository" ? result.value : undefined;
		await use(answer === undefined ? at : { machine: at.machine, folder: answer.folder }, answer?.saved ?? false);
	};

	const sending = useRef(false);
	const latest = useRef(checking);
	useLayoutEffect(() => {
		latest.current = checking;
	}, [checking]);

	const submit = async () => {
		if (target === undefined || source === undefined || starting || sending.current) return;
		if (empty) {
			setAsked(true);
			field.current?.focus();
			return;
		}
		// The button does what it said when pressed, or nothing: a check still out may only change what it says.
		const said = here ? "use" : "clone";
		const pressed = checking;
		sending.current = true;
		const known = checks.answer?.key === pressed ? checks.answer : undefined;
		const result = known ?? (await checks.ask());
		sending.current = false;
		const answer = result.value;
		const does =
			answer?.is === "repository" ? "use" : answer?.is === "new" || answer?.is === "empty" ? "clone" : undefined;
		if (answer === undefined || does !== said || latest.current !== pressed) return;
		if (does === "use") return use({ machine: target.id, folder: answer.folder }, answer.saved);
		if (listing.state === "loading" || protocol === undefined) return;
		setStarting(true);
		const started = await action.run((ctx) =>
			calls.clone(
				{
					from: source,
					machine: target.id,
					path: answer.folder,
					protocol,
					files: [...listing.chosen.keys()],
					asked: request.asked,
				},
				ctx,
			),
		);
		if (started.kind === "done") {
			request.onStarted?.(started.value.id);
			close();
			return;
		}
		setStarting(false);
		if (started.kind === "failed") setError(started.error);
	};

	const name = target?.name;
	const wrong =
		checked?.is === "taken" ||
		checked?.is === "file" ||
		checked?.is === "cloning" ||
		shownCheck?.error !== undefined ||
		(asked && empty);
	// A folder of projects gets one of the project's own inside it; another taken folder, a name beside it.
	const other = () => {
		if (checked === undefined || plan === undefined) return "";
		const projects = parentPath(plan.path);
		const inside = checked.folder === projects || short(checked.folder) === "~";
		return short(inside ? appendedPath(checked.folder, lastName(plan.path))! : checked.free);
	};

	return (
		<form
			className={styles.form}
			onKeyDown={(event) => {
				if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
				event.preventDefault();
				void submit();
			}}
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<div className={panel.body} inert={starting} ref={body}>
				<div className={styles.fields}>
					{/* The last plan's while another machine's is on its way: the repository is the same. */}
					<p className={styles.lead}>{planned?.value ? t("addLine", planned.value.repository) : NBSP}</p>
					<div className={styles.route}>
						<div className={styles.end}>
							<span className={styles.machine}>
								<ComputerIcon />
								<span>{sourceMachine?.name}</span>
							</span>
							<Path path={source === undefined ? NBSP : shortSource(source.folder)} quiet />
						</div>
						<div className={styles.way}>
							<span>{here ? t("alreadyThere") : t("gitClone")}</span>
							<svg
								aria-hidden="true"
								className={styles.arrow}
								preserveAspectRatio="xMaxYMid slice"
								viewBox="0 0 104 7"
							>
								<path d="M0 3.5h103M100 .5l3 3-3 3" fill="none" stroke="currentColor" />
							</svg>
							<span>
								{!here && listing.state === "loading"
									? NBSP
									: here || listing.chosen.size === 0
										? t("noFiles")
										: t("plusFiles", listing.chosen.size)}
							</span>
						</div>
						<div className={styles.end}>
							<Target onChange={setTarget} target={target} targets={targets} />
							<Path path={path || NBSP} quiet />
						</div>
					</div>
					{here || protocol === undefined ? null : (
						<div className={styles.field}>
							<span className={styles.label}>{t("cloneOver")}</span>
							<div className={styles.over2}>
								{plan?.ssh == null || plan.https == null ? null : (
									<SegmentedControl.Root
										aria-label={t("protocol")}
										className={panel.mode}
										density="compact"
										onValueChange={([next]) => {
											if (!next) return;
											setProtocol(next as Protocol);
											setError(undefined);
										}}
										value={[protocol]}
									>
										<SegmentedControl.Item value="ssh">SSH</SegmentedControl.Item>
										<SegmentedControl.Item value="https">HTTPS</SegmentedControl.Item>
									</SegmentedControl.Root>
								)}
								<span className={styles.url} title={url}>
									{url}
								</span>
							</div>
						</div>
					)}
					<div className={styles.field}>
						<label className={styles.label} htmlFor={`${id}path`}>
							{name === undefined ? t("folderOnOther") : t("folderOn", name)}
						</label>
						<input
							aria-describedby={`${id}says`}
							aria-invalid={wrong}
							autoComplete="off"
							className={styles.input}
							data-first=""
							dir="ltr"
							disabled={target === undefined}
							id={`${id}path`}
							onChange={(event) => type(event.target.value)}
							ref={field}
							spellCheck={false}
							value={path}
						/>
						<div aria-live="polite" id={`${id}says`}>
							{asked && empty && name !== undefined ? (
								<p className={cx(styles.says, styles.warm)}>{t("emptyPath", name)}</p>
							) : checked?.is === "taken" ? (
								<p className={cx(styles.says, styles.warm)}>
									{t("notEmpty")}
									<Act onClick={() => type(other())}>{t("useFolder", other())}</Act>
								</p>
							) : checked?.is === "file" ? (
								<p className={cx(styles.says, styles.warm)}>{t("isFile")}</p>
							) : checked?.is === "cloning" ? (
								<p className={cx(styles.says, styles.warm)}>{t("busyFolder")}</p>
							) : shownCheck?.error !== undefined ? (
								<p className={cx(styles.says, styles.warm)}>{shownCheck.error}</p>
							) : here ? (
								<div className={styles.have}>
									<FolderOpenIcon />
									<div className={styles.words}>
										<strong>{t(checked.saved ? "inProject" : "hasRepo", folders.name)}</strong>
										<span className={styles.quiet}>{t("hasRepoLine")}</span>
									</div>
									{checked.branch === "" ? null : (
										<span className={panel.branch}>
											<span>{checked.branch}</span>
										</span>
									)}
								</div>
							) : null}
						</div>
					</div>
					{here ? null : <Files id={`${id}files`} listing={listing} source={sourceMachine?.name ?? ""} />}
				</div>
				<ErrorLine text={planned?.key === planning ? planned?.error : undefined} />
				{error === undefined ? null : (
					<div className={styles.refused} role="alert">
						<strong>{t("startFailed")}</strong>
						{/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long refusal scrolls, also by keyboard. */}
						<pre className={styles.problem} tabIndex={0}>
							{error}
						</pre>
					</div>
				)}
			</div>
			<footer className={cx(panel.foot, styles.foot)}>
				{choose === undefined ? (
					<span />
				) : (
					<Act
						className={styles.lower}
						disabled={target === undefined || starting}
						onClick={() => target && choose(target, lastName(source?.folder ?? ""), (at) => void pick(at))}
					>
						{t("existing")}
					</Act>
				)}
				{/* With nothing typed a press says what is missing. */}
				<Solid busy={starting} disabled={!can && !(empty && !starting)} type="submit">
					{starting
						? t("starting")
						: here
							? t("useThis")
							: name === undefined
								? t("cloneToNone")
								: t("cloneTo", name)}
				</Solid>
			</footer>
		</form>
	);
}

/** The machine that gets the project; a list when more than one lacks it. */
function Target({
	target,
	targets,
	onChange,
}: {
	readonly target: MachineSeen | undefined;
	readonly targets: readonly MachineSeen[];
	readonly onChange: (machine: MachineId) => void;
}) {
	const { t } = useMessages(messages);
	if (targets.length < 2 || target === undefined)
		return (
			<span className={styles.machine}>
				{target === undefined ? <CloudOffIcon /> : <ComputerIcon />}
				<span>{target?.name ?? t("noMachine")}</span>
			</span>
		);
	return (
		<Dropdown.Root onValueChange={(value) => value && onChange(value as MachineId)} value={target.id}>
			<Dropdown.Trigger aria-label={t("machineToAdd")} className={styles.pick} density="compact">
				<ComputerIcon />
				<span>{target.name}</span>
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner align="start">
					<Dropdown.Popup>
						<Dropdown.List>
							{targets.map((each) => (
								<Dropdown.Item disabled={each.off} key={each.id} value={each.id}>
									<span className={styles.choice}>
										<Dropdown.ItemText>
											<span className={styles.machine}>
												{each.off ? <CloudOffIcon /> : <ComputerIcon />}
												<span>{each.name}</span>
											</span>
										</Dropdown.ItemText>
										{each.off ? <span className={styles.quiet}>{t("offline")}</span> : null}
									</span>
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}

/**
 * The folder a clone is made from: the default, or the first saved one, that is there and has a repository; else the
 * default, whose clone then says what is wrong.
 */
function useSource(
	calls: FolderCalls,
	folders: ProjectFolders,
	machines: readonly MachineSeen[],
): Location | undefined {
	const on = new Set(machines.filter((each) => each.usable && !each.off).map((each) => each.id));
	const places = [
		...new Map(
			[folders.own, ...folders.saved].flatMap((at) =>
				at === undefined || !on.has(at.machine)
					? []
					: [[keyOf(at), { machine: at.machine, folder: at.folder }] as const],
			),
		).values(),
	];
	const key = places.length === 0 ? undefined : places.map(keyOf).join("\n\n");
	const looks = useAnswer<readonly LookedAt[]>(calls, key, (ctx) => calls.look({ places }, ctx)).answer;
	if (key === undefined) return folders.own;
	if (looks?.key !== key) return undefined;
	const at = looks.value?.find((each) => each.exists && each.repository !== "") ?? places[0]!;
	return { machine: at.machine, folder: at.folder };
}

/** The source folder's ignored files, what is searched for among them, and which are chosen. */
function useIgnored(calls: FolderCalls, source: Location | undefined) {
	const from = source === undefined ? undefined : keyOf(source);
	const [turn, setTurn] = useState(0);
	const all = useAnswer<Listed>(calls, from && `${from}\n${turn}`, (ctx) =>
		calls.ignored({ from: source! }, ctx),
	).answer;
	const [query, setQuery] = useState("");
	const search = query.trim();
	const searching = from === undefined || search === "" ? undefined : `${from}\n${search}`;
	const matched = useAnswer<Listed>(
		calls,
		searching,
		(ctx) => calls.ignored({ from: source!, search }, ctx),
		PAUSE_MS,
	).answer;
	const current = all?.key === `${from}\n${turn}` ? all : undefined;
	const state =
		current === undefined
			? ("loading" as const)
			: current.value === undefined
				? ("failed" as const)
				: current.value.files.length === 0 && !current.value.truncated
					? ("empty" as const)
					: ("ready" as const);
	const [picked, setPicked] = useState<{ readonly from: string; readonly files: ReadonlyMap<string, number> }>();
	const chosen =
		picked !== undefined && picked.from === from
			? picked.files
			: new Map(
					current?.value?.files
						.filter((file) => chosenAtFirst(file.path) && file.size <= FILE_MAX)
						.map((file) => [file.path, file.size]),
				);
	const answered = matched?.key === searching ? matched?.value : undefined;
	const wanted = search.toLowerCase();
	// Until the search answers, what is listed already is searched.
	const shown =
		search === ""
			? current?.value
			: (answered ?? {
					files: current?.value?.files.filter((file) => file.path.toLowerCase().includes(wanted)) ?? [],
					truncated: false,
				});
	return {
		state,
		query,
		setQuery,
		chosen,
		setPicked: (files: ReadonlyMap<string, number>) => from !== undefined && setPicked({ from, files }),
		total: current?.value,
		files: shown?.files ?? [],
		truncated: shown?.truncated ?? false,
		again: () => setTurn(turn + 1),
	};
}

type Listing = ReturnType<typeof useIgnored>;

function moveInList(event: KeyboardEvent<HTMLUListElement>) {
	const boxes = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=checkbox]:not([data-disabled])")];
	const now = boxes.indexOf(event.target as HTMLElement);
	const to = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: boxes.length - 1 }[event.key];
	if (to === undefined || now < 0) return;
	event.preventDefault();
	const next = boxes[Math.max(0, Math.min(boxes.length - 1, to))]!;
	next.focus({ preventScroll: true });
	next.closest("li")!.scrollIntoView({ block: "nearest" });
}

function Files({ id, listing, source }: { readonly id: string; readonly listing: Listing; readonly source: string }) {
	const { t } = useMessages(messages);
	const { state, query, setQuery, chosen, setPicked, total, files, truncated } = listing;
	const ready = state === "ready";
	const copyable = files.filter(({ size }) => size <= FILE_MAX);
	const every = copyable.every((file) => chosen.has(file.path));
	const bytes = [...chosen.values()].reduce((sum, size) => sum + size, 0);
	const full = chosen.size >= IGNORED_MAX;
	const toggle = (file: File, on: boolean) => {
		const next = new Map(chosen);
		if (!on) next.delete(file.path);
		else if (!full) next.set(file.path, file.size);
		setPicked(next);
	};
	const toggleAll = () => {
		const next = new Map(chosen);
		for (const file of copyable)
			if (every) next.delete(file.path);
			else if (next.size < IGNORED_MAX) next.set(file.path, file.size);
		setPicked(next);
	};
	// One stop for Tab, whatever the list's length: the arrow keys go through it.
	const [at, setAt] = useState<string>();
	const stop = files.some(({ path }) => path === at) ? at : copyable[0]?.path;
	return (
		<div className={styles.field}>
			<div className={styles.listHead}>
				<span className={styles.label} id={id}>
					{t("copyIgnored")}
				</span>
				{ready && total !== undefined ? (
					<>
						<span className={styles.quiet}>
							{t(
								"counter",
								chosen.size,
								total.truncated ? `${IGNORED_MAX}+` : String(total.files.length),
								bytes === 0 ? "" : sizeOf(bytes),
							)}
						</span>
						{copyable.length === 0 ? null : <Act onClick={toggleAll}>{t(every ? "none" : "all")}</Act>}
					</>
				) : null}
			</div>
			{ready && (total?.truncated || query !== "") ? (
				<div className={styles.search}>
					<SearchIcon />
					<input
						aria-label={t("searchIgnored")}
						autoComplete="off"
						className={styles.input}
						data-words=""
						maxLength={256}
						onChange={(event) => setQuery(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) event.preventDefault();
							if (event.key === "Escape" && query !== "") {
								event.preventDefault();
								event.stopPropagation();
								setQuery("");
							}
						}}
						placeholder={t("searchIgnored")}
						spellCheck={false}
						type="search"
						value={query}
					/>
					{query === "" ? null : (
						<Tool label={t("clearSearch")} onClick={() => setQuery("")}>
							<CloseIcon />
						</Tool>
					)}
				</div>
			) : null}
			{state === "loading" ? (
				<div className={styles.waiting}>
					<Spinner />
					{t("finding")}
				</div>
			) : state === "failed" ? (
				<div className={styles.waiting}>
					<span>{t("listFailed", source)}</span>
					<Act onClick={listing.again}>{t("tryAgain")}</Act>
				</div>
			) : state === "empty" ? (
				<div className={styles.waiting}>{t("nothingIgnored")}</div>
			) : files.length === 0 ? (
				<div className={styles.waiting}>{t("noMatch")}</div>
			) : (
				<ul
					aria-labelledby={id}
					className={styles.list}
					onFocus={(event) => {
						const path = event.target.closest("li")?.dataset.path;
						if (path !== undefined) setAt(path);
					}}
					onKeyDown={moveInList}
				>
					{files.map((file) => {
						const large = file.size > FILE_MAX;
						const off = large || (full && !chosen.has(file.path));
						return (
							<li data-path={file.path} key={file.path}>
								{/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox inside is the control. */}
								<label data-off={off ? "" : undefined}>
									<Check
										checked={chosen.has(file.path)}
										disabled={off}
										label={file.path}
										onChange={(on) => toggle(file, on)}
										tabIndex={file.path === stop ? 0 : -1}
									/>
									<Path path={file.path} />
									<span className={styles.size}>{large ? t("tooLarge") : sizeOf(file.size)}</span>
								</label>
							</li>
						);
					})}
				</ul>
			)}
			{state === "empty" || state === "failed" ? null : (
				<div className={styles.notes}>
					{full && ready ? <div className={styles.warm}>{t("atLimit", IGNORED_MAX)}</div> : null}
					{ready && truncated ? <div>{t("truncated", IGNORED_MAX)}</div> : null}
					<div>{t("filesNote")}</div>
				</div>
			)}
		</div>
	);
}
