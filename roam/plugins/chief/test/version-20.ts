// Turns the copy of Chief a test world runs into version 20, which kept its board to itself, with decisions and
// documents beside its tickets.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changeCopy } from "./copied.ts";

/** Answers how to bring the copy back to today's version. */
export function atVersion20(plugin: string): () => void {
	const files = ["board-document.ts", "project-board.ts", "tickets-sync.ts"].map((name) => {
		const path = join(plugin, name);
		return { path, text: readFileSync(path, "utf8") };
	});
	mkdirSync(join(plugin, "test"), { recursive: true });
	copyFileSync(join(import.meta.dirname, "legacy.ts"), join(plugin, "test/legacy.ts"));
	const change = (from: string, to: string) => changeCopy(plugin, "board-document.ts", from, to);
	change("const VERSION = 27;", "const VERSION = 20;");
	change("obj({ value: ProjectValue })", "obj({ value: PROJECT_20 })");
	change("import ", 'import { PROJECT_20 } from "./test/legacy.ts";\nimport ');
	changeCopy(
		plugin,
		"project-board.ts",
		"baseTold: _told,",
		"baseTold: _told,\n\t\t\t\t\tdecisions: _decisions,\n\t\t\t\t\tdocs: _docs,",
	);
	// Version 20 kept nothing in step with Tickets.
	const migrate = "if (!side.board.value.value.migratedToTickets) await migrate(side, tracker, root);";
	changeCopy(plugin, "tickets-sync.ts", migrate, `if (tracker !== undefined) return;\n\t${migrate}`);
	return () => {
		for (const { path, text } of files) writeFileSync(path, text);
	};
}
