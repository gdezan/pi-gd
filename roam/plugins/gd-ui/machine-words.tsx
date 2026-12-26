import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { Popover, useMessages, WarningIcon } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { Tip } from "./rail-controls.tsx";
import { type Checkout, checkouts, keyOf, locations, machines, ownBranch, sharedFiles } from "./session-feeds.tsx";
import styles from "./session-list.module.css";
import { ManagedAt } from "./start-hooks.tsx";

/** "main, 3 files changed, 2 commits ahead of origin/main". */
export function useCheckoutWords() {
	const { t } = useMessages(messages);
	return ({ branch, base, ahead, files }: Checkout) =>
		[
			branch === "" ? t("noBranch") : branch,
			...(files.length === 0 ? [] : [t("filesChanged", files.length)]),
			...(ahead === 0 || base === undefined ? [] : [t("commitsAhead", ahead, base)]),
		].join(", ");
}

/** Where a session works: its machine by name, and its branch unless it is the main one. All of it on hover. */
export function Where({ session, brief }: { readonly session: string; readonly brief: boolean }) {
	const { t } = useMessages(messages);
	const words = useCheckoutWords();
	const at = locations.use().get(session);
	const machine = machines.use().get(at?.machine ?? "");
	const checkout = checkouts.use().get(at === undefined ? "" : keyOf(at));
	if (machine === undefined) return null;
	const branch = brief || checkout === undefined ? undefined : ownBranch(checkout);
	const label = t(machine.off ? "onMachineOff" : "onMachine", machine.name);
	return (
		<>
			<Tip side="top" text={checkout === undefined ? label : `${label}: ${words(checkout)}`}>
				<span className={styles.fact} data-gd-machine={machine.id} data-off={machine.off ? "" : undefined}>
					{machine.off ? t("nameOffline", machine.name) : machine.name}
				</span>
			</Tip>
			{at === undefined || brief ? null : (
				<ManagedAt at={at}>
					{(managed) =>
						managed ? (
							<span
								className={styles.branch}
								data-gd-branch=""
								data-gd-worktree=""
								title={t("worktreeOf", managed.branch)}
							>
								<WorktreeIcon />
								{branch ?? managed.branch}
							</span>
						) : branch === undefined ? null : (
							<span className={styles.branch} data-gd-branch="">
								{branch}
							</span>
						)
					}
				</ManagedAt>
			)}
		</>
	);
}

const WorktreeIcon = () => (
	<svg aria-hidden="true" fill="currentColor" viewBox="0 -960 960 960">
		<path d="M360-144v-534l-57 57-51-51 144-144 144 144-51 51-57-57v263q34-29 73-43.5t79-14.5q11 0 23 1.5t23 3.5l-57-57 51-51 144 144-144 144-51-51 57-57q-11-2-21.5-3.5T587-401q-54 0-96 30t-59 83v144h-72Z" />
	</svg>
);

/** Says that copies of a project changed the same file, and opens them side by side; nothing while they don't. */
export function SharedFiles({ copies }: { readonly copies: readonly Location[] }) {
	const { t } = useMessages(messages);
	const words = useCheckoutWords();
	const known = checkouts.use();
	const seen = machines.use();
	const read = copies.flatMap((at) => {
		const checkout = known.get(keyOf(at));
		return checkout === undefined ? [] : [{ at, checkout }];
	});
	const shared = sharedFiles(read.map(({ checkout }) => checkout));
	if (shared.length === 0) return null;
	const label = t("sameFiles", shared.length);
	return (
		<Popover.Root>
			<Popover.Trigger
				render={
					<button
						aria-label={label}
						className={`${styles.button} ${styles.shared}`}
						data-gd-shared=""
						type="button"
					>
						<WarningIcon />
					</button>
				}
			/>
			<Popover.Portal>
				<Popover.Positioner align="start" side="bottom" sideOffset={6}>
					<Popover.Popup className={styles.copies}>
						<Popover.Title className={styles.copiesTitle}>{label}</Popover.Title>
						{read.map(({ at, checkout }) => (
							<section key={keyOf(at)}>
								<h3 className={styles.copy}>
									{seen.get(at.machine)?.name}
									<span className={styles.copyState}>{words(checkout)}</span>
								</h3>
								<ul className={styles.files}>
									{checkout.files.map((file) => (
										<li data-shared={shared.includes(file) ? "" : undefined} key={file} title={file}>
											{file}
										</li>
									))}
								</ul>
							</section>
						))}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
