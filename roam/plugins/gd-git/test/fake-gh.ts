import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** What GitHub shows of an open pull request's commit from now on, for `reads` more looks (left out: for good). */
export const showsOnly = (head: string, reads = -1) =>
	writeFileSync(`${process.env.FAKE_GH}.shows`, JSON.stringify({ head, reads }));

/** Puts the bare repository `remote` at `name` on the GitHub of `GH`, reached over an `ssh` that stays here. Answers its address. */
export function onGitHub(base: string, remote: string, name = "acme/plants"): string {
	const hub = `${process.env.FAKE_GH}.hub`;
	const place = join(hub, `${name}.git`);
	mkdirSync(dirname(place), { recursive: true });
	symlinkSync(remote, place);
	const ssh = join(base, "bin", "ssh");
	writeFileSync(
		ssh,
		`#!/bin/sh
if [ "$1" = -G ]; then
	case "$2" in github-work) echo "hostname github.com" ;; *) echo "hostname $2" ;; esac
	exit
fi
for said; do :; done
path=\${said#*\\'}
path=\${path%\\'}
command=\${said%% *}
exec git "\${command#git-}" '${hub}'/"\${path#/}"
`,
	);
	chmodSync(ssh, 0o755);
	return `git@github.com:${name}.git`;
}

/**
 * A `gh` for `standInGh` that keeps pull requests in the file `FAKE_GH`; `null` in it: nobody is signed in. An open one is
 * at its branch in the repository that `onGitHub` put there, wherever the checkout pushes to. Files beside it:
 * - `.fails`: what `pr create` fails with; one that starts with `HTTP` comes after it was made.
 * - `.repository`: the page of another repository that it works on now.
 * - `.renamed`: the page that an older one leads to, as JSON.
 */
export const GH = `
const fs = require("node:fs");
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const pulls = JSON.parse(fs.readFileSync(process.env.FAKE_GH, "utf8"));
if (pulls === null) {
	process.stderr.write("To get started with GitHub CLI, please run:  gh auth login\\n");
	process.exit(4);
}
const moved = process.env.FAKE_GH + ".repository";
const headOf = (branch) => {
	const ref = "refs/heads/" + branch;
	const place = process.env.FAKE_GH + ".hub/acme/plants.git";
	return require("node:child_process").spawnSync("git", ["ls-remote", place, ref], { encoding: "utf8" }).stdout.split("\\t")[0];
};
const shows = process.env.FAKE_GH + ".shows";
const shown = fs.existsSync(shows) && JSON.parse(fs.readFileSync(shows, "utf8"));
if (shown && process.argv[1].endsWith("pr") && args[0] === "list") {
	if (shown.reads === 0) fs.rmSync(shows);
	else fs.writeFileSync(shows, JSON.stringify({ ...shown, reads: shown.reads - 1 }));
}
for (const pull of pulls) if (pull.state === "OPEN") pull.headRefOid = (shown && shown.reads !== 0 ? shown.head : headOf(pull.head)) || pull.headRefOid;
fs.writeFileSync(process.env.FAKE_GH, JSON.stringify(pulls));
if (process.argv[1].endsWith("pr") && args[0] === "list")
	process.stdout.write(JSON.stringify(pulls.filter((pull) => pull.head === option("--head")).map((pull) => ({ isCrossRepository: false, baseRefName: pull.base, ...pull }))));
if (process.argv[1].endsWith("repo") && args[0] === "view")
{
	const renamed = process.env.FAKE_GH + ".renamed";
	const now = fs.existsSync(renamed) ? JSON.parse(fs.readFileSync(renamed, "utf8")) : {};
	const here = fs.existsSync(moved) ? fs.readFileSync(moved, "utf8") : "https://github.com/acme/plants";
	process.stdout.write(JSON.stringify({ url: args[1].startsWith("--") ? here : (now[args[1]] ?? args[1]) }));
}
if (process.argv[1].endsWith("pr") && args[0] === "create") {
	const said = process.env.FAKE_GH + ".fails";
	const fails = fs.existsSync(said) && fs.readFileSync(said, "utf8");
	const fail = () => {
		process.stderr.write(fails + "\\n");
		process.exit(1);
	};
	if (fails && !fails.startsWith("HTTP")) fail();
	const number = 42 + pulls.length;
	const url = "https://github.com/acme/plants/pull/" + number;
	const body = fs.readFileSync(option("--body-file"), "utf8");
	pulls.push({ number, url, state: "OPEN", headRefOid: headOf(option("--head")), head: option("--head"), base: option("--base"), title: option("--title"), body });
	fs.writeFileSync(process.env.FAKE_GH, JSON.stringify(pulls));
	if (fails) fail();
	process.stdout.write(url + "\\n");
}
process.exit(0);`;
