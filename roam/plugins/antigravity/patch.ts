const AROUND = 3;

/** A change as one hunk of a unified diff: what differs between the two texts, with the lines around it. */
export function patchOf(before: string, after: string): string {
	// agy tells of an edit by the text it replaces, whose end is the file's own only where the two differ in it.
	const ends = before === "" || after === "" || before.endsWith("\n") !== after.endsWith("\n");
	const old = linesOf(before, ends);
	const now = linesOf(after, ends);
	let head = 0;
	while (head < old.length && head < now.length && old[head] === now[head]) head++;
	let tail = 0;
	while (tail < old.length - head && tail < now.length - head && old.at(-1 - tail) === now.at(-1 - tail)) tail++;
	const from = Math.max(0, head - AROUND);
	const kept = Math.max(0, tail - AROUND);
	const removed = old.slice(head, old.length - tail);
	const added = now.slice(head, now.length - tail);
	const span = (all: readonly string[]) => `${all.length === 0 ? 0 : from + 1},${all.length - kept - from}`;
	return [
		`@@ -${span(old)} +${span(now)} @@`,
		...old.slice(from, head).map((line) => ` ${line}`),
		...removed.map((line) => `-${line}`),
		...added.map((line) => `+${line}`),
		...old.slice(old.length - tail, old.length - kept).map((line) => ` ${line}`),
	].join("\n");
}

function linesOf(text: string, ends: boolean): string[] {
	if (text === "") return [];
	const lines = text.split("\n");
	if (lines.at(-1) === "") lines.pop();
	else if (ends) lines.push(`${lines.pop()}\n\\ No newline at end of file`);
	return lines;
}
