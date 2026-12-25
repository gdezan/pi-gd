import styles from "./antigravity.module.css";
import type { Change } from "./contract.ts";

const LINE = { "+": "added", "-": "removed", "@": "place" } as const;

/** One file's change, a line a row, colored by what happened to it. */
export function Patch({
	change: { path, patch },
	named = false,
}: {
	readonly change: Change;
	readonly named?: boolean;
}) {
	return (
		<figure className={styles.patch} data-antigravity-patch="">
			{named ? <figcaption>{path}</figcaption> : null}
			<pre>
				{patch.split("\n").map((line, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a stored patch never changes, and lines repeat.
					<span data-line={LINE[line[0] as keyof typeof LINE]} key={at}>
						{`${line}\n`}
					</span>
				))}
			</pre>
		</figure>
	);
}

/** What a command printed, or why an action failed. */
export const Output = ({ text }: { readonly text: string }) =>
	text === "" ? null : <pre className={styles.output}>{text}</pre>;
