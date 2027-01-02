import type { Target } from "./target.ts";

/** What runs programs by itself once it is changed: agy's hooks and settings, and Git's. */
const SETUP = new Set([".agents", ".gemini", ".git"]);

/** Whether `path` is an ordinary file in `folder`, wherever its links lead. */
export async function inside(
	target: Pick<Target, "path" | "canonicalPath"> & { fileInfo(p: string): Promise<{ kind: string } | undefined> },
	folder: string,
	path: string,
): Promise<boolean> {
	const { resolve, relative, dirname, sep, isAbsolute } = target.path;
	const full = resolve(folder, path);
	let there = full;
	let real: string | undefined;
	while (real === undefined) {
		real = await target.canonicalPath(there).catch(() => undefined);
		// A link to nowhere yet: what is written through it lands where it points.
		if (real === undefined && (await target.fileInfo(there).catch(() => true)) !== undefined) return false;
		if (real === undefined && dirname(there) === there) return false;
		if (real === undefined) there = dirname(there);
	}
	// By its name and by where it leads.
	return [full, resolve(real, relative(there, full))].every((at) => {
		const from = relative(folder, at);
		const parts = from.split(sep);
		return (
			from !== "" &&
			!isAbsolute(from) &&
			parts[0] !== ".." &&
			!parts.some((part) =>
				sep === "\\" ? part.includes(":") || SETUP.has(part.toLowerCase().replace(/[ .]+$/, "")) : SETUP.has(part),
			)
		);
	});
}
