/** A `gh` for `standInGh` that keeps pull requests in the file `FAKE_GH`; `null` in it: nobody is signed in. */
export const GH = `
const fs = require("node:fs");
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const pulls = JSON.parse(fs.readFileSync(process.env.FAKE_GH, "utf8"));
if (pulls === null) {
	process.stderr.write("To get started with GitHub CLI, please run:  gh auth login\\n");
	process.exit(4);
}
if (process.argv[1].endsWith("pr") && args[0] === "list")
	process.stdout.write(JSON.stringify(pulls.filter((pull) => pull.head === option("--head"))));
if (process.argv[1].endsWith("pr") && args[0] === "create") {
	const number = 42 + pulls.length;
	const url = "https://github.com/acme/plants/pull/" + number;
	const body = fs.readFileSync(option("--body-file"), "utf8");
	pulls.push({ number, url, state: "OPEN", headRefOid: "", head: option("--head"), base: option("--base"), title: option("--title"), body });
	fs.writeFileSync(process.env.FAKE_GH, JSON.stringify(pulls));
	process.stdout.write(url + "\\n");
}
process.exit(0);`;
